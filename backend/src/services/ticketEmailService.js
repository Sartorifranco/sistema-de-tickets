/**
 * Correos de alerta por ticket nuevo y por respuesta (no notas internas).
 * Un correo por destinatario; fire-and-forget desde los controllers.
 */
const pool = require('../config/db');
const { isEmailConfigured, sendMailWithRetry } = require('../config/mailTransport');
const {
    renderEmail,
    escapeHtml,
    appUrl,
    htmlToText,
    fromAddress,
} = require('../utils/emailLayout');
const { ticketUrlForRole } = require('./webPushService');

const PRIORITY_LABEL = { low: 'Baja', medium: 'Media', high: 'Alta', urgent: 'Urgente' };

function truncate(value, max) {
    const s = String(value ?? '');
    return s.length > max ? s.slice(0, max) : s;
}

function plainSnippet(htmlOrText, max = 600) {
    const plain = htmlToText(htmlOrText);
    if (plain.length <= max) return plain;
    return `${plain.slice(0, max)}…`;
}

function emailSubject(ticketId, title) {
    return truncate(`[Ticket #${ticketId}] ${String(title || '').trim()}`, 120);
}

function bodyBlock(label, plainText) {
    return `<div style="margin-top:8px;padding:14px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;white-space:pre-wrap;font-size:14px;line-height:1.55;color:#334155;"><div style="font-size:12px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;color:#64748B;margin-bottom:8px;">${escapeHtml(label)}</div>${escapeHtml(plainText)}</div>`;
}

function displayName(userLike) {
    if (!userLike) return '';
    if (userLike.created_by) return String(userLike.created_by);
    if (userLike.authorName) return String(userLike.authorName);
    const first = userLike.first_name && String(userLike.first_name).trim();
    const last = userLike.last_name && String(userLike.last_name).trim();
    if (first && last) return `${first} ${last}`;
    if (first) return first;
    return String(userLike.username || userLike.email || '').trim();
}

/**
 * Completa nombre de depto/categoría/creador si faltan en el objeto ticket.
 */
async function enrichTicket(ticket) {
    const base = ticket && typeof ticket === 'object' ? { ...ticket } : {};
    const id = base.id != null ? Number(base.id) : null;
    if (!id || Number.isNaN(id)) return base;

    const needsDept = !base.department_name;
    const needsCat = base.category_name === undefined && base.category_id != null;
    const needsCreator = !base.created_by && !base.creator_name && !base.requester_name;
    const needsCore = base.title == null || base.description == null || base.priority == null;

    if (!needsDept && !needsCat && !needsCreator && !needsCore) return base;

    const [[row]] = await pool.execute(
        `SELECT t.id, t.title, t.description, t.priority, t.category_id, t.department_id,
                d.name AS department_name,
                c.name AS category_name,
                COALESCE(NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''), u.username, u.email) AS creator_name
         FROM tickets t
         LEFT JOIN departments d ON d.id = t.department_id
         LEFT JOIN ticket_categories c ON c.id = t.category_id
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.id = ?`,
        [id]
    );
    if (!row) return base;
    return {
        ...row,
        ...base,
        department_name: base.department_name || row.department_name,
        category_name: base.category_name !== undefined ? base.category_name : row.category_name,
        created_by: base.created_by || base.creator_name || base.requester_name || row.creator_name,
    };
}

function collectRecipients(recipients) {
    const list = [];
    const seen = new Set();

    for (const u of recipients?.users || []) {
        const email = u?.email != null ? String(u.email).trim() : '';
        if (!email || !email.includes('@')) continue;
        const key = email.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ email, role: u.role, isExtra: false });
    }

    for (const raw of recipients?.extraEmails || []) {
        const email = String(raw || '').trim();
        if (!email || !email.includes('@')) continue;
        const key = email.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({ email, role: null, isExtra: true });
    }

    return list;
}

function buttonForRecipient(ticketId, recipient) {
    if (recipient.isExtra) {
        const url = appUrl('/');
        return url ? { label: 'Ingresar al sistema', url } : null;
    }
    const url = appUrl(ticketUrlForRole(recipient.role, ticketId));
    return url ? { label: 'Ver ticket', url } : null;
}

async function sendOne({ to, subject, title, intro, rows, bodyHtml, button, footerNote }) {
    const { html, text, attachments } = renderEmail({
        title,
        intro,
        rows,
        bodyHtml,
        button: button || undefined,
        footerNote,
    });
    return sendMailWithRetry({
        from: fromAddress(),
        to,
        subject,
        html,
        text,
        attachments,
    });
}

/**
 * @param {object} ticket
 * @param {{ users?: Array<{id, role, email}>, extraEmails?: string[] }} recipients
 */
async function sendNewTicketEmail(ticket, recipients) {
    if (!isEmailConfigured()) {
        console.warn('[TicketEmail] Correo no configurado; omitido aviso de ticket nuevo.');
        return { sent: 0, skipped: true };
    }

    const ctx = await enrichTicket(ticket);
    const ticketId = ctx.id;
    if (ticketId == null) {
        console.warn('[TicketEmail] Ticket sin id; omitido.');
        return { sent: 0, skipped: true };
    }

    const addrs = collectRecipients(recipients);
    if (addrs.length === 0) return { sent: 0 };

    const creator = ctx.created_by || ctx.creator_name || ctx.requester_name || 'Usuario';
    const priority = PRIORITY_LABEL[ctx.priority] || ctx.priority || '—';
    const rows = [
        ['Asunto', ctx.title || '—'],
        ['Creado por', creator],
        ['Departamento', ctx.department_name || '—'],
        ['Prioridad', priority],
    ];
    if (ctx.category_name) {
        rows.push(['Categoría', ctx.category_name]);
    }

    const snippet = plainSnippet(ctx.description || '', 600);
    const bodyHtml = snippet ? bodyBlock('Descripción', snippet) : '';
    const subject = emailSubject(ticketId, ctx.title);
    const title = `Nuevo ticket #${ticketId}`;

    let sent = 0;
    for (const dest of addrs) {
        try {
            const result = await sendOne({
                to: dest.email,
                subject,
                title,
                intro: 'Se creó un ticket nuevo en el sistema.',
                rows,
                bodyHtml,
                button: buttonForRecipient(ticketId, dest),
                footerNote: 'Recibís este correo porque formás parte del equipo de atención.',
            });
            if (result?.ok) sent += 1;
            else console.error(`[TicketEmail] Falló envío a ${dest.email}:`, result?.error || 'desconocido');
        } catch (err) {
            console.error(`[TicketEmail] Error enviando a ${dest.email}:`, err.message);
        }
    }
    console.log(`[TicketEmail] Ticket #${ticketId} (ticket nuevo): enviados ${sent} de ${addrs.length}.`);
    return { sent };
}

/**
 * @param {object} ticket
 * @param {{ text?: string, comment_text?: string, authorName?: string }} comment
 * @param {{ users?: Array<{id, role, email}>, extraEmails?: string[] }} recipients
 */
async function sendTicketReplyEmail(ticket, comment, recipients) {
    if (!isEmailConfigured()) {
        console.warn('[TicketEmail] Correo no configurado; omitido aviso de respuesta.');
        return { sent: 0, skipped: true };
    }

    const ctx = await enrichTicket(ticket);
    const ticketId = ctx.id;
    if (ticketId == null) {
        console.warn('[TicketEmail] Ticket sin id; omitido.');
        return { sent: 0, skipped: true };
    }

    const addrs = collectRecipients(recipients);
    if (addrs.length === 0) return { sent: 0 };

    const commentText = comment?.text ?? comment?.comment_text ?? '';
    const author =
        comment?.authorName ||
        displayName(comment) ||
        'Usuario';

    const rows = [
        ['Asunto', ctx.title || '—'],
        ['Respondió', author],
    ];
    const snippet = plainSnippet(commentText, 600);
    const bodyHtml = snippet ? bodyBlock('Comentario', snippet) : '';
    const subject = emailSubject(ticketId, ctx.title);
    const title = `Nueva respuesta en el ticket #${ticketId}`;

    let sent = 0;
    for (const dest of addrs) {
        try {
            const result = await sendOne({
                to: dest.email,
                subject,
                title,
                intro: 'Hay una nueva respuesta en un ticket.',
                rows,
                bodyHtml,
                button: buttonForRecipient(ticketId, dest),
                footerNote: 'Recibís este correo porque participás en este ticket.',
            });
            if (result?.ok) sent += 1;
            else console.error(`[TicketEmail] Falló envío a ${dest.email}:`, result?.error || 'desconocido');
        } catch (err) {
            console.error(`[TicketEmail] Error enviando a ${dest.email}:`, err.message);
        }
    }
    console.log(`[TicketEmail] Ticket #${ticketId} (respuesta): enviados ${sent} de ${addrs.length}.`);
    return { sent };
}

module.exports = {
    sendNewTicketEmail,
    sendTicketReplyEmail,
};
