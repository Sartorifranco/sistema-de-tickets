const { isEmailConfigured, sendMailWithRetry } = require('../config/mailTransport');
const { renderEmail, appUrl, fromAddress } = require('../utils/emailLayout');

const sendActivationEmail = async (to, token) => {
    if (!isEmailConfigured()) {
        console.error('[EmailService] SMTP no configurado (EMAIL_HOST, EMAIL_USER, EMAIL_PASS).');
        return { ok: false, error: 'Servidor de correo no configurado.' };
    }

    const activationUrl = appUrl(`/activate-account?token=${token}`) || `http://bacarsa.dyndns.org:8001/activate-account?token=${token}`;

    const r = renderEmail({
        title: 'Bienvenido al Sistema de Tickets de Grupo Bacar',
        intro: 'Gracias por registrarte. Por favor, hacé clic en el siguiente botón para activar tu cuenta:',
        button: { label: 'Activar Mi Cuenta', url: activationUrl },
        footerNote: 'Este enlace expirará en 8 horas. Si no te registraste en nuestro sistema, por favor ignora este correo.',
    });

    const mailOptions = {
        from: fromAddress('Sistema de Tickets BACAR'),
        to,
        subject: 'Activa tu cuenta en el Sistema de Tickets de Grupo Bacar',
        html: r.html,
        text: r.text,
        attachments: r.attachments,
    };

    const result = await sendMailWithRetry(mailOptions);
    if (result.ok) {
        console.log(`[EmailService] Correo de activación enviado a ${to}`);
    } else {
        console.error('[EmailService] Error al enviar el correo de activación:', result.error);
    }
    return result;
};

const sendWelcomeEmail = async (to, username) => {
    if (!isEmailConfigured()) {
        return { ok: false, error: 'Servidor de correo no configurado.' };
    }

    const loginUrl = appUrl('/login') || 'http://bacarsa.dyndns.org:8001/login';

    const r = renderEmail({
        title: 'Tu cuenta está lista',
        intro: 'Hola,\n\nTu cuenta en el Sistema de Tickets de Grupo Bacar ha sido activada exitosamente.\n\nYa podés iniciar sesión con tu correo y la contraseña que elegiste.',
        rows: [['Usuario', username]],
        button: { label: 'Iniciar Sesión', url: loginUrl, color: 'green' },
    });

    const mailOptions = {
        from: fromAddress('Sistema de Tickets de Grupo Bacar'),
        to,
        subject: '¡Tu cuenta ha sido activada!',
        html: r.html,
        text: r.text,
        attachments: r.attachments,
    };

    const result = await sendMailWithRetry(mailOptions);
    if (result.ok) {
        console.log(`[EmailService] Correo de bienvenida enviado a ${to}`);
    } else {
        console.error('[EmailService] Error al enviar el correo de bienvenida:', result.error);
    }
    return result;
};

const sendSupplierInvitationEmail = async (to, companyName, invitationUrl) => {
    if (!isEmailConfigured()) {
        return { ok: false, error: 'Servidor de correo no configurado.' };
    }

    const r = renderEmail({
        title: 'Invitación al Portal de Proveedores',
        intro: `Estimado proveedor${companyName ? ` de ${companyName}` : ''},\n\nHa sido registrado como proveedor en el Sistema de Compras de Grupo Bacar.\n\nHacé clic en el siguiente enlace para establecer su contraseña y acceder al portal:`,
        button: { label: 'Establecer contraseña', url: invitationUrl },
        footerNote: 'Este enlace expirará en 72 horas. Si no esperaba este correo, ignórelo.',
    });

    const mailOptions = {
        from: fromAddress('Compras - Grupo Bacar'),
        to,
        subject: 'Invitación como Proveedor - Portal de Compras BACAR',
        html: r.html,
        text: r.text,
        attachments: r.attachments,
    };

    const result = await sendMailWithRetry(mailOptions);
    if (result.ok) {
        console.log(`[EmailService] Invitación enviada a proveedor ${to}`);
    } else {
        console.error('[EmailService] Error al enviar invitación:', result.error);
    }
    return result;
};

module.exports = {
    sendActivationEmail,
    sendWelcomeEmail,
    sendSupplierInvitationEmail,
    isEmailConfigured,
};
