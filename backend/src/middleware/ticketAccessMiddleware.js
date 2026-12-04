const pool = require('../config/db');

const OWNER_ONLY_ROLES = ['client', 'boss', 'purchasing'];

const isOwnerOnlyRole = (role) => OWNER_ONLY_ROLES.includes(role);

/**
 * Carga el ticket de `req.params.id` y verifica que el usuario pueda escribir en él.
 * Debe ir antes de multer: si se rechaza, no se guarda ningún archivo.
 * Deja el ticket autorizado en `req.ticket`; los handlers deben usar ese objeto
 * (y no volver a leer el id de la URL o del body).
 */
const loadWritableTicket = async (req, res, next) => {
    if (!req.user) {
        return res.status(401).json({ success: false, message: 'No autorizado.', code: 'NO_TOKEN' });
    }
    try {
        const [rows] = await pool.execute(
            'SELECT id, user_id, assigned_to_user_id, title FROM tickets WHERE id = ?',
            [req.params.id]
        );
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Ticket no encontrado' });
        }
        const ticket = rows[0];
        if (isOwnerOnlyRole(req.user.role) && ticket.user_id !== req.user.id) {
            return res.status(403).json({
                success: false,
                message: 'No tienes permiso para comentar en este ticket.',
                code: 'FORBIDDEN',
            });
        }
        req.ticket = ticket;
        return next();
    } catch (err) {
        return next(err);
    }
};

module.exports = {
    OWNER_ONLY_ROLES,
    isOwnerOnlyRole,
    loadWritableTicket,
};
