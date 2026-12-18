const express = require('express');
const router = express.Router();
const {
    createUser,
    resendUserActivation,
    getAllUsers,
    getUserById,
    updateUser,
    deleteUser,
    getAgentStats,
    changePassword,
    adminResetPassword,
    getAgents,
    getAgentActiveTickets,
    getMyNotificationPreferences,
    updateMyNotificationPreferences,
} = require('../controllers/userController');
const { resetUserMfa } = require('../controllers/mfaController');
const { authenticateToken, authorizeAccess } = require('../middleware/authMiddleware');
const { PERMISSION_KEYS: P } = require('../constants/permissions');

router.use(authenticateToken);

/** Agentes con tickets.view necesitan listar usuarios/agentes para filtros y alta de tickets */
const staffUsersReadAccess = {
    adminPermissions: [P.USERS_VIEW],
    agentPermissions: [P.USERS_VIEW, P.TICKETS_VIEW],
    permissionMode: 'any',
};

router
    .route('/')
    .get(authorizeAccess(['admin', 'agent'], staffUsersReadAccess), getAllUsers)
    .post(authorizeAccess(['admin', 'agent'], { adminPermissions: [P.USERS_CREATE] }), createUser);

router.route('/agents').get(authorizeAccess(['admin', 'agent'], staffUsersReadAccess), getAgents);

router
    .route('/me/notification-preferences')
    .get(getMyNotificationPreferences)
    .put(updateMyNotificationPreferences);

/** Rutas literales antes de /:id — si no, PUT /change-password matchea como id y exige users.edit */
router.put('/change-password', changePassword);
router.post(
    '/resend-activation',
    authorizeAccess(['admin'], { adminPermissions: [P.USERS_CREATE] }),
    resendUserActivation
);

router.get('/:id/stats', authorizeAccess(['admin', 'agent'], { adminPermissions: [P.USERS_VIEW] }), getAgentStats);
router.put(
    '/:id/reset-password',
    authorizeAccess(['admin'], { adminPermissions: [P.USERS_RESET_PASSWORD] }),
    adminResetPassword
);
router.post('/:id/mfa/reset', resetUserMfa);
router.get(
    '/:id/active-tickets',
    authorizeAccess(['admin', 'agent'], { adminPermissions: [P.TICKETS_VIEW] }),
    getAgentActiveTickets
);

router
    .route('/:id')
    .get(authorizeAccess(['admin', 'agent'], { adminPermissions: [P.USERS_VIEW] }), getUserById)
    .put(authorizeAccess(['admin'], { adminPermissions: [P.USERS_EDIT] }), updateUser)
    .delete(authorizeAccess(['admin'], { adminPermissions: [P.USERS_DELETE] }), deleteUser);

module.exports = router;
