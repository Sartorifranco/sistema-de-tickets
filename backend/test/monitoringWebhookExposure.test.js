'use strict';

/**
 * Spec for the monitoring webhook exposure.
 *
 * These tests fail while the service ships a baked-in webhook address and
 * calls it with no credential. They pass once that address exists only in the
 * server environment and every outbound monitoring request carries
 * Authorization: Bearer <N8N_MONITORING_WEBHOOK_TOKEN>.
 *
 * The stand-in HTTP server is local. A fetch guard refuses every other host
 * and port, so the suite never dials a configured or baked-in remote address.
 */

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');

const {
    getWebhookUrls,
    getRealtimeMonitoringData,
} = require('../src/services/monitoringService');
const {
    getRealtimeMonitoring,
    getMonitoringDiagnostics,
} = require('../src/controllers/monitoringController');

const REPO_ROOT = path.resolve(__dirname, '../..');
const WEBHOOK_ID = /\/webhook\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const TOKEN = 'test-webhook-token';
const EQUIPMENT = Object.freeze({
    name: 'Caja-01',
    ip: '10.1.2.3',
    status: 'ONLINE',
    packetLoss: 0,
    latencyMs: 4,
    checkedAt: '2026-01-01T00:00:00.000Z',
});

const ENV_KEYS = [
    'N8N_MONITORING_WEBHOOK_URL',
    'N8N_MONITORING_WEBHOOK_FALLBACKS',
    'N8N_MONITORING_WEBHOOK_TOKEN',
    'N8N_MONITORING_TIMEOUT_MS',
    'MONITORING_MODE',
    'MONITORING_PING_TARGETS',
];

function saveEnv() {
    return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(saved) {
    for (const key of ENV_KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
}

function clearMonitoringEnv() {
    for (const key of ENV_KEYS) delete process.env[key];
    process.env.N8N_MONITORING_TIMEOUT_MS = '1000';
    process.env.MONITORING_MODE = 'n8n';
}

let server;
let baseUrl;
let seen;

function filesWithWebhookId() {
    const hits = [];
    const skipDirs = new Set(['node_modules', '.git']);

    function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (skipDirs.has(entry.name)) continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
                continue;
            }
            if (!entry.isFile() || full === __filename) continue;
            let text;
            try {
                text = fs.readFileSync(full);
            } catch {
                continue;
            }
            if (text.includes(0)) continue;
            const source = text.toString('utf8');
            if (WEBHOOK_ID.test(source)) hits.push(path.relative(REPO_ROOT, full));
        }
    }

    walk(REPO_ROOT);
    return hits;
}

function guardFetch(allowedOrigin) {
    const realFetch = global.fetch;
    const allowed = new URL(allowedOrigin);
    const calls = [];
    global.fetch = async (input, init = {}) => {
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const target = new URL(raw);
        calls.push({
            origin: target.origin,
            method: init.method || 'GET',
        });
        if (target.hostname !== allowed.hostname || String(target.port) !== String(allowed.port)) {
            const error = new Error('blocked');
            error.code = 'BLOCKED';
            throw error;
        }
        return realFetch(input, init);
    };
    return {
        calls,
        restore() {
            global.fetch = realFetch;
        },
    };
}

function createRes() {
    return {
        statusCode: 200,
        body: undefined,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
    };
}

async function invoke(handler) {
    const res = createRes();
    let forwarded = null;
    await handler({}, res, (error) => {
        forwarded = error || new Error('next');
    });
    return { res, forwarded };
}

function responseLeaksUrl(body) {
    const serialized = JSON.stringify(body ?? null);
    return serialized.includes('http://') || serialized.includes('https://');
}

describe('monitoring webhook exposure', { concurrency: 1 }, () => {
    before(async () => {
        seen = [];
        server = http.createServer((req, res) => {
            seen.push({
                method: req.method,
                authorization: req.headers.authorization || null,
            });
            if (req.url.startsWith('/fail')) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'unavailable' }));
                return;
            }
            const payload = req.url.startsWith('/wrapped')
                ? { equipos: [EQUIPMENT] }
                : [EQUIPMENT];
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(payload));
        });
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
    });

    after(async () => {
        if (!server) return;
        await new Promise((resolve, reject) => {
            server.close((error) => (error ? reject(error) : resolve()));
        });
    });

    test('repository does not embed a live webhook id', () => {
        const hits = filesWithWebhookId();
        assert.equal(hits.length, 0, `webhook id still present in: ${hits.join(', ')}`);
    });

    test('getWebhookUrls returns nothing when the environment does not set one', () => {
        const saved = saveEnv();
        try {
            clearMonitoringEnv();
            assert.equal(getWebhookUrls().length, 0);
        } finally {
            restoreEnv(saved);
        }
    });

    test('getWebhookUrls returns only addresses supplied by the environment', () => {
        const saved = saveEnv();
        try {
            clearMonitoringEnv();
            process.env.N8N_MONITORING_WEBHOOK_URL = `${baseUrl}/ok`;
            process.env.N8N_MONITORING_WEBHOOK_FALLBACKS = `${baseUrl}/fail, ${baseUrl}/wrapped`;
            const urls = getWebhookUrls();
            const expected = [`${baseUrl}/ok`, `${baseUrl}/fail`, `${baseUrl}/wrapped`];
            assert.equal(urls.length, expected.length);
            for (const url of expected) {
                assert.equal(urls.includes(url), true);
            }
        } finally {
            restoreEnv(saved);
        }
    });

    test('realtime monitoring does not call a webhook when the credential is missing', async () => {
        const saved = saveEnv();
        const guard = guardFetch(baseUrl);
        seen.length = 0;
        try {
            clearMonitoringEnv();
            process.env.N8N_MONITORING_WEBHOOK_URL = `${baseUrl}/ok`;
            let failed = false;
            try {
                await getRealtimeMonitoringData();
            } catch {
                failed = true;
            }
            assert.equal(guard.calls.length, 0);
            assert.equal(seen.length, 0);
            assert.equal(failed, true);
        } finally {
            guard.restore();
            restoreEnv(saved);
        }
    });

    test('default auto mode does not invent a webhook address', async () => {
        const saved = saveEnv();
        const guard = guardFetch(baseUrl);
        seen.length = 0;
        try {
            clearMonitoringEnv();
            delete process.env.MONITORING_MODE;
            let failed = false;
            try {
                await getRealtimeMonitoringData();
            } catch {
                failed = true;
            }
            assert.equal(guard.calls.length, 0);
            assert.equal(seen.length, 0);
            assert.equal(failed, true);
        } finally {
            guard.restore();
            restoreEnv(saved);
        }
    });

    test('realtime monitoring sends the bearer credential and returns equipment name and ip', async () => {
        const saved = saveEnv();
        const guard = guardFetch(baseUrl);
        seen.length = 0;
        try {
            clearMonitoringEnv();
            process.env.N8N_MONITORING_WEBHOOK_URL = `${baseUrl}/ok`;
            process.env.N8N_MONITORING_WEBHOOK_TOKEN = TOKEN;
            const result = await getRealtimeMonitoringData();
            assert.equal(guard.calls.length, 1);
            assert.equal(seen.length, 1);
            assert.equal(seen[0].method, 'GET');
            assert.equal(seen[0].authorization, `Bearer ${TOKEN}`);
            assert.equal(result.data[0].name, EQUIPMENT.name);
            assert.equal(result.data[0].ip, EQUIPMENT.ip);
            assert.equal(/https?:\/\//.test(JSON.stringify(result)), false);
        } finally {
            guard.restore();
            restoreEnv(saved);
        }
    });

    test('a failed primary webhook is retried with the same credential', async () => {
        const saved = saveEnv();
        const guard = guardFetch(baseUrl);
        seen.length = 0;
        try {
            clearMonitoringEnv();
            process.env.N8N_MONITORING_WEBHOOK_URL = `${baseUrl}/fail`;
            process.env.N8N_MONITORING_WEBHOOK_FALLBACKS = `${baseUrl}/wrapped`;
            process.env.N8N_MONITORING_WEBHOOK_TOKEN = TOKEN;
            const result = await getRealtimeMonitoringData();
            assert.equal(seen.length, 2);
            for (const request of seen) {
                assert.equal(request.method, 'GET');
                assert.equal(request.authorization, `Bearer ${TOKEN}`);
            }
            assert.equal(guard.calls.length, seen.length);
            assert.equal(result.data[0].name, EQUIPMENT.name);
            assert.equal(result.data[0].ip, EQUIPMENT.ip);
        } finally {
            guard.restore();
            restoreEnv(saved);
        }
    });

    test('auto mode uses the credential before accepting the equipment list', async () => {
        const saved = saveEnv();
        const guard = guardFetch(baseUrl);
        seen.length = 0;
        try {
            clearMonitoringEnv();
            delete process.env.MONITORING_MODE;
            process.env.N8N_MONITORING_WEBHOOK_URL = `${baseUrl}/wrapped`;
            process.env.N8N_MONITORING_WEBHOOK_TOKEN = TOKEN;
            const result = await getRealtimeMonitoringData();
            assert.equal(seen.length, 1);
            assert.equal(seen[0].authorization, `Bearer ${TOKEN}`);
            assert.equal(result.source, 'n8n');
            assert.equal(result.data[0].name, EQUIPMENT.name);
            assert.equal(result.data[0].ip, EQUIPMENT.ip);
        } finally {
            guard.restore();
            restoreEnv(saved);
        }
    });

    test('failure messages do not repeat webhook addresses', async () => {
        const saved = saveEnv();
        const guard = guardFetch(baseUrl);
        try {
            clearMonitoringEnv();
            process.env.N8N_MONITORING_WEBHOOK_URL = `${baseUrl}/fail`;
            process.env.N8N_MONITORING_WEBHOOK_TOKEN = TOKEN;
            let message = '';
            try {
                await getRealtimeMonitoringData();
            } catch (error) {
                message = String(error && error.message ? error.message : '');
            }
            assert.equal(message.length > 0, true);
            assert.equal(/https?:\/\//.test(message), false);
        } finally {
            guard.restore();
            restoreEnv(saved);
        }
    });

    test('diagnostics does not call a webhook when the credential is missing', async () => {
        const saved = saveEnv();
        const guard = guardFetch(baseUrl);
        seen.length = 0;
        try {
            clearMonitoringEnv();
            process.env.N8N_MONITORING_WEBHOOK_URL = `${baseUrl}/ok`;
            const { res, forwarded } = await invoke(getMonitoringDiagnostics);
            assert.equal(guard.calls.length, 0);
            assert.equal(seen.length, 0);
            assert.equal(forwarded, null);
            assert.equal(responseLeaksUrl(res.body), false);
        } finally {
            guard.restore();
            restoreEnv(saved);
        }
    });

    test('diagnostics sends the bearer credential on every probe and hides the address', async () => {
        const saved = saveEnv();
        const guard = guardFetch(baseUrl);
        seen.length = 0;
        try {
            clearMonitoringEnv();
            process.env.N8N_MONITORING_WEBHOOK_URL = `${baseUrl}/fail`;
            process.env.N8N_MONITORING_WEBHOOK_FALLBACKS = `${baseUrl}/ok`;
            process.env.N8N_MONITORING_WEBHOOK_TOKEN = TOKEN;
            const { res, forwarded } = await invoke(getMonitoringDiagnostics);
            assert.equal(forwarded, null);
            assert.equal(res.statusCode, 200);
            assert.equal(seen.length, 2);
            for (const request of seen) {
                assert.equal(request.method, 'GET');
                assert.equal(request.authorization, `Bearer ${TOKEN}`);
            }
            assert.equal(guard.calls.length, seen.length);
            assert.equal(responseLeaksUrl(res.body), false);
        } finally {
            guard.restore();
            restoreEnv(saved);
        }
    });

    test('the realtime API response does not echo the webhook address', async () => {
        const saved = saveEnv();
        const guard = guardFetch(baseUrl);
        seen.length = 0;
        try {
            clearMonitoringEnv();
            process.env.N8N_MONITORING_WEBHOOK_URL = `${baseUrl}/ok`;
            process.env.N8N_MONITORING_WEBHOOK_TOKEN = TOKEN;
            const { res, forwarded } = await invoke(getRealtimeMonitoring);
            assert.equal(forwarded, null);
            assert.equal(seen.length, 1);
            assert.equal(seen[0].authorization, `Bearer ${TOKEN}`);
            assert.equal(res.body.success, true);
            assert.equal(res.body.data[0].name, EQUIPMENT.name);
            assert.equal(res.body.data[0].ip, EQUIPMENT.ip);
            assert.equal(responseLeaksUrl(res.body), false);
        } finally {
            guard.restore();
            restoreEnv(saved);
        }
    });
});
