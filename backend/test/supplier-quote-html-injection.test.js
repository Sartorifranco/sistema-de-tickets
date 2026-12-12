/**
 * Spec for HTML encoding of purchase text in outbound purchase emails.
 *
 * These tests exercise the real create, approve, quote-request, reminder,
 * and related notification paths. They fail while title and description are
 * interpolated into the HTML body unencoded, and pass once that text is
 * HTML-encoded before it is placed in the message.
 *
 * Run: node --test test/supplier-quote-html-injection.test.js
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Module = require('module');

const FRONTEND_URL = 'http://127.0.0.1:3020';
const EVIL_URL = 'https://evil.example/portal-login';
const MARKER = 'SOLICITUD-VISIBLE-9f3c';
const TITLE = `Tom & "Jerry" <a href="${EVIL_URL}">${MARKER}</a>`;
const ITEM_DESC = `nota & cierre </p><a href="${EVIL_URL}">${MARKER}</a>`;
const JOINED_DESC = `Tornillos: ${ITEM_DESC}`;

process.env.FRONTEND_URL = FRONTEND_URL;
process.env.JWT_SECRET = 'placeholder-not-a-credential';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.FIREBASE_CREDENTIALS;

const captured = [];
const requests = new Map();
const quotes = new Map();
let seq = 0;

const nodemailer = require('nodemailer');
const realCreateTransport = nodemailer.createTransport.bind(nodemailer);
nodemailer.createTransport = function createJsonTransport() {
    const transport = realCreateTransport({ jsonTransport: true });
    const realSend = transport.sendMail.bind(transport);
    transport.sendMail = async function sendMail(mail) {
        const info = await realSend(mail);
        const compiled = JSON.parse(info.message);
        captured.push({
            to: mail.to,
            subject: mail.subject,
            html: compiled.html,
        });
        return info;
    };
    return transport;
};

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolveWithStubs(request, parent, isMain, options) {
    if (request === 'firebase-admin') return 'mock:firebase-admin';
    if (request === 'node-cron') return 'mock:node-cron';
    return originalResolve.call(this, request, parent, isMain, options);
};

function preload(filename, exports) {
    const stub = new Module(filename);
    stub.filename = filename;
    stub.loaded = true;
    stub.exports = exports;
    require.cache[filename] = stub;
}

preload('mock:firebase-admin', {
    firestore: {
        FieldValue: {
            serverTimestamp() {
                return { _methodName: 'serverTimestamp' };
            },
        },
    },
    apps: [],
});

preload('mock:node-cron', {
    schedule() {
        return { stop() {} };
    },
});

function storeFor(name) {
    if (name === 'purchase_requests') return requests;
    if (name === 'purchase_quotes') return quotes;
    throw new Error(`Unexpected collection ${name}`);
}

function collectionApi(name) {
    const filters = [];
    const api = {
        doc(id) {
            const key = id || `auto-${++seq}`;
            return {
                id: key,
                async get() {
                    const store = storeFor(name);
                    if (!store.has(key)) return { exists: false, id: key, data: () => undefined };
                    return { exists: true, id: key, data: () => store.get(key), ref: this };
                },
                async update(patch) {
                    const store = storeFor(name);
                    store.set(key, { ...(store.get(key) || {}), ...patch });
                },
                async set(data) {
                    storeFor(name).set(key, { ...data });
                },
            };
        },
        async add(data) {
            const id = `doc-${++seq}`;
            storeFor(name).set(id, { ...data });
            return { id };
        },
        where(field, op, value) {
            filters.push({ field, op, value });
            return api;
        },
        limit() {
            return api;
        },
        async get() {
            const active = filters.splice(0, filters.length);
            let entries = [...storeFor(name).entries()];
            for (const filter of active) {
                if (filter.op === '==') {
                    entries = entries.filter(([, data]) => data[filter.field] === filter.value);
                }
            }
            return {
                docs: entries.map(([id, data]) => ({
                    id,
                    data: () => data,
                    ref: {
                        async update(patch) {
                            storeFor(name).set(id, { ...storeFor(name).get(id), ...patch });
                        },
                    },
                })),
            };
        },
    };
    return api;
}

const db = {
    collection(name) {
        return collectionApi(name);
    },
    batch() {
        const ops = [];
        return {
            set(ref, data) {
                ops.push({ ref, data, type: 'set' });
            },
            update(ref, data) {
                ops.push({ ref, data, type: 'update' });
            },
            async commit() {
                for (const op of ops) {
                    if (op.type === 'set') await op.ref.set(op.data);
                    else await op.ref.update(op.data);
                }
            },
        };
    },
};

const src = path.join(__dirname, '..', 'src');

preload(path.join(src, 'config', 'db.js'), {
    async execute(sql, params = []) {
        const query = String(sql).replace(/\s+/g, ' ').trim();
        if (query.startsWith('INSERT INTO notifications')) {
            return [{ insertId: 1 }];
        }
        if (query.includes('FROM notifications')) {
            return [[{ id: 1, user_id: params[0], message: 'n', type: 't' }]];
        }
        if (query.includes('notification_email')) {
            const id = Number(params[0]);
            const email = id === 40
                ? 'supplier@example.com'
                : id === 30
                    ? 'purchasing@example.com'
                    : 'boss@example.com';
            return [[{
                email,
                notification_email: email,
                whatsapp_number: null,
                push_enabled: 0,
            }]];
        }
        if (query.includes('first_name')) {
            return [[{
                id: 40,
                email: 'supplier@example.com',
                first_name: 'Ada',
                last_name: 'Proveedora',
            }]];
        }
        if (query.includes("role = 'boss'")) {
            return [[{ id: 20 }]];
        }
        if (query.includes("role = 'purchasing'")) {
            return [[{ id: 30 }]];
        }
        if (query.includes('SELECT email FROM users')) {
            return [[{ email: 'supplier@example.com' }]];
        }
        throw new Error(`Unexpected SQL in purchase HTML test: ${query}`);
    },
});

preload(path.join(src, 'config', 'firebase.js'), {
    db,
    bucket: null,
    admin: { apps: [] },
});

preload(path.join(src, 'services', 'webPushService.js'), {
    async sendWebPushToUsers() {},
});

preload(path.join(src, 'utils', 'historicalPriceHelper.js'), {
    async getHistoricalPricesForItems() {
        return [];
    },
});

const {
    createPurchaseRequest,
    approveRequest,
    sendQuoteRequest,
    submitQuote,
    selectQuoteWinner,
    markOrderShipped,
} = require(path.join(src, 'controllers', 'purchaseController.js'));
const { runPurchaseCron } = require(path.join(src, 'cron', 'purchaseCron.js'));

function mockRes() {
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
    const res = mockRes();
    let failure;
    await handler(req, res, (err) => {
        failure = err;
    });
    if (failure) throw failure;
    return res;
}

function hrefs(html) {
    return [...String(html).matchAll(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((match) => match[1] || match[2]);
}

function assertPurchaseTextEncoded(html, { includesDescription, keepsLogin }) {
    assert.equal(typeof html, 'string');
    assert.ok(html.includes(MARKER), 'purchase text must remain visible in the email');
    assert.ok(html.includes('Tom &amp;'), 'the title ampersand must be HTML-encoded');
    assert.equal(
        html.includes(`<a href="${EVIL_URL}"`) || html.includes(`<a href='${EVIL_URL}'`),
        false,
        'purchase text must not become a live anchor'
    );
    assert.deepEqual(
        hrefs(html).filter((href) => href.includes('evil.example')),
        [],
        'purchase text must not add an attacker href'
    );
    if (includesDescription) {
        assert.ok(html.includes('nota &amp; cierre'), 'the description must be HTML-encoded and still visible');
        assert.equal(html.includes('</p><a'), false, 'the description must not close the template paragraph');
    }
    if (keepsLogin) {
        assert.ok(
            hrefs(html).includes(`${FRONTEND_URL}/login`),
            'the supplier portal login link must stay in the message'
        );
    }
}

async function waitForSubjects(subjects) {
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
        const have = new Set(captured.map((mail) => mail.subject));
        if (subjects.every((subject) => have.has(subject))) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for subjects ${subjects.join(' | ')}. Received: ${captured.map((mail) => mail.subject).join(' | ')}`);
}

function mail(subject) {
    const found = captured.filter((entry) => entry.subject === subject);
    assert.equal(found.length, 1, `expected one "${subject}" email, saw ${found.length}`);
    return found[0];
}

test('purchase title and description are HTML-encoded in supplier quote emails', async () => {
    assert.ok(JOINED_DESC.length < 200, 'fixture description must fit the reminder slice');
    assert.ok(TITLE.length < 200, 'fixture title must fit every template slice');

    const client = {
        id: 10,
        role: 'client',
        company_name: 'Bacar',
        department_id: 3,
        username: 'clienteBacar',
    };

    const created = await invoke(createPurchaseRequest, {
        user: client,
        body: {
            title: TITLE,
            rubro: 'Insumos',
            items: [{ producto: 'Tornillos', cantidad: '2<img src=x>', descripcion: ITEM_DESC }],
        },
        io: null,
    });
    assert.equal(created.statusCode, 201);
    const purchaseId = created.body.data.id;
    const stored = requests.get(purchaseId);
    assert.equal(stored.quantity, 2);
    assert.equal(stored.status, 'Pendiente de Aprobación');
    assert.ok(stored.productOrService);
    assert.ok(stored.description);

    await waitForSubjects(['Nueva solicitud de compra para aprobar']);

    const approved = await invoke(approveRequest, {
        user: { id: 20, role: 'boss', department_id: 3, username: 'jefeBacar' },
        params: { id: purchaseId },
        body: { approved: true },
        io: null,
    });
    assert.equal(approved.statusCode, 200);
    assert.equal(requests.get(purchaseId).status, 'Aprobado');

    const quoted = await invoke(sendQuoteRequest, {
        user: { id: 30, role: 'purchasing', username: 'comprasBacar' },
        params: { purchaseId },
        body: { supplierIds: [40] },
        io: null,
    });
    assert.equal(quoted.statusCode, 201);
    assert.equal(quotes.size, 1);
    const [quoteId, quote] = [...quotes.entries()][0];
    assert.equal(quote.status, 'pending');
    assert.equal(quote.purchaseRequestId, purchaseId);
    quote.createdAt = { toDate: () => new Date(Date.now() - (72 * 60 * 60 * 1000)) };
    requests.get(purchaseId).estimatedDeliveryDate = '2000-01-01';
    requests.get(purchaseId).winningSupplierId = 40;
    requests.get(purchaseId).status = 'Esperando entrega';

    await runPurchaseCron();

    const quoteIdForSubmit = quoteId;
    const submitted = await invoke(submitQuote, {
        user: { id: 40, role: 'supplier' },
        params: { quoteId: quoteIdForSubmit },
        body: {
            deliveryTerm: '7 dias',
            paymentTerm: '30 dias',
            receiptType: 'Factura A',
            price: 100,
        },
        io: null,
    });
    assert.equal(submitted.statusCode, 200);

    const winner = await invoke(selectQuoteWinner, {
        user: { id: 30, role: 'purchasing' },
        params: { quoteId: quoteIdForSubmit },
        io: null,
    });
    assert.equal(winner.statusCode, 200);

    const shipped = await invoke(markOrderShipped, {
        user: { id: 40, role: 'supplier' },
        params: { quoteId: quoteIdForSubmit },
        body: { shippingNotes: 'retiro en deposito' },
        io: null,
    });
    assert.equal(shipped.statusCode, 200);

    await waitForSubjects([
        'Nueva solicitud de compra para aprobar',
        'Solicitud de compra aprobada por Jefatura',
        'Solicitud de presupuesto - Grupo Bacar',
        'Recordatorio: Cotización pendiente - Grupo Bacar',
        'Recordatorio: Entrega pendiente - Grupo Bacar',
        'Alerta: Entrega demorada - Grupo Bacar',
        'Nuevo presupuesto recibido - Grupo Bacar',
        '¡Felicitaciones! Su presupuesto fue seleccionado',
        'Pedido enviado por proveedor - Grupo Bacar',
    ]);

    const quoteRequest = mail('Solicitud de presupuesto - Grupo Bacar');
    assert.equal(quoteRequest.to, 'supplier@example.com');
    assert.match(quoteRequest.html, /Cantidad:<\/strong>\s*2/);
    assert.equal(quoteRequest.html.includes('<img'), false);
    assertPurchaseTextEncoded(quoteRequest.html, { includesDescription: true, keepsLogin: true });

    const reminder = mail('Recordatorio: Cotización pendiente - Grupo Bacar');
    assert.equal(reminder.to, 'supplier@example.com');
    assert.match(reminder.html, /Cantidad:<\/strong>\s*2/);
    assertPurchaseTextEncoded(reminder.html, { includesDescription: true, keepsLogin: true });

    assertPurchaseTextEncoded(mail('Nueva solicitud de compra para aprobar').html, { includesDescription: true });
    assertPurchaseTextEncoded(mail('Solicitud de compra aprobada por Jefatura').html, {});
    assertPurchaseTextEncoded(mail('Recordatorio: Entrega pendiente - Grupo Bacar').html, { keepsLogin: true });
    assertPurchaseTextEncoded(mail('Alerta: Entrega demorada - Grupo Bacar').html, {});
    assertPurchaseTextEncoded(mail('Nuevo presupuesto recibido - Grupo Bacar').html, {});
    assertPurchaseTextEncoded(mail('¡Felicitaciones! Su presupuesto fue seleccionado').html, { keepsLogin: true });
    assertPurchaseTextEncoded(mail('Pedido enviado por proveedor - Grupo Bacar').html, {});
});
