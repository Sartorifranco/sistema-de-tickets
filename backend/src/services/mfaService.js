/**
 * Doble factor TOTP (Operaciones de Red) — capa con base de datos.
 * Las funciones puras viven en mfaCore.js (tests sin BD).
 */

const pool = require('../config/db');
const core = require('./mfaCore');

const {
    userRequiresMfa,
    parseRecoveryCodesJson,
    isMfaEnabledRow,
} = core;

async function getUserMfaRow(userId) {
    const [rows] = await pool.execute('SELECT * FROM user_mfa WHERE user_id = ?', [userId]);
    return rows[0] || null;
}

async function isUserMfaEnabled(userId) {
    const row = await getUserMfaRow(userId);
    return isMfaEnabledRow(row);
}

async function getMfaStatusForUser(user) {
    const required = userRequiresMfa(user);
    const row = user?.id ? await getUserMfaRow(user.id) : null;
    const enabled = isMfaEnabledRow(row);
    const recoveryCodesLeft = enabled ? parseRecoveryCodesJson(row.recovery_codes).length : 0;
    return {
        required,
        enabled,
        sessionVerified: user?.mfa_verified === true,
        recoveryCodesLeft,
    };
}

async function upsertPendingSetup(userId, secretEnc) {
    const existing = await getUserMfaRow(userId);
    if (existing && isMfaEnabledRow(existing)) {
        const err = new Error('El doble factor ya está activado.');
        err.statusCode = 409;
        err.code = 'MFA_ALREADY_ENABLED';
        throw err;
    }
    if (existing) {
        await pool.execute(
            `UPDATE user_mfa
             SET secret_enc = ?, enabled_at = NULL, recovery_codes = NULL, last_step = NULL,
                 failed_attempts = 0, locked_until = NULL
             WHERE user_id = ?`,
            [secretEnc, userId]
        );
    } else {
        await pool.execute(
            `INSERT INTO user_mfa (user_id, secret_enc, enabled_at, recovery_codes, last_step, failed_attempts, locked_until)
             VALUES (?, ?, NULL, NULL, NULL, 0, NULL)`,
            [userId, secretEnc]
        );
    }
}

async function enablePendingMfa(userId, recoveryCodeHashes) {
    await pool.execute(
        `UPDATE user_mfa
         SET enabled_at = NOW(), recovery_codes = ?, last_step = NULL, failed_attempts = 0, locked_until = NULL
         WHERE user_id = ? AND enabled_at IS NULL`,
        [JSON.stringify(recoveryCodeHashes), userId]
    );
}

async function updateMfaAfterSuccess(userId, { lastStep = null, recoveryCodes = null } = {}) {
    const sets = ['failed_attempts = 0', 'locked_until = NULL'];
    const params = [];
    if (lastStep != null) {
        sets.push('last_step = ?');
        params.push(lastStep);
    }
    if (recoveryCodes != null) {
        sets.push('recovery_codes = ?');
        params.push(JSON.stringify(recoveryCodes));
    }
    params.push(userId);
    await pool.execute(`UPDATE user_mfa SET ${sets.join(', ')} WHERE user_id = ?`, params);
}

async function updateMfaAfterFailure(userId, { failedAttempts, lockedUntil }) {
    await pool.execute(
        `UPDATE user_mfa SET failed_attempts = ?, locked_until = ? WHERE user_id = ?`,
        [failedAttempts, lockedUntil, userId]
    );
}

async function deleteUserMfa(userId) {
    await pool.execute('DELETE FROM user_mfa WHERE user_id = ?', [userId]);
}

module.exports = {
    ...core,
    getUserMfaRow,
    isUserMfaEnabled,
    getMfaStatusForUser,
    upsertPendingSetup,
    enablePendingMfa,
    updateMfaAfterSuccess,
    updateMfaAfterFailure,
    deleteUserMfa,
};
