/**
 * URLs públicas que el backend publica (CORS, enlaces en correos, redirecciones).
 * Cuando se exige HTTPS (ver middleware/httpsOnlyMiddleware.js), un valor http://
 * en el .env se sube a https:// para no mandar a nadie a un login en claro.
 */
const { isHttpsRequired } = require('../middleware/httpsOnlyMiddleware');

const PUBLIC_FRONTEND_URL = 'https://bacarsa.dyndns.org:8001';
const PUBLIC_HOSTNAME = 'bacarsa.dyndns.org';

function toPublicUrl(value) {
    const url = String(value || '').trim().replace(/\/+$/, '');
    if (!url) return '';
    if (isHttpsRequired() && /^http:\/\//i.test(url)) return `https://${url.slice(7)}`;
    return url;
}

/** `devFallback` solo se usa fuera de producción; en producción el valor por defecto es el origen público HTTPS. */
function frontendUrl(devFallback = PUBLIC_FRONTEND_URL) {
    const fallback = isHttpsRequired() ? PUBLIC_FRONTEND_URL : devFallback;
    return toPublicUrl(process.env.FRONTEND_URL || fallback);
}

/** Base para enlaces a /api (Magic Links). En producción, el proxy HTTPS del frontend ya enruta /api. */
function apiUrl() {
    if (process.env.API_URL) return toPublicUrl(process.env.API_URL);
    if (isHttpsRequired()) return frontendUrl();
    return `http://localhost:${process.env.PORT || 5040}`;
}

function isPublicHttpsOrigin(origin) {
    try {
        const url = new URL(origin);
        return url.protocol === 'https:' && url.hostname === PUBLIC_HOSTNAME;
    } catch {
        return false;
    }
}

module.exports = {
    PUBLIC_FRONTEND_URL,
    frontendUrl,
    apiUrl,
    isPublicHttpsOrigin,
};
