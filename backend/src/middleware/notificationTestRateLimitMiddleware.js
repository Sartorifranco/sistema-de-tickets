const WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS = 3;

/**
 * Tope por usuario y canal para los envíos de prueba (email / WhatsApp).
 * Debe montarse después de authenticateToken: usa req.user.id, que sale de la BD.
 */
function createNotificationTestRateLimit(channel, options = {}) {
    const windowMs = options.windowMs || WINDOW_MS;
    const max = options.max || MAX_REQUESTS;
    const buckets = new Map();

    return function notificationTestRateLimit(req, res, next) {
        const userId = req.user && req.user.id;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'No autorizado.' });
        }
        const now = Date.now();
        let bucket = buckets.get(userId);
        if (!bucket || now - bucket.start >= windowMs) {
            bucket = { start: now, count: 0 };
            buckets.set(userId, bucket);
        }
        bucket.count += 1;

        if (buckets.size > 1000) {
            for (const [key, value] of buckets) {
                if (now - value.start >= windowMs) buckets.delete(key);
            }
        }

        if (bucket.count > max) {
            const retryAfter = Math.ceil((bucket.start + windowMs - now) / 1000);
            res.set('Retry-After', String(Math.max(retryAfter, 1)));
            return res.status(429).json({
                success: false,
                message: `Demasiados envíos de prueba por ${channel}. Probá de nuevo más tarde.`,
            });
        }
        return next();
    };
}

module.exports = {
    createNotificationTestRateLimit,
    NOTIFICATION_TEST_RATE_LIMIT_MAX: MAX_REQUESTS,
    NOTIFICATION_TEST_RATE_LIMIT_WINDOW_MS: WINDOW_MS,
};
