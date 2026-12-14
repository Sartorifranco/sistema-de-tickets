const express = require('express');
const router = express.Router();
const {
    getNetworkOpsAccess,
    getNetworkOpsResource,
    listNetworkOpsRecursos,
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

router.get('/:recurso', authenticateToken, staffNetworkOps, requireMfaSession, getNetworkOpsResource);

module.exports = router;
