/**
 * Corta el tráfico en texto plano cuando el backend corre en producción.
 *
 * Una conexión cuenta como HTTPS si el socket es TLS, o si llega desde un proxy
 * de confianza (loopback o TRUSTED_PROXY_IPS) que informa X-Forwarded-Proto: https.
 * El encabezado de cualquier otro origen se ignora: lo puede escribir el cliente.
 *
 * REQUIRE_HTTPS=true|false fuerza el comportamiento; por defecto se exige en
 * NODE_ENV=production.
 */
const HTTPS_REQUIRED_MESSAGE = 'Se requiere HTTPS. Ingresá al sistema con https://.';

function parseFlag(value) {
    const normalized = String(value ?? '').trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
    if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
    return null;
}

function isHttpsRequired(env = process.env) {
    const explicit = parseFlag(env.REQUIRE_HTTPS);
    if (explicit !== null) return explicit;
    return String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function normalizeAddress(address) {
    const value = String(address || '').trim().toLowerCase();
    return value.startsWith('::ffff:') ? value.slice(7) : value;
}

function isLoopback(address) {
    return address === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(address);
}

function trustedProxyList(env = process.env) {
    return String(env.TRUSTED_PROXY_IPS || '')
        .split(',')
        .map(normalizeAddress)
        .filter(Boolean);
}

function isTrustedProxy(remoteAddress, trustedList) {
    const address = normalizeAddress(remoteAddress);
    if (!address) return false;
    return isLoopback(address) || trustedList.includes(address);
}

function isSecureRequest(req, trustedList = trustedProxyList()) {
    const socket = req.socket || req.connection;
    if (socket && socket.encrypted) return true;
    if (!socket || !isTrustedProxy(socket.remoteAddress, trustedList)) return false;
    const header = req.headers['x-forwarded-proto'];
    const first = String(Array.isArray(header) ? header[0] : header || '').split(',')[0];
    return first.trim().toLowerCase() === 'https';
}

const SAFE_HOST = /^[a-z0-9.-]+(:\d{1,5})?$|^\[[0-9a-f:.]+\](:\d{1,5})?$/i;

function httpsRedirectTarget(req) {
    const host = String(req.headers.host || '').trim();
    if (!SAFE_HOST.test(host)) return null;
    const url = String(req.originalUrl || req.url || '/');
    return `https://${host}${url.startsWith('/') ? url : '/'}`;
}

function isApiPath(url) {
    return /^\/(api|socket\.io|uploads)(\/|\?|$)/.test(String(url || ''));
}

/**
 * Express: las páginas GET/HEAD se redirigen a https; todo lo demás (API,
 * formularios, uploads) se rechaza sin procesar, para no completar un login,
 * emitir tokens ni aceptar un bearer recibido en claro.
 */
function createHttpsOnlyMiddleware(options = {}) {
    const required = options.required ?? isHttpsRequired();
    const trustedList = options.trustedProxies ?? trustedProxyList();

    return function httpsOnly(req, res, next) {
        if (!required || isSecureRequest(req, trustedList)) return next();

        res.set('Cache-Control', 'no-store');
        const isPageRead = (req.method === 'GET' || req.method === 'HEAD') && !isApiPath(req.originalUrl);
        const target = isPageRead ? httpsRedirectTarget(req) : null;
        if (target) return res.redirect(301, target);

        return res.status(403).json({ success: false, message: HTTPS_REQUIRED_MESSAGE });
    };
}

/**
 * engine.io (Socket.IO): se aplica a cada request (handshake, polling con sid
 * y upgrade a WebSocket), no solo al handshake.
 */
function createEngineHttpsOnlyMiddleware(options = {}) {
    const required = options.required ?? isHttpsRequired();
    const trustedList = options.trustedProxies ?? trustedProxyList();

    return function engineHttpsOnly(req, res, next) {
        if (!required || isSecureRequest(req, trustedList)) return next();
        res.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ code: 4, message: HTTPS_REQUIRED_MESSAGE }));
    };
}

module.exports = {
    HTTPS_REQUIRED_MESSAGE,
    isHttpsRequired,
    isSecureRequest,
    createHttpsOnlyMiddleware,
    createEngineHttpsOnlyMiddleware,
};
