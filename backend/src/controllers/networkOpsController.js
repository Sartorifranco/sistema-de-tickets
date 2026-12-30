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
    validateRedBuscar,
    validateSwitch,
    validateRedEquipo,
    validateTelefonoGuardar,
    validateIncidenteAbrir,
    validateIncidenteGuardar,
    validateNombrar,
    validateConocimientoQuitar,
    validateWifiAccion,
    validateDesbloquear,
    validateBloqueo,
    validateVpnAlta,
    validateVpnBaja,
    gruposVpnPermitidos,
    validateUsuarioGuardar,
    validateTipoCrear,
    validateCatEquipoGuardar,
    validateCatEquipoBorrar,
    MSG_SOLO_ADMIN_NETWORK_OPS,
    recortarCamposAdminNetworkOps,
    validateSitios,
    validateReglas,
    validateCategoria,
    validateReglaNueva,
    validateReglaQuitar,
    validateFiltroYa,
    ORDENES_PC,
    ORDENES_PC_CON_DATA,
    validateOrdenPc,
    resolveNetworkOpsRol,
    getBaseUrl,
    getApiToken,
    isAllowedRecurso,
    isPanelLectura,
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
        const rol = resolveNetworkOpsRol(req.user);
        const result = await fetchNetworkOpsResource(recurso, usuario, rol);

        return res.status(200).json({
            success: true,
            recurso: result.recurso,
            source: result.source,
            clientIp: getClientIp(req),
            data: recortarCamposAdminNetworkOps(result.data, rol),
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

/**
 * @desc    Buscar un equipo en la red (acción red_buscar en n8n)
 * @route   POST /api/network-ops/acciones/red-buscar
 */
const postRedBuscar = asyncHandler(async (req, res) => {
    const buscarCheck = validateRedBuscar(req.body);
    if (!buscarCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_RED_BUSCAR',
            message: buscarCheck.message,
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
        const payload = buscarCheck.q != null ? { q: buscarCheck.q } : { mac: buscarCheck.mac };
        const result = await runPanelAccion(
            'red_buscar',
            payload,
            usuario,
            resolveNetworkOpsRol(req.user)
        );
        return res.status(200).json({
            ok: true,
            data: result.data || {},
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';
        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al buscar el equipo.',
        });
    }
});

/**
 * @desc    Puertos de un switch (acción switch en n8n)
 * @route   POST /api/network-ops/acciones/switch
 */
const postSwitch = asyncHandler(async (req, res) => {
    const switchCheck = validateSwitch(req.body);
    if (!switchCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_SWITCH',
            message: switchCheck.message,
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
        const result = await runPanelAccion(
            'switch',
            { mac: switchCheck.mac, sitio: switchCheck.sitio },
            usuario,
            resolveNetworkOpsRol(req.user)
        );
        return res.status(200).json({
            ok: true,
            data: result.data || {},
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';
        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al consultar el switch.',
        });
    }
});

function msgRedEquipo(check) {
    if (check.vigilado === true) return 'Se va a avisar si se cae';
    if (check.vigilado === false) return 'Ya no se vigila';
    return 'Nota guardada';
}

/**
 * @desc    Vigilar o anotar un equipo (acción red_equipo en n8n)
 * @route   POST /api/network-ops/acciones/red-equipo
 */
const postRedEquipo = asyncHandler(async (req, res) => {
    const idCheck = validateAlertaId(req.body && req.body.id);
    if (!idCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_ID',
            message: idCheck.message,
        });
    }

    const equipoCheck = validateRedEquipo(req.body);
    if (!equipoCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_RED_EQUIPO',
            message: equipoCheck.message,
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
    const tuvoNota = equipoCheck.nota != null;
    const vigiladoAudit = equipoCheck.vigilado != null ? equipoCheck.vigilado : null;
    const payload = { id: idCheck.id };
    if (equipoCheck.vigilado != null) payload.vigilado = equipoCheck.vigilado;
    if (equipoCheck.nota != null) payload.nota = equipoCheck.nota;

    try {
        await runPanelAccion('red_equipo', payload, usuario, resolveNetworkOpsRol(req.user));

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_red_equipo',
            `Equipo de red #${idCheck.id} actualizado`,
            'network_ops',
            null,
            null,
            {
                id: idCheck.id,
                vigilado: vigiladoAudit,
                nota: tuvoNota ? 'sí' : 'no',
                resultado: 'ok',
            }
        );

        return res.status(200).json({
            ok: true,
            msg: msgRedEquipo(equipoCheck),
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_red_equipo',
            `Equipo de red #${idCheck.id} falló (${errorCode})`,
            'network_ops',
            null,
            null,
            {
                id: idCheck.id,
                vigilado: vigiladoAudit,
                nota: tuvoNota ? 'sí' : 'no',
                resultado: String(errorCode),
            }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al actualizar el equipo.',
        });
    }
});

/**
 * @desc    Lectura del panel sin parámetros (telefonos_leer, incidentes_leer, …)
 * @route   POST /api/network-ops/acciones/lectura
 */
const postLecturaPanel = asyncHandler(async (req, res) => {
    const accion = String((req.body && req.body.accion) || '');
    if (!isPanelLectura(accion)) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_ACCION',
            message: `Lectura no permitida: ${accion}`,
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
        const result = await runPanelAccion(accion, {}, usuario, resolveNetworkOpsRol(req.user));
        return res.status(200).json({
            ok: true,
            data: result.data || {},
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';
        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al leer el panel.',
        });
    }
});

function auditUser(req) {
    const usuario = resolveUsuarioHeader(req.user);
    return {
        usuario,
        userId: req.user?.id ?? null,
        username: req.user?.username || usuario,
        userRole: req.user?.role || null,
    };
}

/**
 * @desc    Guardar un teléfono IP (acción telefono_guardar en n8n)
 * @route   POST /api/network-ops/acciones/telefono-guardar
 */
const postTelefonoGuardar = asyncHandler(async (req, res) => {
    const telCheck = validateTelefonoGuardar(req.body);
    if (!telCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_TELEFONO',
            message: telCheck.message,
        });
    }

    const { usuario, userId, username, userRole } = auditUser(req);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    try {
        await runPanelAccion(
            'telefono_guardar',
            {
                interno: telCheck.interno,
                nombre: telCheck.nombre,
                sector: telCheck.sector,
                ubicacion: telCheck.ubicacion,
                notas: telCheck.notas,
                mac: telCheck.mac,
                tip: telCheck.tip,
            },
            usuario,
            resolveNetworkOpsRol(req.user)
        );

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_telefono_guardar',
            `Teléfono interno ${telCheck.interno} guardado`,
            'network_ops',
            null,
            null,
            { interno: telCheck.interno, resultado: 'ok' }
        );

        return res.status(200).json({
            ok: true,
            msg: 'Teléfono guardado',
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_telefono_guardar',
            `Teléfono interno ${telCheck.interno} falló (${errorCode})`,
            'network_ops',
            null,
            null,
            { interno: telCheck.interno, resultado: String(errorCode) }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al guardar el teléfono.',
        });
    }
});

/**
 * @desc    Abrir un incidente (acción incidente_abrir en n8n)
 * @route   POST /api/network-ops/acciones/incidente-abrir
 */
const postIncidenteAbrir = asyncHandler(async (req, res) => {
    const abrirCheck = validateIncidenteAbrir(req.body);
    if (!abrirCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_INCIDENTE_ABRIR',
            message: abrirCheck.message,
        });
    }

    const { usuario, userId, username, userRole } = auditUser(req);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    try {
        const result = await runPanelAccion(
            'incidente_abrir',
            {
                tipo: abrirCheck.tipo,
                gravedad: abrirCheck.gravedad,
                equipo: abrirCheck.equipo,
                nota: abrirCheck.nota,
            },
            usuario,
            resolveNetworkOpsRol(req.user)
        );
        const codigo =
            result.data && result.data.codigo != null ? String(result.data.codigo) : '';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_incidente_abrir',
            `Incidente abierto (${abrirCheck.tipo}, ${abrirCheck.gravedad})`,
            'network_ops',
            null,
            null,
            {
                tipo: abrirCheck.tipo,
                gravedad: abrirCheck.gravedad,
                codigo,
                resultado: 'ok',
            }
        );

        return res.status(200).json({
            ok: true,
            data: result.data || {},
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_incidente_abrir',
            `Incidente abrir falló (${errorCode})`,
            'network_ops',
            null,
            null,
            {
                tipo: abrirCheck.tipo,
                gravedad: abrirCheck.gravedad,
                codigo: '',
                resultado: String(errorCode),
            }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al abrir el incidente.',
        });
    }
});

/**
 * @desc    Guardar un incidente (acción incidente_guardar en n8n)
 * @route   POST /api/network-ops/acciones/incidente-guardar
 */
const postIncidenteGuardar = asyncHandler(async (req, res) => {
    const guardarCheck = validateIncidenteGuardar(req.body);
    if (!guardarCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_INCIDENTE_GUARDAR',
            message: guardarCheck.message,
        });
    }

    const { usuario, userId, username, userRole } = auditUser(req);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    try {
        await runPanelAccion(
            'incidente_guardar',
            {
                codigo: guardarCheck.codigo,
                estado: guardarCheck.estado,
                pasos: guardarCheck.pasos,
                notas: guardarCheck.notas,
                evento: guardarCheck.evento,
                detalle: guardarCheck.detalle,
            },
            usuario,
            resolveNetworkOpsRol(req.user)
        );

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_incidente_guardar',
            `Incidente ${guardarCheck.codigo} → ${guardarCheck.estado}`,
            'network_ops',
            null,
            null,
            {
                codigo: guardarCheck.codigo,
                estado: guardarCheck.estado,
                evento: guardarCheck.evento,
                resultado: 'ok',
            }
        );

        return res.status(200).json({
            ok: true,
            msg: 'Listo',
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_incidente_guardar',
            `Incidente ${guardarCheck.codigo} falló (${errorCode})`,
            'network_ops',
            null,
            null,
            {
                codigo: guardarCheck.codigo,
                estado: guardarCheck.estado,
                evento: guardarCheck.evento,
                resultado: String(errorCode),
            }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al guardar el incidente.',
        });
    }
});

/**
 * @desc    Cargar nombres sugeridos en Omada (acción nombrar en n8n)
 * @route   POST /api/network-ops/acciones/nombrar
 */
const postNombrar = asyncHandler(async (req, res) => {
    const nombrarCheck = validateNombrar(req.body);
    if (!nombrarCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_NOMBRAR',
            message: nombrarCheck.message,
        });
    }

    const { usuario, userId, username, userRole } = auditUser(req);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    const cantidad = nombrarCheck.nombres.length;

    try {
        const result = await runPanelAccion(
            'nombrar',
            { nombres: nombrarCheck.nombres },
            usuario,
            resolveNetworkOpsRol(req.user)
        );

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_nombrar',
            `Nombres cargados en Omada (${cantidad})`,
            'network_ops',
            null,
            null,
            { cantidad, resultado: 'ok' }
        );

        return res.status(200).json({
            ok: true,
            data: result.data || {},
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_nombrar',
            `Nombrar falló (${errorCode})`,
            'network_ops',
            null,
            null,
            { cantidad, resultado: String(errorCode) }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al cargar los nombres.',
        });
    }
});

/**
 * @desc    Quitar un caso aprendido (acción conocimiento_quitar en n8n)
 * @route   POST /api/network-ops/acciones/conocimiento-quitar
 */
const postConocimientoQuitar = asyncHandler(async (req, res) => {
    const conCheck = validateConocimientoQuitar(req.body);
    if (!conCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_CONOCIMIENTO',
            message: conCheck.message,
        });
    }

    const { usuario, userId, username, userRole } = auditUser(req);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    try {
        await runPanelAccion(
            'conocimiento_quitar',
            { id: conCheck.id, texto: conCheck.texto },
            usuario,
            resolveNetworkOpsRol(req.user)
        );

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_conocimiento_quitar',
            `Conocimiento #${conCheck.id} quitado`,
            'network_ops',
            null,
            null,
            { id: conCheck.id, resultado: 'ok' }
        );

        return res.status(200).json({
            ok: true,
            msg: 'Listo: se vuelve a avisar',
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_conocimiento_quitar',
            `Conocimiento #${conCheck.id} falló (${errorCode})`,
            'network_ops',
            null,
            null,
            { id: conCheck.id, resultado: String(errorCode) }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al quitar el caso aprendido.',
        });
    }
});

function auditWifiDetalle(check, resultado) {
    /** @type {Record<string, unknown>} */
    const detalle = { op: check.op, resultado };
    if (check.campos.ssid != null) detalle.ssid = check.campos.ssid;
    if (check.campos.mac != null) detalle.mac = check.campos.mac;
    if (check.campos.id != null) detalle.id = check.campos.id;
    return detalle;
}

/**
 * @desc    Operación Wi-Fi (acción wifi en n8n, salvo codigo_nuevo)
 * @route   POST /api/network-ops/acciones/wifi
 */
const postWifiAccion = asyncHandler(async (req, res) => {
    const wifiCheck = validateWifiAccion(req.body);
    if (!wifiCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_WIFI',
            message: wifiCheck.message,
        });
    }

    const { usuario, userId, username, userRole } = auditUser(req);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    const payload = { op: wifiCheck.op, ...wifiCheck.campos };

    try {
        const result = await runPanelAccion(
            'wifi',
            payload,
            usuario,
            resolveNetworkOpsRol(req.user)
        );

        await logActivity(
            userId,
            username,
            userRole,
            `network_ops_wifi_${wifiCheck.op}`,
            `Wi-Fi ${wifiCheck.op}`,
            'network_ops',
            null,
            null,
            auditWifiDetalle(wifiCheck, 'ok')
        );

        return res.status(200).json({
            ok: true,
            msg: result.msg || 'Listo',
            data: result.data || {},
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            `network_ops_wifi_${wifiCheck.op}`,
            `Wi-Fi ${wifiCheck.op} falló (${errorCode})`,
            'network_ops',
            null,
            null,
            auditWifiDetalle(wifiCheck, String(errorCode))
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al aplicar la operación de Wi-Fi.',
        });
    }
});

/**
 * @desc    Desbloquear una IP en un equipo (acción desbloquear en n8n)
 * @route   POST /api/network-ops/acciones/desbloquear
 */
const postDesbloquear = asyncHandler(async (req, res) => {
    const desCheck = validateDesbloquear(req.body);
    if (!desCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_DESBLOQUEAR',
            message: desCheck.message,
        });
    }

    const { usuario, userId, username, userRole } = auditUser(req);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    try {
        const result = await runPanelAccion(
            'desbloquear',
            {
                id: desCheck.id,
                ip: desCheck.ip,
                agente: desCheck.agente,
                agente_id: desCheck.agente_id,
            },
            usuario,
            resolveNetworkOpsRol(req.user)
        );

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_desbloquear',
            `Desbloquear ${desCheck.ip} en ${desCheck.agente}`,
            'network_ops',
            null,
            null,
            {
                id: desCheck.id,
                ip: desCheck.ip,
                agente: desCheck.agente,
                resultado: 'ok',
            }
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
            'network_ops_desbloquear',
            `Desbloquear ${desCheck.ip} falló (${errorCode})`,
            'network_ops',
            null,
            null,
            {
                id: desCheck.id,
                ip: desCheck.ip,
                agente: desCheck.agente,
                resultado: String(errorCode),
            }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al desbloquear la IP.',
        });
    }
});

/**
 * @desc    Marcar un bloqueo como desbloqueado a mano (acción bloqueo en n8n)
 * @route   POST /api/network-ops/acciones/bloqueo
 */
const postBloqueo = asyncHandler(async (req, res) => {
    const bloqCheck = validateBloqueo(req.body);
    if (!bloqCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_BLOQUEO',
            message: bloqCheck.message,
        });
    }

    const { usuario, userId, username, userRole } = auditUser(req);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    try {
        const result = await runPanelAccion(
            'bloqueo',
            {
                id: bloqCheck.id,
                ip: bloqCheck.ip,
                agente: bloqCheck.agente,
                notas: bloqCheck.notas,
            },
            usuario,
            resolveNetworkOpsRol(req.user)
        );

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_bloqueo',
            `Bloqueo #${bloqCheck.id} marcado como desbloqueado`,
            'network_ops',
            null,
            null,
            {
                id: bloqCheck.id,
                ip: bloqCheck.ip,
                agente: bloqCheck.agente,
                resultado: 'ok',
            }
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
            'network_ops_bloqueo',
            `Bloqueo #${bloqCheck.id} falló (${errorCode})`,
            'network_ops',
            null,
            null,
            {
                id: bloqCheck.id,
                ip: bloqCheck.ip,
                agente: bloqCheck.agente,
                resultado: String(errorCode),
            }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al marcar el bloqueo.',
        });
    }
});

/** Auditoría del alta VPN: sin nombre, email ni notas. */
function auditVpnAltaDetalle(campos, resultado, ip) {
    /** @type {Record<string, unknown>} */
    const detalle = {
        grupo: campos.grupo,
        enviar_a: campos.enviar_a,
        vence: campos.vence,
        resultado,
    };
    if (typeof ip === 'string' && /^[0-9A-Fa-f.:/]{1,50}$/.test(ip)) detalle.ip = ip;
    return detalle;
}

/**
 * @desc    Crear un acceso VPN (acción vpn_alta en n8n)
 * @route   POST /api/network-ops/acciones/vpn-alta
 */
const postVpnAlta = asyncHandler(async (req, res) => {
    const { usuario, userId, username, userRole } = auditUser(req);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    const grupos = await gruposVpnPermitidos(usuario, resolveNetworkOpsRol(req.user));
    const altaCheck = validateVpnAlta(req.body, grupos);
    if (!altaCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_VPN_ALTA',
            message: altaCheck.message,
        });
    }

    const { campos } = altaCheck;

    try {
        const result = await runPanelAccion(
            'vpn_alta',
            campos,
            usuario,
            resolveNetworkOpsRol(req.user)
        );
        const data = result.data || {};

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_vpn_alta',
            `Acceso VPN creado (${campos.grupo})`,
            'network_ops',
            null,
            null,
            auditVpnAltaDetalle(campos, 'ok', data.ip)
        );

        return res.status(200).json({
            ok: true,
            msg: result.msg || 'Listo',
            data,
        });
    } catch (err) {
        const status = err.statusCode || 502;
        const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_vpn_alta',
            `Alta de acceso VPN (${campos.grupo}) falló (${errorCode})`,
            'network_ops',
            null,
            null,
            auditVpnAltaDetalle(campos, String(errorCode))
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al crear el acceso VPN.',
        });
    }
});

/**
 * @desc    Dar de baja un acceso VPN (acción vpn_baja en n8n)
 * @route   POST /api/network-ops/acciones/vpn-baja
 */
const postVpnBaja = asyncHandler(async (req, res) => {
    const bajaCheck = validateVpnBaja(req.body);
    if (!bajaCheck.ok) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_VPN_BAJA',
            message: bajaCheck.message,
        });
    }

    const { usuario, userId, username, userRole } = auditUser(req);
    if (!usuario) {
        return res.status(400).json({
            ok: false,
            error: 'USUARIO_MISSING',
            message: 'No se pudo determinar el usuario para x-usuario.',
        });
    }

    try {
        const result = await runPanelAccion(
            'vpn_baja',
            { id: bajaCheck.id, motivo: bajaCheck.motivo },
            usuario,
            resolveNetworkOpsRol(req.user)
        );

        await logActivity(
            userId,
            username,
            userRole,
            'network_ops_vpn_baja',
            `Acceso VPN #${bajaCheck.id} dado de baja`,
            'network_ops',
            null,
            null,
            { id: bajaCheck.id, resultado: 'ok' }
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
            'network_ops_vpn_baja',
            `Baja de acceso VPN #${bajaCheck.id} falló (${errorCode})`,
            'network_ops',
            null,
            null,
            { id: bajaCheck.id, resultado: String(errorCode) }
        );

        return res.status(status).json({
            ok: false,
            error: errorCode,
            message: err.message || 'Error al dar de baja el acceso VPN.',
        });
    }
});

/**
 * Handler de una acción de navegación. Sin `auditoria` es lectura: responde
 * `{ ok, data }` y no se registra. Con `auditoria` responde `{ ok, msg }`.
 * Si `opciones.data` es true, responde `{ ok, data }` aunque se audite.
 * @param {string} accion
 * @param {(payload: object) => any} validar
 * @param {string} errorMsg
 * @param {(check: any) => { texto: string, detalle: Record<string, unknown> }} [auditoria]
 * @param {{ data?: boolean }} [opciones]
 */
function crearPostNavegacion(accion, validar, errorMsg, auditoria, opciones) {
    return asyncHandler(async (req, res) => {
        const check = validar(req.body);
        if (!check.ok) {
            return res.status(400).json({
                ok: false,
                error: `INVALID_${accion.toUpperCase()}`,
                message: check.message,
            });
        }

        const { usuario, userId, username, userRole } = auditUser(req);
        if (!usuario) {
            return res.status(400).json({
                ok: false,
                error: 'USUARIO_MISSING',
                message: 'No se pudo determinar el usuario para x-usuario.',
            });
        }

        const audit = auditoria ? auditoria(check) : null;
        const registrar = (texto, resultado) =>
            logActivity(
                userId,
                username,
                userRole,
                `network_ops_${accion}`,
                texto,
                'network_ops',
                null,
                null,
                { ...audit.detalle, resultado }
            );

        try {
            const result = await runPanelAccion(
                accion,
                check.campos,
                usuario,
                resolveNetworkOpsRol(req.user)
            );

            if (!audit) {
                if (opciones && opciones.data === false) {
                    return res.status(200).json({ ok: true, msg: result.msg || 'Listo' });
                }
                return res.status(200).json({ ok: true, data: result.data || {} });
            }

            await registrar(audit.texto, 'ok');
            if (opciones && opciones.data) {
                return res.status(200).json({ ok: true, data: result.data || {} });
            }
            return res.status(200).json({ ok: true, msg: result.msg || 'Listo' });
        } catch (err) {
            const status = err.statusCode || 502;
            const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

            if (audit) {
                await registrar(`${audit.texto} falló (${errorCode})`, String(errorCode));
            }

            return res.status(status).json({
                ok: false,
                error: errorCode,
                message: err.message || errorMsg,
            });
        }
    });
}

/** @route POST /api/network-ops/acciones/sitios (lectura) */
const postSitios = crearPostNavegacion('sitios', validateSitios, 'Error al consultar los sitios.');

/** @route POST /api/network-ops/acciones/reglas (lectura) */
const postReglas = crearPostNavegacion('reglas', validateReglas, 'Error al consultar las reglas.');

/** @route POST /api/network-ops/acciones/categoria */
const postCategoria = crearPostNavegacion(
    'categoria',
    validateCategoria,
    'Error al cambiar la categoría.',
    ({ campos }) => ({
        texto: `Categoría de ${campos.dominio}: ${campos.categoria}`,
        detalle: { dominio: campos.dominio, categoria: campos.categoria },
    })
);

/** @route POST /api/network-ops/acciones/regla-nueva (auditoría sin usuario ni nota) */
const postReglaNueva = crearPostNavegacion(
    'regla_nueva',
    validateReglaNueva,
    'Error al agregar la regla.',
    ({ campos }) => ({
        texto: `Regla de sitios en ${campos.equipo}: ${campos.regla} ${campos.valor}`,
        detalle: {
            equipo: campos.equipo,
            tipo: campos.tipo,
            regla: campos.regla,
            valor: campos.valor,
            con_usuario: campos.usuario ? 'sí' : 'no',
        },
    })
);

/** @route POST /api/network-ops/acciones/regla-quitar (auditoría sin usuario) */
const postReglaQuitar = crearPostNavegacion(
    'regla_quitar',
    validateReglaQuitar,
    'Error al quitar la regla.',
    ({ campos, equipo }) => ({
        texto: `Quitar regla de sitios #${campos.id} en ${equipo}`,
        detalle: { id: campos.id, equipo },
    })
);

/** @route POST /api/network-ops/acciones/filtro-ya (orden a la PC) */
const postFiltroYa = crearPostNavegacion(
    'filtro_ya',
    validateFiltroYa,
    'Error al pedir que la PC aplique las reglas.',
    ({ campos }) => ({
        texto: `Aplicar reglas de sitios en ${campos.agente}`,
        detalle: { agente: campos.agente },
    })
);

/** Órdenes cuyo `valor` se audita. Cuenta local y rutas de archivo quedan afuera. */
const ORDENES_PC_AUDITAR_VALOR = ['programas_pc', 'terminar_proceso_pc', 'reiniciar_proceso_pc'];
/** Lecturas de órdenes a PCs: no se auditan. */
const ORDENES_PC_SIN_AUDITAR = Object.freeze([
    'lista_leer',
    'mensajes_pc_leer',
    'mensajes_visto',
    'instalados_pc',
    'analizar_programas',
    'explicar_programa',
]);

/** Auditoría de una orden a una PC: sin texto del mensaje, motivo, apellido ni sector. */
function auditoriaOrdenPc(accion, campos) {
    if (accion === 'prog_bloq_agregar' || accion === 'prog_bloq_quitar') {
        return {
            texto: `Programas bloqueados: ${accion} ${campos.programa}`,
            detalle: { programa: campos.programa },
        };
    }
    if (accion === 'autorizacion_resolver') {
        /** @type {Record<string, unknown>} */
        const detalle = { estado: campos.estado };
        if (campos.nuevo === true) detalle.nuevo = true;
        else detalle.codigo = campos.codigo;
        if (campos.accion_pedida !== undefined) detalle.accion_pedida = campos.accion_pedida;
        if (campos.equipo !== undefined) detalle.equipo = campos.equipo;
        return { texto: `Autorización: ${campos.estado}`, detalle };
    }
    if (accion === 'nombre_pc_guardar' || accion === 'nombre_pc_renombrar') {
        /** @type {Record<string, unknown>} */
        const detalle = {
            agente_id: campos.agente_id,
            nombre_actual: campos.nombre_actual,
            tipo: campos.tipo,
        };
        if (campos.estado !== undefined) detalle.estado = campos.estado;
        return { texto: `Nombre de equipo: ${accion}`, detalle };
    }
    const pc = campos.pc || campos.agente;
    /** @type {Record<string, unknown>} */
    const detalle = { agente_id: campos.agente_id, pc };
    if (campos.modo !== undefined) detalle.modo = campos.modo;
    if (campos.minutos !== undefined) detalle.minutos = campos.minutos;
    if (campos.valor !== undefined && ORDENES_PC_AUDITAR_VALOR.includes(accion)) {
        detalle.valor = campos.valor;
    }
    if (accion === 'desinstalar_pc' && typeof campos.valor === 'string') {
        detalle.valor = Buffer.from(campos.valor, 'base64').toString('utf8');
    }
    return { texto: `Orden a ${pc}: ${accion}${campos.modo ? ` (${campos.modo})` : ''}`, detalle };
}

const ORDEN_PC_HANDLERS = new Map(
    ORDENES_PC.map((accion) => [
        accion,
        crearPostNavegacion(
            accion,
            (payload) => validateOrdenPc(accion, payload),
            'Error al enviar la orden a la PC.',
            ORDENES_PC_SIN_AUDITAR.includes(accion)
                ? undefined
                : ({ campos }) => auditoriaOrdenPc(accion, campos),
            { data: ORDENES_PC_CON_DATA.includes(accion) }
        ),
    ])
);

/**
 * @desc    Órdenes a PCs: una sola ruta, `accion` contra la lista fija ORDENES_PC
 * @route   POST /api/network-ops/acciones/orden-pc
 */
const postOrdenPc = (req, res, next) => {
    const handler = ORDEN_PC_HANDLERS.get(req.body && req.body.accion);
    if (!handler) {
        return res.status(400).json({
            ok: false,
            error: 'INVALID_ACCION',
            message: 'Acción no permitida.',
        });
    }
    return handler(req, res, next);
};

/**
 * Acción de administrador: 403 antes de validar o llamar al panel.
 * @param {string} accion
 * @param {(payload: object, usuario?: string) => any} validar
 * @param {string} errorMsg
 * @param {(check: any) => { texto: string, detalle: Record<string, unknown> }} auditoria
 */
function crearPostAdmin(accion, validar, errorMsg, auditoria) {
    return asyncHandler(async (req, res) => {
        if (resolveNetworkOpsRol(req.user) !== 'administrador') {
            return res.status(403).json({
                ok: false,
                error: 'FORBIDDEN',
                message: MSG_SOLO_ADMIN_NETWORK_OPS,
            });
        }

        const { usuario, userId, username, userRole } = auditUser(req);
        if (!usuario) {
            return res.status(400).json({
                ok: false,
                error: 'USUARIO_MISSING',
                message: 'No se pudo determinar el usuario para x-usuario.',
            });
        }

        const check = validar(req.body, usuario);
        if (!check.ok) {
            return res.status(400).json({
                ok: false,
                error: `INVALID_${accion.toUpperCase()}`,
                message: check.message,
            });
        }

        const audit = auditoria(check);

        try {
            const result = await runPanelAccion(
                accion,
                check.campos,
                usuario,
                resolveNetworkOpsRol(req.user)
            );

            await logActivity(
                userId,
                username,
                userRole,
                `network_ops_${accion}`,
                audit.texto,
                'network_ops',
                null,
                null,
                { ...audit.detalle, resultado: 'ok' }
            );

            return res.status(200).json({ ok: true, msg: result.msg || 'Listo' });
        } catch (err) {
            const status = err.statusCode || 502;
            const errorCode = err.code != null ? err.code : 'NETWORK_OPS_ACTION_ERROR';

            await logActivity(
                userId,
                username,
                userRole,
                `network_ops_${accion}`,
                `${audit.texto} falló (${errorCode})`,
                'network_ops',
                null,
                null,
                { ...audit.detalle, resultado: String(errorCode) }
            );

            return res.status(status).json({
                ok: false,
                error: errorCode,
                message: err.message || errorMsg,
            });
        }
    });
}

/** @route POST /api/network-ops/acciones/usuario-guardar */
const postUsuarioGuardar = crearPostAdmin(
    'usuario_guardar',
    (payload, usuario) => validateUsuarioGuardar(payload, usuario),
    'Error al guardar el usuario.',
    ({ campos }) => ({
        texto: `Usuario ${campos.id == null ? 'nuevo' : `#${campos.id}`} (${campos.usuario})`,
        detalle: {
            id: campos.id == null ? 'nuevo' : campos.id,
            usuario: campos.usuario,
            admin: campos.admin,
            rol: campos.rol,
            activo: campos.activo,
        },
    })
);

/** @route POST /api/network-ops/acciones/tipo-crear */
const postTipoCrear = crearPostAdmin(
    'tipo_crear',
    (payload) => validateTipoCrear(payload),
    'Error al crear el tipo de acceso.',
    ({ campos }) => ({
        texto: `Tipo de acceso VPN ${campos.nombre}`,
        detalle: {
            nombre: campos.nombre,
            rutas: campos.rutas.split(',').filter((p) => p.trim()).length,
        },
    })
);

/** @route POST /api/network-ops/acciones/cat-equipo-guardar */
const postCatEquipoGuardar = crearPostAdmin(
    'cat_equipo_guardar',
    (payload) => validateCatEquipoGuardar(payload),
    'Error al guardar la categoría.',
    ({ campos }) => ({
        texto: `Categoría de ${campos.mac}: ${campos.categoria}`,
        detalle: { mac: campos.mac, categoria: campos.categoria, tipo: campos.tipo },
    })
);

/** @route POST /api/network-ops/acciones/cat-equipo-borrar */
const postCatEquipoBorrar = crearPostAdmin(
    'cat_equipo_borrar',
    (payload) => validateCatEquipoBorrar(payload),
    'Error al quitar la categoría.',
    ({ campos }) => ({
        texto: `Quitar categoría de ${campos.mac}`,
        detalle: { mac: campos.mac },
    })
);

module.exports = {
    getNetworkOpsAccess,
    getNetworkOpsResource,
    listNetworkOpsRecursos,
    postWifiCodigo,
    postAlertaEstado,
    postAlertaDetalle,
    postAlertaReavisar,
    postRedBuscar,
    postSwitch,
    postRedEquipo,
    postLecturaPanel,
    postTelefonoGuardar,
    postIncidenteAbrir,
    postIncidenteGuardar,
    postNombrar,
    postConocimientoQuitar,
    postWifiAccion,
    postDesbloquear,
    postBloqueo,
    postVpnAlta,
    postVpnBaja,
    postSitios,
    postReglas,
    postCategoria,
    postReglaNueva,
    postReglaQuitar,
    postFiltroYa,
    postOrdenPc,
    postUsuarioGuardar,
    postTipoCrear,
    postCatEquipoGuardar,
    postCatEquipoBorrar,
};
