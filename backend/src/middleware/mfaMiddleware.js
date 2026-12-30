const {
    userRequiresMfa,
    isUserMfaEnabled,
} = require('../services/mfaService');

/**
 * Exige sesión verificada con doble factor para Operaciones de Red.
 * Si el usuario no requiere MFA, deja pasar (no debería llegar con el permiso).
 */
const requireMfaSession = async (req, res, next) => {
    try {
        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: 'No autorizado.',
                code: 'NO_TOKEN',
            });
        }

        if (!userRequiresMfa(req.user)) {
            return next();
        }

        if (req.user.mfa_verified === true) {
            return next();
        }

        const enabled = await isUserMfaEnabled(req.user.id);
        return res.status(403).json({
            success: false,
            message: enabled
                ? 'Debés verificar el doble factor para acceder a Operaciones de Red.'
                : 'Debés activar el doble factor para acceder a Operaciones de Red.',
            code: enabled ? 'MFA_REQUIRED' : 'MFA_SETUP_REQUIRED',
        });
    } catch (err) {
        return next(err);
    }
};

module.exports = {
    requireMfaSession,
};
