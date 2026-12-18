const express = require('express');
const router = express.Router();
const { getReports, getAgentReports } = require('../controllers/reportController');
const { authenticateToken, authorizeAccess } = require('../middleware/authMiddleware');
const { PERMISSION_KEYS: P } = require('../constants/permissions');

router.use(authenticateToken);
router.use(authorizeAccess(['admin', 'agent'], { adminPermissions: [P.REPORTS_VIEW] }));

router.get('/agents', getAgentReports);
router.get('/', getReports);

module.exports = router;
