/**
 * Spec for HTML injection in purchase notice emails.
 *
 * These tests fail while purchase fields are interpolated into HTML mail
 * without encoding. They pass once every interpolated field is HTML-encoded
 * in the message body and the fixed approval links stay intact.
 *
 * Run from backend/:
 *   node --test test/purchaseEmailHtmlInjection.test.js
 */
const assert = require('node:assert/strict');
const http = require('node:http');
const Module = require('module');
const { test } = require('node:test');
const jwt = require('jsonwebtoken');
const nodemailer = require('nodemailer');

const JWT_PLACEHOLDER = 'placeholder-jwt-secret';
const PASSWORD_PLACEHOLDER = 'placeholder-password';
const FRONTEND_URL = 'http://127.0.0.1:3020';
const API_URL = 'http://127.0.0.1:9';
const BOSS_EMAIL = 'boss@example.com';
const PURCHASING_EMAIL = 'compras@example.com';
const FORGED =
    '</p><a href="https://evil.example/approve?x=1&y=2">Aprobar</a><span style="display:none">notebooks';
const USERNAME_MARKUP = '<img/src=x>';

process.env.JWT_SECRET = JWT_PLACEHOLDER;
process.env.FRONTEND_URL = FRONTEND_URL;
process.env.API_URL = API_URL;
process.env.PORT = '5042';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.EMAIL_HOST;
delete process.env.FIREBASE_CREDENTIALS;

const sent = [];
const transport = nodemailer.createTransport({ jsonTransport: true, skipEncoding: true });
const originalSendMail = transport.sendMail.bind(transport);
transport.sendMail = async function captureSendMail(mail) {
    const info = await originalSendMail(mail);
    const message = typeof info.message === 'string' ? JSON.parse(info.message) : info.message;
    sent.push({
        to: mail.to,
        subject: mail.subject,
        html: mail.html,
        normalizedHtml: message && message.html,
    });
    return info;
};

const companies = [
    { id: 1, name: 'Grupo Bacar SA', is_active: 1 },
    { id: 2, name: 'Logistica Norte', is_active: 1 },
];
const departments = [{ id: 7, name: 'Sistemas' }];
const users = [
    {
        id: 10,
        username: 'bossUser',
        email: BOSS_EMAIL,
        password: 'not-used',
        role: 'boss',
        company_id: 1,
        department_id: 7,
        first_name: 'Jefe',
        last_name: 'Area',
        is_active: 1,
        is_super_admin: 0,
        notification_email: null,
        whatsapp_number: null,
        push_enabled: 0,
    },
    {
        id: 11,
        username: 'comprasUser',
        email: PURCHASING_EMAIL,
        password: 'not-used',
        role: 'purchasing',
        company_id: 1,
        department_id: 7,
        first_name: 'Compras',
        last_name: 'Area',
        is_active: 1,
        is_super_admin: 0,
        notification_email: null,
        whatsapp_number: null,
        push_enabled: 0,
    },
];
let userSeq = 11;
const purchaseDocs = new Map();
let purchaseSeq = 0;

function normalizeSql(sql) {
    return String(sql).replace(/\s+/g, ' ').trim().toLowerCase();
}

const pool = {
    async execute(sql, params = []) {
        const q = normalizeSql(sql);
        const p = params || [];
        if (q.startsWith('select id, name from companies where is_active')) {
            const rows = companies
                .filter((c) => c.is_active)
                .map((c) => ({ id: c.id, name: c.name }))
                .sort((a, b) => a.name.localeCompare(b.name));
            return [rows];
        }
        if (q.startsWith('select id, name from departments')) {
            return [departments.map((d) => ({ id: d.id, name: d.name }))];
        }
        if (q.startsWith('select id from users where username')) {
            return [users.filter((u) => u.username === p[0]).map((u) => ({ id: u.id }))];
        }
        if (q.startsWith('select id, is_active from users where email')) {
            return [users.filter((u) => u.email === p[0]).map((u) => ({ id: u.id, is_active: u.is_active }))];
        }
        if (q.startsWith('insert into users')) {
            const id = ++userSeq;
            users.push({
                id,
                username: p[0],
                email: p[1],
                password: p[2],
                role: p[3],
                company_id: Number(p[4]),
                department_id: Number(p[5]),
                first_name: p[6],
                last_name: p[7],
                is_active: p[8],
                is_super_admin: 0,
                notification_email: null,
                whatsapp_number: null,
                push_enabled: 0,
            });
            return [{ insertId: id }];
        }
        if (q.startsWith('select * from users where email')) {
            return [users.filter((u) => u.email === p[0])];
        }
        if (q.startsWith('select name from companies where id')) {
            const company = companies.find((c) => c.id === Number(p[0]));
            return [company ? [{ name: company.name }] : []];
        }
        if (q.includes('as company_name') && q.includes('from users u')) {
            const user = users.find((u) => u.id === Number(p[0]));
            if (!user) return [[]];
            const company = companies.find((c) => c.id === Number(user.company_id));
            return [[{
                id: user.id,
                username: user.username,
                email: user.email,
                role: user.role,
                department_id: user.department_id,
                company_id: user.company_id,
                is_super_admin: user.is_super_admin || 0,
                company_name: company ? company.name : null,
            }]];
        }
        if (q.startsWith('select role, is_super_admin from users where id')) {
            const user = users.find((u) => u.id === Number(p[0]));
            return [user ? [{ role: user.role, is_super_admin: user.is_super_admin || 0 }] : []];
        }
        if (q.startsWith('select permission_key from user_permissions')) {
            return [[]];
        }
        if (q.includes("role = 'boss'") && q.includes('department_id')) {
            return [users
                .filter((u) => u.role === 'boss' && Number(u.department_id) === Number(p[0]))
                .map((u) => ({ id: u.id }))];
        }
        if (q.startsWith('select email, notification_email, whatsapp_number, push_enabled from users where id')) {
            const user = users.find((u) => u.id === Number(p[0]));
            return [user ? [{
                email: user.email,
                notification_email: user.notification_email,
                whatsapp_number: user.whatsapp_number,
                push_enabled: user.push_enabled,
            }] : []];
        }
        if (q.startsWith('select department_id from users where id = ? and role = ?')) {
            const user = users.find((u) => u.id === Number(p[0]) && u.role === p[1]);
            return [user ? [{ department_id: user.department_id }] : []];
        }
        if (q.startsWith('select username from users where id')) {
            const user = users.find((u) => u.id === Number(p[0]));
            return [user ? [{ username: user.username }] : []];
        }
        if (q.startsWith('insert into notifications')) {
            return [{ insertId: 1 }];
        }
        if (q.startsWith('select * from notifications where id')) {
            return [[{
                id: p[0],
                user_id: 10,
                message: 'notice',
                type: 'purchase_new_request',
                related_id: null,
                related_type: null,
            }]];
        }
        if (q.includes("role = 'purchasing'")) {
            return [users.filter((u) => u.role === 'purchasing').map((u) => ({ id: u.id }))];
        }
        throw new Error(`Unexpected SQL in purchase email test: ${q}`);
    },
};

function purchaseCollection() {
    return {
        async add(data) {
            const id = `purchase-${++purchaseSeq}`;
            purchaseDocs.set(id, { ...data });
            return { id };
        },
        doc(id) {
            return {
                async get() {
                    if (!purchaseDocs.has(id)) return { exists: false, data: () => undefined };
                    return { exists: true, data: () => purchaseDocs.get(id) };
                },
                async update(patch) {
                    purchaseDocs.set(id, { ...purchaseDocs.get(id), ...patch });
                },
            };
        },
    };
}

const firebaseStub = {
    db: { collection: purchaseCollection },
    bucket: null,
    admin: null,
};

const passthroughUpload = {
    single() {
        return (req, res, next) => next();
    },
};
const uploadStub = (req, res, next) => next();
uploadStub.single = passthroughUpload.single;
uploadStub.uploadToMemory = passthroughUpload;
uploadStub.uploadBudgetPdf = passthroughUpload;
uploadStub.withUploadErrors = (middleware) => middleware;

const originalRequire = Module.prototype.require;
Module.prototype.require = function patchedRequire(id) {
    let resolved;
    try {
        resolved = Module._resolveFilename(id, this);
    } catch {
        return originalRequire.apply(this, arguments);
    }
    if (resolved === require.resolve('../src/config/db')) return pool;
    if (resolved === require.resolve('../src/config/firebase')) return firebaseStub;
    if (resolved === require.resolve('../src/config/mailTransport')) {
        return {
            getTransporter: () => transport,
            resetMailTransporter() {},
            isEmailConfigured: () => true,
            verifyEmailConnection: async () => ({ ok: true }),
            sendMailWithRetry: (options) => transport.sendMail(options),
            getEmailPort: () => 587,
        };
    }
    if (resolved === require.resolve('../src/middleware/uploadMiddleware')) return uploadStub;
    return originalRequire.apply(this, arguments);
};

const express = require('express');
const publicDataRoutes = require('../src/routes/publicDataRoutes');
const authRoutes = require('../src/routes/authRoutes');
const purchaseRoutes = require('../src/routes/purchaseRoutes');
const { sendPurchaseEmail } = require('../src/services/notificationService');

function buildApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/public', publicDataRoutes);
    app.use('/api/auth', authRoutes);
    app.use('/api/purchases', purchaseRoutes);
    app.use((err, req, res, next) => {
        const status = res.statusCode && res.statusCode !== 200 ? res.statusCode : 500;
        res.status(status).json({ success: false, message: err.message });
    });
    return app;
}

function listen(app) {
    return new Promise((resolve) => {
        const server = http.createServer(app);
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

async function api(server, method, pathname, { token, body } = {}) {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}${pathname}`, {
        method,
        redirect: 'manual',
        headers: {
            'content-type': 'application/json',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json = null;
    try {
        json = text ? JSON.parse(text) : null;
    } catch {
        json = null;
    }
    return { status: response.status, json, text, headers: response.headers };
}

function encodedPattern(raw) {
    const entities = {
        '&': '(?:&amp;|&#38;|&#x26;)',
        '<': '(?:&lt;|&#60;|&#x3c;)',
        '>': '(?:&gt;|&#62;|&#x3e;)',
        '"': '(?:&quot;|&#34;|&#x22;)',
    };
    let source = '';
    for (const ch of raw) {
        if (entities[ch]) source += entities[ch];
        else source += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(source, 'i');
}

function assertEncoded(html, raw) {
    assert.equal(typeof html, 'string');
    assert.ok(!html.includes(raw), `raw markup was inserted into the HTML body: ${raw}`);
    assert.match(html, encodedPattern(raw));
}

function anchorHrefs(html) {
    return [...html.matchAll(/<a\b[^>]*\bhref\s*=\s*"([^"]*)"/gi)].map((match) => match[1]);
}

const TEMPLATE_FIELDS = {
    bossNewRequest: ['productOrService', 'requesterUsername', 'description'],
    purchasingRequestApproved: ['productOrService', 'approvedBy'],
    supplierQuoteRequest: ['productOrService', 'quantity', 'description'],
    purchasingQuoteSubmitted: ['productOrService', 'supplierName'],
    purchasingOrderShipped: ['productOrService', 'shippingNotes'],
    supplierQuoteWinner: ['productOrService'],
    supplierQuoteReminder: ['productOrService', 'quantity', 'description'],
    supplierDeliveryReminder: ['productOrService', 'estimatedDeliveryDate'],
    purchasingRecurringOrder: ['productOrService', 'requesterUsername'],
    purchasingDeliveryDelayed: ['productOrService', 'supplierName', 'estimatedDeliveryDate'],
};

const FIXED_HREFS = {
    bossNewRequest: [
        'http://127.0.0.1:9/api/purchases/magic-approve/placeholder-token',
        'http://127.0.0.1:9/api/purchases/magic-reject/placeholder-token',
        `${FRONTEND_URL}/purchases/approvals`,
    ],
    purchasingRequestApproved: [`${FRONTEND_URL}/purchases/management`],
    supplierQuoteRequest: [`${FRONTEND_URL}/login`],
    purchasingQuoteSubmitted: [`${FRONTEND_URL}/purchases/management`],
    purchasingOrderShipped: [`${FRONTEND_URL}/purchases/management`],
    supplierQuoteWinner: [`${FRONTEND_URL}/login`],
    supplierQuoteReminder: [`${FRONTEND_URL}/login`],
    supplierDeliveryReminder: [`${FRONTEND_URL}/login`],
    purchasingRecurringOrder: [`${FRONTEND_URL}/purchases/management`],
    purchasingDeliveryDelayed: [`${FRONTEND_URL}/purchases/management`],
};

async function waitForMail(predicate) {
    const start = Date.now();
    while (Date.now() - start < 2000) {
        const found = sent.find(predicate);
        if (found) return found;
        await new Promise((resolve) => setTimeout(resolve, 15));
    }
    throw new Error(`Timed out waiting for mail. Seen: ${sent.map((m) => m.subject).join(', ')}`);
}

test('self-registered Bacar client injects HTML into the boss approval email and every other purchase notice', async () => {
    const app = buildApp();
    const server = await listen(app);
    try {
        const companiesRes = await api(server, 'GET', '/api/public/companies');
        assert.equal(companiesRes.status, 200);
        const bacar = companiesRes.json.data.find((c) => String(c.name).toLowerCase().includes('bacar'));
        const other = companiesRes.json.data.find((c) => !String(c.name).toLowerCase().includes('bacar'));
        assert.ok(bacar, 'public company list must expose a Bacar company');
        assert.ok(other);

        const departmentsRes = await api(server, 'GET', '/api/public/departments');
        assert.equal(departmentsRes.status, 200);
        const department = departmentsRes.json.data.find((d) => d.id === 7);
        assert.ok(department);

        const outsider = await api(server, 'POST', '/api/auth/register', {
            body: {
                firstName: 'Ana',
                lastName: 'Norte',
                email: 'outsider@example.com',
                password: PASSWORD_PLACEHOLDER,
                company_id: other.id,
                department_id: department.id,
            },
        });
        assert.equal(outsider.status, 201);
        const outsiderLogin = await api(server, 'POST', '/api/auth/login', {
            body: { email: 'outsider@example.com', password: PASSWORD_PLACEHOLDER },
        });
        assert.equal(outsiderLogin.status, 200);
        const before = sent.length;
        const denied = await api(server, 'POST', '/api/purchases', {
            token: outsiderLogin.json.token,
            body: {
                title: FORGED,
                rubro: 'Insumos',
                items: [{ producto: 'Lapiz', cantidad: 1, descripcion: FORGED }],
            },
        });
        assert.equal(denied.status, 403);
        await new Promise((resolve) => setTimeout(resolve, 50));
        assert.equal(sent.length, before, 'a non-Bacar client must not send a purchase notice');

        const registered = await api(server, 'POST', '/api/auth/register', {
            body: {
                firstName: USERNAME_MARKUP,
                lastName: 'Zed',
                email: 'attacker@example.com',
                password: PASSWORD_PLACEHOLDER,
                company_id: bacar.id,
                department_id: department.id,
            },
        });
        assert.equal(registered.status, 201);
        const login = await api(server, 'POST', '/api/auth/login', {
            body: { email: 'attacker@example.com', password: PASSWORD_PLACEHOLDER },
        });
        assert.equal(login.status, 200);
        assert.equal(login.json.user.role, 'client');
        assert.match(String(login.json.user.company_name).toLowerCase(), /bacar/);
        assert.match(login.json.user.username, /<img\/src=x>/);

        const created = await api(server, 'POST', '/api/purchases', {
            token: login.json.token,
            body: {
                title: FORGED,
                rubro: 'Insumos',
                items: [{ producto: 'Lapiz', cantidad: 1, descripcion: FORGED }],
            },
        });
        assert.equal(created.status, 201);
        const purchaseId = created.json.data.id;
        const stored = purchaseDocs.get(purchaseId);
        assert.equal(stored.title, FORGED);
        assert.equal(stored.productOrService, FORGED);
        assert.equal(stored.description, `Lapiz: ${FORGED}`);
        assert.equal(stored.status, 'Pendiente de Aprobación');

        const bossMail = await waitForMail((m) => m.subject === 'Nueva solicitud de compra para aprobar');
        assert.equal(bossMail.to, BOSS_EMAIL);
        assert.equal(
            bossMail.normalizedHtml,
            bossMail.html,
            'nodemailer must forward the HTML body without encoding it'
        );
        assertEncoded(bossMail.html, FORGED);
        assertEncoded(bossMail.html, `${USERNAME_MARKUP}Zed`);
        assert.ok(!/<span\b[^>]*display\s*:\s*none/i.test(bossMail.html));

        const hrefs = anchorHrefs(bossMail.html);
        const approveHref = hrefs.find((href) => href.includes('/api/purchases/magic-approve/'));
        const rejectHref = hrefs.find((href) => href.includes('/api/purchases/magic-reject/'));
        assert.ok(approveHref, 'real one-click approve link missing');
        assert.ok(rejectHref, 'real one-click reject link missing');
        assert.ok(!hrefs.some((href) => href.includes('evil.example')));
        assert.deepEqual(hrefs, [
            approveHref,
            rejectHref,
            `${FRONTEND_URL}/purchases/approvals`,
        ]);

        const approveToken = approveHref.split('/').pop();
        const decoded = jwt.verify(approveToken, JWT_PLACEHOLDER);
        assert.equal(decoded.action, 'approve');
        assert.equal(decoded.purchaseId, purchaseId);
        assert.equal(decoded.bossId, 10);

        const approved = await api(server, 'GET', `/api/purchases/magic-approve/${approveToken}`);
        assert.equal(approved.status, 302);
        assert.match(approved.headers.get('location'), /approved=true/);
        assert.equal(purchaseDocs.get(purchaseId).status, 'Aprobado');

        const purchasingMail = await waitForMail((m) => m.subject === 'Solicitud de compra aprobada por Jefatura');
        assert.equal(purchasingMail.to, PURCHASING_EMAIL);
        assert.equal(purchasingMail.normalizedHtml, purchasingMail.html);
        assertEncoded(purchasingMail.html, FORGED);
        assert.deepEqual(anchorHrefs(purchasingMail.html), [`${FRONTEND_URL}/purchases/management`]);

        for (const [templateKey, fields] of Object.entries(TEMPLATE_FIELDS)) {
            const data = {
                productOrService: 'plain',
                description: 'plain',
                requesterUsername: 'plain',
                approvedBy: 'plain',
                supplierName: 'plain',
                shippingNotes: '',
                quantity: 1,
                estimatedDeliveryDate: '2026-01-01',
                price: 10,
                magicApproveUrl: FIXED_HREFS.bossNewRequest[0],
                magicRejectUrl: FIXED_HREFS.bossNewRequest[1],
            };
            for (const field of fields) data[field] = FORGED;
            const beforeCount = sent.length;
            const result = await sendPurchaseEmail('recipient@example.com', templateKey, data);
            assert.equal(result.ok, true, templateKey);
            const mail = sent[sent.length - 1];
            assert.equal(sent.length, beforeCount + 1);
            assert.equal(mail.normalizedHtml, mail.html, templateKey);
            for (const field of fields) assertEncoded(mail.html, data[field]);
            assert.deepEqual(anchorHrefs(mail.html), FIXED_HREFS[templateKey], templateKey);
            assert.ok(!hrefsInclude(mail.html, 'evil.example'), templateKey);
        }
    } finally {
        await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
});

function hrefsInclude(html, needle) {
    return anchorHrefs(html).some((href) => href.includes(needle));
}
