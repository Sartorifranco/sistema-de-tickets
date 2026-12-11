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

// Desde IP pública todo el módulo responde 404 (incluso sin sesión).
router.use(requireInternalNetwork);

// El front lo usa para mostrar el módulo en el menú: 200 = disponible, 404 = no existe.
router.get('/access', authenticateToken, staffNetworkOps, getNetworkOpsAccess);

router.get('/', authenticateToken, staffNetworkOps, listNetworkOpsRecursos);

router.get('/:recurso', authenticateToken, staffNetworkOps, getNetworkOpsResource);

module.exports = router;
