const asyncHandler = require('express-async-handler');
const {
    ALLOWED_RECURSOS,
    fetchNetworkOpsResource,
    runNetworkOpsAction,
    runPanelAccion,
    sanitizeUsuario,
    validateSsid,
    validateAlertaId,
    validateAlertaEstado,
    validateAlertaNotas,
    validateNotasCierre,
    validateSilenciar,
    resolveNetworkOpsRol,
    getBaseUrl,
    getApiToken,
    isAllowedRecurso,
} = require('../services/networkOpsService');
const { getClientIp, isInternalNetworkRequest } = require('../utils/clientIp');
const { getMfaStatusForUser } = require('../services/mfaService');
const { logActivity } = require('../services/activityLogService');
const { parseTicketId, autoAsignarTicketDeAlerta } = require('../services/networkOpsAutoAsignar');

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
        rol: resolveNetworkOpsRol(req.user),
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
        const result = await fetchNetworkOpsResource(recurso, usuario, resolveNetworkOpsRol(req.user));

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
            usuario,
            resolveNetworkOpsRol(req.user)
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

/**
 * @desc    Cambiar estado de una alerta (acción alerta en n8n)
 * @route   POST /api/network-ops/acciones/alerta-estado
 */
const postAlertaEstado = asyncHandler(async (req, res) => {
    const idCheck = validateAlertaId(req.body && req.body.id);
    if (!idCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_ID',
            message: idCheck.message,
        });
    }

    const estadoCheck = validateAlertaEstado(req.body && req.body.estado);
    if (!estadoCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_ESTADO',
            message: estadoCheck.message,
        });
    }

    const notasCheck = validateAlertaNotas(req.body && req.body.notas);
    if (!notasCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_NOTAS',
            message: notasCheck.message,
        });
    }

    const cierreCheck = validateNotasCierre(estadoCheck.estado, notasCheck.notas);
    if (!cierreCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_NOTAS',
            message: cierreCheck.message,
        });
    }

    const silCheck = validateSilenciar(
        req.body && req.body.silenciar,
        estadoCheck.estado,
        notasCheck.notas
    );
    if (!silCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_SILENCIAR',
            message: silCheck.message,
        });
    }
    const silenciar = silCheck.silenciar;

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
    const tuvoNotas = notasCheck.notas != null;
    const ticketId = parseTicketId(req.body && req.body.ticket_id);

    try {
        await runPanelAccion(
            'alerta',
            {
                id: idCheck.id,
                estado: estadoCheck.estado,
                notas: notasCheck.notas,
                silenciar,
            },
            usuario,
            resolveNetworkOpsRol(req.user)
        );

        let asignacion = null;
        if (ticketId != null && userId != null) {
            asignacion = await autoAsignarTicketDeAlerta({
                ticketId,
                user: req.user,
                alertaId: idCheck.id,
                estado: estadoCheck.estado,
                io: req.io,
            });
        }

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_alerta_estado',
            `Alerta #${idCheck.id} → ${estadoCheck.estado}`,
            'network_ops',
            null,
            null,
            {
                id: idCheck.id,
                estado: estadoCheck.estado,
                notas: tuvoNotas ? 'sí' : 'no',
                silenciar: silenciar ? silenciar.alcance : 'no',
                resultado: 'ok',
                ticket_id: ticketId,
                asignado: asignacion ? asignacion.asignado : false,
            }
        );

        const body = {
            ok: true,
            msg: silenciar ? 'Listo: no se va a volver a avisar de este caso' : 'Alerta actualizada',
        };
        if (asignacion) body.asignacion = asignacion;
        return res.status(200).json(body);
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_alerta_estado',
            `Alerta #${idCheck.id} falló (${errorCode})`,
            'network_ops',
            null,
            null,
            {
                id: idCheck.id,
                estado: estadoCheck.estado,
                notas: tuvoNotas ? 'sí' : 'no',
                silenciar: silenciar ? silenciar.alcance : 'no',
                resultado: String(errorCode),
            }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al cambiar el estado de la alerta.',
        });
    }
});

/**
 * @desc    Pedir detalle de una alerta (acción detalle en n8n)
 * @route   POST /api/network-ops/acciones/alerta-detalle
 */
const postAlertaDetalle = asyncHandler(async (req, res) => {
    const idCheck = validateAlertaId(req.body && req.body.id);
    if (!idCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_ID',
            message: idCheck.message,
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

    try {
        const result = await runPanelAccion('detalle', { id: idCheck.id }, usuario, resolveNetworkOpsRol(req.user));
        return res.status(200).json({
            ok: true,
            detalle: result.detalle || {},
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';
        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al obtener el detalle de la alerta.',
        });
    }
});

/**
 * @desc    Volver a avisar una alerta (acción alerta_reavisar en n8n)
 * @route   POST /api/network-ops/acciones/alerta-reavisar
 */
const postAlertaReavisar = asyncHandler(async (req, res) => {
    const idCheck = validateAlertaId(req.body && req.body.id);
    if (!idCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_ID',
            message: idCheck.message,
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
        const result = await runPanelAccion(
            'alerta_reavisar',
            { id: idCheck.id },
            usuario,
            resolveNetworkOpsRol(req.user)
        );

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_alerta_reavisar',
            `Alerta #${idCheck.id} vuelta a avisar`,
            'network_ops',
            null,
            null,
            { id: idCheck.id, resultado: 'ok' }
        );

        return res.status(200).json({
            ok: true,
            msg: result.msg || 'Listo',
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_alerta_reavisar',
            `Alerta #${idCheck.id} reavisar falló (${errorCode})`,
            'network_ops',
            null,
            null,
            { id: idCheck.id, resultado: String(errorCode) }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al volver a avisar la alerta.',
        });
    }
});

module.exports = {
    getNetworkOpsAccess,
    getNetworkOpsResource,
    listNetworkOpsRecursos,
    postWifiCodigo,
    postAlertaEstado,
    postAlertaDetalle,
    postAlertaReavisar,
};
