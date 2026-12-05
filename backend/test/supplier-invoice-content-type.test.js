/**
 * Spec for stored supplier documents (invoice, official budget, payment receipt).
 *
 * These tests fail while a winning supplier (or, for the receipt, a purchasing
 * user) can store a browser-rendered page under an allowed file name.
 *
 * A passing upload must do one of the following:
 * - Refuse the file before any storage object is created, or
 * - Store it as the media type of its allowed extension, with a download
 *   disposition, and return a read link that expires within 24 hours.
 *
 * The client-supplied multipart content type must not decide how the object
 * is served. The read link that purchasing staff open is the signed URL
 * returned by the upload and later listed on the invoice and quote APIs.
 *
 * Run:
 *   cd backend && npm ci && node --test test/supplier-invoice-content-type.test.js
 */
const assert = require('node:assert/strict');
const http = require('http');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { test } = require('node:test');
const Module = require('module');

process.env.JWT_SECRET = 'test-jwt-secret';
delete process.env.FIREBASE_CREDENTIALS;

const backendRoot = path.join(__dirname, '..');
const SHORT_LIVED_SECONDS = 24 * 60 * 60;
const HTML_PAGE = Buffer.from(
    '<!DOCTYPE html><html><head><title>Portal</title></head><body>' +
    '<form action="/login"><label for="portal">Portal password</label>' +
    '<input id="portal" type="password" name="portal"></form></body></html>'
);
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG_BYTES = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex'
);

const EXTENSION_TYPE = {
    '.pdf': 'application/pdf',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
};

const ACTIVE_DOCUMENT_TYPES = new Set([
    'text/html',
    'application/xhtml+xml',
    'image/svg+xml',
    'text/xml',
    'application/xml',
]);

const store = new Map();
const users = new Map();
const storageCalls = [];
let signedUrls = [];

function resetState() {
    store.clear();
    storageCalls.length = 0;
    signedUrls = [];
}

function userRow(id, role) {
    return {
        id,
        username: `user${id}`,
        email: `user${id}@example.com`,
        role,
        department_id: null,
        company_id: null,
        is_super_admin: 0,
        company_name: 'Bacar',
    };
}

function seedUser(id, role) {
    users.set(id, userRow(id, role));
}

function seedDoc(collection, id, data) {
    store.set(`${collection}/${id}`, { ...data });
}

function collectionApi(name) {
    return {
        doc(id) {
            const key = `${name}/${id}`;
            return {
                id,
                async get() {
                    if (!store.has(key)) return { exists: false, id, data: () => undefined };
                    return { exists: true, id, data: () => ({ ...store.get(key) }) };
                },
                async update(patch) {
                    const current = store.get(key) || {};
                    store.set(key, { ...current, ...patch });
                },
            };
        },
        where(field, op, value) {
            const filters = [{ field, op, value }];
            const query = {
                where(nextField, nextOp, nextValue) {
                    filters.push({ field: nextField, op: nextOp, value: nextValue });
                    return query;
                },
                async get() {
                    const docs = [];
                    for (const [key, data] of store) {
                        if (!key.startsWith(`${name}/`)) continue;
                        const id = key.slice(name.length + 1);
                        const matches = filters.every((filter) => (
                            filter.op === '==' && data[filter.field] === filter.value
                        ));
                        if (matches) docs.push({ id, data: () => ({ ...data }) });
                    }
                    return { docs, empty: docs.length === 0 };
                },
            };
            return query;
        },
    };
}

const mockDb = {
    collection(name) {
        return collectionApi(name);
    },
};

function headerValue(headers, name) {
    if (!headers) return undefined;
    const wanted = name.toLowerCase();
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === wanted) return value;
    }
    return undefined;
}

function installStubs() {
    const stub = (relativePath, exports) => {
        const filename = require.resolve(relativePath, { paths: [backendRoot] });
        const loaded = new Module(filename);
        loaded.filename = filename;
        loaded.loaded = true;
        loaded.exports = exports;
        require.cache[filename] = loaded;
    };

    stub('./src/config/db', {
        execute: async (sql, params) => {
            const text = String(sql);
            const id = Number(params && params[0]);
            if (text.includes('FROM users')) {
                const user = users.get(id);
                return [user ? [user] : [], []];
            }
            return [[], []];
        },
    });

    const { Storage } = require('@google-cloud/storage');
    const storageEntry = require.resolve('@google-cloud/storage');
    const { CRC32C } = require(path.join(path.dirname(storageEntry), 'crc32c.js'));
    const requests = [];
    const authClient = {
        async getCredentials() {
            return { client_email: 'storage-signer@example.com' };
        },
        async sign() {
            return 'test-signature';
        },
        async request(opts) {
            let body = Buffer.alloc(0);
            if (opts.body && typeof opts.body[Symbol.asyncIterator] === 'function') {
                const chunks = [];
                for await (const chunk of opts.body) chunks.push(Buffer.from(chunk));
                body = Buffer.concat(chunks);
            } else if (Buffer.isBuffer(opts.body)) {
                body = opts.body;
            } else if (typeof opts.body === 'string') {
                body = Buffer.from(opts.body);
            }
            const record = {
                method: opts.method,
                url: opts.url,
                params: opts.params,
                headers: { ...(opts.headers || {}) },
                data: opts.data,
                body,
            };
            requests.push(record);
            const uploadType = opts.params && opts.params.uploadType;
            if (opts.method === 'POST' || uploadType === 'resumable') {
                return {
                    status: 200,
                    data: {},
                    headers: {
                        location: 'https://storage.googleapis.com/upload/storage/v1/b/company-invoices/o?uploadType=resumable&upload_id=stub',
                    },
                };
            }
            const crc = new CRC32C();
            crc.update(body);
            return {
                status: 200,
                data: { size: String(body.length), crc32c: crc.toString() },
                headers: {},
            };
        },
    };
    const storage = new Storage({
        projectId: 'company-invoices',
        authClient,
    });
    storage.authClient.sign = authClient.sign;
    storage.authClient.getCredentials = authClient.getCredentials;
    const realBucket = storage.bucket('company-invoices');

    stub('./src/config/firebase', {
        db: mockDb,
        bucket: {
            file(name) {
                const realFile = realBucket.file(name);
                const save = realFile.save.bind(realFile);
                const getSignedUrl = realFile.getSignedUrl.bind(realFile);
                return {
                    async save(data, options) {
                        const started = requests.length;
                        storageCalls.push({ name, data, options, started });
                        await save(data, options);
                        storageCalls[storageCalls.length - 1].requests = requests.slice(started);
                    },
                    async getSignedUrl(cfg) {
                        const [url] = await getSignedUrl(cfg);
                        signedUrls.push({ name, cfg, url });
                        return [url];
                    },
                };
            },
        },
        admin: null,
    });

    stub('./src/utils/purchaseNotificationHelper', {
        notifyBossNewRequest() {},
        notifyPurchasingApproved() {},
        notifySuppliersQuoteRequest() {},
        notifyPurchasingQuoteSubmitted() {},
        notifyPurchasingOrderShipped() {},
        notifySupplierWinner() {},
    });
    stub('./src/utils/historicalPriceHelper', {
        async getHistoricalPricesForItems() {
            return {};
        },
    });

    const originalRequire = Module.prototype.require;
    Module.prototype.require = function patchedRequire(id) {
        if (id === 'firebase-admin') {
            return {
                firestore: {
                    FieldValue: {
                        serverTimestamp() {
                            return { _methodName: 'serverTimestamp' };
                        },
                    },
                },
            };
        }
        return originalRequire.apply(this, arguments);
    };
}

installStubs();

const express = require('express');
const jwt = require('jsonwebtoken');
const purchaseRoutes = require('../src/routes/purchaseRoutes');

const app = express();
app.use(express.json());
app.use('/api/purchases', purchaseRoutes);
app.use((err, req, res, next) => {
    const status = res.statusCode >= 400 ? res.statusCode : 500;
    res.status(status).json({ success: false, message: err.message });
    if (next) return undefined;
    return undefined;
});

function tokenFor(id) {
    return jwt.sign({ id }, process.env.JWT_SECRET);
}

function multipart({ field, filename, contentType, body, fields = {} }) {
    const boundary = '----invoice-boundary';
    const chunks = [];
    for (const [name, value] of Object.entries(fields)) {
        chunks.push(Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
        ));
    }
    const typeLine = contentType ? `Content-Type: ${contentType}\r\n` : '';
    chunks.push(Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\n${typeLine}\r\n`
    ));
    chunks.push(Buffer.from(body));
    chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
    return {
        buffer: Buffer.concat(chunks),
        contentType: `multipart/form-data; boundary=${boundary}`,
    };
}

function request(method, urlPath, { token, buffer, contentType } = {}) {
    return new Promise((resolve, reject) => {
        const server = app.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            const headers = {};
            if (token) headers.Authorization = `Bearer ${token}`;
            if (contentType) headers['Content-Type'] = contentType;
            if (buffer) headers['Content-Length'] = buffer.length;
            const req = http.request({
                hostname: '127.0.0.1',
                port,
                path: urlPath,
                method,
                headers,
            }, (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    server.close();
                    const raw = Buffer.concat(chunks).toString('utf8');
                    let json = null;
                    try { json = JSON.parse(raw); } catch { json = { raw }; }
                    resolve({ status: res.statusCode, json });
                });
            });
            req.on('error', (err) => {
                server.close();
                reject(err);
            });
            if (buffer) req.write(buffer);
            req.end();
        });
    });
}

function extensionOf(filename) {
    const base = filename.split(/[/\\]/).pop();
    const dot = base.lastIndexOf('.');
    return dot === -1 ? '' : base.slice(dot).toLowerCase();
}

function baseType(value) {
    return String(value || '').split(';')[0].trim().toLowerCase();
}

function initRequest(calls) {
    const latest = calls[calls.length - 1];
    assert.ok(latest, 'expected a storage upload');
    const init = (latest.requests || []).find((entry) => (
        headerValue(entry.headers, 'x-upload-content-type')
        || (entry.data && entry.data.contentType)
    ));
    assert.ok(init, 'storage upload did not send a content type');
    return { latest, init };
}

function servedHeaders(calls) {
    const { latest, init } = initRequest(calls);
    const signed = signedUrls.find((entry) => entry.name === latest.name);
    assert.ok(signed, 'upload did not return a read link');
    const url = new URL(signed.url);
    const overrideType = url.searchParams.get('response-content-type');
    const overrideDisposition = url.searchParams.get('response-content-disposition');
    const metadata = init.data || {};
    const storedType = headerValue(init.headers, 'x-upload-content-type') || metadata.contentType;
    const contentType = overrideType || storedType || '';
    const disposition = overrideDisposition || metadata.contentDisposition || '';
    const absoluteExpires = url.searchParams.get('Expires');
    const relativeExpires = url.searchParams.get('X-Goog-Expires');
    const now = Math.floor(Date.now() / 1000);
    const lifetime = absoluteExpires
        ? Number(absoluteExpires) - now
        : Number(relativeExpires);
    const put = (latest.requests || []).find((entry) => entry.method === 'PUT');
    return {
        name: latest.name,
        contentType,
        disposition,
        lifetime,
        bytes: put ? put.body : latest.data,
        url: signed.url,
    };
}

function assertRefusedOrSafe(response, filename) {
    if (response.status >= 400) {
        assert.equal(
            storageCalls.length,
            0,
            'a refused upload must not create a storage object'
        );
        return null;
    }
    assert.equal(response.status, 200);
    const served = servedHeaders(storageCalls);
    const expected = EXTENSION_TYPE[extensionOf(filename)];
    assert.ok(expected, `unexpected extension in ${filename}`);
    assert.equal(
        baseType(served.contentType),
        expected,
        `stored content type ${served.contentType} follows the client instead of ${expected}`
    );
    assert.equal(
        ACTIVE_DOCUMENT_TYPES.has(baseType(served.contentType)),
        false,
        `stored document is served as ${served.contentType}`
    );
    assert.match(
        served.disposition,
        /^attachment\b/i,
        'read link is displayed inline instead of downloaded'
    );
    assert.ok(
        Number.isFinite(served.lifetime) && served.lifetime > 0 && served.lifetime <= SHORT_LIVED_SECONDS,
        `read link stays valid for ${served.lifetime} seconds`
    );
    return served;
}

function browserShowsPasswordField(headers, body) {
    return new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => {
            res.writeHead(200, headers);
            res.end(body);
        });
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            const url = `http://127.0.0.1:${port}/invoice`;
            execFile('google-chrome', [
                '--headless=new',
                '--no-sandbox',
                '--disable-gpu',
                '--dump-dom',
                url,
            ], { timeout: 15000, killSignal: 'SIGKILL' }, (err, stdout) => {
                server.close();
                if (stdout) {
                    resolve(/type="password"/i.test(stdout));
                    return;
                }
                if (err) reject(err);
                else resolve(false);
            });
        });
    });
}

let queue = Promise.resolve();
function serial(name, fn) {
    test(name, async () => {
        const previous = queue;
        let release;
        queue = new Promise((resolve) => {
            release = resolve;
        });
        await previous;
        try {
            resetState();
            await fn();
        } finally {
            release();
        }
    });
}

function seedWinner(quoteId, supplierId, purchaseId) {
    seedDoc('purchase_quotes', quoteId, {
        supplierId,
        status: 'winner',
        purchaseRequestId: purchaseId,
        supplierEmail: `user${supplierId}@example.com`,
    });
    seedDoc('purchase_requests', purchaseId, {
        status: 'Compra Aprobada',
        winningQuoteId: quoteId,
        productOrService: 'Repuesto',
    });
}

async function uploadInvoice({ supplierId, quoteId, filename, contentType, body, fields }) {
    const form = multipart({
        field: 'invoice',
        filename,
        contentType,
        body,
        fields,
    });
    return request('POST', `/api/purchases/quotes/${quoteId}/upload-invoice`, {
        token: tokenFor(supplierId),
        buffer: form.buffer,
        contentType: form.contentType,
    });
}

serial('winning supplier HTML page named as PDF is not served inline from a long-lived link', async () => {
    seedUser(7, 'supplier');
    seedUser(3, 'purchasing');
    seedWinner('quote-won', 7, 'purchase-1');
    seedDoc('purchase_quotes', 'quote-other', {
        supplierId: 7,
        status: 'winner',
        purchaseRequestId: 'purchase-other',
    });

    const response = await uploadInvoice({
        supplierId: 7,
        quoteId: 'quote-won',
        filename: 'invoice.pdf',
        contentType: 'text/html',
        body: HTML_PAGE,
        fields: { quoteId: 'quote-other' },
    });

    const quote = store.get('purchase_quotes/quote-won');
    const other = store.get('purchase_quotes/quote-other');
    if (response.status < 400) {
        assert.equal(other.invoiceFileUrl, undefined);
        assert.ok(String(storageCalls[0].name).startsWith('invoices/quote-won/'));
        assert.equal(quote.invoiceFileUrl, response.json.data.invoiceUrl);
        const listed = await request('GET', '/api/purchases/invoices', { token: tokenFor(3) });
        assert.equal(listed.status, 200);
        assert.equal(listed.json.data[0].invoiceFileUrl, response.json.data.invoiceUrl);
        const compared = await request('GET', '/api/purchases/purchase-1/quotes', { token: tokenFor(3) });
        assert.equal(compared.status, 200);
        const winner = compared.json.data.quotes.find((quoteRow) => quoteRow.id === 'quote-won');
        assert.equal(winner.invoiceFileUrl, response.json.data.invoiceUrl);
    }

    const served = assertRefusedOrSafe(response, 'invoice.pdf');
    if (!served) return;

    assert.deepEqual(served.bytes, HTML_PAGE);
    if (fs.existsSync('/usr/bin/google-chrome')) {
        const rendered = await browserShowsPasswordField({
            'Content-Type': served.contentType,
            ...(served.disposition ? { 'Content-Disposition': served.disposition } : {}),
        }, served.bytes);
        assert.equal(
            rendered,
            false,
            'opening the invoice link renders the supplier HTML page'
        );
    }
});

const disguised = [
    ['invoice.PDF', 'text/html; charset=utf-8'],
    ['invoice.html.pdf', 'text/html'],
    ['scan.jpg', 'text/html'],
    ['scan.jpeg', 'application/xhtml+xml'],
    ['scan.png', 'image/svg+xml'],
    ['scan.gif', 'text/html'],
    ['scan.webp', 'text/html'],
    ['invoice.pdf', 'image/svg+xml'],
];

for (const [filename, contentType] of disguised) {
    serial(`disguised supplier invoice ${filename} (${contentType}) is not stored as an active document`, async () => {
        seedUser(7, 'supplier');
        seedWinner('quote-won', 7, 'purchase-1');
        const response = await uploadInvoice({
            supplierId: 7,
            quoteId: 'quote-won',
            filename,
            contentType,
            body: HTML_PAGE,
        });
        const served = assertRefusedOrSafe(response, filename);
        if (served) assert.deepEqual(served.bytes, HTML_PAGE);
    });
}

serial('invoice.pdf without a part content type is stored as PDF, not the parser default', async () => {
    seedUser(7, 'supplier');
    seedWinner('quote-won', 7, 'purchase-1');
    const response = await uploadInvoice({
        supplierId: 7,
        quoteId: 'quote-won',
        filename: 'invoice.pdf',
        contentType: null,
        body: PDF_BYTES,
    });
    const served = assertRefusedOrSafe(response, 'invoice.pdf');
    if (served) assert.deepEqual(served.bytes, PDF_BYTES);
});

serial('real PDF whose part type is an image is stored as PDF', async () => {
    seedUser(7, 'supplier');
    seedWinner('quote-won', 7, 'purchase-1');
    const response = await uploadInvoice({
        supplierId: 7,
        quoteId: 'quote-won',
        filename: 'invoice.pdf',
        contentType: 'image/png',
        body: PDF_BYTES,
    });
    const served = assertRefusedOrSafe(response, 'invoice.pdf');
    if (served) assert.deepEqual(served.bytes, PDF_BYTES);
});

serial('real PDF invoice remains acceptable and is not served from a decades-long inline link', async () => {
    seedUser(7, 'supplier');
    seedWinner('quote-won', 7, 'purchase-1');
    const response = await uploadInvoice({
        supplierId: 7,
        quoteId: 'quote-won',
        filename: 'invoice.pdf',
        contentType: 'application/pdf',
        body: PDF_BYTES,
    });
    assert.equal(response.status, 200);
    const served = assertRefusedOrSafe(response, 'invoice.pdf');
    assert.deepEqual(served.bytes, PDF_BYTES);
});

serial('real PNG receipt image remains acceptable', async () => {
    seedUser(7, 'supplier');
    seedWinner('quote-won', 7, 'purchase-1');
    const response = await uploadInvoice({
        supplierId: 7,
        quoteId: 'quote-won',
        filename: 'ticket.png',
        contentType: 'image/png',
        body: PNG_BYTES,
    });
    assert.equal(response.status, 200);
    const served = assertRefusedOrSafe(response, 'ticket.png');
    assert.deepEqual(served.bytes, PNG_BYTES);
});

serial('html extension is refused before a storage object is created', async () => {
    seedUser(7, 'supplier');
    seedWinner('quote-won', 7, 'purchase-1');
    const response = await uploadInvoice({
        supplierId: 7,
        quoteId: 'quote-won',
        filename: 'invoice.html',
        contentType: 'text/html',
        body: HTML_PAGE,
    });
    assert.ok(response.status >= 400);
    assert.equal(storageCalls.length, 0);
    assert.equal(store.get('purchase_quotes/quote-won').invoiceFileUrl, undefined);
});

serial('supplier who did not win cannot upload an invoice', async () => {
    seedUser(7, 'supplier');
    seedUser(8, 'supplier');
    seedWinner('quote-won', 8, 'purchase-1');
    const response = await uploadInvoice({
        supplierId: 7,
        quoteId: 'quote-won',
        filename: 'invoice.pdf',
        contentType: 'text/html',
        body: HTML_PAGE,
    });
    assert.equal(response.status, 403);
    assert.equal(storageCalls.length, 0);
});

serial('pending quote cannot receive an invoice', async () => {
    seedUser(7, 'supplier');
    seedDoc('purchase_quotes', 'quote-pending', {
        supplierId: 7,
        status: 'pending',
        purchaseRequestId: 'purchase-1',
    });
    const response = await uploadInvoice({
        supplierId: 7,
        quoteId: 'quote-pending',
        filename: 'invoice.pdf',
        contentType: 'text/html',
        body: HTML_PAGE,
    });
    assert.equal(response.status, 403);
    assert.equal(storageCalls.length, 0);
});

serial('purchasing user cannot upload a supplier invoice', async () => {
    seedUser(3, 'purchasing');
    seedWinner('quote-won', 7, 'purchase-1');
    const response = await uploadInvoice({
        supplierId: 3,
        quoteId: 'quote-won',
        filename: 'invoice.pdf',
        contentType: 'text/html',
        body: HTML_PAGE,
    });
    assert.equal(response.status, 403);
    assert.equal(storageCalls.length, 0);
});

serial('official budget PDF with an HTML content type is not served inline', async () => {
    seedUser(7, 'supplier');
    seedDoc('purchase_quotes', 'quote-pending', {
        supplierId: 7,
        status: 'pending',
        purchaseRequestId: 'purchase-1',
    });
    const form = multipart({
        field: 'budget',
        filename: 'presupuesto.pdf',
        contentType: 'text/html',
        body: HTML_PAGE,
    });
    const response = await request('POST', '/api/purchases/quotes/quote-pending/upload-budget', {
        token: tokenFor(7),
        buffer: form.buffer,
        contentType: form.contentType,
    });
    const served = assertRefusedOrSafe(response, 'presupuesto.pdf');
    if (served) {
        assert.ok(served.name.startsWith('budgets/quote-pending/'));
        assert.deepEqual(served.bytes, HTML_PAGE);
    }
});

serial('payment receipt with an HTML content type is not served inline', async () => {
    seedUser(3, 'purchasing');
    seedDoc('purchase_requests', 'purchase-1', {
        status: 'Compra Aprobada',
        winningQuoteId: 'quote-won',
    });
    const form = multipart({
        field: 'receipt',
        filename: 'comprobante.pdf',
        contentType: 'text/html',
        body: HTML_PAGE,
    });
    const response = await request('POST', '/api/purchases/purchase-1/upload-payment-receipt', {
        token: tokenFor(3),
        buffer: form.buffer,
        contentType: form.contentType,
    });
    const served = assertRefusedOrSafe(response, 'comprobante.pdf');
    if (served) {
        assert.ok(served.name.startsWith('payment-receipts/purchase-1/'));
        assert.deepEqual(served.bytes, HTML_PAGE);
    } else {
        assert.equal(store.get('purchase_requests/purchase-1').payment_receipt_url, undefined);
    }
});

serial('supplier cannot upload a payment receipt', async () => {
    seedUser(7, 'supplier');
    seedDoc('purchase_requests', 'purchase-1', {
        status: 'Compra Aprobada',
        winningQuoteId: 'quote-won',
    });
    const form = multipart({
        field: 'receipt',
        filename: 'comprobante.pdf',
        contentType: 'application/pdf',
        body: PDF_BYTES,
    });
    const response = await request('POST', '/api/purchases/purchase-1/upload-payment-receipt', {
        token: tokenFor(7),
        buffer: form.buffer,
        contentType: form.contentType,
    });
    assert.equal(response.status, 403);
    assert.equal(storageCalls.length, 0);
});
