const { getClientIp, isInternalNetworkRequest, getAllowedCidrs } = require('../utils/clientIp');

/**
 * Solo permite pedidos desde red interna / VPN (CIDR configurables).
 * Debe ir después de authenticateToken si se necesita el usuario.
 */
function requireInternalNetwork(req, res, next) {
    if (isInternalNetworkRequest(req)) {
        return next();
    }

    const clientIp = getClientIp(req);
    return res.status(403).json({
        success: false,
        code: 'EXTERNAL_NETWORK',
        message:
            'Este módulo solo está disponible desde la red interna o la VPN de Bacar.',
        clientIp,
        allowedCidrs: getAllowedCidrs(),
    });
}

module.exports = { requireInternalNetwork };
