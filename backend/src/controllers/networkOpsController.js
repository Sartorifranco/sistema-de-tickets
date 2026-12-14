const asyncHandler = require('express-async-handler');
const {
    ALLOWED_RECURSOS,
    fetchNetworkOpsResource,
    runNetworkOpsAction,
    sanitizeUsuario,
    validateSsid,
    getBaseUrl,
    getApiToken,
    isAllowedRecurso,
} = require('../services/networkOpsService');
const { getClientIp, isInternalNetworkRequest } = require('../utils/clientIp');
const { getMfaStatusForUser } = require('../services/mfaService');
const { logActivity } = require('../services/activityLogService');

function resolveUsuarioLabel(user) {
    if (!user) return '';
    return String(user.email || user.username || '').trim();
}

function resolveUsuarioHeader(user) {
    return sanitizeUsuario(resolveUsuarioLabel(user));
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

/**
 * @desc    Generar código de Wi-Fi (acción codigo_nuevo en n8n)
 * @route   POST /api/network-ops/acciones/wifi-codigo
 */
const postWifiCodigo = asyncHandler(async (req, res) => {
    const ssidCheck = validateSsid(req.body && req.body.ssid);
    if (!ssidCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_SSID',
            message: ssidCheck.message,
        });
    }

    const usuario = resolveUsuarioHeader(req.user);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    const userId = req.user?.id ?? null;
    const username = req.user?.username || usuario;
    const userRole = req.user?.role || null;

    try {
        const result = await runNetworkOpsAction(
            'codigo_nuevo',
            { ssid: ssidCheck.ssid },
            usuario
        );

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_wifi_codigo',
            `Código Wi-Fi generado para SSID "${ssidCheck.ssid}"`,
            'network_ops',
            null,
            null,
            { ssid: ssidCheck.ssid, resultado: 'ok' }
        );

        return res.status(200).json({
            ok: true,
            msg: result.msg,
            codigo: result.codigo,
            ssid: result.ssid,
            vence: result.vence,
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_wifi_codigo',
            `Código Wi-Fi falló para SSID "${ssidCheck.ssid}" (${errorCode})`,
            'network_ops',
            null,
            null,
            { ssid: ssidCheck.ssid, resultado: String(errorCode) }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al generar el código Wi-Fi.',
        });
    }
});

module.exports = {
    getNetworkOpsAccess,
    getNetworkOpsResource,
    listNetworkOpsRecursos,
    postWifiCodigo,
};
