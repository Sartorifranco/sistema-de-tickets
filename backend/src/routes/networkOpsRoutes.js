const express = require('express');
const router = express.Router();
const {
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
} = require('../controllers/networkOpsController');
const { authenticateToken, authorizeAccess } = require('../middleware/authMiddleware');
const { requireInternalNetwork } = require('../middleware/internalNetworkMiddleware');
const { requireMfaSession } = require('../middleware/mfaMiddleware');
const { PERMISSION_KEYS: P } = require('../constants/permissions');

const staffNetworkOps = authorizeAccess(['admin', 'agent'], {
    adminPermissions: [P.MONITORING_NETWORK_OPS],
});

// Desde IP pública todo el módulo responde 404 (incluso sin sesión).
router.use(requireInternalNetwork);

// El front lo usa para mostrar el módulo en el menú: 200 = disponible, 404 = no existe.
// No exige sesión MFA verificada; la respuesta incluye el estado de doble factor.
router.get('/access', authenticateToken, staffNetworkOps, getNetworkOpsAccess);

router.get('/', authenticateToken, staffNetworkOps, requireMfaSession, listNetworkOpsRecursos);

// Acciones: declarar ANTES de /:recurso
router.post(
    '/acciones/wifi-codigo',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postWifiCodigo
);
router.post(
    '/acciones/alerta-estado',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postAlertaEstado
);
router.post(
    '/acciones/alerta-detalle',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postAlertaDetalle
);
router.post(
    '/acciones/alerta-reavisar',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postAlertaReavisar
);
router.post(
    '/acciones/red-buscar',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postRedBuscar
);
router.post(
    '/acciones/lectura',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postLecturaPanel
);
router.post(
    '/acciones/switch',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postSwitch
);
router.post(
    '/acciones/red-equipo',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postRedEquipo
);
router.post(
    '/acciones/telefono-guardar',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postTelefonoGuardar
);
router.post(
    '/acciones/incidente-abrir',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postIncidenteAbrir
);
router.post(
    '/acciones/incidente-guardar',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postIncidenteGuardar
);
router.post(
    '/acciones/nombrar',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postNombrar
);
router.post(
    '/acciones/conocimiento-quitar',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postConocimientoQuitar
);
router.post(
    '/acciones/wifi',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postWifiAccion
);
router.post(
    '/acciones/desbloquear',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postDesbloquear
);
router.post(
    '/acciones/bloqueo',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postBloqueo
);
router.post(
    '/acciones/vpn-alta',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postVpnAlta
);
router.post(
    '/acciones/vpn-baja',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postVpnBaja
);
router.post(
    '/acciones/sitios',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postSitios
);
router.post(
    '/acciones/reglas',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postReglas
);
router.post(
    '/acciones/categoria',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postCategoria
);
router.post(
    '/acciones/regla-nueva',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postReglaNueva
);
router.post(
    '/acciones/regla-quitar',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postReglaQuitar
);
router.post(
    '/acciones/filtro-ya',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postFiltroYa
);
router.post(
    '/acciones/orden-pc',
    authenticateToken,
    staffNetworkOps,
    requireMfaSession,
    postOrdenPc
);

router.get('/:recurso', authenticateToken, staffNetworkOps, requireMfaSession, getNetworkOpsResource);

module.exports = router;
