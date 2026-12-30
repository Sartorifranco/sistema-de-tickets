/**
 * Emisión de access/refresh JWT con flag `mfa`.
 */

const jwt = require('jsonwebtoken');

function resolveMfaFlag(value) {
    return value === true;
}

function buildAccessTokenPayload(user, mfaVerified = false) {
    return {
        id: user.id,
        role: user.role,
        company_id: user.company_id,
        department_id: user.department_id,
        mfa: resolveMfaFlag(mfaVerified),
    };
}

function buildRefreshTokenPayload(user, mfaVerified = false) {
    return {
        id: user.id,
        type: 'refresh',
        mfa: resolveMfaFlag(mfaVerified),
    };
}

/**
 * Copia el flag mfa del refresh decodificado al nuevo access token.
 */
function mfaFromRefreshDecoded(decoded) {
    return resolveMfaFlag(decoded && decoded.mfa);
}

function signAccessToken(user, mfaVerified = false) {
    return jwt.sign(buildAccessTokenPayload(user, mfaVerified), process.env.JWT_SECRET, {
        expiresIn: '7d',
    });
}

function signRefreshToken(user, mfaVerified = false) {
    return jwt.sign(buildRefreshTokenPayload(user, mfaVerified), process.env.JWT_SECRET, {
        expiresIn: '30d',
    });
}

function signMfaPendingToken(userId) {
    return jwt.sign({ id: userId, type: 'mfa_pending' }, process.env.JWT_SECRET, {
        expiresIn: '5m',
    });
}

function verifyMfaPendingToken(mfaToken) {
    let decoded;
    try {
        decoded = jwt.verify(mfaToken, process.env.JWT_SECRET);
    } catch (err) {
        const isExpired = err.name === 'TokenExpiredError';
        const error = new Error(
            isExpired
                ? 'El código de verificación expiró. Volvé a iniciar sesión.'
                : 'Token de verificación inválido.'
        );
        error.statusCode = 401;
        error.code = isExpired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID';
        throw error;
    }
    if (decoded.type !== 'mfa_pending' || !decoded.id) {
        const error = new Error('Token de verificación inválido.');
        error.statusCode = 401;
        error.code = 'TOKEN_INVALID';
        throw error;
    }
    return decoded;
}

module.exports = {
    resolveMfaFlag,
    buildAccessTokenPayload,
    buildRefreshTokenPayload,
    mfaFromRefreshDecoded,
    signAccessToken,
    signRefreshToken,
    signMfaPendingToken,
    verifyMfaPendingToken,
};
