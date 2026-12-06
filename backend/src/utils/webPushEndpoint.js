/**
 * Validación de endpoints Web Push: solo se aceptan servicios push de navegadores conocidos.
 */
const url = require('url');

const MAX_ENDPOINT_LENGTH = 512;

const ALLOWED_PUSH_HOSTS = new Set([
    'fcm.googleapis.com',
    'updates.push.services.mozilla.com',
    'web.push.apple.com',
]);

// Microsoft Edge entrega endpoints en subdominios regionales de WNS (p. ej. wns2-par02p.notify.windows.com).
const ALLOWED_PUSH_HOST_SUFFIXES = ['.notify.windows.com'];

function isAllowedPushHost(hostname) {
    if (ALLOWED_PUSH_HOSTS.has(hostname)) return true;
    return ALLOWED_PUSH_HOST_SUFFIXES.some(
        (suffix) => hostname.endsWith(suffix) && /^[a-z0-9-]+$/.test(hostname.slice(0, -suffix.length))
    );
}

/**
 * Devuelve el endpoint en forma canónica si apunta a un servicio push permitido, o null.
 * El valor devuelto es el que debe guardarse y pasarse a web-push: web-push resuelve
 * host y puerto con url.parse, así que se exige que ambos parsers coincidan.
 * @param {unknown} raw
 * @returns {string|null}
 */
function normalizePushEndpoint(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > MAX_ENDPOINT_LENGTH) return null;
    // Los navegadores emiten endpoints ASCII imprimible; backslashes, espacios o Unicode solo sirven para confundir parsers.
    if (/[^\x21-\x7e]|\\/.test(trimmed)) return null;

    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch {
        return null;
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port !== '') {
        return null;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!isAllowedPushHost(hostname)) return null;

    const canonical = `https://${hostname}${parsed.pathname}${parsed.search}`;
    if (canonical.length > MAX_ENDPOINT_LENGTH) return null;

    const legacy = url.parse(canonical);
    if (
        legacy.protocol !== 'https:' ||
        legacy.auth ||
        legacy.port ||
        String(legacy.hostname || '').toLowerCase() !== hostname
    ) {
        return null;
    }
    return canonical;
}

module.exports = { normalizePushEndpoint };
