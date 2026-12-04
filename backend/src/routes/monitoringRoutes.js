const express = require('express');
const router = express.Router();
const { getRealtimeMonitoring, getMonitoringDiagnostics } = require('../controllers/monitoringController');
const { getEquipos } = require('../controllers/equipmentMonitoringController');
const { authenticateToken, authorizeAccess } = require('../middleware/authMiddleware');
const { PERMISSION_KEYS: P } = require('../constants/permissions');

router.get(
    '/realtime',
    authenticateToken,
    authorizeAccess(['admin', 'agent'], { adminPermissions: [P.MONITORING_REALTIME] }),
    getRealtimeMonitoring
);

router.get(
    '/diagnostics',
    authenticateToken,
    authorizeAccess(['admin', 'agent'], { adminPermissions: [P.MONITORING_REALTIME] }),
    getMonitoringDiagnostics
);

router.get(
    '/equipos',
    authenticateToken,
    authorizeAccess(['admin', 'agent'], { adminPermissions: [P.MONITORING_EQUIPOS] }),
    getEquipos
);

module.exports = router;
