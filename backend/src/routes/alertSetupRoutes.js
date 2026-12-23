const express = require('express');
const router = express.Router();
const { authenticateToken, authorize } = require('../middleware/authMiddleware');
const {
    getSetupStatus,
    sendEmailCode,
    verifyEmailCode,
} = require('../controllers/alertSetupController');

router.use(authenticateToken);
router.use(authorize(['admin', 'agent']));

router.get('/status', getSetupStatus);
router.post('/email/send-code', sendEmailCode);
router.post('/email/verify', verifyEmailCode);

module.exports = router;
