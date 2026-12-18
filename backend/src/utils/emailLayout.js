/**
 * Plantilla única de correo del sistema (estilo Grupo Bacar).
 *
 * Uso:
 *   const { renderEmail, escapeHtml } = require('../utils/emailLayout');
 *   const { html, text, attachments } = renderEmail({
 *       title: 'Nuevo ticket #123',
 *       intro: 'Se creó un ticket en Soporte - IT.',
 *       rows: [['Asunto', ticket.title], ['Prioridad', 'Alta']],   // texto plano: se escapa
 *       bodyHtml: '<p>...</p>',                                    // HTML ya escapado/armado por el que llama
 *       button: { label: 'Ver ticket', url: 'https://...' },       // solo http(s)
 *       footerNote: 'Recibís este correo porque...',
 *   });
 *   sendMailWithRetry({ from, to, subject, html, text, attachments });
 *
 * El logo va embebido (CID), así se ve aunque el cliente bloquee imágenes remotas.
 */
const path = require('path');
const fs = require('fs');

const BRAND = {
    red: '#DB0632',
    redDark: '#B00528',
    text: '#0F172A',
    muted: '#64748B',
    border: '#E2E8F0',
    bg: '#F1F5F9',
    font: "'Urbanist', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
};

const LOGO_CID = 'logo-bacar@tickets';
const LOGO_PATH = path.join(__dirname, '../../assets/logo-bacar-email.png');
const LOGO_EXISTS = fs.existsSync(LOGO_PATH);

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** Devuelve la URL solo si es http(s) absoluta; si no, null. */
function safeUrl(url) {
    try {
        const u = new URL(String(url || ''));
        return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
    } catch {
        return null;
    }
}

/** URL base pública del sistema (FRONTEND_URL), sin barra final. */
function appBaseUrl() {
    return String(process.env.FRONTEND_URL || '').replace(/\/+$/, '');
}

/** Arma una URL del sistema a partir de una ruta (/agent/tickets/1). null si no hay FRONTEND_URL válido. */
function appUrl(route = '/') {
    const base = appBaseUrl();
    if (!base) return null;
    return safeUrl(base + (route.startsWith('/') ? route : `/${route}`));
}

/** HTML a texto plano (para comentarios guardados como HTML). */
function htmlToText(html) {
    return String(html || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h\d)>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function renderRows(rows) {
    if (!rows || rows.length === 0) return '';
    const trs = rows
        .filter((r) => r && r[1] !== undefined && r[1] !== null && String(r[1]).trim() !== '')
        .map(
            ([label, value]) => `
            <tr>
              <td style="padding:10px 14px;border-bottom:1px solid ${BRAND.border};color:${BRAND.muted};font-size:13px;width:38%;vertical-align:top;">${escapeHtml(label)}</td>
              <td style="padding:10px 14px;border-bottom:1px solid ${BRAND.border};color:${BRAND.text};font-size:14px;font-weight:600;vertical-align:top;">${escapeHtml(value)}</td>
            </tr>`
        )
        .join('');
    return `
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${BRAND.border};border-radius:10px;border-collapse:separate;overflow:hidden;margin:20px 0 4px;">
            ${trs}
          </table>`;
}

function renderButton(button, showFallback = true) {
    if (!button) return '';
    const url = safeUrl(button.url);
    if (!url) return '';
    const color = button.color === 'green' ? '#16A34A' : button.color === 'gray' ? '#475569' : BRAND.red;
    return `
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:${showFallback ? '28px' : '14px'} auto 4px;">
            <tr>
              <td style="border-radius:10px;background:${color};">
                <a href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:14px 34px;font-family:${BRAND.font};font-size:14px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;color:#FFFFFF;text-decoration:none;border-radius:10px;">${escapeHtml(button.label || 'Ingresar al sistema')}</a>
              </td>
            </tr>
          </table>${showFallback ? `
          <p style="margin:10px 0 0;text-align:center;font-size:12px;color:${BRAND.muted};">Si el botón no funciona, copiá este enlace:<br><a href="${escapeHtml(url)}" style="color:${BRAND.red};word-break:break-all;">${escapeHtml(url)}</a></p>` : ''}`;
}

/**
 * @param {object} opts
 * @param {string} opts.title            Título principal (texto plano)
 * @param {string} [opts.preheader]      Resumen que muestran los clientes de correo junto al asunto
 * @param {string} [opts.intro]          Párrafo de introducción (texto plano)
 * @param {Array<[string,string]>} [opts.rows]  Tabla de datos (texto plano)
 * @param {string} [opts.bodyHtml]       HTML adicional (el que llama es responsable de escapar)
 * @param {{label:string,url:string,color?:'red'|'green'|'gray'}} [opts.button]
 * @param {Array<{label:string,url:string,color?:'red'|'green'}>} [opts.buttons]  Varios botones
 * @param {string} [opts.footerNote]     Nota al pie (texto plano)
 * @returns {{ html: string, text: string, attachments: object[] }}
 */
function renderEmail(opts = {}) {
    const title = opts.title || 'Sistema de Tickets';
    const preheader = opts.preheader || opts.intro || '';
    const buttons = opts.buttons || (opts.button ? [opts.button] : []);
    const homeUrl = appUrl('/');

    const logoHtml = LOGO_EXISTS
        ? `<img src="cid:${LOGO_CID}" alt="Grupo Bacar" width="200" style="display:block;margin:0 auto;width:200px;max-width:70%;height:auto;border:0;">`
        : `<div style="font-size:26px;font-weight:800;color:${BRAND.red};letter-spacing:1px;">GRUPO BACAR</div>`;

    const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:${BRAND.bg};font-family:${BRAND.font};color:${BRAND.text};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.bg};padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FFFFFF;border-radius:16px;overflow:hidden;box-shadow:0 4px 18px rgba(15,23,42,0.08);">
          <tr><td style="height:6px;background:${BRAND.red};font-size:0;line-height:0;">&nbsp;</td></tr>
          <tr>
            <td style="padding:28px 32px 8px;text-align:center;">
              ${logoHtml}
              <div style="margin-top:8px;font-size:11px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${BRAND.muted};">Sistema de Tickets</div>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 36px 32px;">
              <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:800;color:${BRAND.text};">${escapeHtml(title)}</h1>
              ${opts.intro ? `<p style="margin:0;font-size:15px;line-height:1.6;color:#334155;">${escapeHtml(opts.intro).replace(/\r?\n/g, '<br>')}</p>` : ''}
              ${renderRows(opts.rows)}
              ${opts.bodyHtml ? `<div style="margin-top:16px;font-size:15px;line-height:1.6;color:#334155;">${opts.bodyHtml}</div>` : ''}
              ${buttons.map((b) => renderButton(b, buttons.length === 1)).join('')}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background:#F8FAFC;border-top:1px solid ${BRAND.border};text-align:center;font-size:12px;line-height:1.6;color:${BRAND.muted};">
              ${opts.footerNote ? `${escapeHtml(opts.footerNote)}<br>` : ''}
              Este es un mensaje automático, por favor no lo respondas.<br>
              ${homeUrl ? `<a href="${escapeHtml(homeUrl)}" style="color:${BRAND.red};text-decoration:none;font-weight:600;">Grupo Bacar · Sistema de Tickets</a>` : 'Grupo Bacar · Sistema de Tickets'}
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    const textParts = [title, '', opts.intro || ''];
    (opts.rows || []).forEach(([k, v]) => {
        if (v !== undefined && v !== null && String(v).trim() !== '') textParts.push(`${k}: ${v}`);
    });
    if (opts.bodyHtml) textParts.push('', htmlToText(opts.bodyHtml));
    buttons.forEach((b) => {
        const u = safeUrl(b.url);
        if (u) textParts.push('', `${b.label || 'Ingresar'}: ${u}`);
    });
    textParts.push('', '—', 'Grupo Bacar · Sistema de Tickets (mensaje automático)');

    const attachments = LOGO_EXISTS
        ? [{ filename: 'logo-bacar.png', path: LOGO_PATH, cid: LOGO_CID, contentDisposition: 'inline' }]
        : [];

    return { html, text: textParts.join('\n').replace(/\n{3,}/g, '\n\n').trim(), attachments };
}

/** Remitente estándar: "Nombre" <EMAIL_USER>. */
function fromAddress(name = 'Sistema de Tickets Bacar') {
    return process.env.EMAIL_USER ? `"${name}" <${process.env.EMAIL_USER}>` : `"${name}"`;
}

module.exports = { renderEmail, escapeHtml, safeUrl, appUrl, appBaseUrl, htmlToText, fromAddress, BRAND };
