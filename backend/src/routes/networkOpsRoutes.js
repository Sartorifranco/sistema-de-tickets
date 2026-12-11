const express = require('express');
const router = express.Router();
const {
    getNetworkOpsAccess,
    getNetworkOpsResource,
    listNetworkOpsRecursos,
} = require('../controllers/networkOpsController');
const { authenticateToken, authorizeAccess } = require('../middleware/authMiddleware');
const { requireInternalNetwork } = require('../middleware/internalNetworkMiddleware');
const { PERMISSION_KEYS: P } = require('../constants/permissions');

const staffNetworkOps = authorizeAccess(['admin', 'agent'], {
    adminPermissions: [P.MONITORING_NETWORK_OPS],
});

// Chequeo de acceso (IP) sin exigir red interna: sirve para ocultar/mostrar el módulo en el front
router.get('/access', authenticateToken, staffNetworkOps, getNetworkOpsAccess);

router.get('/', authenticateToken, staffNetworkOps, requireInternalNetwork, listNetworkOpsRecursos);

router.get(
    '/:recurso',
    authenticateToken,
    staffNetworkOps,
    requireInternalNetwork,
    getNetworkOpsResource
);

module.exports = router;
