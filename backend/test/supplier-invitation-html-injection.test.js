/**
 * Supplier invitation HTML injection.
 *
 * These tests fail while a purchasing user can place markup in the company
 * name and have that markup delivered, unencoded, in the text/html body of
 * the invitation sent from the system mailbox.
 *
 * They pass once the company name is HTML-encoded before it is inserted, or
 * the request is rejected before any supplier row is inserted and before any
 * message is sent. A successful response must still send the server-generated
 * set-password link as the only link in the message.
 *
 * Run from the backend directory:
 *   node --test test/supplier-invitation-html-injection.test.js
 */
const http = require('http');
const Module = require('module');
const assert = require('node:assert/strict');
const { describe, test, before, after } = require('node:test');

process.env.JWT_SECRET = 'test-jwt-placeholder';
process.env.EMAIL_HOST = '127.0.0.1';
process.env.EMAIL_PORT = '2525';
process.env.EMAIL_USER = 'mailer@example.test';
process.env.EMAIL_PASS = 'placeholder-not-a-real-secret';
process.env.FRONTEND_URL = 'http://127.0.0.1:3020';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_USER = 'test';
process.env.DB_PASSWORD = 'placeholder-not-a-real-secret';
process.env.DB_NAME = 'test';
process.env.DB_PORT = '3306';

const PURCHASING_ID = 7;
const CLIENT_ID = 8;
const EXISTING_SUPPLIER_ID = 55;

const usersById = {
    [PURCHASING_ID]: {
        id: PURCHASING_ID,
        username: 'compras',
        email: 'compras@example.test',
        role: 'purchasing',
        department_id: null,
        company_id: 1,
        is_super_admin: 0,
        company_name: 'Grupo Bacar',
    },
    [CLIENT_ID]: {
        id: CLIENT_ID,
        username: 'cliente',
        email: 'cliente@example.test',
        role: 'client',
        department_id: null,
        company_id: 1,
        is_super_admin: 0,
        company_name: 'Grupo Bacar',
    },
};

const queries = [];
const inserts = [];
const capturedMails = [];

function normalizeSql(sql) {
    return String(sql).replace(/\s+/g, ' ').trim().toLowerCase();
}

async function execute(sql, params = []) {
    const q = normalizeSql(sql);
    queries.push(q);
    if (q.includes('from users u') && q.includes('where u.id = ?')) {
        const user = usersById[params[0]];
        return [user ? [user] : []];
    }
    if (q.startsWith('select role, is_super_admin from users where id = ?')) {
        const user = usersById[params[0]];
        return [user ? [{ role: user.role, is_super_admin: user.is_super_admin }] : []];
    }
    if (q.includes('from user_permissions')) {
        return [[]];
    }
    if (q.startsWith('select id, username, email from users where email = ?')) {
        return [[{ id: 1001, username: 'pvictim', email: params[0] }]];
    }
    if (q.startsWith('select id from users where email = ?')) {
        return [[]];
    }
    if (q.startsWith('select id from users where username = ?')) {
        return [[]];
    }
    if (q.startsWith('insert into users')) {
        inserts.push({ sql: q, params });
        return [{ insertId: 1000 + inserts.length }];
    }
    if (q.includes('select id, email, first_name from users where id = ? and role = ?')) {
        if (Number(params[0]) !== EXISTING_SUPPLIER_ID || params[1] !== 'supplier') {
            return [[]];
        }
        return [[{
            id: EXISTING_SUPPLIER_ID,
            email: 'existing-supplier@example.test',
            first_name: 'Ada',
        }]];
    }
    if (q.startsWith('update users set supplier_invitation_token')) {
        return [{ affectedRows: 1 }];
    }
    throw new Error(`Unexpected SQL in supplier invitation test: ${q}`);
}

const mockPool = {
    execute,
    query: async () => [[{ tz: '-03:00' }]],
    async getConnection() {
        return {
            query: async () => [[{ tz: '-03:00' }]],
            release() {},
        };
    },
};

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
    if (request === 'mysql2/promise') {
        return { createPool: () => mockPool };
    }
    return originalLoad.apply(this, arguments);
};

const nodemailer = require('nodemailer');
const realCreateTransport = nodemailer.createTransport.bind(nodemailer);
nodemailer.createTransport = function createTransport() {
    const transport = realCreateTransport({
        streamTransport: true,
        buffer: true,
        newline: 'unix',
    });
    const sendMail = transport.sendMail.bind(transport);
    transport.sendMail = async function captureSendMail(mailOptions) {
        const info = await sendMail(mailOptions);
        capturedMails.push({
            from: mailOptions.from,
            to: mailOptions.to,
            subject: mailOptions.subject,
            html: mailOptions.html,
            mime: info.message,
        });
        return info;
    };
    return transport;
};

const express = require('express');
const jwt = require('jsonwebtoken');
const supplierRoutes = require('../src/routes/supplierRoutes');

const EXPECTED_TAG_COUNTS = { div: 2, h2: 2, p: 10, a: 2 };

function tagCounts(html) {
    const counts = {};
    const re = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b/g;
    let match;
    while ((match = re.exec(html))) {
        const name = match[1].toLowerCase();
        counts[name] = (counts[name] || 0) + 1;
    }
    return counts;
}

function anchorHrefs(html) {
    const hrefs = [];
    const re = /<a\b[^>]*\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
    let match;
    while ((match = re.exec(html))) {
        hrefs.push(match[1] || match[2] || match[3]);
    }
    return hrefs;
}

function assertInvitationHtml(html, invitationUrl) {
    assert.equal(typeof html, 'string');
    assert.equal(html.includes('<!--'), false);
    assert.deepEqual(tagCounts(html), EXPECTED_TAG_COUNTS);
    assert.deepEqual(anchorHrefs(html), [invitationUrl]);
    assert.ok(html.includes(invitationUrl));
}

function decodeQuotedPrintable(value) {
    const stripped = value.replace(/=\r?\n/g, '');
    const bytes = [];
    for (let i = 0; i < stripped.length; i += 1) {
        if (stripped[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(stripped.slice(i + 1, i + 3))) {
            bytes.push(parseInt(stripped.slice(i + 1, i + 3), 16));
            i += 2;
        } else {
            bytes.push(stripped.charCodeAt(i) & 0xff);
        }
    }
    return Buffer.from(bytes).toString('utf8');
}

function extractTextHtml(message) {
    const raw = (Buffer.isBuffer(message) ? message.toString('latin1') : String(message)).replace(/\r\n/g, '\n');
    const start = raw.toLowerCase().indexOf('content-type: text/html');
    assert.ok(start >= 0, 'compiled message has no text/html part');
    const headerStartBlank = raw.lastIndexOf('\n\n', start);
    const headerStart = headerStartBlank === -1 ? 0 : headerStartBlank + 2;
    const headerEnd = raw.indexOf('\n\n', start);
    assert.ok(headerEnd > start);
    const headers = raw.slice(headerStart, headerEnd);
    let body = raw.slice(headerEnd + 2);
    const boundary = raw.match(/boundary="?([^"\n;]+)"?/i);
    if (boundary) {
        const cut = body.indexOf(`--${boundary[1]}`);
        if (cut >= 0) body = body.slice(0, cut);
    }
    body = body.replace(/\n$/, '');
    const encoding = ((/content-transfer-encoding:\s*([^\n]+)/i.exec(headers) || [])[1] || '7bit').trim();
    if (/quoted-printable/i.test(encoding)) return decodeQuotedPrintable(body);
    if (/base64/i.test(encoding)) return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
    return Buffer.from(body, 'binary').toString('utf8');
}

function assertSentInvitationSafe(mail, invitationUrl, companyName) {
    assert.ok(String(mail.from).includes(process.env.EMAIL_USER));
    assertInvitationHtml(mail.html, invitationUrl);
    assertInvitationHtml(extractTextHtml(mail.mime), invitationUrl);
    if (typeof companyName === 'string' && /[<>]/.test(companyName)) {
        assert.equal(mail.html.includes(companyName), false);
        assert.equal(extractTextHtml(mail.mime).includes(companyName), false);
    }
}

function signToken(userId) {
    return jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

function request(port, { method = 'POST', path, token, body }) {
    const payload = body === undefined ? null : JSON.stringify(body);
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port,
            method,
            path,
            headers: {
                ...(payload ? {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(payload),
                } : {}),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
        }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let parsed = null;
                try {
                    parsed = JSON.parse(text);
                } catch (err) {
                    parsed = null;
                }
                resolve({ status: res.statusCode, body: parsed, text });
            });
        });
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

const HIDE_REAL_LINK = '</p><a href="https://attacker.example/password">Establecer contraseña</a><div style="display:none">';
const COMMENT_OUT_REST = '<!--';
const SINGLE_QUOTED_LINK = "<a href='https://attacker.example/password'>Establecer contraseña</a>";

describe('supplier invitation email HTML', { concurrency: false }, () => {
    let server;
    let port;

    before(async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/suppliers', supplierRoutes);
        app.use((err, req, res, next) => {
            if (res.headersSent) return next(err);
            const status = res.statusCode >= 400 ? res.statusCode : 500;
            res.status(status).json({ success: false, message: err.message });
        });
        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        port = server.address().port;
    });

    after(async () => {
        Module._load = originalLoad;
        if (server) {
            await new Promise((resolve, reject) => {
                server.close((err) => (err ? reject(err) : resolve()));
            });
        }
    });

    async function postSupplier(userId, body, { auth = true } = {}) {
        const beforeMails = capturedMails.length;
        const beforeInserts = inserts.length;
        const response = await request(port, {
            path: '/api/suppliers',
            token: auth ? signToken(userId) : undefined,
            body,
        });
        return {
            response,
            mails: capturedMails.slice(beforeMails),
            newInserts: inserts.slice(beforeInserts),
        };
    }

    function assertMarkupCannotRewriteInvitation({ response, mails, newInserts }) {
        if (response.status >= 400) {
            assert.equal(mails.length, 0);
            assert.equal(newInserts.length, 0);
            return;
        }
        assert.equal(response.status, 201);
        assert.equal(response.body && response.body.success, true);
        const invitationUrl = response.body && response.body.data && response.body.data.invitationLink;
        assert.equal(typeof invitationUrl, 'string');
        assert.ok(invitationUrl.includes('/set-password/'));
        assert.equal(mails.length, 1);
        assert.equal(mails[0].to, response.body.data.email);
        assertSentInvitationSafe(mails[0], invitationUrl);
    }

    test('a purchasing user cannot hide the set-password link behind a company-name link', async () => {
        const email = 'victim-hide@example.test';
        const result = await postSupplier(PURCHASING_ID, {
            contactName: 'Victor Supplier',
            email,
            companyName: HIDE_REAL_LINK,
            rubro: 'Otros',
        });
        assertMarkupCannotRewriteInvitation(result);
        if (result.response.status < 400) {
            assertSentInvitationSafe(result.mails[0], result.response.body.data.invitationLink, HIDE_REAL_LINK);
        }
    });

    test('a purchasing user cannot comment out the rest of the invitation', async () => {
        const result = await postSupplier(PURCHASING_ID, {
            contactName: 'Victor Supplier',
            email: 'victim-comment@example.test',
            companyName: COMMENT_OUT_REST,
        });
        assertMarkupCannotRewriteInvitation(result);
        if (result.response.status < 400) {
            assertSentInvitationSafe(result.mails[0], result.response.body.data.invitationLink, COMMENT_OUT_REST);
        }
    });

    test('a single-quoted company-name anchor is not a second password link', async () => {
        const result = await postSupplier(PURCHASING_ID, {
            contactName: 'Victor Supplier',
            email: 'victim-quote@example.test',
            companyName: SINGLE_QUOTED_LINK,
        });
        assertMarkupCannotRewriteInvitation(result);
        if (result.response.status < 400) {
            assertSentInvitationSafe(result.mails[0], result.response.body.data.invitationLink, SINGLE_QUOTED_LINK);
        }
    });

    test('a company name sent as a one-element array is not interpolated as markup', async () => {
        const result = await postSupplier(PURCHASING_ID, {
            contactName: 'Victor Supplier',
            email: 'victim-array@example.test',
            companyName: [HIDE_REAL_LINK],
        });
        assertMarkupCannotRewriteInvitation(result);
        if (result.response.status < 400) {
            const rendered = String(result.mails[0].html);
            assert.equal(rendered.includes(HIDE_REAL_LINK), false);
            assert.equal(extractTextHtml(result.mails[0].mime).includes(HIDE_REAL_LINK), false);
        }
    });

    test('a plain company name is still delivered with only the server password link', async () => {
        const companyName = 'Acme Norte';
        const result = await postSupplier(PURCHASING_ID, {
            contactName: 'Ana Perez',
            email: 'plain-supplier@example.test',
            companyName,
        });
        assert.equal(result.response.status, 201);
        assert.equal(result.mails.length, 1);
        const invitationUrl = result.response.body.data.invitationLink;
        assertSentInvitationSafe(result.mails[0], invitationUrl, companyName);
        assert.ok(result.mails[0].html.includes(companyName));
        assert.ok(extractTextHtml(result.mails[0].mime).includes(companyName));
        assert.ok(String(result.mails[0].from).includes(process.env.EMAIL_USER));
    });

    test('an ampersand in a company name does not add a link', async () => {
        const companyName = 'Acme & Hijos';
        const result = await postSupplier(PURCHASING_ID, {
            contactName: 'Ana Perez',
            email: 'amp-supplier@example.test',
            companyName,
        });
        assert.equal(result.response.status, 201);
        assert.equal(result.mails.length, 1);
        const invitationUrl = result.response.body.data.invitationLink;
        assertSentInvitationSafe(result.mails[0], invitationUrl, companyName);
        const html = result.mails[0].html;
        assert.ok(html.includes('Acme &amp; Hijos') || html.includes('Acme & Hijos'));
    });

    test('a client account cannot send an invitation', async () => {
        const result = await postSupplier(CLIENT_ID, {
            contactName: 'Victor Supplier',
            email: 'client-blocked@example.test',
            companyName: HIDE_REAL_LINK,
        });
        assert.equal(result.response.status, 403);
        assert.equal(result.mails.length, 0);
        assert.equal(result.newInserts.length, 0);
    });

    test('a request without a session cannot send an invitation', async () => {
        const result = await postSupplier(PURCHASING_ID, {
            contactName: 'Victor Supplier',
            email: 'anon-blocked@example.test',
            companyName: HIDE_REAL_LINK,
        }, { auth: false });
        assert.equal(result.response.status, 401);
        assert.equal(result.mails.length, 0);
        assert.equal(result.newInserts.length, 0);
    });

    test('regenerating an invitation does not take a company name from the body', async () => {
        const beforeMails = capturedMails.length;
        const response = await request(port, {
            path: `/api/suppliers/${EXISTING_SUPPLIER_ID}/invitation`,
            token: signToken(PURCHASING_ID),
            body: { companyName: HIDE_REAL_LINK },
        });
        const mails = capturedMails.slice(beforeMails);
        assert.equal(response.status, 200);
        assert.equal(mails.length, 1);
        const invitationUrl = response.body.data.invitationLink;
        assertSentInvitationSafe(mails[0], invitationUrl, HIDE_REAL_LINK);
        assert.equal(mails[0].html.includes('attacker.example'), false);
        assert.equal(mails[0].to, 'existing-supplier@example.test');
    });
});
