/**
 * Web Push nativas - envía notificaciones al SO via web-push
 */
const webpush = require('web-push');
const pool = require('../config/db');

const VAPID_PUBLIC = 'BFGJT3QJNAj6Zibb8ZNCvXJMo4pqQvz0jqdu2gJvmb_HN2hrwYF0i7RA8rNt7cU30qt3Ij8RIBhlusSIKluF3ig';
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY || '';

let initialized = false;
function ensureVapid() {
    if (initialized) return;
    if (VAPID_PRIVATE) {
        webpush.setVapidDetails('mailto:support@bacarsa.com.ar', VAPID_PUBLIC, VAPID_PRIVATE);
        initialized = true;
    } else {
        console.warn('[WebPush] VAPID_PRIVATE_KEY no definida. Web Push deshabilitado.');
    }
}

/**
 * URL de detalle de ticket según el rol del destinatario.
 * boss/purchasing usan la ruta de cliente (ver frontend App.tsx).
 */
function ticketUrlForRole(role, ticketId) {
    if (!ticketId) return '/';
    const r = String(role || '').toLowerCase();
    if (r === 'admin') return `/admin/tickets/${ticketId}`;
    if (r === 'agent') return `/agent/tickets/${ticketId}`;
    return `/client/tickets/${ticketId}`;
}

/**
 * Envía push nativo a usuarios por sus IDs.
 * Respeta users.push_enabled (0 = no envía).
 * Link por rol cuando data.ticketId está presente.
 * @param {number[]} userIds
 * @param {string} title
 * @param {string} body
 * @param {object} data - { ticketId, url, kind: 'ticket'|'security', etc }
 */
async function sendWebPushToUsers(userIds, title, body, data = {}) {
    // Devuelve { sent, reason } para quien necesite saber si salió (la prueba del asistente).
    if (!userIds || userIds.length === 0) return { sent: 0, reason: 'sin_destinatarios' };
    ensureVapid();
    if (!initialized) {
        console.warn('[WebPush] No enviado: configure VAPID_PRIVATE_KEY en .env');
        return { sent: 0, reason: 'sin_vapid' };
    }

    try {
        const placeholders = userIds.map(() => '?').join(',');
        const [rows] = await pool.execute(
            `SELECT s.endpoint, s.p256dh, s.auth, s.user_id, u.role
             FROM user_web_push_subscriptions s
             INNER JOIN users u ON u.id = s.user_id
             WHERE s.user_id IN (${placeholders})
               AND u.push_enabled != 0`,
            userIds
        );
        if (rows.length === 0) {
            console.warn('[WebPush] No enviado: ningún usuario con push_enabled y suscripción Web Push.');
            return { sent: 0, reason: 'sin_suscripcion' };
        }

        const kind = data.kind || (data.ticketId ? 'ticket' : undefined);
        const ticketId = data.ticketId != null ? String(data.ticketId) : undefined;

        const sendPromises = rows.map(async (row) => {
            const url =
                data.url ||
                (ticketId ? ticketUrlForRole(row.role, ticketId) : '/');
            const payload = JSON.stringify({
                title,
                body,
                icon: '/logo192.png',
                url,
                data: {
                    ...data,
                    ticketId,
                    kind,
                    url,
                },
            });
            const sub = {
                endpoint: row.endpoint,
                keys: { p256dh: row.p256dh, auth: row.auth },
            };
            try {
                await webpush.sendNotification(sub, payload);
                return { ok: true };
            } catch (err) {
                console.warn(`[WebPush] Falló el envío al usuario ${row.user_id} (HTTP ${err.statusCode || '-'}): ${err.body || err.message}`);
                if (err.statusCode === 410 || err.statusCode === 404) {
                    await pool.execute('DELETE FROM user_web_push_subscriptions WHERE endpoint = ?', [row.endpoint]);
                }
                return { ok: false };
            }
        });

        const results = await Promise.all(sendPromises);
        const ok = results.filter((r) => r.ok).length;
        if (ok > 0) console.log(`[WebPush] Enviadas ${ok} notificaciones nativas: "${title}"`);
        return { sent: ok, reason: ok > 0 ? null : 'envio_fallido' };
    } catch (err) {
        console.error('[WebPush] Error:', err.message);
        return { sent: 0, reason: 'error' };
    }
}

module.exports = { sendWebPushToUsers, ticketUrlForRole };
