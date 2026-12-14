const asyncHandler = require('express-async-handler');
const pool = require('../config/db');
const { isVictorBravoTicket } = require('../services/victorBravoWebhookService');
const { applyTicketStatusChange } = require('../services/ticketStatusChangeService');
const { realHoursBlockReason } = require('../utils/ticketClosureRules');
const { logActivity } = require('../services/activityLogService');
const {
    decideTransition,
    validateEstadoBody,
    buildInternalCommentText,
} = require('../services/victorBravoEntranteService');

function parseTicketId(raw) {
    const id = parseInt(raw, 10);
    if (!Number.isInteger(id) || String(id) !== String(raw).trim() || id <= 0) {
        return null;
    }
    return id;
}

async function loadVictorBravoTicketOrNull(ticketId) {
    const [rows] = await pool.execute(
        `SELECT t.id, t.user_id, t.assigned_to_user_id, t.title, t.status,
                t.horas_reales, t.es_tarea_interna, t.updated_at, t.closed_at,
                d.name AS department_name,
                u.email AS requester_email
         FROM tickets t
         LEFT JOIN departments d ON t.department_id = d.id
         LEFT JOIN users u ON t.user_id = u.id
         WHERE t.id = ?`,
        [ticketId]
    );
    if (rows.length === 0) return null;
    if (!(await isVictorBravoTicket(ticketId))) return null;
    return rows[0];
}

async function insertInternalComment(ticketId, userId, commentText) {
    await pool.execute(
        'INSERT INTO comments (ticket_id, user_id, comment_text, is_internal) VALUES (?, ?, ?, ?)',
        [ticketId, userId, commentText, true]
    );
}

const updateVictorBravoTicketEstado = asyncHandler(async (req, res) => {
    const ticketId = parseTicketId(req.params.id);
    const clientIp = req.victorBravoClientIp || '-';

    if (ticketId == null) {
        console.warn(`[Victor Bravo entrante] invalid ticket id ip=${clientIp}`);
        return res.status(400).json({
            ok: false,
            error: 'invalid',
            message: 'id de ticket inválido.',
        });
    }

    const parsed = validateEstadoBody(req.body);
    if (!parsed.ok) {
        console.warn(
            `[Victor Bravo entrante] invalid body ip=${clientIp} ticket=${ticketId} message=${parsed.message}`
        );
        return res.status(400).json({ ok: false, error: 'invalid', message: parsed.message });
    }

    const { status: requestedStatus, changedBy, note } = parsed;

    const ticket = await loadVictorBravoTicketOrNull(ticketId);
    if (!ticket) {
        console.warn(
            `[Victor Bravo entrante] not_found ip=${clientIp} ticket=${ticketId} status=${requestedStatus}`
        );
        return res.status(404).json({ ok: false, error: 'not_found' });
    }

    const decision = decideTransition(ticket.status, requestedStatus);
    if (decision.allowed === false) {
        console.warn(
            `[Victor Bravo entrante] transition_not_allowed ip=${clientIp} ticket=${ticketId} ` +
                `from=${ticket.status} to=${requestedStatus}`
        );
        return res.status(409).json({ ok: false, error: 'transition_not_allowed' });
    }

    const previousStatus = ticket.status;

    if (decision.change && decision.status === 'resolved') {
        const hoursBlock = realHoursBlockReason(ticket);
        if (hoursBlock) {
            console.warn(
                `[Victor Bravo entrante] hours_block ip=${clientIp} ticket=${ticketId} status=${requestedStatus}`
            );
            return res.status(409).json({
                ok: false,
                error: 'transition_not_allowed',
                message: hoursBlock,
            });
        }
    }

    let changed = false;
    let finalStatus = previousStatus;

    if (decision.change) {
        await applyTicketStatusChange({
            ticketId,
            newStatus: decision.status,
            ticket,
            actorUserId: null,
            io: req.io || null,
            webhookSource: 'victor-bravo',
            dashboardMessage: `Estado del ticket #${ticketId} actualizado (Victor Bravo)`,
        });
        changed = true;
        finalStatus = decision.status;
    }

    const shouldComment = changed || (note != null && String(note).trim() !== '');
    if (shouldComment) {
        const commentText = buildInternalCommentText(note, finalStatus, changedBy);
        await insertInternalComment(ticketId, ticket.user_id || null, commentText);
    }

    await logActivity(
        null,
        String(changedBy).slice(0, 100),
        'victor-bravo',
        'victor_bravo_status',
        changed
            ? `Victor Bravo cambió estado del ticket #${ticketId} a ${finalStatus}`
            : `Victor Bravo consultó/registró estado del ticket #${ticketId} sin cambio (${finalStatus})`,
        'ticket',
        ticketId,
        { status: previousStatus },
        { status: finalStatus, changed }
    );

    console.log(
        `[Victor Bravo entrante] ok ip=${clientIp} ticket=${ticketId} ` +
            `status=${finalStatus} previous=${previousStatus} changed=${changed}`
    );

    return res.status(200).json({
        ok: true,
        ticketId,
        status: finalStatus,
        previousStatus,
        changed,
    });
});

const getVictorBravoTicket = asyncHandler(async (req, res) => {
    const ticketId = parseTicketId(req.params.id);
    const clientIp = req.victorBravoClientIp || '-';

    if (ticketId == null) {
        console.warn(`[Victor Bravo entrante] invalid ticket id ip=${clientIp}`);
        return res.status(400).json({
            ok: false,
            error: 'invalid',
            message: 'id de ticket inválido.',
        });
    }

    const ticket = await loadVictorBravoTicketOrNull(ticketId);
    if (!ticket) {
        console.warn(`[Victor Bravo entrante] not_found ip=${clientIp} ticket=${ticketId}`);
        return res.status(404).json({ ok: false, error: 'not_found' });
    }

    console.log(
        `[Victor Bravo entrante] get ok ip=${clientIp} ticket=${ticketId} status=${ticket.status}`
    );

    return res.status(200).json({
        ok: true,
        ticketId: ticket.id,
        status: ticket.status,
        title: ticket.title,
        updatedAt: ticket.updated_at,
        closedAt: ticket.closed_at,
    });
});

module.exports = {
    updateVictorBravoTicketEstado,
    getVictorBravoTicket,
};
