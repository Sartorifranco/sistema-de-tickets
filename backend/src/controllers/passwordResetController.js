/**
 * Restablecimiento de contraseña por correo (flujo público).
 * No reutiliza /set-password/:token (invitación de proveedores).
 */
const bcrypt = require('bcryptjs');
const asyncHandler = require('express-async-handler');
const pool = require('../config/db');
const { getClientIp } = require('../utils/clientIp');
const { logActivity } = require('../services/activityLogService');
const {
    sendPasswordResetEmail,
    sendPasswordChangedNoticeEmail,
} = require('../services/emailService');
const {
    generateResetToken,
    hashResetToken,
    isPasswordStrongEnough,
    getResetTokenExpiresAt,
    isResetTokenExpired,
    defaultPasswordResetRateLimiter,
} = require('../services/passwordResetCore');

const GENERIC_FORGOT_RESPONSE = {
    success: true,
    message:
        'Si el correo está registrado, te enviamos un enlace para restablecer la contraseña.',
};

async function processForgotPassword(emailNorm, requestIp) {
    const rate = defaultPasswordResetRateLimiter.checkAndConsume(emailNorm, requestIp);
    if (!rate.allowed) {
        return;
    }

    const [users] = await pool.execute(
        'SELECT id, email, username, role, is_active FROM users WHERE email = ? LIMIT 1',
        [emailNorm]
    );
    const user = users[0];
    if (!user || !user.is_active) {
        return;
    }

    await pool.execute(
        'DELETE FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL',
        [user.id]
    );

    const { token, tokenHash } = generateResetToken();
    const expiresAt = getResetTokenExpiresAt();

    await pool.execute(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, request_ip)
         VALUES (?, ?, ?, ?)`,
        [user.id, tokenHash, expiresAt, requestIp || null]
    );

    await sendPasswordResetEmail(user.email, token);
}

// POST /api/auth/forgot-password — siempre 200 genérico; no espera el correo
const forgotPassword = asyncHandler(async (req, res) => {
    const emailNorm = String(req.body?.email || '')
        .trim()
        .toLowerCase();
    const requestIp = getClientIp(req);

    res.status(200).json(GENERIC_FORGOT_RESPONSE);

    if (!emailNorm) {
        return;
    }

    setImmediate(() => {
        processForgotPassword(emailNorm, requestIp).catch((err) => {
            console.error('[PasswordReset] Error en forgot-password:', err.message);
        });
    });
});

// GET /api/auth/reset-password/validate?token=...
const validateResetPasswordToken = asyncHandler(async (req, res) => {
    const token = String(req.query?.token || '').trim();
    if (!token) {
        return res.status(200).json({ valid: false });
    }

    const tokenHash = hashResetToken(token);
    const [rows] = await pool.execute(
        `SELECT id, expires_at, used_at
         FROM password_reset_tokens
         WHERE token_hash = ?
         LIMIT 1`,
        [tokenHash]
    );
    const row = rows[0];
    if (!row || row.used_at || isResetTokenExpired(row.expires_at)) {
        return res.status(200).json({ valid: false });
    }
    return res.status(200).json({ valid: true });
});

// POST /api/auth/reset-password { token, password }
const resetPassword = asyncHandler(async (req, res) => {
    const token = String(req.body?.token || '').trim();
    const password = req.body?.password;

    if (!token) {
        return res.status(400).json({
            success: false,
            message: 'El enlace venció o ya se usó. Pedí uno nuevo.',
            code: 'RESET_TOKEN_INVALID',
        });
    }

    if (!isPasswordStrongEnough(password)) {
        return res.status(400).json({
            success: false,
            message: 'La contraseña debe tener al menos 8 caracteres.',
            code: 'WEAK_PASSWORD',
        });
    }

    const tokenHash = hashResetToken(token);
    const [rows] = await pool.execute(
        `SELECT t.id AS token_id, t.user_id, t.expires_at, t.used_at,
                u.email, u.username, u.role
         FROM password_reset_tokens t
         INNER JOIN users u ON u.id = t.user_id
         WHERE t.token_hash = ?
         LIMIT 1`,
        [tokenHash]
    );
    const row = rows[0];
    if (!row || row.used_at || isResetTokenExpired(row.expires_at)) {
        return res.status(400).json({
            success: false,
            message: 'El enlace venció o ya se usó. Pedí uno nuevo.',
            code: 'RESET_TOKEN_INVALID',
        });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    const changedAt = new Date();

    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();
        // Solo un pedido puede usar el enlace, aunque lleguen dos a la vez.
        const [claim] = await conn.execute(
            'UPDATE password_reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > NOW()',
            [changedAt, row.token_id]
        );
        if (claim.affectedRows !== 1) {
            await conn.rollback();
            return res.status(400).json({
                success: false,
                message: 'El enlace venció o ya se usó. Pedí uno nuevo.',
                code: 'RESET_TOKEN_INVALID',
            });
        }
        await conn.execute(
            'UPDATE users SET password = ?, password_changed_at = ? WHERE id = ?',
            [hashedPassword, changedAt, row.user_id]
        );
        await conn.execute(
            'DELETE FROM password_reset_tokens WHERE user_id = ? AND id <> ?',
            [row.user_id, row.token_id]
        );
        await conn.commit();
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }

    await logActivity(
        row.user_id,
        row.username,
        row.role,
        'password_reset',
        'Contraseña restablecida mediante enlace por correo',
        'user',
        row.user_id,
        null,
        { method: 'email_reset' }
    );

    setImmediate(() => {
        sendPasswordChangedNoticeEmail(row.email, changedAt).catch((err) => {
            console.error('[PasswordReset] Error al enviar aviso de cambio:', err.message);
        });
    });

    return res.status(200).json({
        success: true,
        message: 'Contraseña actualizada. Ya podés iniciar sesión.',
    });
});

module.exports = {
    forgotPassword,
    validateResetPasswordToken,
    resetPassword,
    GENERIC_FORGOT_RESPONSE,
};
