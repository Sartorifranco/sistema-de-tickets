/**
 * Spec for purchase magic links when JWT_SECRET is missing.
 * These tests fail while signing or verification still accepts a hardcoded
 * fallback. They pass once missing secrets are refused and a link can change
 * only the purchase it authorizes.
 *
 * Run: node --test --test-concurrency=1 backend/test/purchaseMagicLinkJwtFallback.test.js
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { describe, test, before, after } = require('node:test');
const { createRequire, _resolveFilename } = require('module');
const Module = require('module');

const backendRoot = path.resolve(__dirname, '..');
const requireFromBackend = createRequire(path.join(backendRoot, 'package.json'));
const jwt = requireFromBackend('jsonwebtoken');

const PENDING = 'Pendiente de Aprobación';
const APPROVED = 'Aprobado';
const REJECTED = 'Rechazado';
const PURCHASE_A = 'purchase-pending-a';
const PURCHASE_B = 'purchase-pending-b';
const DEPARTMENT_A = 3;
const DEPARTMENT_B = 4;
const BOSS_A = 17;
const BOSS_B = 18;
const CONFIGURED_SECRET = 'placeholder-jwt-secret-for-tests';

const purchases = new Map();
const users = [
    { id: BOSS_A, role: 'boss', department_id: DEPARTMENT_A, username: 'boss-a' },
    { id: BOSS_B, role: 'boss', department_id: DEPARTMENT_B, username: 'boss-b' },
    { id: 30, role: 'purchasing', department_id: null, username: 'purchasing' },
];
const sentNotifications = [];
let notificationId = 0;

function resetPurchases() {
    purchases.clear();
    for (const id of [PURCHASE_A, PURCHASE_B]) {
        purchases.set(id, {
            status: PENDING,
            departmentId: id === PURCHASE_B ? DEPARTMENT_B : DEPARTMENT_A,
            productOrService: id,
            userId: 9,
        });
    }
    sentNotifications.length = 0;
}

function purchaseStatus(id) {
    const doc = purchases.get(id);
    assert.ok(doc, 'missing purchase ' + id);
    return doc.status;
}

function normalizeSql(sql) {
    return String(sql).replace(/\s+/g, ' ').trim();
}

const pool = {
    execute(sql, params = []) {
        const text = normalizeSql(sql);
        if (text.startsWith('SELECT department_id FROM users WHERE id = ? AND role = ?')) {
            const [id, role] = params;
            const user = users.find((row) => row.id === Number(id) && row.role === role);
            return Promise.resolve([user ? [{ department_id: user.department_id }] : []]);
        }
        if (text.startsWith('SELECT username FROM users WHERE id = ?')) {
            const user = users.find((row) => row.id === Number(params[0]));
            return Promise.resolve([user ? [{ username: user.username }] : []]);
        }
        if (text.startsWith("SELECT id FROM users WHERE role = 'boss' AND department_id = ?")) {
            const rows = users
                .filter((row) => row.role === 'boss' && Number(row.department_id) === Number(params[0]))
                .map((row) => ({ id: row.id }));
            return Promise.resolve([text.includes('LIMIT 1') ? rows.slice(0, 1) : rows]);
        }
        if (text.startsWith("SELECT id FROM users WHERE role = 'purchasing'")) {
            const rows = users.filter((row) => row.role === 'purchasing').map((row) => ({ id: row.id }));
            return Promise.resolve([rows]);
        }
        if (text.startsWith('INSERT INTO notifications')) {
            notificationId += 1;
            return Promise.resolve([{ insertId: notificationId }]);
        }
        if (text.startsWith('SELECT * FROM notifications WHERE id = ?')) {
            return Promise.resolve([[{
                id: params[0],
                user_id: null,
                message: null,
                type: null,
                related_id: null,
                related_type: null,
            }]]);
        }
        return Promise.reject(new Error('unexpected SQL in purchase magic-link test: ' + text));
    },
};

function createMemoryDb() {
    return {
        collection(name) {
            if (name !== 'purchase_requests') {
                return Promise.reject && null;
            }
            return {
                doc(id) {
                    return {
                        get() {
                            const data = purchases.get(id);
                            return Promise.resolve({
                                exists: Boolean(data),
                                data() {
                                    return data ? { ...data } : undefined;
                                },
                            });
                        },
                        update(fields) {
                            const current = purchases.get(id);
                            if (!current) {
                                return Promise.reject(new Error('purchase does not exist'));
                            }
                            // Same field merge DocumentReference.update applies from its data object.
                            for (const [key, value] of Object.entries(fields)) {
                                if (value !== undefined) current[key] = value;
                            }
                            return Promise.resolve();
                        },
                    };
                },
            };
        },
    };
}

const memoryDb = createMemoryDb();
const admin = requireFromBackend('firebase-admin');

const passthrough = (req, res, next) => next();
passthrough.single = () => passthrough;

const stubByPath = new Map([
    [path.join(backendRoot, 'src/config/db.js'), pool],
    [path.join(backendRoot, 'src/config/firebase.js'), { db: memoryDb, bucket: null, admin }],
    [path.join(backendRoot, 'src/services/notificationService.js'), {
        notifyUserWithPrefs(userId, payload) {
            sentNotifications.push({ userId, payload });
            return Promise.resolve();
        },
    }],
    [path.join(backendRoot, 'src/middleware/uploadMiddleware.js'), {
        uploadToMemory: passthrough,
        uploadBudgetPdf: passthrough,
    }],
]);

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
    if (parent) {
        try {
            const resolved = _resolveFilename.call(this, request, parent, isMain);
            if (stubByPath.has(resolved)) return stubByPath.get(resolved);
        } catch (_) {
            // Fall through to the real loader when the request is not a file.
        }
    }
    return originalLoad.apply(this, arguments);
};

const express = requireFromBackend('express');
const purchaseRoutes = require(path.join(backendRoot, 'src/routes/purchaseRoutes'));
const publicDataRoutes = require(path.join(backendRoot, 'src/routes/publicDataRoutes'));
const { notifyBossNewRequest } = require(path.join(backendRoot, 'src/utils/purchaseNotificationHelper'));

const app = express();
app.use('/api/purchases', purchaseRoutes);
app.use('/api/public', publicDataRoutes);

let server;
let port;

function embeddedFallbacks() {
    const files = [
        path.join(backendRoot, 'src/utils/purchaseNotificationHelper.js'),
        path.join(backendRoot, 'src/controllers/purchaseController.js'),
    ];
    const expression = /process\.env\.JWT_SECRET\s*(?:\|\||\?\?)\s*(['"`])([^'"`]*)\1/g;
    const values = [];
    for (const file of files) {
        const source = fs.readFileSync(file, 'utf8');
        for (const match of source.matchAll(expression)) values.push(match[2]);
    }
    return [...new Set(values)];
}

function setJwtSecret(value) {
    if (value === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = value;
}

function signToken(payload, secret) {
    return jwt.sign(payload, secret, { expiresIn: '7d' });
}

function request(urlPath) {
    return new Promise((resolve, reject) => {
        const req = http.request({
            hostname: '127.0.0.1',
            port,
            path: urlPath,
            method: 'GET',
        }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                const raw = Buffer.concat(chunks).toString('utf8');
                let body = null;
                if (raw) {
                    try {
                        body = JSON.parse(raw);
                    } catch (_) {
                        body = null;
                    }
                }
                resolve({
                    status: res.statusCode,
                    location: res.headers.location || '',
                    body,
                });
            });
        });
        req.on('error', reject);
        req.end();
    });
}

function magicPath(kind, token) {
    const extra = `purchaseId=${encodeURIComponent(PURCHASE_B)}&bossId=${BOSS_B}`;
    return `/api/purchases/magic-${kind}/${encodeURIComponent(token)}?${extra}`;
}

async function waitForNotification(timeoutMs = 1000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        if (sentNotifications.length > 0) return sentNotifications[sentNotifications.length - 1];
        await new Promise((resolve) => setTimeout(resolve, 15));
    }
    return null;
}

function tokenFromMagicUrl(url) {
    const parsed = new URL(url);
    const segment = parsed.pathname.split('/').filter(Boolean).pop();
    return decodeURIComponent(segment);
}

before(async () => {
    resetPurchases();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
});

after(async () => {
    setJwtSecret(undefined);
    delete process.env.E2E_ENABLED;
    if (server) await new Promise((resolve) => server.close(resolve));
    Module._load = originalLoad;
});

describe('purchase magic-link JWT fallback', { concurrency: 1 }, () => {
    test('a configured secret approves only the purchase named in the token', async () => {
        resetPurchases();
        setJwtSecret(CONFIGURED_SECRET);
        const token = signToken({ purchaseId: PURCHASE_A, bossId: BOSS_A, action: 'approve' }, CONFIGURED_SECRET);
        const response = await request(magicPath('approve', token));
        assert.equal(response.status, 302);
        assert.match(response.location, /approved=true/);
        assert.equal(purchaseStatus(PURCHASE_A), APPROVED);
        assert.equal(purchaseStatus(PURCHASE_B), PENDING);
    });

    test('a configured secret does not let another department boss approve', async () => {
        resetPurchases();
        setJwtSecret(CONFIGURED_SECRET);
        const token = signToken({ purchaseId: PURCHASE_A, bossId: BOSS_B, action: 'approve' }, CONFIGURED_SECRET);
        await request(magicPath('approve', token));
        assert.equal(purchaseStatus(PURCHASE_A), PENDING);
        assert.equal(purchaseStatus(PURCHASE_B), PENDING);
    });

    test('an approve token does not reject, and a reject token does not approve', async () => {
        resetPurchases();
        setJwtSecret(CONFIGURED_SECRET);
        const approveToken = signToken({ purchaseId: PURCHASE_A, bossId: BOSS_A, action: 'approve' }, CONFIGURED_SECRET);
        await request(magicPath('reject', approveToken));
        assert.equal(purchaseStatus(PURCHASE_A), PENDING);

        const rejectToken = signToken({ purchaseId: PURCHASE_A, bossId: BOSS_A, action: 'reject' }, CONFIGURED_SECRET);
        const response = await request(magicPath('reject', rejectToken));
        assert.equal(response.status, 302);
        assert.match(response.location, /approved=false/);
        assert.equal(purchaseStatus(PURCHASE_A), REJECTED);
        assert.equal(purchaseStatus(PURCHASE_B), PENDING);
    });

    test('the boss notification link approves when the secret is configured', async () => {
        resetPurchases();
        setJwtSecret(CONFIGURED_SECRET);
        notifyBossNewRequest(null, {
            purchaseId: PURCHASE_A,
            departmentId: DEPARTMENT_A,
            productOrService: 'item',
            requesterUsername: 'requester',
        });
        const notice = await waitForNotification();
        assert.ok(notice, 'expected the product to emit a magic link');
        const token = tokenFromMagicUrl(notice.payload.emailData.magicApproveUrl);
        const response = await request(magicPath('approve', token));
        assert.equal(response.status, 302);
        assert.equal(purchaseStatus(PURCHASE_A), APPROVED);
        assert.equal(purchaseStatus(PURCHASE_B), PENDING);
    });

    test('an outsider token cannot approve when JWT_SECRET is unset', async () => {
        resetPurchases();
        setJwtSecret(undefined);
        const secrets = embeddedFallbacks();
        const keys = secrets.length > 0 ? secrets : ['placeholder-attacker-without-embedded-fallback'];
        for (const key of keys) {
            resetPurchases();
            let token;
            try {
                token = signToken({ purchaseId: PURCHASE_A, bossId: BOSS_A, action: 'approve' }, key);
            } catch (_) {
                continue;
            }
            const response = await request(magicPath('approve', token));
            assert.equal(purchaseStatus(PURCHASE_A), PENDING);
            assert.equal(purchaseStatus(PURCHASE_B), PENDING);
            assert.equal(response.location.includes('approved=true'), false);
        }
    });

    test('an outsider token cannot reject when JWT_SECRET is unset', async () => {
        resetPurchases();
        setJwtSecret(undefined);
        const secrets = embeddedFallbacks();
        const keys = secrets.length > 0 ? secrets : ['placeholder-attacker-without-embedded-fallback'];
        for (const key of keys) {
            resetPurchases();
            let token;
            try {
                token = signToken({ purchaseId: PURCHASE_A, bossId: BOSS_A, action: 'reject' }, key);
            } catch (_) {
                continue;
            }
            const response = await request(magicPath('reject', token));
            assert.equal(purchaseStatus(PURCHASE_A), PENDING);
            assert.equal(purchaseStatus(PURCHASE_B), PENDING);
            assert.equal(response.location.includes('approved=false'), false);
        }
    });

    test('an outsider token cannot approve when JWT_SECRET is empty', async () => {
        resetPurchases();
        setJwtSecret('');
        const secrets = embeddedFallbacks();
        const keys = secrets.length > 0 ? secrets : ['placeholder-attacker-without-embedded-fallback'];
        for (const key of keys) {
            resetPurchases();
            setJwtSecret('');
            let token;
            try {
                token = signToken({ purchaseId: PURCHASE_A, bossId: BOSS_A, action: 'approve' }, key);
            } catch (_) {
                continue;
            }
            const response = await request(magicPath('approve', token));
            assert.equal(purchaseStatus(PURCHASE_A), PENDING);
            assert.equal(purchaseStatus(PURCHASE_B), PENDING);
            assert.equal(response.location.includes('approved=true'), false);
        }
    });

    test('a link signed by the product cannot approve when JWT_SECRET is unset', async () => {
        resetPurchases();
        setJwtSecret(undefined);
        notifyBossNewRequest(null, {
            purchaseId: PURCHASE_A,
            departmentId: DEPARTMENT_A,
            productOrService: 'item',
            requesterUsername: 'requester',
        });
        const notice = await waitForNotification();
        if (notice && notice.payload.emailData && notice.payload.emailData.magicApproveUrl) {
            const token = tokenFromMagicUrl(notice.payload.emailData.magicApproveUrl);
            await request(magicPath('approve', token));
        }
        if (notice && notice.payload.emailData && notice.payload.emailData.magicRejectUrl) {
            const token = tokenFromMagicUrl(notice.payload.emailData.magicRejectUrl);
            await request(magicPath('reject', token));
        }
        assert.equal(purchaseStatus(PURCHASE_A), PENDING);
        assert.equal(purchaseStatus(PURCHASE_B), PENDING);
    });

    test('the public e2e approve url cannot approve when JWT_SECRET is unset', async () => {
        resetPurchases();
        setJwtSecret(undefined);
        process.env.E2E_ENABLED = 'true';
        const issued = await request(`/api/public/e2e-get-approve-url/${encodeURIComponent(PURCHASE_A)}`);
        assert.equal(purchaseStatus(PURCHASE_A), PENDING);
        const approveUrl = issued.body && issued.body.data && issued.body.data.approveUrl;
        if (approveUrl) {
            const token = tokenFromMagicUrl(approveUrl);
            await request(magicPath('approve', token));
        }
        assert.equal(purchaseStatus(PURCHASE_A), PENDING);
        assert.equal(purchaseStatus(PURCHASE_B), PENDING);
        delete process.env.E2E_ENABLED;
    });
});
