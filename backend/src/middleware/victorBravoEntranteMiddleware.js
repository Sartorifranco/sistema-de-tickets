const crypto = require('crypto');
const { getApiToken } = require('../services/networkOpsService');
const { checkVictorBravoDirectIp } = require('../services/victorBravoEntranteService');

function safeEqual(provided, expected) {
    const a = Buffer.from(String(provided), 'utf8');
    const b = Buffer.from(String(expected), 'utf8');
    if (a.length !== b.length) {
        crypto.timingSafeEqual(b, b);
        return false;
    }
    return crypto.timingSafeEqual(a, b);
}

/**
 * Solo IP del socket (sin headers de proxy) incluida en VICTOR_BRAVO_ALLOWED_IPS.
 */
function requireVictorBravoDirectIp(req, res, next) {
    const result = checkVictorBravoDirectIp(req);
    req.victorBravoClientIp = result.ip || null;
    if (!result.ok) {
        console.warn(
            `[Victor Bravo entrante] forbidden ip=${result.ip || '-'} reason=${result.reason}`
        );
        return res.status(403).json({ ok: false, error: 'forbidden' });
    }
    return next();
}

/**
 * Header x-api-token vs getApiToken() en tiempo constante. Nunca loguea el token.
 */
function requireVictorBravoApiToken(req, res, next) {
    const expected = getApiToken();
    if (!expected) {
        console.warn('[Victor Bravo entrante] token no configurado (503)');
        return res.status(503).json({ ok: false, error: 'service_unavailable' });
    }

    const provided = String(req.get('x-api-token') || '').trim();
    if (!provided || !safeEqual(provided, expected)) {
        console.warn(
            `[Victor Bravo entrante] unauthorized ip=${req.victorBravoClientIp || '-'}`
        );
        return res.status(401).json({ ok: false, error: 'unauthorized' });
    }

    return next();
}

module.exports = {
    requireVictorBravoDirectIp,
    requireVictorBravoApiToken,
    safeEqual,
};
