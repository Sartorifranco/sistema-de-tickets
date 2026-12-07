// Roles que abren tickets en nombre de cualquier cliente y por eso pueden elegir la empresa.
const CROSS_COMPANY_ROLES = new Set(['admin', 'agent']);

function parseCompanyId(raw) {
    const n = Number.parseInt(String(raw ?? ''), 10);
    return Number.isInteger(n) && n > 0 ? n : null;
}

function canChooseCompany(user) {
    return Boolean(user && CROSS_COMPANY_ROLES.has(user.role));
}

/**
 * Empresa cuyo catálogo puede leer el usuario.
 * Admin/agente: la que piden (o null). Resto de roles: siempre la propia (o null),
 * sin importar lo que venga en la URL o el query string.
 */
function resolveScopedCompanyId(user, requestedCompanyId) {
    if (canChooseCompany(user)) return parseCompanyId(requestedCompanyId);
    return parseCompanyId(user?.company_id);
}

module.exports = {
    canChooseCompany,
    parseCompanyId,
    resolveScopedCompanyId,
};
