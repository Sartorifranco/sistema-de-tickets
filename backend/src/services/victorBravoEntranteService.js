/**
 * Lógica pura del camino entrante Victor Bravo (n8n → tickets).
 * Sin I/O: exportada para tests sin base de datos.
 */

const DEFAULT_ALLOWED_IPS = '192.168.0.8';
const PROXY_HEADER_NAMES = ['x-forwarded-for', 'x-real-ip', 'forwarded', 'via'];

const ACCEPTED_STATUS_ALIASES = {
    resolved: 'resolved',
    'in-progress': 'in-progress',
    in_progress: 'in-progress',
    'in progress': 'in-progress',
};

/**
 * Normaliza el estado pedido por n8n al formato interno.
 * @returns {string|null}
 */
function normalizeRequestedStatus(raw) {
    if (raw == null) return null;
    const key = String(raw).trim().toLowerCase();
    if (!key) return null;
    return ACCEPTED_STATUS_ALIASES[key] || null;
}

/**
 * Decide si se puede cambiar de estado y si hay cambio real.
 * @returns {{ change: boolean, status: string } | { allowed: false, error: 'transition_not_allowed' }}
 */
function decideTransition(currentStatus, requestedStatus) {
    const current = String(currentStatus || '').trim().toLowerCase();
    const requested = String(requestedStatus || '').trim().toLowerCase();

    if (current === 'resolved' || current === 'closed') {
        return { change: false, status: current };
    }
    if (current === requested) {
        return { change: false, status: current };
    }
    if ((current === 'open' || current === 'reopened') && (requested === 'in-progress' || requested === 'resolved')) {
        return { change: true, status: requested };
    }
    if (current === 'in-progress' && requested === 'resolved') {
        return { change: true, status: requested };
    }
    return { allowed: false, error: 'transition_not_allowed' };
}

/**
 * Valida el cuerpo de POST .../estado.
 * @returns {{ ok: true, status: string, source: string|null, changedBy: string, note: string|null } | { ok: false, message: string }}
 */
function validateEstadoBody(body) {
    const raw = body && typeof body === 'object' ? body : {};
    const status = normalizeRequestedStatus(raw.status);
    if (!status) {
        return {
            ok: false,
            message:
                "status debe ser 'resolved', 'in_progress', 'in-progress' o 'in progress'.",
        };
    }

    if (raw.changedBy == null || String(raw.changedBy).trim() === '') {
        return { ok: false, message: 'changedBy es obligatorio.' };
    }
    const changedBy = String(raw.changedBy).trim();
    if (changedBy.length > 100) {
        return { ok: false, message: 'changedBy no puede superar 100 caracteres.' };
    }

    let note = null;
    if (raw.note != null && String(raw.note).trim() !== '') {
        note = String(raw.note);
        if (note.length > 2000) {
            return { ok: false, message: 'note no puede superar 2000 caracteres.' };
        }
    }

    let source = null;
    if (raw.source != null && String(raw.source).trim() !== '') {
        source = String(raw.source).trim();
    }

    return { ok: true, status, source, changedBy, note };
}

function normalizeSocketIp(raw) {
    if (!raw) return '';
    let ip = String(raw).trim();
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    return ip;
}

function getAllowedIps() {
    const raw = process.env.VICTOR_BRAVO_ALLOWED_IPS;
    const list = (raw == null || !String(raw).trim() ? DEFAULT_ALLOWED_IPS : String(raw))
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    return new Set(list);
}

function hasProxyHeaders(headers) {
    const h = headers || {};
    return PROXY_HEADER_NAMES.some((name) => {
        const v = h[name];
        if (v == null) return false;
        if (Array.isArray(v)) return v.some((x) => String(x).trim() !== '');
        return String(v).trim() !== '';
    });
}

/**
 * Chequeo de IP directa (sin proxy) para Victor Bravo entrante.
 * @returns {{ ok: true, ip: string } | { ok: false, ip: string, reason: 'proxy_header'|'ip_not_allowed' }}
 */
function checkVictorBravoDirectIp(req) {
    const headers = (req && req.headers) || {};
    const ip = normalizeSocketIp(
        (req && req.socket && req.socket.remoteAddress) ||
            (req && req.connection && req.connection.remoteAddress) ||
            ''
    );

    if (hasProxyHeaders(headers)) {
        return { ok: false, ip, reason: 'proxy_header' };
    }

    const allowed = getAllowedIps();
    if (!ip || !allowed.has(ip)) {
        return { ok: false, ip, reason: 'ip_not_allowed' };
    }

    return { ok: true, ip };
}

function buildInternalCommentText(note, status, changedBy) {
    if (note != null && String(note).trim() !== '') {
        return `${String(note)}\n\n(Panel de seguridad, por ${changedBy}. Estado: ${status}.)`;
    }
    return `Estado cambiado a ${status} desde el panel de seguridad por ${changedBy}.`;
}

module.exports = {
    normalizeRequestedStatus,
    decideTransition,
    validateEstadoBody,
    normalizeSocketIp,
    getAllowedIps,
    hasProxyHeaders,
    checkVictorBravoDirectIp,
    buildInternalCommentText,
    PROXY_HEADER_NAMES,
    DEFAULT_ALLOWED_IPS,
};
