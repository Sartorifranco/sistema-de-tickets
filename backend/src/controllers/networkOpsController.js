const asyncHandler = require('express-async-handler');
const {
    ALLOWED_RECURSOS,
    fetchNetworkOpsResource,
    getBaseUrl,
    isAllowedRecurso,
} = require('../services/networkOpsService');
const { getClientIp, isInternalNetworkRequest, getAllowedCidrs } = require('../utils/clientIp');

function resolveUsuarioLabel(user) {
    if (!user) return '';
    return String(user.email || user.username || '').trim();
}

/**
 * @desc    Indica si el cliente puede ver el módulo (permiso ya chequeado en ruta)
 * @route   GET /api/network-ops/access
 */
const getNetworkOpsAccess = asyncHandler(async (req, res) => {
    const internal = isInternalNetworkRequest(req);
    const clientIp = getClientIp(req);
    const tokenConfigured = Boolean((process.env.N8N_NETWORK_OPS_API_TOKEN || '').trim());

    res.status(200).json({
        success: true,
        allowed: internal,
        internalNetwork: internal,
        clientIp,
        allowedCidrs: getAllowedCidrs(),
        recursos: ALLOWED_RECURSOS,
        tokenConfigured,
        baseUrlConfigured: Boolean(getBaseUrl()),
        code: internal ? 'OK' : 'EXTERNAL_NETWORK',
        message: internal
            ? 'Acceso permitido desde red interna / VPN.'
            : 'Este módulo solo está disponible desde la red interna o la VPN de Bacar.',
    });
});

/**
 * @desc    Proxy de solo lectura a n8n (Victor Bravo)
 * @route   GET /api/network-ops/:recurso
 */
const getNetworkOpsResource = asyncHandler(async (req, res) => {
    const recurso = String(req.params.recurso || '').toLowerCase();
    if (!isAllowedRecurso(recurso)) {
        return res.status(400).json({
            success: false,
            code: 'INVALID_RECURSO',
            message: `Recurso inválido. Usá uno de: ${ALLOWED_RECURSOS.join(', ')}`,
            recursos: ALLOWED_RECURSOS,
        });
    }

    try {
        const usuario = resolveUsuarioLabel(req.user);
        const result = await fetchNetworkOpsResource(recurso, usuario);

        return res.status(200).json({
            success: true,
            recurso: result.recurso,
            source: result.source,
            clientIp: getClientIp(req),
            data: result.data,
        });
    } catch (err) {
        const status = err.statusCode || 502;
        return res.status(status).json({
            success: false,
            code: err.code || 'NETWORK_OPS_ERROR',
            message: err.message || 'Error al consultar la API de red.',
        });
    }
});

/**
 * @desc    Lista recursos disponibles
 * @route   GET /api/network-ops
 */
const listNetworkOpsRecursos = asyncHandler(async (req, res) => {
    res.status(200).json({
        success: true,
        recursos: ALLOWED_RECURSOS,
        internalNetwork: isInternalNetworkRequest(req),
        clientIp: getClientIp(req),
    });
});

module.exports = {
    getNetworkOpsAccess,
    getNetworkOpsResource,
    listNetworkOpsRecursos,
};
