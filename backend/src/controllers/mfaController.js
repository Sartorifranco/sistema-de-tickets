const bcrypt = require('bcryptjs');
const asyncHandler = require('express-async-handler');
const QRCode = require('qrcode');
const pool = require('../config/db');
const { logActivity } = require('../services/activityLogService');
const { buildAuthUserPayload } = require('../services/userPermissionsService');
const {
    isMfaEncryptionConfigured,
    mfaNotConfiguredError,
    encryptSecret,
    decryptSecret,
    generateTotpSecret,
    buildOtpauthUrl,
    verifyTotpCode,
    generateRecoveryCodes,
    hashRecoveryCodes,
    findAndConsumeRecoveryCode,
    isValidRecoveryCodeFormat,
    isMfaLocked,
    applyFailedAttempt,
    getUserMfaRow,
    isMfaEnabledRow,
    getMfaStatusForUser,
    parseRecoveryCodesJson,
    upsertPendingSetup,
    enablePendingMfa,
    updateMfaAfterSuccess,
    updateMfaAfterFailure,
    deleteUserMfa,
    MFA_ISSUER,
} = require('../services/mfaService');
const {
    signAccessToken,
    signRefreshToken,
    verifyMfaPendingToken,
} = require('../utils/authTokens');

function ensureMfaConfigured() {
    if (!isMfaEncryptionConfigured()) {
        throw mfaNotConfiguredError();
    }
}

function sendMfaError(res, err) {
    const status = err.statusCode || 500;
    return res.status(status).json({
        success: false,
        message: err.message || 'Error de doble factor.',
        code: err.code || 'MFA_ERROR',
    });
}

async function buildLoginSuccessResponse(userRow, mfaVerified) {
    const [companyRow] = userRow.company_id
        ? await pool.execute('SELECT name FROM companies WHERE id = ?', [userRow.company_id])
        : [[{ name: null }]];
    const company_name = companyRow[0]?.name || userRow.company_name || null;
    const userPayload = await buildAuthUserPayload({ ...userRow, company_name });
    return {
        success: true,
        message: 'Inicio de sesión exitoso',
        token: signAccessToken(userRow, mfaVerified),
        refreshToken: signRefreshToken(userRow, mfaVerified),
        user: userPayload,
    };
}

async function registerFailedMfaAttempt(row, user, reason) {
    const result = applyFailedAttempt(row.failed_attempts, row.locked_until);
    await updateMfaAfterFailure(user.id, {
        failedAttempts: result.failedAttempts,
        lockedUntil: result.lockedUntil,
    });

    if (result.justLocked) {
        await logActivity(
            user.id,
            user.username,
            user.role,
            'mfa_locked',
            'Doble factor bloqueado por intentos fallidos',
            'user',
            user.id,
            null,
            { minutes: 15 }
        );
    } else if (!result.alreadyLocked) {
        await logActivity(
            user.id,
            user.username,
            user.role,
            'mfa_verify_failed',
            'Verificación de doble factor fallida',
            'user',
            user.id,
            null,
            { reason }
        );
    }

    if (result.alreadyLocked || result.justLocked) {
        const err = new Error('Doble factor bloqueado temporalmente. Probá de nuevo más tarde.');
        err.statusCode = 429;
        err.code = 'MFA_LOCKED';
        throw err;
    }

    const err = new Error('Código de verificación incorrecto.');
    err.statusCode = 401;
    err.code = 'MFA_INVALID_CODE';
    throw err;
}

/**
 * POST /api/auth/mfa/verify — sin sesión; cierra el login pendiente.
 */
const verifyMfaLogin = asyncHandler(async (req, res) => {
    try {
        ensureMfaConfigured();
        const { mfaToken, code } = req.body || {};
        if (!mfaToken || !code) {
            return res.status(400).json({
                success: false,
                message: 'Se requieren mfaToken y code.',
                code: 'VALIDATION_ERROR',
            });
        }

        const pending = verifyMfaPendingToken(mfaToken);
        const [users] = await pool.execute('SELECT * FROM users WHERE id = ?', [pending.id]);
        const user = users[0];
        if (!user || !user.is_active) {
            return res.status(401).json({
                success: false,
                message: 'Token de verificación inválido.',
                code: 'TOKEN_INVALID',
            });
        }

        const row = await getUserMfaRow(user.id);
        if (!isMfaEnabledRow(row)) {
            return res.status(401).json({
                success: false,
                message: 'Código de verificación incorrecto.',
                code: 'MFA_INVALID_CODE',
            });
        }

        if (isMfaLocked(row.locked_until)) {
            await logActivity(
                user.id,
                user.username,
                user.role,
                'mfa_verify_failed',
                'Intento de verificación con doble factor bloqueado',
                'user',
                user.id,
                null,
                { reason: 'locked' }
            );
            return res.status(429).json({
                success: false,
                message: 'Doble factor bloqueado temporalmente. Probá de nuevo más tarde.',
                code: 'MFA_LOCKED',
            });
        }

        const codeStr = String(code).trim();
        let recoveryCodesLeft = null;
        let usedRecovery = false;

        if (isValidRecoveryCodeFormat(codeStr)) {
            const hashes = parseRecoveryCodesJson(row.recovery_codes);
            const consumed = findAndConsumeRecoveryCode(codeStr, hashes);
            if (!consumed.ok) {
                await registerFailedMfaAttempt(row, user, 'recovery');
            }
            await updateMfaAfterSuccess(user.id, { recoveryCodes: consumed.remaining });
            recoveryCodesLeft = consumed.remaining.length;
            usedRecovery = true;
        } else {
            const secret = decryptSecret(row.secret_enc);
            const result = verifyTotpCode(secret, codeStr, { lastStep: row.last_step });
            if (!result.valid) {
                await registerFailedMfaAttempt(row, user, result.reason || 'totp');
            }
            await updateMfaAfterSuccess(user.id, { lastStep: result.step });
        }

        await logActivity(
            user.id,
            user.username,
            user.role,
            'mfa_verified',
            usedRecovery
                ? 'Inicio de sesión con código de respaldo'
                : 'Inicio de sesión con doble factor',
            'user',
            user.id,
            null,
            usedRecovery ? { recovery: true } : null
        );

        const payload = await buildLoginSuccessResponse(user, true);
        if (usedRecovery) {
            payload.recoveryCodesLeft = recoveryCodesLeft;
        }
        return res.status(200).json(payload);
    } catch (err) {
        if (err.code === 'MFA_NOT_CONFIGURED' || err.code === 'MFA_LOCKED' || err.code === 'MFA_INVALID_CODE') {
            return sendMfaError(res, err);
        }
        if (err.statusCode === 401) {
            return sendMfaError(res, err);
        }
        throw err;
    }
});

/**
 * GET /api/auth/mfa/status
 */
const getMfaStatus = asyncHandler(async (req, res) => {
    const status = await getMfaStatusForUser(req.user);
    return res.status(200).json({
        success: true,
        required: status.required,
        enabled: status.enabled,
        sessionVerified: status.sessionVerified,
        recoveryCodesLeft: status.recoveryCodesLeft,
    });
});

/**
 * POST /api/auth/mfa/setup — { password }
 */
const setupMfa = asyncHandler(async (req, res) => {
    try {
        ensureMfaConfigured();
        const { password } = req.body || {};
        if (!password) {
            return res.status(400).json({
                success: false,
                message: 'Se requiere la contraseña actual.',
                code: 'VALIDATION_ERROR',
            });
        }

        const [users] = await pool.execute('SELECT * FROM users WHERE id = ?', [req.user.id]);
        const user = users[0];
        if (!user || !(await bcrypt.compare(password, user.password))) {
            return res.status(401).json({
                success: false,
                message: 'Contraseña incorrecta.',
                code: 'INVALID_PASSWORD',
            });
        }

        const existing = await getUserMfaRow(user.id);
        if (isMfaEnabledRow(existing)) {
            return res.status(409).json({
                success: false,
                message: 'El doble factor ya está activado.',
                code: 'MFA_ALREADY_ENABLED',
            });
        }

        const secret = generateTotpSecret();
        const secretEnc = encryptSecret(secret);
        await upsertPendingSetup(user.id, secretEnc);

        const otpauthUrl = buildOtpauthUrl(user.email, secret, MFA_ISSUER);
        const qrDataUrl = await QRCode.toDataURL(otpauthUrl);

        await logActivity(
            user.id,
            user.username,
            user.role,
            'mfa_setup_started',
            'Inicio de alta de doble factor',
            'user',
            user.id
        );

        return res.status(200).json({
            success: true,
            otpauthUrl,
            qrDataUrl,
            secret,
        });
    } catch (err) {
        if (err.code === 'MFA_NOT_CONFIGURED' || err.code === 'MFA_ALREADY_ENABLED') {
            return sendMfaError(res, err);
        }
        throw err;
    }
});

/**
 * POST /api/auth/mfa/enable — { code }
 */
const enableMfa = asyncHandler(async (req, res) => {
    try {
        ensureMfaConfigured();
        const { code } = req.body || {};
        if (!code) {
            return res.status(400).json({
                success: false,
                message: 'Se requiere el código de verificación.',
                code: 'VALIDATION_ERROR',
            });
        }

        const [users] = await pool.execute('SELECT * FROM users WHERE id = ?', [req.user.id]);
        const user = users[0];
        if (!user) {
            return res.status(401).json({
                success: false,
                message: 'No autorizado.',
                code: 'USER_NOT_FOUND',
            });
        }

        const row = await getUserMfaRow(user.id);
        if (!row || isMfaEnabledRow(row)) {
            return res.status(400).json({
                success: false,
                message: row && isMfaEnabledRow(row)
                    ? 'El doble factor ya está activado.'
                    : 'No hay un alta de doble factor pendiente. Iniciá el setup primero.',
                code: row && isMfaEnabledRow(row) ? 'MFA_ALREADY_ENABLED' : 'MFA_NO_PENDING',
            });
        }

        if (isMfaLocked(row.locked_until)) {
            return res.status(429).json({
                success: false,
                message: 'Doble factor bloqueado temporalmente. Probá de nuevo más tarde.',
                code: 'MFA_LOCKED',
            });
        }

        const secret = decryptSecret(row.secret_enc);
        const result = verifyTotpCode(secret, code, { lastStep: row.last_step });
        if (!result.valid) {
            await registerFailedMfaAttempt(row, user, result.reason || 'enable');
        }

        const recoveryCodes = generateRecoveryCodes();
        const hashes = hashRecoveryCodes(recoveryCodes);
        await enablePendingMfa(user.id, hashes);
        await updateMfaAfterSuccess(user.id, { lastStep: result.step });

        await logActivity(
            user.id,
            user.username,
            user.role,
            'mfa_enabled',
            'Doble factor activado',
            'user',
            user.id
        );

        const loginPayload = await buildLoginSuccessResponse(user, true);
        return res.status(200).json({
            ...loginPayload,
            message: 'Doble factor activado',
            recoveryCodes,
        });
    } catch (err) {
        if (
            err.code === 'MFA_NOT_CONFIGURED' ||
            err.code === 'MFA_LOCKED' ||
            err.code === 'MFA_INVALID_CODE' ||
            err.code === 'MFA_ALREADY_ENABLED'
        ) {
            return sendMfaError(res, err);
        }
        throw err;
    }
});

/**
 * POST /api/users/:id/mfa/reset — solo super admin; no a sí mismo.
 */
const resetUserMfa = asyncHandler(async (req, res) => {
    if (!req.user?.is_super_admin) {
        return res.status(403).json({
            success: false,
            message: 'Solo un super administrador puede resetear el doble factor.',
            code: 'FORBIDDEN',
        });
    }

    const targetId = parseInt(req.params.id, 10);
    if (!targetId || Number.isNaN(targetId)) {
        return res.status(400).json({
            success: false,
            message: 'ID de usuario inválido.',
            code: 'VALIDATION_ERROR',
        });
    }

    if (targetId === req.user.id) {
        return res.status(400).json({
            success: false,
            message: 'No podés resetear tu propio doble factor por esta vía.',
            code: 'MFA_RESET_SELF',
        });
    }

    const [users] = await pool.execute(
        'SELECT id, username, role FROM users WHERE id = ?',
        [targetId]
    );
    if (!users[0]) {
        return res.status(404).json({
            success: false,
            message: 'Usuario no encontrado.',
            code: 'USER_NOT_FOUND',
        });
    }

    await deleteUserMfa(targetId);

    await logActivity(
        req.user.id,
        req.user.username,
        req.user.role,
        'mfa_reset',
        `Reseteo de doble factor del usuario ${users[0].username}`,
        'user',
        targetId
    );

    return res.status(200).json({
        success: true,
        message: 'Doble factor reseteado. El usuario deberá configurarlo de nuevo.',
    });
});

module.exports = {
    verifyMfaLogin,
    getMfaStatus,
    setupMfa,
    enableMfa,
    resetUserMfa,
    buildLoginSuccessResponse,
};
