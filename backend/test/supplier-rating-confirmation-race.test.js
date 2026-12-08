/**
 * Spec for delivery confirmation: one Entregado purchase may add each
 * winning supplier's rating once. Overlapping confirmations from the
 * requester must not apply the rating again.
 *
 * These tests fail while confirmation reads status, writes status, and
 * increments users.rating_sum / rating_count as separate steps.
 *
 * The Firestore stand-in follows the Admin SDK shipped with this backend
 * (@google-cloud/firestore 7.11.6 via firebase-admin 13.6.1):
 * - DocumentReference.get() is a non-transactional read
 *   (document-reference.js get() -> Firestore.getAll, index.js getAll sets
 *   IS_TRANSACTIONAL false).
 * - DocumentReference.update(data) commits a field merge whose default
 *   precondition is only { exists: true } (write-batch.js update()).
 *   The write is visible only after that commit resolves, so other reads
 *   already issued still see the previous document.
 * - runTransaction retries when commit finds a read document has changed
 *   (transaction.js runTransaction / isRetryableTransactionError code 10
 *   ABORTED, DEFAULT_MAX_TRANSACTION_ATTEMPTS = 5).
 * The MySQL stand-in follows mysql2 3.14.3: each pool.execute sends one
 * statement (lib/promise/pool.js execute -> lib/base/connection.js execute).
 * The rating statement is the one in markPurchaseConforme.
 *
 * Run from the repository root:
 *   node --test backend/test/supplier-rating-confirmation-race.test.js
 */
const { describe, it, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const Module = require('module');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'placeholder';

const CONCURRENCY = 8;
const REQUESTER_ID = 7;
const OTHER_USER_ID = 8;
const SUPPLIER_A = 42;
const SUPPLIER_B = 43;

const docs = new Map();
const users = new Map();

function tick() {
    return new Promise((resolve) => {
        setImmediate(resolve);
    });
}

function snapshotOf(pathKey) {
    const doc = docs.get(pathKey);
    const id = pathKey.split('/').pop();
    if (!doc || !doc.exists) {
        return { exists: false, id, updateTime: null, data: () => undefined };
    }
    const copy = { ...doc.data };
    const version = doc.version;
    return {
        exists: true,
        id,
        updateTime: version,
        data: () => ({ ...copy }),
        get: (field) => copy[field],
    };
}

function applyFieldUpdate(pathKey, data, precondition) {
    const doc = docs.get(pathKey);
    const exists = !!(doc && doc.exists);
    const lastUpdateTime = precondition && Object.prototype.hasOwnProperty.call(precondition, 'lastUpdateTime')
        ? precondition.lastUpdateTime
        : undefined;
    if (lastUpdateTime !== undefined && (!doc || doc.version !== lastUpdateTime)) {
        const err = new Error('FAILED_PRECONDITION');
        err.code = 9;
        throw err;
    }
    if (precondition && precondition.exists === false && exists) {
        const err = new Error('FAILED_PRECONDITION');
        err.code = 9;
        throw err;
    }
    const requiresExists = !precondition || precondition.exists !== false;
    if (requiresExists && !exists) {
        const err = new Error('NOT_FOUND');
        err.code = 5;
        throw err;
    }
    Object.assign(doc.data, data);
    doc.version += 1;
}

function makeRef(pathKey) {
    return {
        path: pathKey,
        id: pathKey.split('/').pop(),
        get() {
            return readDoc(pathKey);
        },
        update(data, precondition) {
            return writeDoc(pathKey, data, precondition);
        },
    };
}

async function readDoc(pathKey) {
    await tick();
    return snapshotOf(pathKey);
}

async function writeDoc(pathKey, data, precondition) {
    await tick();
    applyFieldUpdate(pathKey, data, precondition || null);
    return { writeTime: docs.get(pathKey).version };
}

class TransactionContext {
    constructor() {
        this.reads = new Map();
        this.writes = [];
    }

    async get(ref) {
        await tick();
        const doc = docs.get(ref.path);
        this.reads.set(ref.path, doc && doc.exists ? doc.version : 0);
        return snapshotOf(ref.path);
    }

    update(ref, data, precondition) {
        this.writes.push({ path: ref.path, data, precondition: precondition || null });
        return this;
    }

    async commit() {
        await tick();
        for (const [pathKey, readVersion] of this.reads) {
            const doc = docs.get(pathKey);
            const current = doc && doc.exists ? doc.version : 0;
            if (current !== readVersion) {
                const err = new Error('ABORTED: document changed since the transactional read');
                err.code = 10;
                throw err;
            }
        }
        for (const write of this.writes) {
            applyFieldUpdate(write.path, write.data, write.precondition);
        }
    }
}

const firestore = {
    collection(name) {
        return {
            doc(id) {
                return makeRef(`${name}/${id}`);
            },
            where(field, op, value) {
                if (op !== '==') {
                    throw new Error(`Unsupported operator ${op}`);
                }
                return {
                    async get() {
                        await tick();
                        const prefix = `${name}/`;
                        const found = [];
                        for (const [pathKey, doc] of docs) {
                            if (!pathKey.startsWith(prefix) || pathKey.slice(prefix.length).includes('/')) continue;
                            if (!doc.exists || doc.data[field] !== value) continue;
                            const snap = snapshotOf(pathKey);
                            found.push(snap);
                        }
                        return { empty: found.length === 0, size: found.length, docs: found };
                    },
                };
            },
        };
    },
    async runTransaction(updateFunction) {
        const maxAttempts = 5;
        let lastError;
        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
            const txn = new TransactionContext();
            try {
                const result = await updateFunction(txn);
                await txn.commit();
                return result;
            } catch (err) {
                lastError = err;
                if (!err || err.code !== 10 || attempt === maxAttempts - 1) {
                    throw err;
                }
            }
        }
        throw lastError;
    },
};

function normalizeSql(sql) {
    return String(sql).replace(/\s+/g, ' ').trim();
}

async function execute(sql, params = []) {
    await tick();
    const text = normalizeSql(sql);
    const args = Array.isArray(params) ? params : [];

    if (text.startsWith('UPDATE users SET rating_sum = COALESCE(rating_sum, 0) + ?')) {
        if (!/WHERE id = \?$/.test(text)) {
            throw new Error(`Rating update shape is not the statement under test: ${text}`);
        }
        const delta = Number(args[0]);
        const id = Number(args[1]);
        const user = users.get(id);
        if (!user) return [{ affectedRows: 0 }, []];
        user.rating_sum = (Number(user.rating_sum) || 0) + delta;
        user.rating_count = (Number(user.rating_count) || 0) + 1;
        return [{ affectedRows: 1 }, []];
    }

    if (text.includes('rating_sum') && text.includes('FROM users WHERE id IN')) {
        const rows = args.map((id) => {
            const user = users.get(Number(id));
            if (!user) return null;
            return {
                id: user.id,
                rating_sum: Number(user.rating_sum) || 0,
                rating_count: Number(user.rating_count) || 0,
            };
        }).filter(Boolean);
        return [rows, []];
    }

    if (text.includes('FROM users u') && text.includes('WHERE u.id = ?')) {
        const user = users.get(Number(args[0]));
        return [user ? [{ ...user }] : [], []];
    }

    if (text === 'SELECT role, is_super_admin FROM users WHERE id = ?') {
        const user = users.get(Number(args[0]));
        return [user ? [{ role: user.role, is_super_admin: user.is_super_admin }] : [], []];
    }

    if (text === 'SELECT permission_key FROM user_permissions WHERE user_id = ?') {
        return [[], []];
    }

    throw new Error(`SQL not used by delivery confirmation: ${text}`);
}

const pool = { execute };

const firebaseConfigPath = require.resolve('../src/config/firebase');
const dbConfigPath = require.resolve('../src/config/db');
const originalLoad = Module._load;
Module._load = function loadWithStores(request, parent, isMain) {
    const resolved = Module._resolveFilename(request, parent, isMain);
    if (resolved === firebaseConfigPath) {
        return { db: firestore, bucket: null, admin: require('firebase-admin') };
    }
    if (resolved === dbConfigPath) {
        return pool;
    }
    return originalLoad.apply(this, arguments);
};

const purchaseController = require('../src/controllers/purchaseController');
const purchaseRoutes = require('../src/routes/purchaseRoutes');

function displayedAverage(sum, count) {
    return Math.round((sum / count) * 10) / 10;
}

function resetStores() {
    docs.clear();
    users.clear();
    users.set(REQUESTER_ID, {
        id: REQUESTER_ID,
        username: 'requester',
        email: 'requester@example.com',
        role: 'client',
        department_id: 1,
        company_id: 1,
        is_super_admin: 0,
        company_name: 'Bacar',
    });
    users.set(OTHER_USER_ID, {
        id: OTHER_USER_ID,
        username: 'other',
        email: 'other@example.com',
        role: 'purchasing',
        department_id: 1,
        company_id: 1,
        is_super_admin: 0,
        company_name: 'Bacar',
    });
}

function seedSupplier(id, ratingSum, ratingCount) {
    users.set(id, {
        id,
        username: `supplier${id}`,
        email: `supplier${id}@example.com`,
        role: 'supplier',
        department_id: null,
        company_id: 1,
        is_super_admin: 0,
        company_name: 'Bacar',
        rating_sum: ratingSum,
        rating_count: ratingCount,
    });
}

function seedPurchase(id, data) {
    docs.set(`purchase_requests/${id}`, { id, exists: true, version: 1, data: { ...data } });
}

function seedQuote(id, data) {
    docs.set(`purchase_quotes/${id}`, { id, exists: true, version: 1, data: { ...data } });
}

function createRes() {
    return {
        statusCode: 200,
        body: null,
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

async function invoke(handler, req) {
    const res = createRes();
    let nextError = null;
    await handler(req, res, (err) => {
        nextError = err || new Error('next called');
        if (!res.body) {
            res.statusCode = res.statusCode >= 400 ? res.statusCode : 500;
            res.body = { success: false, message: nextError.message };
        }
    });
    res.nextError = nextError;
    return res;
}

function conformeRequest(purchaseId, userId, role, rating) {
    return {
        params: { id: purchaseId },
        user: { id: userId, role, username: 'requester' },
        body: { rating, comment: 'entrega' },
    };
}

async function confirmMany(purchaseId, rating, count = CONCURRENCY) {
    return Promise.all(
        Array.from({ length: count }, () => invoke(
            purchaseController.markPurchaseConforme,
            conformeRequest(purchaseId, REQUESTER_ID, 'client', rating)
        ))
    );
}

function assertSingleConfirmation(results, supplierId, priorSum, priorCount, rating) {
    const successes = results.filter((res) => res.statusCode >= 200 && res.statusCode < 300);
    const failures = results.filter((res) => res.statusCode >= 400 && res.statusCode < 500);
    assert.equal(
        successes.length,
        1,
        `expected one successful confirmation, got ${successes.length} (statuses ${results.map((res) => res.statusCode).join(',')})`
    );
    assert.equal(failures.length, results.length - 1);
    const user = users.get(supplierId);
    assert.equal(user.rating_count, priorCount + 1, `rating_count for supplier ${supplierId}`);
    assert.equal(user.rating_sum, priorSum + rating, `rating_sum for supplier ${supplierId}`);
}

describe('supplier rating confirmation', { concurrency: false }, () => {
    beforeEach(() => {
        resetStores();
    });

    it('adds a delivered purchase rating once when confirmations overlap', async () => {
        const priorSum = 6;
        const priorCount = 2;
        const rating = 5;
        const one = displayedAverage(priorSum + rating, priorCount + 1);
        const inflated = displayedAverage(priorSum + rating * CONCURRENCY, priorCount + CONCURRENCY);
        assert.notEqual(one, inflated);

        seedSupplier(SUPPLIER_A, priorSum, priorCount);
        seedPurchase('p-overlap', {
            userId: REQUESTER_ID,
            status: 'Entregado',
            winningSupplierId: SUPPLIER_A,
            items: [],
        });
        seedQuote('q-overlap', {
            purchaseRequestId: 'p-overlap',
            supplierId: SUPPLIER_A,
            supplierName: 'Acme',
            status: 'submitted',
            price: 100,
        });

        const results = await confirmMany('p-overlap', rating);
        assertSingleConfirmation(results, SUPPLIER_A, priorSum, priorCount, rating);
        assert.equal(docs.get('purchase_requests/p-overlap').data.status, 'Conforme / Cerrado');

        const quotesRes = await invoke(purchaseController.getQuotesByPurchaseId, {
            params: { purchaseId: 'p-overlap' },
            user: { id: OTHER_USER_ID, role: 'purchasing' },
        });
        assert.equal(quotesRes.statusCode, 200);
        assert.equal(quotesRes.body.data.quotes[0].supplierRating, one);
    });

    it('adds a low rating once when confirmations overlap', async () => {
        const priorSum = 20;
        const priorCount = 4;
        const rating = 1;
        const one = displayedAverage(priorSum + rating, priorCount + 1);
        const deflated = displayedAverage(priorSum + rating * CONCURRENCY, priorCount + CONCURRENCY);
        assert.notEqual(one, deflated);

        seedSupplier(SUPPLIER_A, priorSum, priorCount);
        seedPurchase('p-low', {
            userId: REQUESTER_ID,
            status: 'Entregado',
            winningSupplierId: SUPPLIER_A,
            items: [],
        });

        const results = await confirmMany('p-low', rating);
        assertSingleConfirmation(results, SUPPLIER_A, priorSum, priorCount, rating);

        seedQuote('q-low', {
            purchaseRequestId: 'p-low',
            supplierId: SUPPLIER_A,
            supplierName: 'Acme',
            status: 'submitted',
            price: 80,
        });
        const quotesRes = await invoke(purchaseController.getQuotesByPurchaseId, {
            params: { purchaseId: 'p-low' },
            user: { id: OTHER_USER_ID, role: 'purchasing' },
        });
        assert.equal(quotesRes.body.data.quotes[0].supplierRating, one);
    });

    it('rates each item-winner supplier once when confirmations overlap', async () => {
        const priorSum = 9;
        const priorCount = 3;
        const rating = 5;
        seedSupplier(SUPPLIER_A, priorSum, priorCount);
        seedSupplier(SUPPLIER_B, priorSum, priorCount);
        seedQuote('q-a', { supplierId: SUPPLIER_A, purchaseRequestId: 'p-items' });
        seedQuote('q-b', { supplierId: SUPPLIER_B, purchaseRequestId: 'p-items' });
        seedPurchase('p-items', {
            userId: REQUESTER_ID,
            status: 'Entregado',
            items: [],
            itemWinners: [
                { itemIndex: 0, quoteId: 'q-a' },
                { itemIndex: 1, quoteId: 'q-b' },
                { itemIndex: 2, quoteId: '__none__' },
            ],
        });

        const results = await confirmMany('p-items', rating);
        const successes = results.filter((res) => res.statusCode >= 200 && res.statusCode < 300);
        assert.equal(successes.length, 1);
        assertSingleConfirmation(results, SUPPLIER_A, priorSum, priorCount, rating);
        assert.equal(users.get(SUPPLIER_B).rating_count, priorCount + 1);
        assert.equal(users.get(SUPPLIER_B).rating_sum, priorSum + rating);
    });

    it('rates a supplier once per confirmation when they win the order and an item', async () => {
        const priorSum = 3;
        const priorCount = 1;
        const rating = 4;
        seedSupplier(SUPPLIER_A, priorSum, priorCount);
        seedQuote('q-same', { supplierId: SUPPLIER_A, purchaseRequestId: 'p-same' });
        seedPurchase('p-same', {
            userId: REQUESTER_ID,
            status: 'Entregado',
            winningSupplierId: SUPPLIER_A,
            items: [],
            itemWinners: [
                { itemIndex: 0, quoteId: 'q-same' },
                { itemIndex: 1, quoteId: 'q-same' },
            ],
        });

        const results = await confirmMany('p-same', rating);
        assertSingleConfirmation(results, SUPPLIER_A, priorSum, priorCount, rating);
    });

    it('rejects a later confirmation after one confirmation has committed', async () => {
        seedSupplier(SUPPLIER_A, 6, 2);
        seedPurchase('p-later', {
            userId: REQUESTER_ID,
            status: 'Entregado',
            winningSupplierId: SUPPLIER_A,
            items: [],
        });

        const first = await invoke(
            purchaseController.markPurchaseConforme,
            conformeRequest('p-later', REQUESTER_ID, 'client', 5)
        );
        assert.equal(first.statusCode, 200);
        assert.equal(users.get(SUPPLIER_A).rating_count, 3);
        assert.equal(users.get(SUPPLIER_A).rating_sum, 11);

        const second = await invoke(
            purchaseController.markPurchaseConforme,
            conformeRequest('p-later', REQUESTER_ID, 'client', 1)
        );
        assert.ok(second.statusCode >= 400 && second.statusCode < 500);
        assert.equal(users.get(SUPPLIER_A).rating_count, 3);
        assert.equal(users.get(SUPPLIER_A).rating_sum, 11);
    });

    it('does not rate when the caller is not the requester', async () => {
        seedSupplier(SUPPLIER_A, 6, 2);
        seedPurchase('p-other', {
            userId: REQUESTER_ID,
            status: 'Entregado',
            winningSupplierId: SUPPLIER_A,
            items: [],
        });

        const results = await Promise.all(
            Array.from({ length: CONCURRENCY }, () => invoke(
                purchaseController.markPurchaseConforme,
                conformeRequest('p-other', OTHER_USER_ID, 'purchasing', 5)
            ))
        );
        assert.ok(results.every((res) => res.statusCode === 403));
        assert.equal(users.get(SUPPLIER_A).rating_count, 2);
        assert.equal(users.get(SUPPLIER_A).rating_sum, 6);
        assert.equal(docs.get('purchase_requests/p-other').data.status, 'Entregado');
    });

    it('does not rate a purchase that is not delivered', async () => {
        seedSupplier(SUPPLIER_A, 6, 2);
        seedPurchase('p-status', {
            userId: REQUESTER_ID,
            status: 'Esperando entrega',
            winningSupplierId: SUPPLIER_A,
            items: [],
        });
        const res = await invoke(
            purchaseController.markPurchaseConforme,
            conformeRequest('p-status', REQUESTER_ID, 'client', 5)
        );
        assert.equal(res.statusCode, 400);
        assert.equal(users.get(SUPPLIER_A).rating_count, 2);
        assert.equal(users.get(SUPPLIER_A).rating_sum, 6);
    });

    it('routes PUT /api/purchases/:id/conforme to markPurchaseConforme for a client', () => {
        const layer = purchaseRoutes.stack.find((entry) => entry.route && entry.route.path === '/:id/conforme');
        assert.ok(layer, 'conforme route missing');
        assert.ok(layer.route.methods.put);
        const handles = layer.route.stack.map((entry) => entry.handle);
        assert.equal(handles[handles.length - 1], purchaseController.markPurchaseConforme);
        const gate = handles.find((handle) => handle !== purchaseController.markPurchaseConforme);
        assert.equal(typeof gate, 'function');
        const res = createRes();
        let forwarded = false;
        gate({ user: { id: REQUESTER_ID, role: 'client' } }, res, () => {
            forwarded = true;
        });
        assert.equal(forwarded, true);
        forwarded = false;
        gate({ user: { id: SUPPLIER_A, role: 'supplier' } }, res, () => {
            forwarded = true;
        });
        assert.equal(forwarded, false);
        assert.equal(res.statusCode, 403);
    });
});

describe('conforme HTTP entry point', { concurrency: false }, () => {
    let server;
    let baseUrl;

    before(() => {
        resetStores();
        const app = express();
        app.use(express.json());
        app.use('/api/purchases', purchaseRoutes);
        server = http.createServer(app);
        return new Promise((resolve) => {
            server.listen(0, '127.0.0.1', () => {
                const { port } = server.address();
                baseUrl = `http://127.0.0.1:${port}`;
                resolve();
            });
        });
    });

    after(() => new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
    }));

    it('lets the authenticated requester confirm a delivered purchase once', async () => {
        resetStores();
        seedSupplier(SUPPLIER_A, 6, 2);
        seedPurchase('p-http', {
            userId: REQUESTER_ID,
            status: 'Entregado',
            winningSupplierId: SUPPLIER_A,
            items: [],
        });
        const token = jwt.sign(
            { id: REQUESTER_ID, role: 'client', company_id: 1, department_id: 1 },
            'placeholder',
            { expiresIn: '1h' }
        );
        const response = await fetch(`${baseUrl}/api/purchases/p-http/conforme`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ rating: 5, comment: 'entrega' }),
        });
        const body = await response.json();
        assert.equal(response.status, 200);
        assert.equal(body.success, true);
        assert.equal(users.get(SUPPLIER_A).rating_count, 3);
        assert.equal(users.get(SUPPLIER_A).rating_sum, 11);
        assert.equal(docs.get('purchase_requests/p-http').data.status, 'Conforme / Cerrado');
    });
});
