/**
 * Destinatarios de alerta de tickets según departamento y rol del autor.
 * No envía correo acá: solo resuelve users + extraEmails (p. ej. compras@ si no es usuario).
 */
const pool = require('../config/db');
const { getTicketAssignees } = require('./ticketAssignees');

const CLIENT_SIDE_ROLES = new Set(['client', 'boss', 'purchasing']);
const DEFAULT_MAINTENANCE_ALERT_EMAIL = 'compras@bacarsa.com.ar';

function normalizeUser(row) {
    return {
        id: row.id,
        role: row.role,
        email: row.email || null,
        push_enabled: row.push_enabled,
    };
}

function getMaintenanceAlertEmail() {
    const fromEnv = process.env.MAINTENANCE_ALERT_EMAIL;
    if (fromEnv != null && String(fromEnv).trim() !== '') {
        return String(fromEnv).trim().toLowerCase();
    }
    return DEFAULT_MAINTENANCE_ALERT_EMAIL;
}

async function isMaintenanceDepartment(departmentId) {
    if (departmentId === undefined || departmentId === null || departmentId === '') {
        return false;
    }
    const id = parseInt(departmentId, 10);
    if (Number.isNaN(id)) return false;
    const [[dept]] = await pool.execute('SELECT name FROM departments WHERE id = ?', [id]);
    if (!dept) return false;
    return String(dept.name || '').trim().toUpperCase() === 'MANTENIMIENTO';
}

async function hasEquipmentRequest(ticketId) {
    const id = parseInt(ticketId, 10);
    if (Number.isNaN(id)) return false;
    try {
        const [rows] = await pool.execute('SELECT 1 FROM ticket_authorizations WHERE ticket_id = ? LIMIT 1', [id]);
        return rows.length > 0;
    } catch {
        return false; // tabla inexistente en alguna base: no rompe la alerta
    }
}

/**
 * Staff del ticket: Mantenimiento → compras@ (+ admins); resto → agentes sin compras@ (+ admins);
 * con solicitud de equipamiento se suma compras@.
 * Excluye al autor. Sin duplicados.
 * @returns {Promise<{ users: Array<{id, role, email, push_enabled}>, extraEmails: string[] }>}
 */
async function getTicketStaffRecipients(ticket, authorId, { equipmentRequest } = {}) {
    const usersById = new Map();
    const extraEmails = [];
    const authorNum = authorId != null ? Number(authorId) : null;

    const [admins] = await pool.execute(
        `SELECT id, role, email, push_enabled
         FROM users
         WHERE role = 'admin' AND is_active != 0`
    );
    for (const row of admins) {
        if (authorNum != null && Number(row.id) === authorNum) continue;
        usersById.set(Number(row.id), normalizeUser(row));
    }

    // compras@ (MAINTENANCE_ALERT_EMAIL) recibe SOLO Mantenimiento y solicitudes de equipamiento.
    // Nunca entra en el aviso general a agentes, aunque su usuario tenga rol agent.
    const purchasingEmail = getMaintenanceAlertEmail();
    const maintenance = await isMaintenanceDepartment(ticket?.department_id);
    const equipment =
        equipmentRequest === true || (equipmentRequest === undefined && ticket?.id != null && (await hasEquipmentRequest(ticket.id)));

    if (maintenance || equipment) {
        const [rows] = await pool.execute(
            `SELECT id, role, email, push_enabled
             FROM users
             WHERE LOWER(TRIM(email)) = ? AND is_active != 0
             LIMIT 1`,
            [purchasingEmail]
        );
        if (rows.length > 0) {
            if (authorNum == null || Number(rows[0].id) !== authorNum) {
                usersById.set(Number(rows[0].id), normalizeUser(rows[0]));
            }
        } else {
            extraEmails.push(purchasingEmail);
        }
    }

    if (!maintenance) {
        const [agents] = await pool.execute(
            `SELECT id, role, email, push_enabled
             FROM users
             WHERE role = 'agent' AND is_active != 0`
        );
        for (const row of agents) {
            if (authorNum != null && Number(row.id) === authorNum) continue;
            if (String(row.email || '').trim().toLowerCase() === purchasingEmail && !equipment) continue;
            usersById.set(Number(row.id), normalizeUser(row));
        }
    }

    return { users: Array.from(usersById.values()), extraEmails };
}

/**
 * Destinatarios al crear un ticket (web o Bacarnet).
 */
async function getNewTicketRecipients(ticket, authorId, opts = {}) {
    return getTicketStaffRecipients(ticket, authorId, opts);
}

async function loadActiveUsersByIds(ids, authorId) {
    const unique = [];
    const seen = new Set();
    const authorNum = authorId != null ? Number(authorId) : null;
    for (const raw of ids) {
        const id = Number(raw);
        if (!Number.isFinite(id) || seen.has(id)) continue;
        if (authorNum != null && id === authorNum) continue;
        seen.add(id);
        unique.push(id);
    }
    if (unique.length === 0) return [];

    const placeholders = unique.map(() => '?').join(',');
    const [rows] = await pool.execute(
        `SELECT id, role, email, push_enabled
         FROM users
         WHERE id IN (${placeholders}) AND is_active != 0`,
        unique
    );
    const byId = new Map(rows.map((r) => [Number(r.id), normalizeUser(r)]));
    return unique.map((id) => byId.get(id)).filter(Boolean);
}

/**
 * Destinatarios al responder un ticket (comentario no interno).
 * - client/boss/purchasing → asignados; si no hay → staff del ticket
 * - staff → creador del ticket
 */
async function getReplyRecipients(ticket, authorId, authorRole) {
    const role = String(authorRole || '').toLowerCase();

    if (CLIENT_SIDE_ROLES.has(role)) {
        const assigneeIds = new Set();
        if (ticket?.assigned_to_user_id != null && ticket.assigned_to_user_id !== '') {
            assigneeIds.add(Number(ticket.assigned_to_user_id));
        }
        if (ticket?.id != null) {
            const assignees = await getTicketAssignees(ticket.id);
            for (const a of assignees) {
                if (a?.id != null) assigneeIds.add(Number(a.id));
            }
        }

        if (assigneeIds.size > 0) {
            const users = await loadActiveUsersByIds([...assigneeIds], authorId);
            return { users, extraEmails: [] };
        }

        return getTicketStaffRecipients(ticket, authorId);
    }

    // Autor staff (admin/agent/etc.): avisar al creador
    const creatorId = ticket?.user_id;
    if (creatorId == null) {
        return { users: [], extraEmails: [] };
    }
    const users = await loadActiveUsersByIds([creatorId], authorId);
    return { users, extraEmails: [] };
}

module.exports = {
    getNewTicketRecipients,
    getReplyRecipients,
    CLIENT_SIDE_ROLES,
    getMaintenanceAlertEmail,
    hasEquipmentRequest,
};
