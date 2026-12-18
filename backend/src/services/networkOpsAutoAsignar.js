const { isVictorBravoTicket } = require('./victorBravoWebhookService');
const { syncTicketAssignees } = require('../utils/ticketAssignees');

function getPool() {
    return require('../config/db');
}

/** Entero positivo o null (no lanza). */
function parseTicketId(raw) {
    if (typeof raw === 'number') {
        return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
    }
    if (typeof raw !== 'string') return null;
    const s = raw.trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}

async function resolveUserLabel(user, db) {
    const userId = user && user.id;
    let row = null;
    if (userId != null) {
        const [rows] = await db.execute(
            'SELECT first_name, last_name, username FROM users WHERE id = ?',
            [userId]
        );
        row = rows && rows[0] ? rows[0] : null;
    }
    const src = row || user || {};
    const first = String(src.first_name || '').trim();
    const last = String(src.last_name || '').trim();
    if (first && last) return `${first} ${last}`;
    if (src.username) return String(src.username);
    if (user && user.username) return String(user.username);
    return `Usuario #${userId}`;
}

/**
 * Asigna el ticket de una alerta a quien cambió su estado, si no tiene agente.
 * No cambia el estado ni avisa a nadie (eso lo hace el aviso entrante del panel). Nunca lanza.
 * @returns {Promise<{ ticket_id: number, asignado: boolean, motivo?: 'ya_asignado' | 'no_es_ticket_de_alerta' | 'error' }>}
 */
async function autoAsignarTicketDeAlerta({ ticketId, user, alertaId, estado, io, db = getPool() }) {
    let asignado = false;
    try {
        if (!(await isVictorBravoTicket(ticketId))) {
            return { ticket_id: ticketId, asignado: false, motivo: 'no_es_ticket_de_alerta' };
        }

        const userId = user.id;
        const [[ticket]] = await db.execute(
            'SELECT assigned_to_user_id FROM tickets WHERE id = ?',
            [ticketId]
        );
        if (!ticket) {
            return { ticket_id: ticketId, asignado: false, motivo: 'no_es_ticket_de_alerta' };
        }

        let tieneAgente = ticket.assigned_to_user_id != null;
        if (!tieneAgente) {
            const [assignees] = await db.execute(
                'SELECT 1 FROM ticket_assignees WHERE ticket_id = ? LIMIT 1',
                [ticketId]
            );
            tieneAgente = assignees.length > 0;
        }

        if (!tieneAgente) {
            const [upd] = await db.execute(
                'UPDATE tickets SET assigned_to_user_id = ?, assigned_at = NOW() WHERE id = ? AND assigned_to_user_id IS NULL',
                [userId, ticketId]
            );
            if (upd && upd.affectedRows === 1) {
                await syncTicketAssignees(ticketId, [userId], db);
                asignado = true;
            }
        }

        const nombre = await resolveUserLabel(user, db);
        const texto = asignado
            ? `Asignado automáticamente a ${nombre} al cambiar la alerta #${alertaId} a "${estado}" desde Operaciones de Red.`
            : `${nombre} cambió la alerta #${alertaId} a "${estado}" desde Operaciones de Red.`;
        await db.execute(
            'INSERT INTO comments (ticket_id, user_id, comment_text, is_internal) VALUES (?, ?, ?, ?)',
            [ticketId, userId, texto, true]
        );

        if (asignado && io) {
            io.to('admin').to('agent').emit('dashboard_update', {
                message: `Ticket #${ticketId} asignado a ${nombre} desde Operaciones de Red.`,
            });
        }

        return asignado
            ? { ticket_id: ticketId, asignado: true }
            : { ticket_id: ticketId, asignado: false, motivo: 'ya_asignado' };
    } catch (err) {
        console.warn(
            `[network_ops autoasignar] ticket #${ticketId} alerta #${alertaId}:`,
            err && err.message ? err.message : err
        );
        return { ticket_id: ticketId, asignado, motivo: 'error' };
    }
}

module.exports = {
    parseTicketId,
    autoAsignarTicketDeAlerta,
};
