/**
 * Test del control de red de Operaciones de Red (sin red real).
 * Uso: npm run test:network-ops-red
 */
const assert = require('assert');
const { isInternalNetworkRequest } = require('../src/utils/clientIp');

const directo = (ip, xff) => ({
    socket: { remoteAddress: ip },
    headers: xff ? { 'x-forwarded-for': xff } : {},
});

// Valores por defecto: solo red interna.
delete process.env.NETWORK_OPS_ALLOWED_CIDRS;
assert.strictEqual(isInternalNetworkRequest(directo('192.168.0.10')), true, 'LAN permitida');
assert.strictEqual(isInternalNetworkRequest(directo('8.8.8.8')), false, 'IP pública bloqueada');
assert.strictEqual(
    isInternalNetworkRequest(directo('8.8.8.8', '192.168.0.10')),
    false,
    'X-Forwarded-For falso desde afuera bloqueado'
);
assert.strictEqual(isInternalNetworkRequest(directo('127.0.0.1', '8.8.8.8')), false, 'afuera por Caddy bloqueado');
assert.strictEqual(isInternalNetworkRequest(directo('127.0.0.1', '192.168.5.20')), true, 'VLAN interna por Caddy');

// IP pública puntual.
process.env.NETWORK_OPS_ALLOWED_CIDRS = '192.168.0.0/16,190.228.72.172/32';
assert.strictEqual(isInternalNetworkRequest(directo('127.0.0.1', '190.228.72.172')), true, 'IP de la oficina');
assert.strictEqual(isInternalNetworkRequest(directo('127.0.0.1', '190.228.72.173')), false, 'IP vecina bloqueada');

// Sin control de red.
process.env.NETWORK_OPS_ALLOWED_CIDRS = '*';
assert.strictEqual(isInternalNetworkRequest(directo('127.0.0.1', '8.8.8.8')), true, '* acepta IPv4 pública');
assert.strictEqual(isInternalNetworkRequest(directo('127.0.0.1', '2800:810::1')), true, '* acepta IPv6');
assert.strictEqual(isInternalNetworkRequest(directo('8.8.8.8')), true, '* acepta conexión directa');

console.log('OK: control de red de Operaciones de Red');
