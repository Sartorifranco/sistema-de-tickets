const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const asyncHandler = require('express-async-handler');
const pool = require('../config/db');
const { isEmailConfigured, sendMailWithRetry } = require('../config/mailTransport');
const { renderEmail, fromAddress, appUrl } = require('../utils/emailLayout');

const CODE_TTL_MINUTES = 15;
const MAX_VERIFY_ATTEMPTS = 5;
const CODE_RATE_LIMIT_SECONDS = 60;

/** Intentos fallidos del código vigente (por proceso; se resetea al pedir código nuevo). */
const verifyFailures = new Map();

const upsertAlertSetup = async (userId, fields) => {
    const cols = Object.keys(fields);
    const placeholders = cols.map(() => '?').join(', ');
    const updates = cols.map((c) => `${c} = VALUES(${c})`).join(', ');

    await pool.execute(
        `INSERT INTO user_alert_setup (user_id, ${cols.join(', ')})
         VALUES (?, ${placeholders})
         ON DUPLICATE KEY UPDATE ${updates}`,
        [userId, ...cols.map((c) => fields[c])]
    );
};

const enablePushForUser = async (userId) => {
    await pool.execute('UPDATE users SET push_enabled = 1 WHERE id = ?', [userId]);
};

// @desc    Estado del asistente de configuración de alertas
// @route   GET /api/alert-setup/status
// @access  Private (admin, agent)
const getSetupStatus = asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const role = req.user.role;
    const requiresSetup = role === 'admin' || role === 'agent';

    if (!requiresSetup) {
        return res.status(200).json({
            success: true,
            data: {
                emailVerified: false,
                email: req.user.email || null,
                pushDevices: 0,
                requiresSetup: false,
            },
        });
    }

    const [[setup]] = await pool.execute(
        'SELECT email_verified_at FROM user_alert_setup WHERE user_id = ? LIMIT 1',
        [userId]
    );

    const [[devices]] = await pool.execute(
        'SELECT COUNT(*) AS n FROM user_web_push_subscriptions WHERE user_id = ?',
        [userId]
    );

    res.status(200).json({
        success: true,
        data: {
            emailVerified: Boolean(setup?.email_verified_at),
            email: req.user.email || null,
            pushDevices: Number(devices?.n || 0),
            requiresSetup: true,
        },
    });
});

// @desc    Enviar código de verificación de correo (6 dígitos, 15 min, máx 1/min)
// @route   POST /api/alert-setup/email/send-code
// @access  Private (admin, agent)
const sendEmailCode = asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const email = req.user.email;

    if (!email) {
        res.status(400);
        throw new Error('Tu usuario no tiene un correo configurado. Pedile el cambio a un administrador.');
    }

    if (!isEmailConfigured()) {
        res.status(503);
        throw new Error(
            'El servidor de correo no está configurado. Avisá a un administrador e intentá de nuevo más tarde.'
        );
    }

    const [existing] = await pool.execute(
        'SELECT email_code_expires, email_verified_at FROM user_alert_setup WHERE user_id = ? LIMIT 1',
        [userId]
    );

    if (existing.length && existing[0].email_code_expires) {
        const expiresAt = new Date(existing[0].email_code_expires);
        const sentAt = new Date(expiresAt.getTime() - CODE_TTL_MINUTES * 60 * 1000);
        const elapsedMs = Date.now() - sentAt.getTime();
        if (elapsedMs < CODE_RATE_LIMIT_SECONDS * 1000) {
            const waitSec = Math.ceil((CODE_RATE_LIMIT_SECONDS * 1000 - elapsedMs) / 1000);
            res.status(429);
            throw new Error(`Esperá ${waitSec} segundos antes de pedir otro código.`);
        }
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const codeHash = await bcrypt.hash(code, 10);
    const expires = new Date(Date.now() + CODE_TTL_MINUTES * 60 * 1000);

    const homeUrl = appUrl('/');
    const { html, text, attachments } = renderEmail({
        title: 'Código de verificación',
        intro: 'Tu código para verificar el correo en el Sistema de Tickets es:',
        bodyHtml: `<p style="text-align:center;font-size:28px;font-weight:700;letter-spacing:0.18em;margin:16px 0;color:#0F172A;">${code}</p>
                   <p style="text-align:center;color:#64748B;font-size:14px;">Vence en ${CODE_TTL_MINUTES} minutos.</p>`,
        button: homeUrl ? { label: 'Abrir el sistema', url: homeUrl } : undefined,
        footerNote: 'Si no pediste este código, ignorá este correo.',
    });

    const result = await sendMailWithRetry({
        from: fromAddress(),
        to: email,
        subject: 'Código de verificación — Sistema de Tickets Bacar',
        html,
        text,
        attachments,
    });

    if (!result.ok) {
        console.error('[AlertSetup] send-code SMTP falló:', result.error);
        res.status(503);
        throw new Error(
            'No se pudo enviar el correo (servidor SMTP no disponible). Revisá la conexión e intentá de nuevo con Reintentar.'
        );
    }

    verifyFailures.delete(userId);
    await upsertAlertSetup(userId, {
        email_code_hash: codeHash,
        email_code_expires: expires,
    });

    res.status(200).json({
        success: true,
        data: {
            message: 'Código enviado. Revisá tu bandeja (y spam).',
            expiresInMinutes: CODE_TTL_MINUTES,
            email,
        },
    });
});

// @desc    Verificar código de correo
// @route   POST /api/alert-setup/email/verify
// @access  Private (admin, agent)
const verifyEmailCode = asyncHandler(async (req, res) => {
    const { code } = req.body || {};
    if (!code || !/^\d{6}$/.test(String(code).trim())) {
        res.status(400);
        throw new Error('Ingresá el código de 6 dígitos.');
    }

    const [rows] = await pool.execute(
        'SELECT email_code_hash, email_code_expires FROM user_alert_setup WHERE user_id = ? LIMIT 1',
        [req.user.id]
    );

    if (!rows.length || !rows[0].email_code_hash || !rows[0].email_code_expires) {
        res.status(400);
        throw new Error('No hay un código pendiente. Pedí uno nuevo.');
    }

    if (new Date(rows[0].email_code_expires).getTime() < Date.now()) {
        res.status(400);
        throw new Error('El código venció. Pedí uno nuevo.');
    }

    const ok = await bcrypt.compare(String(code).trim(), rows[0].email_code_hash);
    if (!ok) {
        const fails = (verifyFailures.get(req.user.id) || 0) + 1;
        if (fails >= MAX_VERIFY_ATTEMPTS) {
            verifyFailures.delete(req.user.id);
            await pool.execute(
                'UPDATE user_alert_setup SET email_code_hash = NULL, email_code_expires = NULL WHERE user_id = ?',
                [req.user.id]
            );
            res.status(400);
            throw new Error('Demasiados intentos. Pedí un código nuevo.');
        }
        verifyFailures.set(req.user.id, fails);
        res.status(400);
        throw new Error(`Código incorrecto. Te quedan ${MAX_VERIFY_ATTEMPTS - fails} intentos.`);
    }

    verifyFailures.delete(req.user.id);

    await pool.execute(
        `UPDATE user_alert_setup
         SET email_verified_at = NOW(),
             email_code_hash = NULL,
             email_code_expires = NULL
         WHERE user_id = ?`,
        [req.user.id]
    );

    await enablePushForUser(req.user.id);

    res.status(200).json({
        success: true,
        data: { emailVerified: true },
    });
});

module.exports = {
    getSetupStatus,
    sendEmailCode,
    verifyEmailCode,
};
