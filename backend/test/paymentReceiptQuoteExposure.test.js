/**
 * Spec for payment-receipt exposure on the supplier quote list.
 *
 * A supplier who was invited to quote, and who did not win, must not receive
 * the purchase payment-receipt link from either supplier quote endpoint.
 * The winning supplier receives a fresh signed read link, minted when they
 * ask, that expires within one hour. The link must be for the purchase whose
 * winningQuoteId is this quote.
 *
 * These tests fail while the vulnerable behavior is present.
 */
const assert = require('node:assert/strict');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { after, before, beforeEach, describe, it } = require('node:test');

process.chdir(os.tmpdir());
process.env.JWT_SECRET = 'test-jwt-secret-placeholder';
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.EMAIL_HOST;
delete process.env.EMAIL_USER;
delete process.env.EMAIL_PASS;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.VAPID_PRIVATE_KEY;

const MAX_RECEIPT_LINK_TTL_MS = 60 * 60 * 1000;
const BUCKET_NAME = 'unit-test-bucket';

const storageEntry = require.resolve('@google-cloud/storage');
const storageSrc = path.join(path.dirname(storageEntry));
const { URLSigner } = require(path.join(storageSrc, 'signer.js'));
const { ActionToHTTPMethod } = require(path.join(storageSrc, 'file.js'));

const storageStub = {
    apiEndpoint: 'https://storage.googleapis.com',
    universeDomain: 'googleapis.com',
};
const signingAuth = {
    async sign() {
        return 'placeholder-signature';
    },
    async getCredentials() {
        return { client_email: 'placeholder@test.iam.gserviceaccount.com' };
    },
};

const savedObjects = new Map();
const signedUrls = [];

function materialize(value) {
    if (value && typeof value === 'object' && value._methodName === 'FieldValue.serverTimestamp') {
        const at = new Date();
        return { toDate() { return at; } };
    }
    return value;
}

function applyPatch(existing, patch) {
    const next = { ...(existing || {}) };
    for (const [key, value] of Object.entries(patch)) {
        next[key] = materialize(value);
    }
    return next;
}

function createMemoryFirestore() {
    const collections = new Map();
    function rows(name) {
        if (!collections.has(name)) collections.set(name, new Map());
        return collections.get(name);
    }
    function makeRef(collectionName, id) {
        return {
            id,
            collectionName,
            async get() {
                const data = rows(collectionName).get(id);
                return {
                    id,
                    exists: data !== undefined,
                    data: () => data,
                    ref: makeRef(collectionName, id),
                };
            },
            async update(patch) {
                if (!rows(collectionName).has(id)) {
                    throw new Error(`missing ${collectionName}/${id}`);
                }
                rows(collectionName).set(id, applyPatch(rows(collectionName).get(id), patch));
            },
            async set(data) {
                rows(collectionName).set(id, applyPatch({}, data));
            },
        };
    }
    return {
        rows,
        collection(name) {
            return {
                doc(id) {
                    return makeRef(name, id);
                },
                where(field, op, value) {
                    const filters = [{ field, op, value }];
                    const query = {
                        where(field2, op2, value2) {
                            filters.push({ field: field2, op: op2, value: value2 });
                            return query;
                        },
                        async get() {
                            const docs = [];
                            for (const [id, data] of rows(name)) {
                                const matches = filters.every((filter) => {
                                    if (filter.op !== '==') {
                                        throw new Error(`unsupported operator ${filter.op}`);
                                    }
                                    return data[filter.field] === filter.value;
                                });
                                if (matches) {
                                    docs.push({
                                        id,
                                        data: () => data,
                                        ref: makeRef(name, id),
                                    });
                                }
                            }
                            return { docs };
                        },
                    };
                    return query;
                },
            };
        },
        batch() {
            const ops = [];
            return {
                update(ref, patch) {
                    ops.push({ ref, patch });
                },
                async commit() {
                    for (const op of ops) {
                        await op.ref.update(op.patch);
                    }
                },
            };
        },
    };
}

const memoryDb = createMemoryFirestore();

async function signReadUrl(objectName, cfg) {
    const method = ActionToHTTPMethod[cfg.action];
    if (!method) {
        throw new Error(`unsupported signed-url action ${cfg.action}`);
    }
    const signer = new URLSigner(
        signingAuth,
        { name: BUCKET_NAME },
        { name: objectName },
        storageStub
    );
    return signer.getSignedUrl({
        method,
        expires: cfg.expires,
        version: cfg.version,
        accessibleAt: cfg.accessibleAt,
        extensionHeaders: cfg.extensionHeaders || {},
        queryParams: { ...(cfg.queryParams || {}) },
        contentMd5: cfg.contentMd5,
        contentType: cfg.contentType,
        cname: cfg.cname,
        virtualHostedStyle: cfg.virtualHostedStyle,
        host: cfg.host,
    });
}

const memoryBucket = {
    file(name) {
        const objectName = String(name).replace(/^\/+/, '');
        return {
            async save(buffer, metadata) {
                savedObjects.set(objectName, { buffer, metadata });
            },
            async getSignedUrl(cfg) {
                const url = await signReadUrl(objectName, cfg);
                signedUrls.push({ objectName, action: cfg.action, expires: cfg.expires, url });
                return [url];
            },
        };
    },
};

const users = new Map([
    [11, { id: 11, username: 'supplier-lost', email: '', role: 'supplier', department_id: null, company_id: null, is_super_admin: 0, company_name: 'Proveedor' }],
    [22, { id: 22, username: 'supplier-won', email: '', role: 'supplier', department_id: null, company_id: null, is_super_admin: 0, company_name: 'Proveedor' }],
    [33, { id: 33, username: 'supplier-pending', email: '', role: 'supplier', department_id: null, company_id: null, is_super_admin: 0, company_name: 'Proveedor' }],
    [44, { id: 44, username: 'purchasing', email: '', role: 'purchasing', department_id: null, company_id: null, is_super_admin: 0, company_name: 'Bacar' }],
]);

const fakePool = {
    async execute(sql) {
        const query = String(sql).replace(/\s+/g, ' ').trim().toLowerCase();
        const params = arguments[1] || [];
        const id = Number(params[0]);
        if (query.includes('from users') && query.includes('where u.id')) {
            const user = users.get(id);
            return [user ? [user] : []];
        }
        if (query.includes('is_super_admin') && query.includes('from users')) {
            const user = users.get(id);
            return [user ? [{ role: user.role, is_super_admin: user.is_super_admin }] : []];
        }
        if (query.includes('from notifications')) {
            return [[{ id: 1, user_id: id, message: 'ok', type: 'purchase_quote_winner' }]];
        }
        if (query.startsWith('insert')) {
            return [{ insertId: 1 }];
        }
        return [[]];
    },
};

require.cache[require.resolve('../src/config/firebase')] = {
    id: require.resolve('../src/config/firebase'),
    filename: require.resolve('../src/config/firebase'),
    loaded: true,
    exports: {
        db: memoryDb,
        bucket: memoryBucket,
        admin: require('firebase-admin'),
    },
};
require.cache[require.resolve('../src/config/db')] = {
    id: require.resolve('../src/config/db'),
    filename: require.resolve('../src/config/db'),
    loaded: true,
    exports: fakePool,
};

const jwt = require('jsonwebtoken');
const express = require('express');
const purchaseRoutes = require('../src/routes/purchaseRoutes');

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
    req.io = { to() { return { emit() {} }; } };
    next();
});
app.use('/api/purchases', purchaseRoutes);
app.use((err, _req, res, _next) => {
    const status = res.statusCode && res.statusCode !== 200 ? res.statusCode : 500;
    res.status(status).json({ success: false, message: err.message });
});

let baseUrl;
let server;

function tokenFor(userId) {
    return jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

function stamp() {
    const at = new Date('2026-01-02T12:00:00.000Z');
    return { toDate() { return at; } };
}

function seedQuote(id, data) {
    memoryDb.rows('purchase_quotes').set(id, {
        status: 'submitted',
        createdAt: stamp(),
        ...data,
    });
}

function seedPurchase(id, data) {
    memoryDb.rows('purchase_requests').set(id, {
        productOrService: 'Filtro de aceite',
        description: 'Repuesto para mantenimiento',
        quantity: 2,
        items: [{ producto: 'Filtro', cantidad: 2, descripcion: 'Repuesto' }],
        status: 'Esperando presupuesto',
        ...data,
    });
}

function resetStore() {
    memoryDb.rows('purchase_quotes').clear();
    memoryDb.rows('purchase_requests').clear();
    savedObjects.clear();
    signedUrls.length = 0;
}

async function api(method, urlPath, { userId, form } = {}) {
    const headers = {};
    if (userId) headers.Authorization = `Bearer ${tokenFor(userId)}`;
    let body;
    if (form) body = form;
    const response = await fetch(`${baseUrl}${urlPath}`, { method, headers, body });
    const text = await response.text();
    let parsed;
    try {
        parsed = text ? JSON.parse(text) : {};
    } catch {
        parsed = { raw: text };
    }
    return { status: response.status, body: parsed, text };
}

function receiptForm() {
    const form = new FormData();
    form.append(
        'receipt',
        new Blob([Buffer.from('%PDF-1.1 payment receipt fixture')], { type: 'application/pdf' }),
        'comprobante.pdf'
    );
    return form;
}

async function awardAndUpload(purchaseId, winnerQuoteId) {
    const awarded = await api('PUT', `/api/purchases/quotes/${winnerQuoteId}/select-winner`, { userId: 44 });
    assert.equal(awarded.status, 200, JSON.stringify(awarded.body));
    const uploaded = await api('POST', `/api/purchases/${purchaseId}/upload-payment-receipt`, {
        userId: 44,
        form: receiptForm(),
    });
    assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
    assert.equal(typeof uploaded.body.data.payment_receipt_url, 'string');
    return uploaded.body.data.payment_receipt_url;
}

function signedUrlExpiryMs(urlString) {
    const url = new URL(urlString);
    const v2 = url.searchParams.get('Expires');
    if (v2) return Number(v2) * 1000;
    const duration = url.searchParams.get('X-Goog-Expires');
    const googDate = url.searchParams.get('X-Goog-Date');
    if (duration && googDate) {
        const match = googDate.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
        assert.ok(match, 'X-Goog-Date is not a signed-url timestamp');
        const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]));
        return start + Number(duration) * 1000;
    }
    return null;
}

function assertShortLivedReadLink(url, objectNameIncludes) {
    assert.equal(typeof url, 'string');
    const parsed = new URL(url);
    const expiry = signedUrlExpiryMs(url);
    assert.ok(expiry, 'payment receipt link is not a signed URL');
    const ttl = expiry - Date.now();
    assert.ok(ttl > 0 && ttl <= MAX_RECEIPT_LINK_TTL_MS, `signed link ttl ${ttl}ms exceeds ${MAX_RECEIPT_LINK_TTL_MS}ms`);
    assert.ok(
        parsed.searchParams.has('Signature') || parsed.searchParams.has('X-Goog-Signature'),
        'signed link has no signature'
    );
    if (objectNameIncludes) {
        assert.ok(decodeURIComponent(parsed.pathname).includes(objectNameIncludes), parsed.pathname);
    }
}

function assertReceiptHidden(payload, purchaseId, storedUrl) {
    const serialized = JSON.stringify(payload);
    assert.equal(serialized.includes(`payment-receipts/${purchaseId}`), false);
    if (storedUrl) assert.equal(serialized.includes(storedUrl), false);
    for (const item of payload.data || []) {
        if (item.purchaseRequestId === purchaseId) {
            assert.equal(item.purchaseRequest.payment_receipt_url ?? null, null);
        }
    }
}

describe('supplier payment receipt exposure', () => {
    before(async () => {
        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
        if (server) await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    });

    beforeEach(() => {
        resetStore();
    });

    it('does not return the payment receipt to the supplier who lost the quote', async () => {
        seedPurchase('p-order-1');
        seedQuote('q-win-1', { purchaseRequestId: 'p-order-1', supplierId: 22, supplierEmail: 'winner@example.com', supplierName: 'Winner' });
        seedQuote('q-lose-1', { purchaseRequestId: 'p-order-1', supplierId: 11, supplierEmail: 'loser@example.com', supplierName: 'Loser' });

        const storedUrl = await awardAndUpload('p-order-1', 'q-win-1');
        const filesBefore = [...savedObjects.keys()];

        const listed = await api('GET', '/api/purchases/quotes/my-quotes', { userId: 11 });
        assert.equal(listed.status, 200, JSON.stringify(listed.body));
        const lost = listed.body.data.find((quote) => quote.quoteId === 'q-lose-1');
        assert.ok(lost, 'losing quote is listed');
        assert.equal(lost.status, 'rejected');
        assertReceiptHidden(listed.body, 'p-order-1', storedUrl);
        assert.deepEqual([...savedObjects.keys()], filesBefore);
    });

    it('does not return the payment receipt to a supplier who has not won yet', async () => {
        seedPurchase('p-order-1');
        seedQuote('q-win-1', { purchaseRequestId: 'p-order-1', supplierId: 22, supplierEmail: 'winner@example.com', supplierName: 'Winner' });
        seedQuote('q-pend-1', {
            purchaseRequestId: 'p-order-1',
            supplierId: 33,
            supplierEmail: 'pending@example.com',
            supplierName: 'Pending',
            status: 'pending',
        });

        const storedUrl = await awardAndUpload('p-order-1', 'q-win-1');

        const pending = await api('GET', '/api/purchases/quotes/pending', { userId: 33 });
        assert.equal(pending.status, 200, JSON.stringify(pending.body));
        const pendingQuote = pending.body.data.find((quote) => quote.quoteId === 'q-pend-1');
        assert.ok(pendingQuote, 'pending quote is listed');
        assertReceiptHidden(pending.body, 'p-order-1', storedUrl);

        const mine = await api('GET', '/api/purchases/quotes/my-quotes', { userId: 33 });
        assert.equal(mine.status, 200, JSON.stringify(mine.body));
        const stillPending = mine.body.data.find((quote) => quote.quoteId === 'q-pend-1');
        assert.ok(stillPending);
        assert.equal(stillPending.status, 'pending');
        assertReceiptHidden(mine.body, 'p-order-1', storedUrl);
    });

    it('returns a fresh short-lived receipt link only for the quote that won that purchase', async () => {
        seedPurchase('p-order-1');
        seedPurchase('p-order-2');
        seedQuote('q-win-1', { purchaseRequestId: 'p-order-1', supplierId: 22, supplierEmail: 'winner@example.com', supplierName: 'Winner' });
        seedQuote('q-lose-1', { purchaseRequestId: 'p-order-1', supplierId: 11, supplierEmail: 'loser@example.com', supplierName: 'Loser' });
        seedQuote('q-win-2', { purchaseRequestId: 'p-order-2', supplierId: 11, supplierEmail: 'loser@example.com', supplierName: 'Loser' });
        seedQuote('q-lose-2', { purchaseRequestId: 'p-order-2', supplierId: 22, supplierEmail: 'winner@example.com', supplierName: 'Winner' });

        const storedOne = await awardAndUpload('p-order-1', 'q-win-1');
        const storedTwo = await awardAndUpload('p-order-2', 'q-win-2');
        const signedBeforeRead = signedUrls.length;

        const listed = await api('GET', '/api/purchases/quotes/my-quotes', { userId: 22 });
        assert.equal(listed.status, 200, JSON.stringify(listed.body));

        const won = listed.body.data.find((quote) => quote.quoteId === 'q-win-1');
        const lost = listed.body.data.find((quote) => quote.quoteId === 'q-lose-2');
        assert.ok(won);
        assert.equal(won.status, 'winner');
        assert.ok(lost);
        assert.equal(lost.status, 'rejected');

        const freshUrl = won.purchaseRequest.payment_receipt_url;
        const minted = signedUrls.slice(signedBeforeRead).filter((call) => call.url === freshUrl && call.action === 'read');
        assert.ok(minted.length >= 1, 'asking for the quote list must mint a new read link');
        assertShortLivedReadLink(freshUrl, 'payment-receipts/p-order-1');
        assert.equal(freshUrl === storedOne && signedUrlExpiryMs(storedOne) - Date.now() > MAX_RECEIPT_LINK_TTL_MS, false);
        assertReceiptHidden({ data: [lost] }, 'p-order-2', storedTwo);
        assert.equal(JSON.stringify(listed.body).includes(storedTwo), false);
        assert.equal(JSON.stringify(listed.body).includes('payment-receipts/p-order-2'), false);
    });

    it('withholds the receipt when the quote is not the purchase winning quote', async () => {
        seedPurchase('p-order-1', {
            status: 'Compra Aprobada',
            winningQuoteId: 'q-real-winner',
            winningSupplierId: 22,
        });
        seedQuote('q-real-winner', {
            purchaseRequestId: 'p-order-1',
            supplierId: 22,
            status: 'winner',
            supplierEmail: 'winner@example.com',
            supplierName: 'Winner',
        });
        seedQuote('q-stale-winner', {
            purchaseRequestId: 'p-order-1',
            supplierId: 11,
            status: 'winner',
            supplierEmail: 'loser@example.com',
            supplierName: 'Loser',
        });

        const uploaded = await api('POST', '/api/purchases/p-order-1/upload-payment-receipt', {
            userId: 44,
            form: receiptForm(),
        });
        assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
        const storedUrl = uploaded.body.data.payment_receipt_url;

        const listed = await api('GET', '/api/purchases/quotes/my-quotes', { userId: 11 });
        assert.equal(listed.status, 200, JSON.stringify(listed.body));
        const stale = listed.body.data.find((quote) => quote.quoteId === 'q-stale-winner');
        assert.ok(stale);
        assert.equal(stale.status, 'winner');
        assertReceiptHidden(listed.body, 'p-order-1', storedUrl);
    });

    it('withholds the receipt from a rejected quote even when winningSupplierId matches the caller', async () => {
        seedPurchase('p-order-1', {
            status: 'Compra Aprobada',
            winningQuoteId: 'q-other',
            winningSupplierId: 22,
        });
        seedQuote('q-rejected-same-supplier-field', {
            purchaseRequestId: 'p-order-1',
            supplierId: 11,
            status: 'rejected',
            supplierEmail: 'loser@example.com',
            supplierName: 'Loser',
        });
        memoryDb.rows('purchase_requests').get('p-order-1').winningSupplierId = 11;
        memoryDb.rows('purchase_requests').get('p-order-1').winningQuoteId = 'q-other';

        const uploaded = await api('POST', '/api/purchases/p-order-1/upload-payment-receipt', {
            userId: 44,
            form: receiptForm(),
        });
        assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));

        const listed = await api('GET', '/api/purchases/quotes/my-quotes', { userId: 11 });
        assert.equal(listed.status, 200, JSON.stringify(listed.body));
        const quote = listed.body.data.find((item) => item.quoteId === 'q-rejected-same-supplier-field');
        assert.ok(quote);
        assert.equal(quote.status, 'rejected');
        assertReceiptHidden(listed.body, 'p-order-1', uploaded.body.data.payment_receipt_url);
    });

    it('stores a payment receipt read link that expires within one hour', async () => {
        seedPurchase('p-order-1', {
            status: 'Compra Aprobada',
            winningQuoteId: 'q-win-1',
            winningSupplierId: 22,
        });
        seedQuote('q-win-1', { purchaseRequestId: 'p-order-1', supplierId: 22, status: 'winner' });

        const storedUrl = await api('POST', '/api/purchases/p-order-1/upload-payment-receipt', {
            userId: 44,
            form: receiptForm(),
        }).then((uploaded) => {
            assert.equal(uploaded.status, 200, JSON.stringify(uploaded.body));
            return uploaded.body.data.payment_receipt_url;
        });

        const persisted = memoryDb.rows('purchase_requests').get('p-order-1').payment_receipt_url;
        assert.equal(persisted, storedUrl);
        assertShortLivedReadLink(persisted, 'payment-receipts/p-order-1');
        const signed = signedUrls.at(-1);
        assert.equal(signed.action, 'read');
        assert.equal(signed.url, persisted);
    });
});
