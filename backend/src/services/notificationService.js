/**
 * Servicio Centralizado de Notificaciones Omnicanal
 * Módulo de Compras - Fase 3
 * Email (Nodemailer), Push (FCM), WhatsApp (Twilio)
 */
require('dotenv').config();
const { getTransporter, verifyEmailConnection, sendMailWithRetry } = require('../config/mailTransport');
const pool = require('../config/db');
const { admin } = require('../config/firebase');
const { sendWebPushToUsers } = require('./webPushService');
const { renderEmail, appUrl, fromAddress, escapeHtml } = require('../utils/emailLayout');

let twilioClient = null;
const twilioFrom = process.env.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886';
if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) {
    try {
        const twilio = require('twilio');
        twilioClient = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
        console.log('[NotificationService] Twilio WhatsApp configurado.');
    } catch (err) {
        console.warn('[NotificationService] Twilio no disponible:', err.message);
    }
}

/** Normaliza número para WhatsApp: +54 9 11 1234-5678 -> whatsapp:+5491112345678 */
const normalizeWhatsAppNumber = (num) => {
    if (!num || typeof num !== 'string') return null;
    let cleaned = num.replace(/\D/g, '');
    if (cleaned.length < 10) return null;
    if (cleaned.startsWith('54')) cleaned = cleaned;
    else if (cleaned.startsWith('9')) cleaned = '54' + cleaned;
    else if (cleaned.startsWith('0')) cleaned = '54' + cleaned.slice(1);
    else cleaned = '54' + cleaned;
    return `whatsapp:+${cleaned}`;
};

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3020';

// --- PLANTILLAS EMAIL ---
const templates = {
    bossNewRequest: (data) => {
        const r = renderEmail({
            title: 'Nueva solicitud de compra',
            intro: 'Hay una nueva solicitud de compra pendiente de aprobación.',
            rows: [
                ['Producto/Servicio', data.productOrService || 'N/A'],
                ['Solicitante', data.requesterUsername || 'N/A'],
                ['Descripción', (data.description || '').slice(0, 200) + ((data.description || '').length > 200 ? '...' : '')],
            ],
            bodyHtml: '<p style="margin:0;font-weight:700;color:#0F172A;">Aprobá o rechazá en 1 clic (sin iniciar sesión):</p>',
            buttons: [
                { label: 'Aprobar', url: data.magicApproveUrl, color: 'green' },
                { label: 'Rechazar', url: data.magicRejectUrl },
                { label: 'Ver solicitudes en el portal', url: appUrl('/purchases/approvals'), color: 'gray' },
            ],
        });
        return { subject: 'Nueva solicitud de compra para aprobar', html: r.html, text: r.text, attachments: r.attachments };
    },
    purchasingRequestApproved: (data) => {
        const r = renderEmail({
            title: 'Solicitud aprobada',
            intro: 'La solicitud de compra ha sido aprobada por Jefatura.',
            rows: [
                ['Producto/Servicio', data.productOrService || 'N/A'],
                ['Aprobada por', data.approvedBy || 'Jefatura'],
            ],
            button: { label: 'Gestionar compras', url: appUrl('/purchases/management') },
        });
        return { subject: 'Solicitud de compra aprobada por Jefatura', html: r.html, text: r.text, attachments: r.attachments };
    },
    supplierQuoteRequest: (data) => {
        const r = renderEmail({
            title: 'Nueva solicitud de presupuesto',
            intro: 'Se ha creado una nueva solicitud de presupuesto.',
            rows: [
                ['Producto/Servicio', data.productOrService || 'N/A'],
                ['Cantidad', data.quantity || 'N/A'],
                ['Descripción', (data.description || '').slice(0, 300) + ((data.description || '').length > 300 ? '...' : '')],
            ],
            button: { label: 'Ingresar al portal', url: appUrl('/login') },
        });
        return { subject: 'Solicitud de presupuesto - Grupo Bacar', html: r.html, text: r.text, attachments: r.attachments };
    },
    purchasingQuoteSubmitted: (data) => {
        const r = renderEmail({
            title: 'Nuevo presupuesto recibido',
            intro: 'Un proveedor ha enviado su cotización.',
            rows: [
                ['Producto/Servicio', data.productOrService || 'N/A'],
                ['Proveedor', data.supplierName || 'N/A'],
                ['Precio', data.price != null ? `$${Number(data.price).toLocaleString('es-AR')}` : 'N/A'],
            ],
            button: { label: 'Ver presupuestos', url: appUrl('/purchases/management') },
        });
        return { subject: 'Nuevo presupuesto recibido - Grupo Bacar', html: r.html, text: r.text, attachments: r.attachments };
    },
    purchasingOrderShipped: (data) => {
        const r = renderEmail({
            title: 'Pedido enviado',
            intro: 'El proveedor ha notificado que envió el pedido.',
            rows: [
                ['Producto/Servicio', data.productOrService || 'N/A'],
                ...(data.shippingNotes ? [['Detalles', data.shippingNotes]] : []),
            ],
            button: { label: 'Ver detalle', url: appUrl('/purchases/management') },
        });
        return { subject: 'Pedido enviado por proveedor - Grupo Bacar', html: r.html, text: r.text, attachments: r.attachments };
    },
    supplierQuoteWinner: (data) => {
        const r = renderEmail({
            title: 'Presupuesto ganador',
            intro: 'Su cotización ha sido seleccionada para la siguiente solicitud:',
            rows: [
                ['Producto/Servicio', data.productOrService || 'N/A'],
            ],
            bodyHtml: '<p style="margin: 0; font-size: 15px; line-height: 1.6; color: #334155;">Por favor, ingrese al portal para subir la factura correspondiente.</p>',
            button: { label: 'Subir factura', url: appUrl('/login') },
        });
        return { subject: '¡Felicitaciones! Su presupuesto fue seleccionado', html: r.html, text: r.text, attachments: r.attachments };
    },
    supplierQuoteReminder: (data) => {
        const r = renderEmail({
            title: 'Recordatorio: Cotización pendiente',
            intro: 'Tiene una solicitud de presupuesto pendiente de responder hace más de 48 horas:',
            rows: [
                ['Producto/Servicio', data.productOrService || 'N/A'],
                ['Cantidad', data.quantity || 'N/A'],
                ['Descripción', (data.description || '').slice(0, 200) + ((data.description || '').length > 200 ? '...' : '')],
            ],
            button: { label: 'Enviar cotización', url: appUrl('/login') },
        });
        return { subject: 'Recordatorio: Cotización pendiente - Grupo Bacar', html: r.html, text: r.text, attachments: r.attachments };
    },
    supplierDeliveryReminder: (data) => {
        const r = renderEmail({
            title: 'Recordatorio de entrega',
            intro: 'El pedido que ganó está en espera de entrega. La fecha tope es hoy o ya ha pasado:',
            rows: [
                ['Producto/Servicio', data.productOrService || 'N/A'],
                ['Fecha tope', data.estimatedDeliveryDate || 'N/A'],
            ],
            button: { label: 'Ver detalle', url: appUrl('/login') },
        });
        return { subject: 'Recordatorio: Entrega pendiente - Grupo Bacar', html: r.html, text: r.text, attachments: r.attachments };
    },
    purchasingRecurringOrder: (data) => {
        const r = renderEmail({
            title: 'Pedido recurrente mensual',
            intro: 'Se generó automáticamente una nueva solicitud idéntica al pedido recurrente:',
            rows: [
                ['Producto/Servicio', data.productOrService || 'N/A'],
                ['Solicitante', data.requesterUsername || 'N/A'],
            ],
            button: { label: 'Ver pedido', url: appUrl('/purchases/management') },
        });
        return { subject: 'Pedido recurrente mensual generado - Grupo Bacar', html: r.html, text: r.text, attachments: r.attachments };
    },
    purchasingDeliveryDelayed: (data) => {
        const r = renderEmail({
            title: 'Entrega demorada',
            intro: 'La siguiente solicitud tiene fecha tope de entrega vencida o es hoy:',
            rows: [
                ['Producto/Servicio', data.productOrService || 'N/A'],
                ['Proveedor', data.supplierName || 'N/A'],
                ['Fecha tope', data.estimatedDeliveryDate || 'N/A'],
            ],
            button: { label: 'Ver detalle', url: appUrl('/purchases/management') },
        });
        return { subject: 'Alerta: Entrega demorada - Grupo Bacar', html: r.html, text: r.text, attachments: r.attachments };
    },
};

// --- Obtener preferencias de notificación del usuario ---
const getUserNotificationPrefs = async (userId) => {
    try {
        const [rows] = await pool.execute(
            'SELECT email, notification_email, whatsapp_number, push_enabled FROM users WHERE id = ?',
            [userId]
        );
        if (rows.length === 0) return null;
        const u = rows[0];
        return {
            email: (u.notification_email && String(u.notification_email).trim()) || u.email,
            whatsapp_number: (u.whatsapp_number && String(u.whatsapp_number).trim()) || null,
            push_enabled: u.push_enabled !== 0 && u.push_enabled !== false,
        };
    } catch (err) {
        console.error('[NotificationService] Error obteniendo prefs:', err.message);
        return null;
    }
};

// --- ENVÍO EMAIL ---
const sendPurchaseEmail = async (to, templateKey, data) => {
    try {
        const tpl = templates[templateKey]?.(data);
        if (!tpl || !to) {
            console.warn('[NotificationService] Email omitido: sin plantilla o destinatario.');
            return { ok: false };
        }
        const from = process.env.EMAIL_USER ? `"Compras BACAR" <${process.env.EMAIL_USER}>` : '"Compras BACAR" <noreply@bacarsa.com.ar>';
        await sendMailWithRetry({
            from,
            to: String(to).trim(),
            subject: tpl.subject,
            html: tpl.html,
            text: tpl.text,
            attachments: tpl.attachments,
        });
        console.log(`[NotificationService] Email enviado a ${to} (${templateKey})`);
        return { ok: true };
    } catch (err) {
        console.error('[NotificationService] Error email:', err.message, err.code || '');
        return { ok: false, error: err.message };
    }
};

// --- PUSH FCM (fire-and-forget, respeta push_enabled) ---
const sendPushToUser = async (userId, title, body) => {
    try {
        if (!admin || !admin.apps?.length) return;
        const [rows] = await pool.execute(
            'SELECT fcm_token, push_enabled FROM users WHERE id = ? AND fcm_token IS NOT NULL',
            [userId]
        );
        if (rows.length === 0 || !rows[0].fcm_token) return;
        if (rows[0].push_enabled === 0 || rows[0].push_enabled === false) return;
        const token = rows[0].fcm_token;
        await admin.messaging().send({
            token,
            notification: { title, body },
            data: { type: 'purchase', userId: String(userId) },
        });
        console.log(`[NotificationService] Push enviado a user ${userId}`);
    } catch (err) {
        console.error('[NotificationService] Error push:', err.message);
    }
};

// --- WHATSAPP (Twilio) ---
const sendWhatsApp = async (numero, mensaje) => {
    if (!numero || !mensaje) return;
    const toNumber = normalizeWhatsAppNumber(numero);
    if (!toNumber) {
        console.warn('[NotificationService] Número WhatsApp inválido:', numero);
        return;
    }
    if (twilioClient) {
        try {
            const from = twilioFrom.startsWith('whatsapp:') ? twilioFrom : `whatsapp:${twilioFrom}`;
            await twilioClient.messages.create({
                body: mensaje,
                from,
                to: toNumber,
            });
            console.log(`[NotificationService] WhatsApp enviado a ${toNumber}`);
        } catch (err) {
            console.error('[NotificationService] Error WhatsApp:', err.message);
        }
    } else {
        console.warn('[WhatsApp] Twilio no configurado. Configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN y TWILIO_WHATSAPP_FROM en .env');
    }
};

// Alias para compatibilidad
const sendWhatsAppMessage = sendWhatsApp;

// --- NOTIFICAR OMNICANAL (lee preferencias del usuario; fallback a email si prefs es null) ---
const notifyUserWithPrefs = async (userId, { emailTemplate, emailData, pushTitle, pushBody, whatsappMessage }) => {
    let prefs = await getUserNotificationPrefs(userId);
    if (!prefs) {
        // Fallback: enviar al menos por email principal del usuario
        try {
            const [rows] = await pool.execute('SELECT email FROM users WHERE id = ?', [userId]);
            if (rows.length > 0 && rows[0].email) {
                prefs = {
                    email: rows[0].email,
                    whatsapp_number: null,
                    push_enabled: true
                };
            } else {
                return;
            }
        } catch (err) {
            console.error('[NotificationService] Error fallback prefs:', err.message);
            return;
        }
    }

    const promises = [];
    if (prefs.email && emailTemplate) {
        promises.push(sendPurchaseEmail(prefs.email, emailTemplate, emailData));
    }
    if (prefs.push_enabled && pushTitle && pushBody) {
        promises.push(sendPushToUser(userId, pushTitle, pushBody));
        promises.push(sendWebPushToUsers([userId], pushTitle, pushBody, {}).catch(() => {}));
    }
    if (prefs.whatsapp_number && whatsappMessage) {
        setImmediate(() => sendWhatsApp(prefs.whatsapp_number, whatsappMessage).catch(() => {}));
    }
    if (promises.length > 0) {
        Promise.all(promises).catch(() => {});
    }
};

// --- NOTIFICAR POR EMAIL Y PUSH (compatibilidad) ---
const notifyUser = async (userId, { emailTo, emailTemplate, emailData, pushTitle, pushBody }) => {
    const promises = [];
    if (emailTo && emailTemplate) {
        promises.push(sendPurchaseEmail(emailTo, emailTemplate, emailData));
    }
    if (pushTitle && pushBody) {
        promises.push(sendPushToUser(userId, pushTitle, pushBody));
        promises.push(sendWebPushToUsers([userId], pushTitle, pushBody, {}).catch(() => {}));
    }
    if (promises.length > 0) {
        Promise.all(promises).catch(() => {});
    }
};

// --- VERIFICACIÓN DE CONFIGURACIÓN (para pruebas y diagnóstico) ---
const getNotificationConfigStatus = async () => {
    const status = { email: {}, push: {}, whatsapp: {} };

    try {
        const hasVars = !!(process.env.EMAIL_HOST && process.env.EMAIL_USER && process.env.EMAIL_PASS);
        let smtpOk = false;
        let smtpError = null;
        if (hasVars) {
            const verify = await verifyEmailConnection();
            smtpOk = verify.ok;
            smtpError = verify.error || null;
        }
        status.email = {
            configured: hasVars && smtpOk,
            hasHost: !!process.env.EMAIL_HOST,
            hasUser: !!process.env.EMAIL_USER,
            hasPass: !!process.env.EMAIL_PASS,
            smtpVerified: smtpOk,
            message: !hasVars
                ? 'Faltan EMAIL_HOST, EMAIL_USER o EMAIL_PASS en .env. Gmail: use contraseña de aplicación.'
                : smtpOk
                    ? 'SMTP conectado correctamente'
                    : smtpError || 'Error al conectar con el servidor SMTP',
        };
    } catch (e) {
        status.email = { configured: false, message: e.message };
    }

    try {
        const hasFirebase = !!(admin && admin.apps && admin.apps.length > 0);
        let usersWithFcm = 0;
        if (hasFirebase && pool) {
            const [rows] = await pool.execute(
                'SELECT COUNT(*) as c FROM users WHERE fcm_token IS NOT NULL AND fcm_token != ""'
            );
            usersWithFcm = rows[0]?.c || 0;
        }
        status.push = {
            configured: hasFirebase,
            firebaseCredentials: !!process.env.FIREBASE_CREDENTIALS,
            usersWithFcmToken: usersWithFcm,
            message: hasFirebase
                ? `Firebase OK. ${usersWithFcm} usuario(s) con FCM token.`
                : 'Configure FIREBASE_CREDENTIALS y que los usuarios registren el token.',
        };
    } catch (e) {
        status.push = { configured: false, message: e.message };
    }

    try {
        const hasTwilio = !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);
        const sandboxJoinCode = process.env.TWILIO_WHATSAPP_SANDBOX_JOIN_CODE || '';
        const sandboxNumber = (process.env.TWILIO_WHATSAPP_FROM || 'whatsapp:+14155238886').replace('whatsapp:', '').trim();
        status.whatsapp = {
            configured: !!twilioClient,
            hasAccountSid: !!process.env.TWILIO_ACCOUNT_SID,
            hasAuthToken: !!process.env.TWILIO_AUTH_TOKEN,
            twilioClient: !!twilioClient,
            sandboxNumber: sandboxNumber || '+1 415 523 8886',
            sandboxJoinCode: sandboxJoinCode || null,
            message: twilioClient
                ? 'Twilio WhatsApp configurado'
                : hasTwilio
                    ? 'Credenciales presentes pero cliente no inicializado'
                    : 'Faltan TWILIO_ACCOUNT_SID y TWILIO_AUTH_TOKEN en .env. Sandbox: TWILIO_WHATSAPP_FROM=whatsapp:+14155238886',
        };
    } catch (e) {
        status.whatsapp = { configured: false, message: e.message };
    }

    return status;
};

// --- Enviar email de prueba ---
const sendTestEmail = async (toEmail) => {
    const email = String(toEmail || '').trim();
    if (!email || !email.includes('@')) return { ok: false, error: 'Email inválido.' };
    const verify = await verifyEmailConnection();
    if (!verify.ok) return verify;
    const { html, text, attachments } = renderEmail({
        title: 'Correo de prueba',
        intro: 'Si estás leyendo este mensaje, las notificaciones por correo del sistema están funcionando correctamente.',
        rows: [
            ['Enviado desde', process.env.EMAIL_USER || '—'],
            ['Fecha', new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })],
        ],
        button: { label: 'Ingresar al sistema', url: appUrl('/') },
    });
    const from = fromAddress('Sistema de Tickets Bacar');
    return sendMailWithRetry({ from, to: email, subject: 'Prueba de notificaciones - Grupo Bacar', html, text, attachments });
};

// --- Enviar mensaje de prueba por WhatsApp ---
const sendTestWhatsApp = async (phoneNumber) => {
    if (!phoneNumber || !twilioClient) return { ok: false, error: 'WhatsApp no configurado o número inválido.' };
    const toNumber = normalizeWhatsAppNumber(phoneNumber);
    if (!toNumber) return { ok: false, error: 'Número inválido. Use formato con código de país, ej: +54 9 11 1234-5678' };
    try {
        const from = twilioFrom.startsWith('whatsapp:') ? twilioFrom : `whatsapp:${twilioFrom}`;
        await twilioClient.messages.create({
            body: '🔔 Mensaje de prueba - Sistema de Compras BACAR. Si recibió esto, WhatsApp está configurado correctamente.',
            from,
            to: toNumber,
        });
        return { ok: true };
    } catch (err) {
        const msg = (err.message || '').toLowerCase();
        if (msg.includes('63016') || msg.includes('not in your sandbox') || msg.includes('not connected') || msg.includes('connect it first')) {
            return { ok: false, error: 'Este número no está unido al sandbox. Desde WhatsApp (con ese mismo número), envíe "join [código]" al +1 415 523 8886. Vea las instrucciones en su perfil.' };
        }
        return { ok: false, error: err.message || 'Error al enviar.' };
    }
};

module.exports = {
    sendPurchaseEmail,
    sendPushToUser,
    sendWhatsApp,
    sendWhatsAppMessage,
    notifyUser,
    notifyUserWithPrefs,
    getUserNotificationPrefs,
    getNotificationConfigStatus,
    verifyEmailConnection,
    sendTestEmail,
    sendTestWhatsApp,
    templates,
};
