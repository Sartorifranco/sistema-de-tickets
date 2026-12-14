const asyncHandler = require('express-async-handler');
const {
    ALLOWED_RECURSOS,
    fetchNetworkOpsResource,
    getBaseUrl,
    getApiToken,
    isAllowedRecurso,
} = require('../services/networkOpsService');
const { getClientIp, isInternalNetworkRequest } = require('../utils/clientIp');
const { getMfaStatusForUser } = require('../services/mfaService');

function resolveUsuarioLabel(user) {
    if (!user) return '';
    return String(user.email || user.username || '').trim();
}

/**
 * @desc    El módulo está disponible (red interna y permiso ya chequeados en la ruta)
 * @route   GET /api/network-ops/access
 */
const getNetworkOpsAccess = asyncHandler(async (req, res) => {
    const mfaStatus = await getMfaStatusForUser(req.user);
    res.status(200).json({
        success: true,
        allowed: true,
        internalNetwork: true,
        clientIp: getClientIp(req),
        recursos: ALLOWED_RECURSOS,
        tokenConfigured: Boolean(getApiToken()),
        baseUrlConfigured: Boolean(getBaseUrl()),
        mfa: {
            required: mfaStatus.required,
            enabled: mfaStatus.enabled,
            sessionVerified: mfaStatus.sessionVerified,
        },
        code: 'OK',
        message: 'Acceso permitido desde red interna / VPN.',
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
