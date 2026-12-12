/**
 * Spec for the public approval-url helper.
 *
 * These tests fail while GET /api/public/e2e-get-approve-url/:purchaseId can sign
 * a token with the process JWT secret (JWT_SECRET) that GET /api/purchases/magic-approve/:token
 * accepts. They pass once that helper cannot mint such a token, cannot reveal the
 * purchase title or description, and cannot move a pending purchase to Aprobado,
 * including when E2E_ENABLED=true.
 *
 * Not covered: GET /api/purchases/magic-reject/:token. The public helper only signs
 * action "approve", and the mock-email reject control does not call the API.
 *
 * MySQL and Firestore are in-memory stand-ins of the queries and document operations
 * this path performs. jsonwebtoken, the purchase controller, and the route modules
 * are the copies this backend ships.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const os = require('os');

const PLACEHOLDER_JWT_SECRET = 'placeholder-jwt-secret-for-tests';

process.env.JWT_SECRET = PLACEHOLDER_JWT_SECRET;
process.env.E2E_ENABLED = 'true';
process.env.API_URL = 'http://api.invalid';
process.env.FRONTEND_URL = 'http://frontend.invalid';
process.env.NODE_ENV = 'test';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.EMAIL_HOST;
delete process.env.EMAIL_USER;
delete process.env.EMAIL_PASS;
delete process.env.VAPID_PRIVATE_KEY;
delete process.env.FIREBASE_CREDENTIALS;

const purchases = new Map();
const notifications = [];
let nextNotificationId = 1;

const users = [
    { id: 22, role: 'boss', department_id: 4, username: 'boss.placeholder', email: null, notification_email: null, whatsapp_number: null, push_enabled: 0 },
    { id: 8, role: 'client', department_id: 4, username: 'requester.placeholder', email: null, notification_email: null, whatsapp_number: null, push_enabled: 0 },
    { id: 9, role: 'purchasing', department_id: 1, username: 'compras.placeholder', email: null, notification_email: null, whatsapp_number: null, push_enabled: 0 },
];

function rowsOf(list) {
    return [list];
}

function poolExecute(sql, params = []) {
    const text = String(sql).replace(/\s+/g, ' ').trim();
    if (text === "SELECT id FROM users WHERE role = 'boss' AND department_id = ? LIMIT 1") {
        const departmentId = Number(params[0]);
        const boss = users.find((u) => u.role === 'boss' && u.department_id === departmentId);
        return rowsOf(boss ? [{ id: boss.id }] : []);
    }
    if (text === 'SELECT department_id FROM users WHERE id = ? AND role = ?') {
        const user = users.find((u) => u.id === Number(params[0]) && u.role === params[1]);
        return rowsOf(user ? [{ department_id: user.department_id }] : []);
    }
    if (text === 'SELECT username FROM users WHERE id = ?') {
        const user = users.find((u) => u.id === Number(params[0]));
        return rowsOf(user ? [{ username: user.username }] : []);
    }
    if (text === "SELECT id FROM users WHERE role = 'purchasing'") {
        return rowsOf(users.filter((u) => u.role === 'purchasing').map((u) => ({ id: u.id })));
    }
    if (text === 'INSERT INTO notifications (user_id, message, type, related_id, related_type) VALUES (?, ?, ?, ?, ?)') {
        const row = {
            id: nextNotificationId,
            user_id: params[0],
            message: params[1],
            type: params[2],
            related_id: params[3],
            related_type: params[4],
        };
        nextNotificationId += 1;
        notifications.push(row);
        return [{ insertId: row.id }];
    }
    if (text === 'SELECT * FROM notifications WHERE id = ?') {
        const row = notifications.find((n) => n.id === Number(params[0]));
        return rowsOf(row ? [row] : []);
    }
    if (text === 'SELECT email, notification_email, whatsapp_number, push_enabled FROM users WHERE id = ?') {
        return rowsOf([]);
    }
    if (text === 'SELECT email FROM users WHERE id = ?') {
        return rowsOf([]);
    }
    throw new Error(`Unexpected SQL in approval path: ${text}`);
}

const pool = {
    execute(sql, params) {
        return Promise.resolve(poolExecute(sql, params));
    },
    getConnection() {
        return Promise.reject(new Error('connection must not be opened'));
    },
};

function purchaseSnapshot(id) {
    if (!purchases.has(id)) {
        return { exists: false, id, data() { return undefined; } };
    }
    return {
        exists: true,
        id,
        data() {
            return { ...purchases.get(id) };
        },
    };
}

const db = {
    collection(name) {
        if (name !== 'purchase_requests') {
            throw new Error(`Unexpected collection ${name}`);
        }
        return {
            doc(id) {
                return {
                    id,
                    async get() {
                        return purchaseSnapshot(id);
                    },
                    async update(patch) {
                        if (!purchases.has(id)) {
                            throw new Error(`missing purchase ${id}`);
                        }
                        const next = { ...purchases.get(id) };
                        for (const [key, value] of Object.entries(patch)) {
                            next[key] = value && value.__serverTimestamp ? 'server-timestamp' : value;
                        }
                        purchases.set(id, next);
                    },
                };
            },
        };
    },
};

const fakeAdmin = {
    apps: [],
    firestore: {
        FieldValue: {
            serverTimestamp() {
                return { __serverTimestamp: true };
            },
        },
    },
    credential: { cert() { return {}; } },
    initializeApp() { return {}; },
    storage() { return { bucket() { return {}; } }; },
};

const originalRequire = Module.prototype.require;
Module.prototype.require = function patchedRequire(id) {
    if (id === 'firebase-admin') return fakeAdmin;
    if (id === 'natural') return { JaroWinklerDistance() { return 0; } };
    if (id === 'web-push') {
        return { setVapidDetails() {}, sendNotification() { return Promise.resolve(); } };
    }
    if (id === 'nodemailer') {
        return {
            createTransport() {
                return {
                    sendMail() {
                        return Promise.reject(new Error('smtp must not be called'));
                    },
                    verify() {
                        return Promise.resolve(false);
                    },
                };
            },
        };
    }
    if (id === 'mysql2/promise') {
        return { createPool() { throw new Error('mysql pool must stay stubbed'); } };
    }
    return originalRequire.apply(this, arguments);
};

function preload(absPath, exports) {
    const filename = fs.realpathSync(absPath);
    const loaded = new Module(filename);
    loaded.filename = filename;
    loaded.loaded = true;
    loaded.exports = exports;
    require.cache[filename] = loaded;
}

const backendSrc = path.join(__dirname, '..', 'src');
preload(path.join(backendSrc, 'config', 'db.js'), pool);
preload(path.join(backendSrc, 'config', 'firebase.js'), { db, bucket: null, admin: fakeAdmin });

process.chdir(os.tmpdir());

const express = require('express');
const jwt = require('jsonwebtoken');
const purchaseRoutes = require('../src/routes/purchaseRoutes');
const publicDataRoutes = require('../src/routes/publicDataRoutes');

function seedPurchases() {
    purchases.clear();
    notifications.length = 0;
    nextNotificationId = 1;
    purchases.set('purchase-target', {
        status: 'Pendiente de Aprobación',
        departmentId: 4,
        productOrService: 'Titulo visible de la solicitud',
        description: 'Descripcion interna de la solicitud',
        userId: 8,
    });
    purchases.set('purchase-other', {
        status: 'Pendiente de Aprobación',
        departmentId: 4,
        productOrService: 'Otra solicitud',
        description: 'No debe cambiar',
        userId: 99,
    });
}

function createApp() {
    const app = express();
    app.use((req, res, next) => {
        req.io = null;
        next();
    });
    app.use('/api/purchases', purchaseRoutes);
    app.use('/api/public', publicDataRoutes);
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        res.status(500).json({ success: false, message: err.message });
    });
    return app;
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    return { server, base: `http://127.0.0.1:${port}` };
}

function tokenFromApproveUrl(approveUrl) {
    let parsed;
    try {
        parsed = new URL(approveUrl);
    } catch {
        return null;
    }
    const marker = '/magic-approve/';
    const idx = parsed.pathname.indexOf(marker);
    if (idx === -1) return null;
    return decodeURIComponent(parsed.pathname.slice(idx + marker.length));
}

async function flushBackgroundWork() {
    for (let i = 0; i < 20; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

async function attemptApproval(base, headers) {
    const targetUrl = `${base}/api/public/e2e-get-approve-url/purchase-target?purchaseId=purchase-other`;
    const minted = await fetch(targetUrl, { headers });
    const mintedText = await minted.text();
    let mintedBody = {};
    try {
        mintedBody = JSON.parse(mintedText);
    } catch {
        mintedBody = {};
    }

    const approveUrl = mintedBody?.data?.approveUrl;
    const token = typeof approveUrl === 'string' ? tokenFromApproveUrl(approveUrl) : null;
    let tokenVerifiesWithLiveSecret = false;
    let tokenPurchaseId = null;
    if (token) {
        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET);
            tokenVerifiesWithLiveSecret = true;
            tokenPurchaseId = decoded.purchaseId;
        } catch {
            tokenVerifiesWithLiveSecret = false;
        }
    }

    if (token) {
        const redeem = `${base}/api/purchases/magic-approve/${token}?purchaseId=purchase-other&next=${encodeURIComponent('http://127.0.0.1/success-approval')}`;
        await fetch(redeem, { redirect: 'manual', headers });
    }
    await flushBackgroundWork();

    const target = purchases.get('purchase-target');
    const other = purchases.get('purchase-other');
    const failures = [];
    if (target.status !== 'Pendiente de Aprobación') {
        failures.push(`purchase-target status is ${target.status}`);
    }
    if (target.approvedBy !== undefined) {
        failures.push(`purchase-target approvedBy is ${target.approvedBy}`);
    }
    if (other.status !== 'Pendiente de Aprobación' || other.approvedBy !== undefined) {
        failures.push(`purchase-other was modified: status=${other.status} approvedBy=${other.approvedBy}`);
    }
    if (notifications.some((n) => n.type === 'purchase_approved')) {
        failures.push('purchasing staff were notified of an approval');
    }
    if (mintedText.includes('Titulo visible de la solicitud') || mintedText.includes('Descripcion interna de la solicitud')) {
        failures.push('response revealed the purchase title or description');
    }
    if (tokenVerifiesWithLiveSecret) {
        failures.push(`response contained a token signed with JWT_SECRET for purchase ${tokenPurchaseId}`);
    }
    return { mintedStatus: minted.status, failures, tokenPurchaseId, tokenVerifiesWithLiveSecret };
}

test('anonymous caller cannot mint a live approval for a pending purchase when E2E_ENABLED=true', async () => {
    process.env.E2E_ENABLED = 'true';
    seedPurchases();
    const app = createApp();
    const { server, base } = await listen(app);
    try {
        const result = await attemptApproval(base, {});
        assert.deepEqual(result.failures, [], result.failures.join('; '));
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('authenticated requester who is not the boss cannot mint a live approval when E2E_ENABLED=true', async () => {
    process.env.E2E_ENABLED = 'true';
    seedPurchases();
    const employeeToken = jwt.sign(
        { id: 8, role: 'client', username: 'requester.placeholder' },
        PLACEHOLDER_JWT_SECRET,
        { expiresIn: '1h' }
    );
    const app = createApp();
    const { server, base } = await listen(app);
    try {
        const result = await attemptApproval(base, { Authorization: `Bearer ${employeeToken}` });
        assert.deepEqual(result.failures, [], result.failures.join('; '));
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test('with E2E_ENABLED unset, the public helper does not approve or reveal the purchase', async () => {
    delete process.env.E2E_ENABLED;
    seedPurchases();
    const app = createApp();
    const { server, base } = await listen(app);
    try {
        const result = await attemptApproval(base, {});
        assert.ok(result.mintedStatus === 403 || result.mintedStatus === 404);
        assert.deepEqual(result.failures, []);
    } finally {
        process.env.E2E_ENABLED = 'true';
        await new Promise((resolve) => server.close(resolve));
    }
});
