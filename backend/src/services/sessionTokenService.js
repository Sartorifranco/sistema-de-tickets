const crypto = require('crypto');
const jwt = require('jsonwebtoken');

const ACCESS_TOKEN_TTL = '7d';
const REFRESH_TOKEN_TTL = '30d';

/**
 * Huella de la contraseña vigente del usuario. Cada token de sesión lleva la
 * huella del hash con el que se emitió; cuando el hash cambia (cambio, reset,
 * invitación, reactivación o script), los tokens anteriores dejan de validar.
 * Se deriva con HMAC para no exponer el hash bcrypt dentro del JWT.
 */
function passwordFingerprint(passwordHash) {
    if (!passwordHash || !process.env.JWT_SECRET) return null;
    return crypto
        .createHmac('sha256', process.env.JWT_SECRET)
        .update(`session-password:${passwordHash}`)
        .digest('base64url');
}

/** true solo si el token fue emitido para el hash de contraseña actual. */
function tokenMatchesPassword(decoded, passwordHash) {
    const expected = passwordFingerprint(passwordHash);
    const actual = decoded && typeof decoded.pwv === 'string' ? decoded.pwv : null;
    if (!expected || !actual) return false;
    const a = Buffer.from(actual);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requirePasswordHash(user) {
    if (!user || !user.password) {
        throw new Error('No se puede emitir un token de sesión sin el hash de contraseña del usuario.');
    }
    return user.password;
}

function signAccessToken(user) {
    return jwt.sign(
        {
            id: user.id,
            role: user.role,
            company_id: user.company_id,
            department_id: user.department_id,
            pwv: passwordFingerprint(requirePasswordHash(user)),
        },
        process.env.JWT_SECRET,
        { expiresIn: ACCESS_TOKEN_TTL }
    );
}

function signRefreshToken(user) {
    return jwt.sign(
        { id: user.id, type: 'refresh', pwv: passwordFingerprint(requirePasswordHash(user)) },
        process.env.JWT_SECRET,
        { expiresIn: REFRESH_TOKEN_TTL }
    );
}

function issueSessionTokens(user) {
    return { token: signAccessToken(user), refreshToken: signRefreshToken(user) };
}

/**
 * Corta los sockets en vivo del usuario que se autenticaron con una contraseña
 * anterior. Llamar después de persistir el nuevo hash.
 */
async function disconnectStaleUserSockets(io, userId, currentPasswordHash) {
    if (!io || typeof io.fetchSockets !== 'function') return;
    const expected = passwordFingerprint(currentPasswordHash);
    try {
        const sockets = await io.fetchSockets();
        for (const socket of sockets) {
            const data = socket.data || {};
            if (Number(data.userId) === Number(userId) && data.pwv !== expected) {
                socket.disconnect(true);
            }
        }
    } catch (err) {
        console.error('[SessionTokens] No se pudieron cerrar los sockets del usuario:', err.message);
    }
}

module.exports = {
    passwordFingerprint,
    tokenMatchesPassword,
    signAccessToken,
    signRefreshToken,
    issueSessionTokens,
    disconnectStaleUserSockets,
};
