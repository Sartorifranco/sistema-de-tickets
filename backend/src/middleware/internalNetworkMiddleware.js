const { isInternalNetworkRequest } = require('../utils/clientIp');

/**
 * Solo permite pedidos desde red interna / VPN (CIDR configurables).
 * Desde afuera responde el mismo 404 que una ruta inexistente: el módulo no se revela.
 */
function requireInternalNetwork(req, res, next) {
    if (isInternalNetworkRequest(req)) {
        return next();
    }

    return res.status(404).json({ success: false, message: 'API Endpoint no encontrado' });
}

module.exports = { requireInternalNetwork };
