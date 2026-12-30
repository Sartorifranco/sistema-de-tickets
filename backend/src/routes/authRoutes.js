// backend/src/routes/authRoutes.js
const express = require('express');
const router = express.Router();
const {
    registerUser,
    loginUser,
    getMe,
    refreshTokenHandler,
    activateAccount,
    validateInvitationToken,
    setPasswordFromInvitation,
    saveFcmToken,
} = require('../controllers/authController');
const {
    forgotPassword,
    validateResetPasswordToken,
    resetPassword,
} = require('../controllers/passwordResetController');
const {
    verifyMfaLogin,
    getMfaStatus,
    setupMfa,
    enableMfa,
} = require('../controllers/mfaController');
const { authenticateToken } = require('../middleware/authMiddleware');

router.post('/register', registerUser);
router.post('/login', loginUser);
router.post('/refresh', refreshTokenHandler);

router.post('/activate', activateAccount);
router.get('/validate-invitation/:token', validateInvitationToken);
router.post('/supplier-set-password', setPasswordFromInvitation);
router.post('/set-password/:token', setPasswordFromInvitation);

router.post('/forgot-password', forgotPassword);
router.get('/reset-password/validate', validateResetPasswordToken);
router.post('/reset-password', resetPassword);

router.post('/mfa/verify', verifyMfaLogin);
router.get('/mfa/status', authenticateToken, getMfaStatus);
router.post('/mfa/setup', authenticateToken, setupMfa);
router.post('/mfa/enable', authenticateToken, enableMfa);

router.get('/me', authenticateToken, getMe);
router.put('/me/fcm-token', authenticateToken, saveFcmToken);

module.exports = router;
