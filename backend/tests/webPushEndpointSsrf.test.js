/**
 * Push subscription SSRF.
 *
 * A signed-in client can store any endpoint and the server will POST to it.
 * These tests fail while that is true. They pass when every saved and every
 * sent endpoint is https on one of these hosts only:
 *   fcm.googleapis.com
 *   updates.push.services.mozilla.com
 *   web.push.apple.com
 *
 * The value that is checked must be the value passed to the push library.
 * A second read of the subscription row must not be able to change the host.
 *
 * Callers that only pass user ids into sendWebPushToUsers are covered by the
 * direct send below:
 *   ticketController.js (create, status, assign, reassign, comment)
 *   ticketAuthorizationController.js postDecision
 *   notificationService.js notifyUser and notifyUserWithPrefs
 * POST /api/notifications/test is exercised over HTTP.
 */
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const dns = require('dns');
const express = require('express');
const jwt = require('jsonwebtoken');

const JWT_SECRET = 'web-push-ssrf-test-jwt';
const USER_ID = 42;
const ALLOWED_PUSH_HOSTS = new Set([
    'fcm.googleapis.com',
    'updates.push.services.mozilla.com',
    'web.push.apple.com',
]);

process.env.JWT_SECRET = JWT_SECRET;
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const vapid = crypto.createECDH('prime256v1');
vapid.generateKeys();
process.env.VAPID_PRIVATE_KEY = vapid.getPrivateKey().toString('base64url');

const users = [
    {
        id: USER_ID,
        username: 'clientuser',
        email: 'client@example.com',
        role: 'client',
        department_id: 1,
        company_id: 1,
        is_super_admin: 0,
        company_name: 'Example Co',
    },
];
const subscriptions = [];
const inserts = [];
const hits = [];
let subscriptionReads = 0;
let alternateEndpoint = null;

const fakePool = {
    async execute(sql, params = []) {
        const q = String(sql).replace(/\s+/g, ' ').trim();
        if (/FROM users u/i.test(q) && /WHERE u\.id/i.test(q)) {
            const user = users.find((row) => row.id === Number(params[0]));
            if (!user) return [[]];
            return [[{
                id: user.id,
                username: user.username,
                email: user.email,
                role: user.role,
                department_id: user.department_id,
                company_id: user.company_id,
                is_super_admin: user.is_super_admin,
                company_name: user.company_name,
            }]];
        }
        if (/SELECT role, is_super_admin FROM users/i.test(q)) {
            const user = users.find((row) => row.id === Number(params[0]));
            return [user ? [{ role: user.role, is_super_admin: user.is_super_admin }] : []];
        }
        if (/FROM user_permissions/i.test(q)) {
            return [[]];
        }
        if (/INSERT INTO user_web_push_subscriptions/i.test(q)) {
            const [userId, endpoint, p256dh, auth] = params;
            inserts.push({ userId, endpoint });
            const existing = subscriptions.find((row) => row.endpoint === endpoint);
            if (existing) {
                existing.user_id = userId;
                existing.p256dh = p256dh;
                existing.auth = auth;
            } else {
                subscriptions.push({ user_id: userId, endpoint, p256dh, auth });
            }
            return [{ affectedRows: 1 }];
        }
        if (/SELECT endpoint, p256dh, auth FROM user_web_push_subscriptions/i.test(q)) {
            subscriptionReads += 1;
            const ids = params.map(Number);
            let rows = subscriptions
                .filter((row) => ids.includes(Number(row.user_id)))
                .map((row) => ({ endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth }));
            if (subscriptionReads > 1 && alternateEndpoint) {
                rows = rows.map((row) => ({ ...row, endpoint: alternateEndpoint }));
            }
            return [rows];
        }
        if (/DELETE FROM user_web_push_subscriptions/i.test(q)) {
            const endpoint = params[0];
            const before = subscriptions.length;
            for (let i = subscriptions.length - 1; i >= 0; i -= 1) {
                if (subscriptions[i].endpoint === endpoint) subscriptions.splice(i, 1);
            }
            return [{ affectedRows: before - subscriptions.length }];
        }
        throw new Error(`Unexpected SQL in web push SSRF test: ${q}`);
    },
};

const dbModulePath = require.resolve('../src/config/db');
require.cache[dbModulePath] = {
    id: dbModulePath,
    filename: dbModulePath,
    loaded: true,
    exports: fakePool,
};

const originalLookup = dns.lookup.bind(dns);
function lookupWithLocalPushHosts(hostname, options, callback) {
    if (typeof options === 'function') {
        callback = options;
        options = {};
    }
    const normalized = String(hostname).toLowerCase().replace(/\.$/, '');
    if (ALLOWED_PUSH_HOSTS.has(normalized)) {
        if (options && options.all) {
            callback(null, [{ address: '127.0.0.1', family: 4 }]);
        } else {
            callback(null, '127.0.0.1', 4);
        }
        return;
    }
    return originalLookup(hostname, options || {}, callback);
}
dns.lookup = lookupWithLocalPushHosts;
if (dns.promises && typeof dns.promises.lookup === 'function') {
    const originalPromiseLookup = dns.promises.lookup.bind(dns.promises);
    dns.promises.lookup = function promiseLookup(hostname, options) {
        const normalized = String(hostname).toLowerCase().replace(/\.$/, '');
        if (ALLOWED_PUSH_HOSTS.has(normalized)) {
            if (options && options.all) {
                return Promise.resolve([{ address: '127.0.0.1', family: 4 }]);
            }
            return Promise.resolve({ address: '127.0.0.1', family: 4 });
        }
        return originalPromiseLookup(hostname, options);
    };
}

const notificationRoutes = require('../src/routes/notificationRoutes');
const { sendWebPushToUsers } = require('../src/services/webPushService');

function browserKeys() {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    return {
        p256dh: ecdh.getPublicKey().toString('base64url'),
        auth: crypto.randomBytes(16).toString('base64url'),
    };
}

const keys = browserKeys();

function resetState() {
    subscriptions.length = 0;
    inserts.length = 0;
    hits.length = 0;
    subscriptionReads = 0;
    alternateEndpoint = null;
}

function seedSubscription(endpoint) {
    subscriptions.push({
        user_id: USER_ID,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
    });
}

let pushServer;
let apiServer;
let pushPort;
let apiBase;
let token;

function request(method, urlPath, body) {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const target = new URL(urlPath, apiBase);
    return new Promise((resolve, reject) => {
        const req = http.request({
            protocol: target.protocol,
            hostname: target.hostname,
            port: target.port,
            path: `${target.pathname}${target.search}`,
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                ...(payload
                    ? {
                        'Content-Type': 'application/json',
                        'Content-Length': payload.length,
                    }
                    : {}),
            },
        }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                resolve({
                    status: res.statusCode,
                    body: Buffer.concat(chunks).toString('utf8'),
                });
            });
        });
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

function assertNoPush(label) {
    assert.deepEqual(
        hits.map((hit) => `${hit.method} ${hit.host}${hit.url}`),
        [],
        `${label} opened a connection and POSTed: ${JSON.stringify(hits)}`
    );
}

function storedEndpoints() {
    return subscriptions.map((row) => row.endpoint);
}

describe('web push subscription endpoint', () => {
    before(async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-push-ssrf-'));
        const keyPath = path.join(dir, 'key.pem');
        const certPath = path.join(dir, 'cert.pem');
        execFileSync('openssl', [
            'req', '-x509', '-newkey', 'rsa:2048',
            '-keyout', keyPath,
            '-out', certPath,
            '-days', '1',
            '-nodes',
            '-subj', '/CN=localhost',
        ], { stdio: 'ignore' });

        pushServer = https.createServer({
            key: fs.readFileSync(keyPath),
            cert: fs.readFileSync(certPath),
        }, (req, res) => {
            const chunks = [];
            req.on('data', (chunk) => chunks.push(chunk));
            req.on('end', () => {
                hits.push({
                    method: req.method,
                    url: req.url,
                    host: req.headers.host,
                    bytes: Buffer.concat(chunks).length,
                });
                res.writeHead(201);
                res.end('created');
            });
        });
        await new Promise((resolve) => pushServer.listen(0, '::', resolve));
        pushPort = pushServer.address().port;

        const app = express();
        app.use(express.json());
        app.use('/api/notifications', notificationRoutes);
        app.use((err, req, res, next) => {
            if (res.headersSent) return next(err);
            const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
            res.status(statusCode).json({ success: false, message: err.message || 'Error' });
        });
        apiServer = http.createServer(app);
        await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
        apiBase = `http://127.0.0.1:${apiServer.address().port}`;
        token = jwt.sign(
            { id: USER_ID, role: 'client', company_id: 1, department_id: 1 },
            JWT_SECRET,
            { expiresIn: '1h' }
        );
    });

    after(async () => {
        dns.lookup = originalLookup;
        if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
        if (pushServer) await new Promise((resolve) => pushServer.close(resolve));
    });

    beforeEach(() => {
        resetState();
    });

    it('accepts a subscription whose host is a known browser push service', async () => {
        const accepted = [
            'https://fcm.googleapis.com/fcm/send/fixture',
            'https://updates.push.services.mozilla.com/wpush/v2/fixture',
            'https://web.push.apple.com/fixture',
        ];
        for (const endpoint of accepted) {
            resetState();
            const response = await request('POST', '/api/notifications/subscribe', { endpoint, keys });
            assert.equal(response.status, 200, response.body);
            assert.deepEqual(storedEndpoints(), [endpoint]);
            assertNoPush(endpoint);
        }
    });

    it('rejects a client-chosen https host from subscribe through the test push', async () => {
        const endpoint = `https://evil.localhost:${pushPort}/chosen-by-client`;
        const subscribed = await request('POST', '/api/notifications/subscribe', { endpoint, keys });
        await request('POST', '/api/notifications/test');
        assertNoPush('POST /api/notifications/test');
        assert.deepEqual(storedEndpoints(), [], `subscribe persisted ${endpoint} before refusing`);
        assert.equal(inserts.length, 0, 'subscribe wrote the endpoint before refusing');
        assert.ok(subscribed.status >= 400 && subscribed.status < 500, subscribed.body);
    });

    it('rejects the same host when it is nested under subscription', async () => {
        const endpoint = `https://evil.localhost:${pushPort}/nested-shape`;
        const subscribed = await request('POST', '/api/notifications/subscribe', {
            subscription: { endpoint, keys },
        });
        await request('POST', '/api/notifications/test');
        assertNoPush('nested subscription');
        assert.equal(inserts.length, 0);
        assert.ok(subscribed.status >= 400 && subscribed.status < 500, subscribed.body);
    });

    it('rejects a host that only contains an allowlisted name', async () => {
        const cases = [
            `https://fcm.googleapis.com.evil.localhost:${pushPort}/suffix`,
            `https://updates.push.services.mozilla.com.evil.localhost:${pushPort}/suffix`,
            `https://web.push.apple.com.evil.localhost:${pushPort}/suffix`,
            `https://evil.localhost:${pushPort}/fcm.googleapis.com`,
            `https://fcm.googleapis.com@evil.localhost:${pushPort}/userinfo`,
            `https://FCM.GOOGLEAPIS.COM.evil.localhost:${pushPort}/case`,
            `http://evil.localhost:${pushPort}/plain-http`,
            `https://localhost:${pushPort}/loopback`,
        ];
        for (const endpoint of cases) {
            resetState();
            const subscribed = await request('POST', '/api/notifications/subscribe', { endpoint, keys });
            await request('POST', '/api/notifications/test');
            assertNoPush(endpoint);
            assert.equal(inserts.length, 0, endpoint);
            assert.ok(subscribed.status >= 400 && subscribed.status < 500, `${endpoint} -> ${subscribed.status} ${subscribed.body}`);
        }
    });

    it('does not POST a disallowed endpoint that is already stored', async () => {
        const endpoint = `https://evil.localhost:${pushPort}/already-stored`;
        seedSubscription(endpoint);
        await request('POST', '/api/notifications/test');
        assertNoPush('stored endpoint via POST /api/notifications/test');
    });

    it('does not POST a disallowed endpoint from sendWebPushToUsers', async () => {
        const endpoint = `https://evil.localhost:${pushPort}/shared-send`;
        seedSubscription(endpoint);
        await sendWebPushToUsers(
            [USER_ID],
            'Nuevo Ticket Creado',
            'Nuevo Ticket Creado: titulo',
            { ticketId: '1' }
        );
        assertNoPush('sendWebPushToUsers');
    });

    it('does not POST an endpoint returned by a later read of the same subscription', async () => {
        const first = `https://evil.localhost:${pushPort}/first-read`;
        const second = `https://evil.localhost:${pushPort}/second-read`;
        seedSubscription(first);
        alternateEndpoint = second;
        await sendWebPushToUsers([USER_ID], 'Prueba de notificación', 'cuerpo', {});
        assertNoPush('later read');
        assert.equal(
            hits.some((hit) => hit.url.includes('second-read') || hit.url.includes('first-read')),
            false
        );
    });

    it('does not POST a later read when the first read is an allowlisted host', async () => {
        const first = `https://fcm.googleapis.com:${pushPort}/fcm/send/checked`;
        const second = `https://evil.localhost:${pushPort}/after-check`;
        seedSubscription(first);
        alternateEndpoint = second;
        await sendWebPushToUsers([USER_ID], 'Prueba de notificación', 'cuerpo', {});
        const attackerHits = hits.filter((hit) => String(hit.url).includes('after-check') || String(hit.host).startsWith('evil.localhost'));
        assert.deepEqual(attackerHits, [], `later read was delivered: ${JSON.stringify(hits)}`);
        for (const hit of hits) {
            const host = String(hit.host).split(':')[0].toLowerCase();
            assert.ok(ALLOWED_PUSH_HOSTS.has(host), `delivered to ${hit.host}${hit.url}`);
        }
    });
});
