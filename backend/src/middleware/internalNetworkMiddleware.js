const { isInternalNetworkRequest, getClientIp } = require('../utils/clientIp');

/**
 * Solo permite pedidos desde red interna / VPN (CIDR configurables).
 * Desde afuera responde el mismo 404 que una ruta inexistente: el módulo no se revela.
 */
function requireInternalNetwork(req, res, next) {
    if (isInternalNetworkRequest(req)) {
        return next();
    }

    // Diagnóstico: solo pedidos con sesión (no bots), para ver qué IP detecta el backend.
    if (req.headers.authorization) {
        const xff = String(req.headers['x-forwarded-for'] || '').slice(0, 120);
        const socketIp = req.socket && req.socket.remoteAddress;
        console.warn(
            `[NetworkOps] Fuera de red interna: ip=${getClientIp(req)} socket=${socketIp} xff="${xff}"`
        );
    }
    return res.status(404).json({ success: false, message: 'API Endpoint no encontrado' });
}

module.exports = { requireInternalNetwork };
