// backend/src/routes/authRoutes.js
const express = require('express');
const router = express.Router();
// Importa las funciones del controlador de autenticación desde el archivo correcto
const { registerUser, loginUser, getMe, refreshTokenHandler, activateAccount, validateInvitationToken, setPasswordFromInvitation, saveFcmToken } = require('../controllers/authController');
// Importa el middleware de protección de rutas, ahora como 'authenticateToken'
const { authenticateToken } = require('../middleware/authMiddleware'); // <-- ¡CAMBIO AQUÍ!
const { registerRateLimit } = require('../middleware/authRateLimitMiddleware');

// Rutas de autenticación (públicas)
// POST a /api/auth/register para registrar un nuevo usuario
router.post('/register', registerRateLimit, registerUser);
// POST a /api/auth/login para iniciar sesión
router.post('/login', loginUser);
// POST a /api/auth/refresh para renovar el token sin volver a loguearse (recibe refreshToken en body)
router.post('/refresh', refreshTokenHandler);

router.post('/activate', activateAccount);
router.get('/validate-invitation/:token', validateInvitationToken);
router.post('/supplier-set-password', setPasswordFromInvitation);
router.post('/set-password/:token', setPasswordFromInvitation);

// Ruta de perfil del usuario logueado (protegida)
// GET a /api/auth/me para obtener los datos del usuario autenticado
// Esta ruta requiere que el usuario esté autenticado, por eso usa el middleware 'authenticateToken'
router.get('/me', authenticateToken, getMe);
router.put('/me/fcm-token', authenticateToken, saveFcmToken);

// Exporta el router para que pueda ser utilizado en app.js
module.exports = router;
