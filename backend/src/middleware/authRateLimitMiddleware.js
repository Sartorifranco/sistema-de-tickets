const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_ACCOUNT_MAX_FAILURES = 5;
const LOGIN_IP_MAX_FAILURES = 20;
const REGISTER_WINDOW_MS = 60 * 60 * 1000;
const REGISTER_IP_MAX_REQUESTS = 10;
const PASSWORD_CHANGE_WINDOW_MS = 15 * 60 * 1000;
const PASSWORD_CHANGE_MAX_FAILURES = 5;
const SWEEP_THRESHOLD = 5000;

function clientIp(req) {
    return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
}

/**
 * Contador de intentos en memoria por clave (IP, usuario, email).
 * Al llegar al tope, la clave queda bloqueada una ventana completa desde el último intento contado.
 */
function createAttemptLimiter({ windowMs }) {
    const buckets = new Map();

    function current(key, now) {
        const bucket = buckets.get(key);
        if (bucket && now >= bucket.resetAt) {
            buckets.delete(key);
            return null;
        }
        return bucket || null;
    }

    function sweep(now) {
        if (buckets.size <= SWEEP_THRESHOLD) return;
        for (const [key, bucket] of buckets) {
            if (now >= bucket.resetAt) buckets.delete(key);
        }
    }

    // Verifica y cuenta todas las claves en el mismo paso síncrono: el intento se cobra antes
    // de comparar la contraseña, así varias solicitudes concurrentes no pasan todas el control.
    function consume(entries) {
        const now = Date.now();
        let blocked = false;
        let retryAfterMs = 0;
        for (const { key, max } of entries) {
            const bucket = current(key, now);
            if (bucket && bucket.count >= max) {
                blocked = true;
                retryAfterMs = Math.max(retryAfterMs, bucket.resetAt - now);
            }
        }
        if (blocked) return { allowed: false, retryAfterMs };

        sweep(now);
        for (const { key, max } of entries) {
            let bucket = current(key, now);
            if (!bucket) {
                bucket = { count: 0, resetAt: now + windowMs };
                buckets.set(key, bucket);
            }
            bucket.count += 1;
            if (bucket.count >= max) bucket.resetAt = now + windowMs;
        }
        return { allowed: true, retryAfterMs: 0 };
    }

    function refund(key) {
        const bucket = buckets.get(key);
        if (bucket && bucket.count > 0) bucket.count -= 1;
    }

    function reset(key) {
        buckets.delete(key);
    }

    return { consume, refund, reset };
}

function sendTooManyAttempts(res, retryAfterMs) {
    const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
    const minutes = Math.ceil(seconds / 60);
    res.set('Retry-After', String(seconds));
    return res.status(429).json({
        success: false,
        code: 'TOO_MANY_ATTEMPTS',
        message: `Demasiados intentos. Probá de nuevo en ${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}.`,
    });
}

const loginAttempts = createAttemptLimiter({ windowMs: LOGIN_WINDOW_MS });
const registerAttempts = createAttemptLimiter({ windowMs: REGISTER_WINDOW_MS });
const passwordChangeAttempts = createAttemptLimiter({ windowMs: PASSWORD_CHANGE_WINDOW_MS });

function registerRateLimit(req, res, next) {
    const attempt = registerAttempts.consume([
        { key: `ip:${clientIp(req)}`, max: REGISTER_IP_MAX_REQUESTS },
    ]);
    if (!attempt.allowed) return sendTooManyAttempts(res, attempt.retryAfterMs);
    return next();
}

module.exports = {
    createAttemptLimiter,
    clientIp,
    sendTooManyAttempts,
    loginAttempts,
    passwordChangeAttempts,
    registerRateLimit,
    LOGIN_ACCOUNT_MAX_FAILURES,
    LOGIN_IP_MAX_FAILURES,
    REGISTER_IP_MAX_REQUESTS,
    PASSWORD_CHANGE_MAX_FAILURES,
};
