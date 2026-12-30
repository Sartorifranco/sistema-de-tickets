const pool = require('../config/db');
const { sendPushToUsers } = require('./pushNotificationService');
const { sendWebPushToUsers } = require('./webPushService');
const { notifyBacarnetTicketStatusChangeSafe } = require('./bacarnetWebhookService');

const STATUS_LABELS = {
    open: 'abierto',
    'in-progress': 'en progreso',
    resolved: 'resuelto',
    closed: 'cerrado',
    reopened: 'reabierto',
};

/**
 * Efectos comunes al cambiar el estado de un ticket (UPDATE, notificación,
 * push, socket, webhook). Usado por updateTicketStatus y por Victor Bravo entrante.
 *
 * @param {object} opts
 * @param {number|string} opts.ticketId
 * @param {string} opts.newStatus
 * @param {object} opts.ticket — fila con user_id, assigned_to_user_id, title, status, requester_email?
 * @param {number|null} [opts.actorUserId] — quien dispara el cambio (null = sistema/integración)
 * @param {object|null} [opts.io] — socket.io (opcional)
 * @param {string} opts.webhookSource — source del webhook (agent|client|victor-bravo|…)
 * @param {string|null} [opts.changedAt]
 * @param {string} [opts.dashboardMessage]
 */
async function applyTicketStatusChange({
    ticketId,
    newStatus,
    ticket,
    actorUserId = null,
    io = null,
    webhookSource,
    changedAt = null,
    dashboardMessage = null,
}) {
    let updateQuery = 'UPDATE tickets SET status = ? WHERE id = ?';
    if (newStatus === 'resolved' || newStatus === 'closed') {
        updateQuery = 'UPDATE tickets SET status = ?, closed_at = NOW() WHERE id = ?';
    } else {
        updateQuery = 'UPDATE tickets SET status = ?, closed_at = NULL WHERE id = ?';
    }
    await pool.execute(updateQuery, [newStatus, ticketId]);

    const pushUserIds = [];
    if (ticket.user_id && actorUserId !== ticket.user_id) {
        pushUserIds.push(ticket.user_id);
        const statusLabel = STATUS_LABELS[newStatus] || newStatus;
        const message = `Tu ticket #${ticketId}: "${ticket.title}" cambió de estado a "${statusLabel}".`;
        const [notificationResult] = await pool.execute(
            'INSERT INTO notifications (user_id, message, type, related_id, related_type) VALUES (?, ?, ?, ?, ?)',
            [ticket.user_id, message, 'ticket_status_changed', ticketId, 'ticket']
        );
        const [[newNotification]] = await pool.execute('SELECT * FROM notifications WHERE id = ?', [
            notificationResult.insertId,
        ]);
        if (newNotification && io && typeof io.to === 'function') {
            io.to(`user-${ticket.user_id}`).emit('new_notification', newNotification);
        }
    }

    const [adminsAgents] = await pool.execute(
        "SELECT id FROM users WHERE role IN ('admin', 'agent') AND is_active != 0"
    );
    adminsAgents.forEach((u) => {
        if (u.id !== actorUserId && !pushUserIds.includes(u.id)) pushUserIds.push(u.id);
    });
    if (
        ticket.assigned_to_user_id &&
        ticket.assigned_to_user_id !== actorUserId &&
        !pushUserIds.includes(ticket.assigned_to_user_id)
    ) {
        pushUserIds.push(ticket.assigned_to_user_id);
    }
    if (pushUserIds.length > 0) {
        sendPushToUsers(pushUserIds, 'Actualización en Ticket', `Actualización en Ticket #${ticketId}`, {
            ticketId,
        }).catch(() => {});
        sendWebPushToUsers(pushUserIds, 'Actualización en Ticket', `Actualización en Ticket #${ticketId}`, {
            ticketId,
        }).catch(() => {});
    }

    if (io && typeof io.to === 'function') {
        io.to('admin')
            .to('agent')
            .emit('dashboard_update', {
                message: dashboardMessage || `Estado del ticket #${ticketId} actualizado`,
            });
    }

    notifyBacarnetTicketStatusChangeSafe({
        stTicketId: ticketId,
        status: newStatus,
        previousStatus: ticket.status,
        requesterEmail: ticket.requester_email || null,
        title: ticket.title,
        assignedToUserId: ticket.assigned_to_user_id,
        changedAt: changedAt || new Date().toISOString(),
        source: webhookSource,
    });
}

module.exports = {
    applyTicketStatusChange,
};
