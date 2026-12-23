/**
 * Test de errores de lectura Network Ops con un n8n simulado (sin red real).
 * Uso: npm run test:network-ops-lectura
 */
const assert = require('assert');
const http = require('http');

async function main() {
    let respuesta = {};
    const server = http.createServer((req, res) => {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(respuesta));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-fake';
    process.env.N8N_NETWORK_OPS_BASE_URL = `http://127.0.0.1:${server.address().port}/webhook/api/v1`;
    const { fetchNetworkOpsResource } = require('../src/services/networkOpsService');

    try {
        respuesta = { ok: false, msg: 'motivo de prueba' };
        await assert.rejects(fetchNetworkOpsResource('resumen', 'prueba'), (err) => {
            assert.strictEqual(err.statusCode, 400);
            assert.strictEqual(err.message, 'n8n respondió error: motivo de prueba');
            return true;
        });

        respuesta = {};
        await assert.rejects(fetchNetworkOpsResource('wifi', 'prueba'), {
            message: 'n8n respondió error: HTTP 400',
        });
        console.log('OK: el error de lectura muestra el msg de n8n');
    } finally {
        server.close();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
