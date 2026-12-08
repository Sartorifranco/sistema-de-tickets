/**
 * Codifica texto para insertarlo en HTML (contenido o atributos entre comillas).
 */
function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** Igual que escapeHtml, pero conserva los saltos de línea como <br>. */
function escapeHtmlMultiline(value) {
    return escapeHtml(value).replace(/\r?\n/g, '<br>');
}

module.exports = { escapeHtml, escapeHtmlMultiline };
