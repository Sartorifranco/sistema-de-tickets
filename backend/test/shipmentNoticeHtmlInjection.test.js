/**
 * Shipment-notice HTML injection.
 *
 * These tests exercise PUT /api/purchases/quotes/:quoteId/mark-shipped as a
 * winning supplier and inspect the text/html body Nodemailer compiles for the
 * purchasing recipients. They fail while shipping notes or the product name
 * are inserted into that HTML unencoded, and pass once those values are
 * encoded, rejected, or the notice is sent as plain text.
 *
 * Run from backend/:
 *   node --test --test-concurrency=1 test/shipmentNoticeHtmlInjection.test.js
 */
const http = require('http');
const path = require('path');
const Module = require('module');
const assert = require('node:assert/strict');
const { describe, it, before, after } = require('node:test');

process.env.JWT_SECRET = 'test-jwt-secret';
process.env.FRONTEND_URL = 'http://localhost:3020';
process.env.NODE_ENV = 'test';

const SUPPLIER_ID = 42;
const OTHER_SUPPLIER_ID = 99;
const PURCHASING_IDS = [7, 8];
const PURCHASING_EMAILS = {
    7: 'compras-a@example.com',
    8: 'compras-b@example.com',
};
const APP_ORDER_LINK = `${process.env.FRONTEND_URL}/purchases/management`;
const ATTACK_NOTES_URL = 'https://attacker.example/signin';
const ATTACK_PRODUCT_URL = 'https://attacker.example/product';

const NOTES_BREAKOUT = `Llegada manana </p><a href="${ATTACK_NOTES_URL}">Ver detalle</a><!--`;
const PRODUCT_BREAKOUT = `Filtros hidraulicos </p><a href="${ATTACK_PRODUCT_URL}">Pedido</a><!--`;
const BENIGN_PRODUCT = 'Rodamientos 75mm';
const BENIGN_NOTES = 'Enviado por transporte, guia 100';
const OTHER_PRODUCT = 'Producto de otra orden';

const users = {
    [SUPPLIER_ID]: {
        id: SUPPLIER_ID,
        username: 'supplier-winner',
        email: 'supplier-winner@example.com',
        role: 'supplier',
        department_id: null,
        company_id: null,
        is_super_admin: 0,
        company_name: null,
    },
    [OTHER_SUPPLIER_ID]: {
        id: OTHER_SUPPLIER_ID,
        username: 'supplier-other',
        email: 'supplier-other@example.com',
        role: 'supplier',
        department_id: null,
        company_id: null,
        is_super_admin: 0,
        company_name: null,
    },
    7: {
        id: 7,
        username: 'compras-a',
        email: PURCHASING_EMAILS[7],
        role: 'purchasing',
        department_id: null,
        company_id: null,
        is_super_admin: 0,
        company_name: 'Bacar',
    },
    8: {
        id: 8,
        username: 'compras-b',
        email: PURCHASING_EMAILS[8],
        role: 'purchasing',
        department_id: null,
        company_id: null,
        is_super_admin: 0,
        company_name: 'Bacar',
    },
};

function createMemoryDb() {
    const collections = new Map();
    const docs = (name) => {
        if (!collections.has(name)) collections.set(name, new Map());
        return collections.get(name);
    };
    return {
        seed(name, id, data) {
            docs(name).set(id, { ...data });
        },
        read(name, id) {
            const value = docs(name).get(id);
            return value ? { ...value } : undefined;
        },
        collection(name) {
            return {
                doc(id) {
                    return {
                        async get() {
                            const value = docs(name).get(id);
                            return {
                                exists: value != null,
                                id,
                                data() {
                                    return value ? { ...value } : undefined;
                                },
                            };
                        },
                        async update(patch) {
                            const current = docs(name).get(id);
                            if (!current) {
                                throw new Error(`missing ${name}/${id}`);
                            }
                            docs(name).set(id, { ...current, ...patch });
                        },
                    };
                },
            };
        },
    };
}

const memoryDb = createMemoryDb();

const mockPool = {
    async execute(sql, params = []) {
        const compact = String(sql).replace(/\s+/g, ' ').trim();
        if (compact.includes('LEFT JOIN companies')) {
            const user = users[Number(params[0])];
            return [user ? [user] : []];
        }
        if (compact.includes('SELECT role, is_super_admin')) {
            const user = users[Number(params[0])];
            return [[{ role: user ? user.role : 'client', is_super_admin: 0 }]];
        }
        if (compact.includes('FROM user_permissions')) {
            return [[]];
        }
        if (compact.includes("role = 'purchasing'")) {
            return [PURCHASING_IDS.map((id) => ({ id }))];
        }
        if (compact.includes('notification_email')) {
            const id = Number(params[0]);
            const email = PURCHASING_EMAILS[id] || null;
            return [[
                {
                    email,
                    notification_email: email,
                    whatsapp_number: null,
                    push_enabled: 0,
                },
            ]];
        }
        if (compact.includes('INSERT INTO notifications')) {
            return [{ insertId: 1 }];
        }
        if (compact.includes('FROM notifications WHERE id')) {
            return [[{ id: 1, user_id: params[0], message: 'Pedido enviado', type: 'purchase_order_shipped' }]];
        }
        if (compact.includes('fcm_token')) {
            return [[]];
        }
        throw new Error(`Unexpected SQL in shipment-notice test: ${compact}`);
    },
};

const firebaseConfigPath = path.resolve(__dirname, '../src/config/firebase.js');
const dbConfigPath = path.resolve(__dirname, '../src/config/db.js');
const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
    let resolved;
    try {
        resolved = Module._resolveFilename(request, parent, isMain);
    } catch {
        return originalLoad.apply(this, arguments);
    }
    if (resolved === firebaseConfigPath) {
        return {
            db: memoryDb,
            bucket: null,
            admin: originalLoad.call(this, 'firebase-admin', parent, isMain),
        };
    }
    if (resolved === dbConfigPath) {
        return mockPool;
    }
    return originalLoad.apply(this, arguments);
};

const express = require('express');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');
const purchaseRoutes = require('../src/routes/purchaseRoutes');
const { getTransporter } = require('../src/config/mailTransport');

delete process.env.EMAIL_USER;
delete process.env.EMAIL_PASS;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_WHATSAPP_FROM;

const compiledMessages = [];
const streamTransport = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'unix',
});
const smtpMailer = getTransporter();
smtpMailer.sendMail = (mailOptions) => {
    const pending = streamTransport.sendMail(mailOptions).then((info) => {
        compiledMessages.push({
            to: mailOptions.to,
            from: mailOptions.from,
            subject: mailOptions.subject,
            htmlOption: mailOptions.html,
            textOption: mailOptions.text,
            mime: Buffer.isBuffer(info.message) ? info.message.toString('utf8') : String(info.message),
        });
        return info;
    });
    return pending;
};

function tokenFor(userId) {
    return jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

function seedQuote({ quoteId, supplierId, purchaseId, productOrService, status = 'winner' }) {
    memoryDb.seed('purchase_quotes', quoteId, {
        supplierId,
        status,
        purchaseRequestId: purchaseId,
        shippedAt: null,
        shippingNotes: null,
    });
    memoryDb.seed('purchase_requests', purchaseId, {
        productOrService,
        status: 'Compra Aprobada',
    });
}

function requestJson(port, { method, urlPath, token, body }) {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port,
                method,
                path: urlPath,
                headers: {
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    ...(payload
                        ? {
                            'Content-Type': 'application/json',
                            'Content-Length': payload.length,
                        }
                        : {}),
                },
            },
            (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const raw = Buffer.concat(chunks).toString('utf8');
                    let json = null;
                    try {
                        json = raw ? JSON.parse(raw) : null;
                    } catch {
                        json = null;
                    }
                    resolve({ status: res.statusCode, json, raw });
                });
            }
        );
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

function headerValue(headers, name) {
    const lines = headers.split(/\r?\n/);
    const folded = [];
    for (const line of lines) {
        if (/^[ \t]/.test(line) && folded.length) {
            folded[folded.length - 1] += ' ' + line.trim();
        } else {
            folded.push(line);
        }
    }
    const prefix = `${name.toLowerCase()}:`;
    const found = folded.find((line) => line.toLowerCase().startsWith(prefix));
    return found ? found.slice(prefix.length).trim() : '';
}

function splitEntity(entity) {
    const match = entity.match(/\r?\n\r?\n/);
    if (!match) return { headers: entity, body: '' };
    return {
        headers: entity.slice(0, match.index),
        body: entity.slice(match.index + match[0].length),
    };
}

function decodeQuotedPrintable(input) {
    const softBroken = input.replace(/=\r?\n/g, '');
    const bytes = [];
    for (let i = 0; i < softBroken.length; i += 1) {
        if (softBroken[i] === '=' && /[0-9A-Fa-f]{2}/.test(softBroken.slice(i + 1, i + 3))) {
            bytes.push(parseInt(softBroken.slice(i + 1, i + 3), 16));
            i += 2;
        } else if (softBroken[i] !== '\r') {
            bytes.push(softBroken.charCodeAt(i) & 0xff);
        }
    }
    return Buffer.from(bytes).toString('utf8');
}

function decodeTransfer(headers, body) {
    const encoding = headerValue(headers, 'Content-Transfer-Encoding').toLowerCase();
    const trimmed = body.replace(/\r?\n$/, '');
    if (encoding === 'base64') {
        return Buffer.from(trimmed.replace(/\s/g, ''), 'base64').toString('utf8');
    }
    if (encoding === 'quoted-printable') {
        return decodeQuotedPrintable(trimmed);
    }
    return trimmed;
}

function collectParts(entity, acc) {
    const { headers, body } = splitEntity(entity);
    const type = headerValue(headers, 'Content-Type');
    const boundaryMatch = type.match(/boundary="?([^";\s]+)"?/i);
    if (/^multipart\//i.test(type) && boundaryMatch) {
        const boundary = boundaryMatch[1];
        const pieces = body.split(`--${boundary}`);
        for (const piece of pieces) {
            const trimmed = piece.replace(/^\r?\n/, '');
            if (!trimmed.trim() || trimmed.startsWith('--')) continue;
            collectParts(trimmed, acc);
        }
        return;
    }
    const decoded = decodeTransfer(headers, body);
    if (/^text\/html\b/i.test(type)) acc.html.push(decoded);
    if (/^text\/plain\b/i.test(type)) acc.plain.push(decoded);
}

function partsOf(mime) {
    const acc = { html: [], plain: [] };
    collectParts(mime, acc);
    return acc;
}

function assertNoticeDoesNotExecuteMarkup(message, visibleText) {
    const parts = partsOf(message.mime);
    const from = String(message.from || '');
    assert.match(from, /Compras BACAR/);
    assert.equal(message.subject, 'Pedido enviado por proveedor - Grupo Bacar');

    if (parts.html.length === 0) {
        assert.ok(parts.plain.length > 0, 'plain-text notice must still include the shipment text');
        const plain = parts.plain.join('\n');
        assert.match(plain, new RegExp(visibleText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
        assert.match(plain, /\/purchases\/management/);
        assert.equal(message.htmlOption, undefined);
        return;
    }

    assert.equal(parts.html.length, 1);
    const html = parts.html[0];
    const withoutComments = html.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
    assert.match(
        withoutComments,
        new RegExp(`<a href="${APP_ORDER_LINK.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`)
    );
    assert.doesNotMatch(html, /href\s*=\s*["']https:\/\/attacker\.example/i);
    assert.doesNotMatch(html, /src\s*=\s*["']https:\/\/attacker\.example/i);
    assert.equal(html.includes('</p><a href="https://attacker.example'), false);
    assert.match(html, new RegExp(visibleText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.equal(html.includes(NOTES_BREAKOUT), false);
    assert.equal(html.includes(PRODUCT_BREAKOUT), false);
}

async function waitForMessages(count, timeoutMs = 2500) {
    const start = Date.now();
    while (compiledMessages.length < count) {
        if (Date.now() - start > timeoutMs) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
}

describe('shipment notice HTML injection', { concurrency: false }, () => {
    let server;
    let port;

    before(async () => {
        const app = express();
        app.use(express.json());
        app.use((req, _res, next) => {
            req.io = {
                to() {
                    return { emit() {} };
                },
            };
            next();
        });
        app.use('/api/purchases', purchaseRoutes);
        app.use((err, _req, res, _next) => {
            res.status(res.statusCode >= 400 ? res.statusCode : 500).json({
                success: false,
                message: err.message,
            });
        });
        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', resolve);
        });
        port = server.address().port;
    });

    after(async () => {
        if (!server) return;
        await new Promise((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
        });
    });

    it('rejects a purchasing user and a supplier who does not own the winning quote, without sending mail or storing notes', async () => {
        seedQuote({
            quoteId: 'quote-owned',
            supplierId: SUPPLIER_ID,
            purchaseId: 'purchase-owned',
            productOrService: BENIGN_PRODUCT,
        });
        const before = compiledMessages.length;
        const purchasingAttempt = await requestJson(port, {
            method: 'PUT',
            urlPath: '/api/purchases/quotes/quote-owned/mark-shipped',
            token: tokenFor(7),
            body: { shippingNotes: NOTES_BREAKOUT },
        });
        assert.equal(purchasingAttempt.status, 403);

        const otherSupplier = await requestJson(port, {
            method: 'PUT',
            urlPath: '/api/purchases/quotes/quote-owned/mark-shipped',
            token: tokenFor(OTHER_SUPPLIER_ID),
            body: { shippingNotes: NOTES_BREAKOUT },
        });
        assert.equal(otherSupplier.status, 403);

        await waitForMessages(before + 1, 400);
        assert.equal(compiledMessages.length, before);
        const stored = memoryDb.read('purchase_quotes', 'quote-owned');
        assert.equal(stored.shippedAt, null);
        assert.equal(stored.shippingNotes, null);
    });

    it('does not let the winning supplier rewrite the order link with shipping notes', async () => {
        seedQuote({
            quoteId: 'quote-notes',
            supplierId: SUPPLIER_ID,
            purchaseId: 'purchase-notes',
            productOrService: BENIGN_PRODUCT,
        });
        seedQuote({
            quoteId: 'quote-unrelated',
            supplierId: OTHER_SUPPLIER_ID,
            purchaseId: 'purchase-unrelated',
            productOrService: OTHER_PRODUCT,
        });

        const before = compiledMessages.length;
        const response = await requestJson(port, {
            method: 'PUT',
            urlPath: '/api/purchases/quotes/quote-notes/mark-shipped',
            token: tokenFor(SUPPLIER_ID),
            body: { shippingNotes: NOTES_BREAKOUT },
        });
        assert.equal(response.status, 200);
        assert.equal(response.json && response.json.success, true);

        const stored = memoryDb.read('purchase_quotes', 'quote-notes');
        assert.equal(stored.shippingNotes, NOTES_BREAKOUT.trim());
        assert.equal(memoryDb.read('purchase_quotes', 'quote-unrelated').shippedAt, null);

        await waitForMessages(before + PURCHASING_IDS.length);
        const sent = compiledMessages.slice(before);
        assert.equal(sent.length, PURCHASING_IDS.length);
        assert.deepEqual(
            sent.map((message) => message.to).sort(),
            Object.values(PURCHASING_EMAILS).sort()
        );
        for (const message of sent) {
            assertNoticeDoesNotExecuteMarkup(message, 'Llegada manana');
            const html = partsOf(message.mime).html.join('\n');
            const plain = partsOf(message.mime).plain.join('\n');
            const body = html || plain;
            assert.match(body, /Rodamientos 75mm/);
            assert.equal(body.includes(OTHER_PRODUCT), false);
        }
    });

    it('does not let the product name on that same notice rewrite the order link', async () => {
        seedQuote({
            quoteId: 'quote-product',
            supplierId: SUPPLIER_ID,
            purchaseId: 'purchase-product',
            productOrService: PRODUCT_BREAKOUT,
        });
        const before = compiledMessages.length;
        const response = await requestJson(port, {
            method: 'PUT',
            urlPath: '/api/purchases/quotes/quote-product/mark-shipped',
            token: tokenFor(SUPPLIER_ID),
            body: { shippingNotes: BENIGN_NOTES },
        });
        assert.equal(response.status, 200);

        await waitForMessages(before + PURCHASING_IDS.length);
        const sent = compiledMessages.slice(before);
        assert.equal(sent.length, PURCHASING_IDS.length);
        for (const message of sent) {
            assertNoticeDoesNotExecuteMarkup(message, 'Filtros hidraulicos');
            const html = partsOf(message.mime).html.join('\n');
            const plain = partsOf(message.mime).plain.join('\n');
            const body = html || plain;
            assert.match(body, /guia 100/);
        }
    });
});
