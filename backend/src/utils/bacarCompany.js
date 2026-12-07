/**
 * Empresas internas del grupo Bacar: pertenecer a una habilita el módulo de compras
 * para clientes, por eso solo un administrador puede asignar usuarios a ellas.
 */
const isBacarCompanyName = (name) => !!name && String(name).toLowerCase().includes('bacar');

module.exports = { isBacarCompanyName };
