/**
 * Firma y verificación de Magic Links del Módulo de Compras (aprobar/rechazar sin login).
 * Nunca usa un secreto por defecto: si no hay secreto configurado, no se firman ni se aceptan links.
 */
const jwt = require('jsonwebtoken');

const MAGIC_LINK_ALGORITHM = 'HS256';
const MAGIC_LINK_EXPIRES_IN = '7d';

class MagicLinkSecretMissingError extends Error {
    constructor() {
        super('No hay secreto configurado para Magic Links de compras (PURCHASE_MAGIC_LINK_SECRET o JWT_SECRET).');
        this.name = 'MagicLinkSecretMissingError';
    }
}

const nonBlank = (value) => (typeof value === 'string' && value.trim() !== '' ? value : null);

// PURCHASE_MAGIC_LINK_SECRET permite separar estos links del secreto de las sesiones.
const getMagicLinkSecret = () =>
    nonBlank(process.env.PURCHASE_MAGIC_LINK_SECRET) || nonBlank(process.env.JWT_SECRET);

const isMagicLinkConfigured = () => getMagicLinkSecret() !== null;

const signPurchaseMagicToken = (purchaseId, bossId, action) => {
    const secret = getMagicLinkSecret();
    if (!secret) throw new MagicLinkSecretMissingError();
    return jwt.sign(
        { purchaseId, bossId, action },
        secret,
        { algorithm: MAGIC_LINK_ALGORITHM, expiresIn: MAGIC_LINK_EXPIRES_IN }
    );
};

const verifyPurchaseMagicToken = (token) => {
    const secret = getMagicLinkSecret();
    if (!secret) throw new MagicLinkSecretMissingError();
    return jwt.verify(token, secret, { algorithms: [MAGIC_LINK_ALGORITHM] });
};

module.exports = {
    MagicLinkSecretMissingError,
    isMagicLinkConfigured,
    signPurchaseMagicToken,
    verifyPurchaseMagicToken,
};
