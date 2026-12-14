/**
 * Lógica pura de restablecimiento de contraseña (sin MySQL).
 */
const crypto = require('crypto');

const RESET_TOKEN_BYTES = 32;
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutos
const MIN_PASSWORD_LENGTH = 8;
const PASSWORD_CHANGE_IAT_MARGIN_SEC = 2;

const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hora
const RATE_LIMIT_MAX_PER_EMAIL = 3;
const RATE_LIMIT_MAX_PER_IP = 10;

function hashResetToken(token) {
    return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function generateResetToken() {
    const token = crypto.randomBytes(RESET_TOKEN_BYTES).toString('hex');
    return { token, tokenHash: hashResetToken(token) };
}

function isPasswordStrongEnough(password) {
    return typeof password === 'string' && password.length >= MIN_PASSWORD_LENGTH;
}

function getResetTokenExpiresAt(fromMs = Date.now()) {
    return new Date(fromMs + RESET_TOKEN_TTL_MS);
}

function isResetTokenExpired(expiresAt, nowMs = Date.now()) {
    if (!expiresAt) return true;
    const expMs = expiresAt instanceof Date ? expiresAt.getTime() : new Date(expiresAt).getTime();
    if (Number.isNaN(expMs)) return true;
    return expMs <= nowMs;
}

/**
 * True si el JWT (iat en segundos) es anterior a password_changed_at
 * (margen de 2 s para sesgo de reloj).
 */
function isTokenIssuedBeforePasswordChange(iatSec, passwordChangedAt, marginSec = PASSWORD_CHANGE_IAT_MARGIN_SEC) {
    if (passwordChangedAt == null || passwordChangedAt === '') return false;
    const changedMs =
        passwordChangedAt instanceof Date
            ? passwordChangedAt.getTime()
            : new Date(passwordChangedAt).getTime();
    if (Number.isNaN(changedMs)) return false;
    const iat = Number(iatSec);
    if (!Number.isFinite(iat)) return false;
    const iatMs = iat * 1000;
    const marginMs = Math.max(0, Number(marginSec) || 0) * 1000;
    return iatMs < changedMs - marginMs;
}

/**
 * Rate limiter en memoria: max por email y por IP en una ventana.
 * checkAndConsume(email, ip) → { allowed: boolean, reason?: 'email'|'ip' }
 */
function createPasswordResetRateLimiter(options = {}) {
    const windowMs = options.windowMs ?? RATE_LIMIT_WINDOW_MS;
    const maxPerEmail = options.maxPerEmail ?? RATE_LIMIT_MAX_PER_EMAIL;
    const maxPerIp = options.maxPerIp ?? RATE_LIMIT_MAX_PER_IP;
    const byEmail = new Map();
    const byIp = new Map();

    function prune(map, now) {
        for (const [key, timestamps] of map) {
            const kept = timestamps.filter((t) => now - t < windowMs);
            if (kept.length === 0) map.delete(key);
            else map.set(key, kept);
        }
    }

    function checkAndConsume(email, ip) {
        const now = Date.now();
        const emailKey = String(email || '').trim().toLowerCase() || '__empty__';
        const ipKey = String(ip || '').trim() || '__unknown__';

        if (byEmail.size + byIp.size > 10000) {
            prune(byEmail, now);
            prune(byIp, now);
        }

        const emailHits = (byEmail.get(emailKey) || []).filter((t) => now - t < windowMs);
        const ipHits = (byIp.get(ipKey) || []).filter((t) => now - t < windowMs);

        if (emailHits.length >= maxPerEmail) {
            return { allowed: false, reason: 'email' };
        }
        if (ipHits.length >= maxPerIp) {
            return { allowed: false, reason: 'ip' };
        }

        emailHits.push(now);
        ipHits.push(now);
        byEmail.set(emailKey, emailHits);
        byIp.set(ipKey, ipHits);
        return { allowed: true };
    }

    function reset() {
        byEmail.clear();
        byIp.clear();
    }

    return {
        checkAndConsume,
        reset,
        windowMs,
        maxPerEmail,
        maxPerIp,
    };
}

const defaultPasswordResetRateLimiter = createPasswordResetRateLimiter();

module.exports = {
    RESET_TOKEN_BYTES,
    RESET_TOKEN_TTL_MS,
    MIN_PASSWORD_LENGTH,
    PASSWORD_CHANGE_IAT_MARGIN_SEC,
    RATE_LIMIT_WINDOW_MS,
    RATE_LIMIT_MAX_PER_EMAIL,
    RATE_LIMIT_MAX_PER_IP,
    hashResetToken,
    generateResetToken,
    isPasswordStrongEnough,
    getResetTokenExpiresAt,
    isResetTokenExpired,
    isTokenIssuedBeforePasswordChange,
    createPasswordResetRateLimiter,
    defaultPasswordResetRateLimiter,
};
