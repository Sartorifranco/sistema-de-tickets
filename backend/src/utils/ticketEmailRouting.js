/**
 * Reparto de CORREOS de tickets por área (independiente de las notificaciones
 * en el sistema / push, que siguen saliendo por alertRecipients.js).
 *
 * Regla: a las casillas del equipo (staff) solo se les manda correo si figuran
 * en esta tabla. Así nadie del staff recibe correos en su casilla personal.
 * Los clientes reciben las respuestas a sus tickets como siempre.
 */
const pool = require('../config/db');
const { getTicketAssignees } = require('./ticketAssignees');
const { CLIENT_SIDE_ROLES, getMaintenanceAlertEmail, hasEquipmentRequest } = require('./alertRecipients');

const HARDWARE = 'hardware.ti@bacarsa.com.ar';
const SOPORTE = 'soporte.ti@bacarsa.com.ar';
const SISTEMAS = 'sistemas.ti@bacarsa.com.ar';
const DESARROLLO = 'desarrollo.it@bacarsa.com.ar';
const IMPLEMENTACIONES = 'implementaciones.it@bacarsa.com.ar';
const ADMIN = 'admin@bacarsa.com.ar';

/** Clave = nombre del departamento en mayúsculas y sin espacios ni signos. */
function teamTable() {
    const compras = getMaintenanceAlertEmail();
    return {
        SOPORTEIT: [HARDWARE, SOPORTE, SISTEMAS],
        DESARROLLO: [SISTEMAS, DESARROLLO],
        IMPLEMENTACIONES: [IMPLEMENTACIONES],
        MANTENIMIENTO: [compras],
        // admin@ está en neverEmail(): acá se habilita solo para esta área (ver finalize).
        CIBERSEGURIDAD: [ADMIN, SISTEMAS, HARDWARE],
    };
}

/** Tickets sin departamento o de un área que no está en la tabla. */
const DEFAULT_TEAM_KEY = 'SOPORTEIT';

/** Nunca reciben correos de tickets (además de cualquier staff fuera de la tabla). */
function neverEmail() {
    const fromEnv = String(process.env.TICKET_EMAIL_EXCLUDE || '')
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
    return new Set(['admin@bacarsa.com.ar', ...fromEnv]);
}

const lower = (e) => String(e || '').trim().toLowerCase();
const deptKey = (name) =>
    String(name || '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');

function teamEmails(departmentName) {
    const table = teamTable();
    return table[deptKey(departmentName)] || table[DEFAULT_TEAM_KEY];
}

function allTeamEmails() {
    const set = new Set();
    for (const list of Object.values(teamTable())) list.forEach((e) => set.add(lower(e)));
    set.add(lower(getMaintenanceAlertEmail()));
    return set;
}

async function loadTicket(ticket) {
    const id = parseInt(ticket?.id, 10);
    if (Number.isNaN(id)) return { ...ticket };
    const [[row]] = await pool.execute(
        `SELECT t.id, t.user_id, t.assigned_to_user_id, t.department_id, d.name AS department_name
         FROM tickets t LEFT JOIN departments d ON d.id = t.department_id
         WHERE t.id = ?`,
        [id]
    );
    return { ...(row || {}), ...ticket, department_name: ticket?.department_name || row?.department_name };
}

async function emailOfUser(userId) {
    if (userId == null || userId === '') return null;
    const [[row]] = await pool.execute('SELECT email FROM users WHERE id = ?', [userId]);
    return row ? lower(row.email) : null;
}

/**
 * Deja la lista final: sin duplicados, sin excluidos, sin el autor y sin staff
 * fuera de la tabla. Agrega el rol (para el link del botón).
 * `areaTeam`: casillas del área del ticket; si una figura ahí explícitamente,
 * se envía aunque esté en neverEmail() (p. ej. admin@ en Ciber Seguridad).
 * @returns {Promise<Array<{ email: string, role: string|null, isExtra: boolean }>>}
 */
async function finalize(emails, authorEmail, areaTeam = []) {
    const allowed = new Set(areaTeam.map(lower));
    const never = new Set([...neverEmail()].filter((e) => !allowed.has(e)));
    const team = allTeamEmails();
    const unique = [];
    for (const raw of emails) {
        const e = lower(raw);
        if (!e || !e.includes('@') || never.has(e) || e === authorEmail || unique.includes(e)) continue;
        unique.push(e);
    }
    if (unique.length === 0) return [];

    const placeholders = unique.map(() => '?').join(',');
    const [rows] = await pool.execute(
        `SELECT email, role, is_active FROM users WHERE LOWER(TRIM(email)) IN (${placeholders})`,
        unique
    );
    const byEmail = new Map(rows.map((r) => [lower(r.email), r]));

    const out = [];
    for (const e of unique) {
        const u = byEmail.get(e);
        if (u && Number(u.is_active) === 0) continue;
        const isStaff = u && !CLIENT_SIDE_ROLES.has(String(u.role || '').toLowerCase());
        if ((isStaff || !u) && !team.has(e)) continue; // staff solo por la tabla
        out.push({ email: e, role: u ? u.role : null, isExtra: !u });
    }
    return out;
}

/** Ticket nuevo: casillas del área (+ compras@ si hay solicitud de equipamiento). */
async function getNewTicketEmailRecipients(ticket, { authorId, equipmentRequest } = {}) {
    const t = await loadTicket(ticket);
    const areaTeam = teamEmails(t.department_name);
    const list = [...areaTeam];
    const equipment =
        equipmentRequest === true || (equipmentRequest === undefined && t.id != null && (await hasEquipmentRequest(t.id)));
    if (equipment) list.push(getMaintenanceAlertEmail());
    return finalize(list, await emailOfUser(authorId ?? t.user_id), areaTeam);
}

/**
 * Respuesta:
 * - del cliente → asignados que estén en la tabla; si no hay, las casillas del área.
 * - del staff → el creador del ticket (si es cliente, o si es una casilla de la tabla).
 */
async function getReplyEmailRecipients(ticket, { authorId, authorRole } = {}) {
    const t = await loadTicket(ticket);
    const authorEmail = await emailOfUser(authorId);

    if (CLIENT_SIDE_ROLES.has(String(authorRole || '').toLowerCase())) {
        const ids = new Set();
        if (t.assigned_to_user_id != null && t.assigned_to_user_id !== '') ids.add(Number(t.assigned_to_user_id));
        if (t.id != null) {
            for (const a of await getTicketAssignees(t.id)) if (a?.id != null) ids.add(Number(a.id));
        }
        const assigneeEmails = [];
        for (const id of ids) {
            const e = await emailOfUser(id);
            if (e) assigneeEmails.push(e);
        }
        const fromAssignees = await finalize(assigneeEmails, authorEmail);
        if (fromAssignees.length > 0) return fromAssignees;
        const areaTeam = teamEmails(t.department_name);
        return finalize(areaTeam, authorEmail, areaTeam);
    }

    return finalize([await emailOfUser(t.user_id)], authorEmail);
}

module.exports = {
    getNewTicketEmailRecipients,
    getReplyEmailRecipients,
    teamEmails,
    deptKey,
};
