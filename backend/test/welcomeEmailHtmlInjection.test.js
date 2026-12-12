'use strict';

/**
 * Spec for welcome-email HTML injection.
 * These tests fail while a name that contains markup is stored and placed,
 * unencoded, into the HTML body of a message sent from the system mailbox.
 * They pass once creation rejects angle brackets before any write or send,
 * and every welcome (and supplier invitation) body encodes the name so the
 * only link left is the one the server built.
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const { describe, it, before, after, beforeEach } = require('node:test');

const LOGIN_PATH = '/login';
const EVIL_HREF = 'https://evil.example/login';
// No whitespace: account creation deletes spaces while building the username.
// A slash between the tag name and the attribute still parses as an anchor.
const MARKUP = `</strong><a/href=${EVIL_HREF}>login</a><strong>`;
const PLACEHOLDER_PASSWORD = 'placeholder-not-a-secret';

process.env.JWT_SECRET = 'test-jwt-placeholder';
process.env.EMAIL_HOST = 'smtp.example.test';
process.env.EMAIL_USER = 'mailer@example.test';
process.env.EMAIL_PASS = 'placeholder-not-a-secret';
process.env.FRONTEND_URL = 'http://frontend.example.test';
process.env.EMAIL_PORT = '587';

const nodemailer = require('nodemailer');
const realCreateTransport = nodemailer.createTransport.bind(nodemailer);
const sent = [];

nodemailer.createTransport = function createCapturingTransport() {
    const transport = realCreateTransport({
        streamTransport: true,
        buffer: true,
        newline: 'windows',
    });
    const originalSendMail = transport.sendMail.bind(transport);
    transport.sendMail = function sendMail(mailOptions, callback) {
        const snapshot = {
            to: mailOptions.to,
            from: mailOptions.from,
            subject: mailOptions.subject,
            html: mailOptions.html,
        };
        const record = (info) => {
            sent.push({ ...snapshot, mime: info && info.message });
            return info;
        };
        if (typeof callback === 'function') {
            return originalSendMail(mailOptions, (err, info) => {
                if (!err) record(info);
                callback(err, info);
            });
        }
        return originalSendMail(mailOptions).then(record);
    };
    return transport;
};

const users = [];
const permissionRows = [];
const queries = [];
let nextId = 100;

function normSql(sql) {
    return String(sql).replace(/\s+/g, ' ').trim().toLowerCase();
}

function execute(sql, params = []) {
    const q = normSql(sql);
    queries.push({ sql: q, params });

    if (q.includes('from user_permissions')) {
        const rows = permissionRows
            .filter((row) => row.user_id === params[0])
            .map((row) => ({ permission_key: row.permission_key }));
        return Promise.resolve([rows]);
    }

    if (q.startsWith('select role, is_super_admin from users')) {
        const user = users.find((row) => row.id === params[0]);
        return Promise.resolve([[user ? { role: user.role, is_super_admin: user.is_super_admin } : undefined]]);
    }

    if (q.startsWith('select u.id, u.username')) {
        const user = users.find((row) => row.id === params[0]);
        if (!user) return Promise.resolve([[]]);
        return Promise.resolve([[{ ...user, company_name: 'Example Co' }]]);
    }

    if (q.startsWith('select id from users where username')) {
        const rows = users.filter((row) => row.username === params[0]).map((row) => ({ id: row.id }));
        return Promise.resolve([rows]);
    }

    if (q.includes('from users where email')) {
        const matches = users.filter((row) => row.email === params[0]);
        if (q.includes('is_active')) {
            return Promise.resolve([
                matches.map((row) => ({ id: row.id, username: row.username, is_active: row.is_active })),
            ]);
        }
        if (q.includes('id, username, email')) {
            return Promise.resolve([
                matches.map((row) => ({ id: row.id, username: row.username, email: row.email })),
            ]);
        }
        return Promise.resolve([matches.map((row) => ({ id: row.id }))]);
    }

    if (q.startsWith('select * from users where activation_token')) {
        const rows = users.filter((row) => row.activation_token === params[0]);
        return Promise.resolve([rows]);
    }

    if (q.startsWith('insert into users') && q.includes('supplier_invitation_token')) {
        const id = nextId++;
        const user = {
            id,
            username: params[0],
            email: params[1],
            password: params[2],
            role: 'supplier',
            company_id: null,
            first_name: params[3],
            last_name: params[4],
            is_active: 0,
            supplier_invitation_token: params[5],
            supplier_invitation_expires: params[6],
            supplier_rubro: params[7],
        };
        users.push(user);
        return Promise.resolve([{ insertId: id }]);
    }

    if (q.startsWith('insert into users')) {
        const id = nextId++;
        users.push({
            id,
            username: params[0],
            email: params[1],
            password: params[2],
            role: params[3],
            department_id: params[4],
            company_id: params[5],
            first_name: params[6],
            last_name: params[7],
            is_active: 1,
            activation_token: null,
            activation_token_expires: null,
        });
        return Promise.resolve([{ insertId: id }]);
    }

    if (q.startsWith('update users set password')) {
        const id = params[params.length - 1];
        const user = users.find((row) => row.id === id);
        if (!user) return Promise.resolve([{ affectedRows: 0 }]);
        user.password = params[0];
        user.role = params[1];
        user.department_id = params[2];
        user.company_id = params[3];
        user.first_name = params[4];
        user.last_name = params[5];
        user.is_active = 1;
        user.activation_token = null;
        user.activation_token_expires = null;
        return Promise.resolve([{ affectedRows: 1 }]);
    }

    if (q.startsWith('update users set is_active = true')) {
        const user = users.find((row) => row.id === params[0]);
        if (user) {
            user.is_active = 1;
            user.activation_token = null;
            user.activation_token_expires = null;
        }
        return Promise.resolve([{ affectedRows: user ? 1 : 0 }]);
    }

    return Promise.reject(new Error(`Unhandled SQL: ${q}`));
}

const dbPath = require.resolve('../src/config/db');
require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
        execute,
        getConnection: () => Promise.reject(new Error('getConnection is not used by this path')),
    },
};

const express = require('express');
const jwt = require('jsonwebtoken');
const userRoutes = require('../src/routes/userRoutes');
const authRoutes = require('../src/routes/authRoutes');
const supplierRoutes = require('../src/routes/supplierRoutes');

function mutations() {
    return queries.filter((query) => /^(insert|update|delete)\b/.test(query.sql));
}

function loginUrl() {
    return `${process.env.FRONTEND_URL}${LOGIN_PATH}`;
}

function decodeQuotedPrintable(input) {
    const withoutSoftBreaks = input.replace(/=\r\n/g, '').replace(/=\n/g, '');
    const bytes = [];
    for (let i = 0; i < withoutSoftBreaks.length; i += 1) {
        if (withoutSoftBreaks[i] === '=' && /^[0-9A-F]{2}/i.test(withoutSoftBreaks.slice(i + 1, i + 3))) {
            bytes.push(parseInt(withoutSoftBreaks.slice(i + 1, i + 3), 16));
            i += 2;
        } else {
            bytes.push(withoutSoftBreaks.charCodeAt(i) & 0xff);
        }
    }
    return Buffer.from(bytes).toString('utf8');
}

function htmlFromMime(mime) {
    const raw = Buffer.isBuffer(mime) ? mime.toString('binary') : String(mime);
    const typeAt = raw.toLowerCase().indexOf('content-type: text/html');
    if (typeAt < 0) {
        throw new Error('compiled message has no text/html part');
    }
    const headerEnd = raw.indexOf('\r\n\r\n', typeAt);
    if (headerEnd < 0) {
        throw new Error('compiled message has no HTML body');
    }
    const headerBlock = raw.slice(Math.max(0, typeAt - 300), headerEnd);
    const encodingMatch = /content-transfer-encoding:\s*([^\r\n]+)/i.exec(headerBlock);
    const encoding = encodingMatch ? encodingMatch[1].trim().toLowerCase() : '7bit';
    const rest = raw.slice(headerEnd + 4);
    const boundaryAt = rest.search(/\r\n--/);
    const body = boundaryAt === -1 ? rest.replace(/\r\n$/, '') : rest.slice(0, boundaryAt);
    if (encoding.includes('quoted-printable')) return decodeQuotedPrintable(body);
    if (encoding.includes('base64')) return Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8');
    return Buffer.from(body, 'binary').toString('utf8');
}

function extractHrefs(html) {
    const hrefs = [];
    const tags = /<a\b([^>]*)>/gi;
    let tag;
    while ((tag = tags.exec(html))) {
        const attrs = tag[1];
        const quoted = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
        if (quoted) {
            hrefs.push(quoted[1] != null ? quoted[1] : quoted[2]);
            continue;
        }
        const unquoted = /\bhref\s*=\s*([^\s>]+)/i.exec(attrs);
        if (unquoted) hrefs.push(unquoted[1]);
    }
    return hrefs;
}

function renderedMessages() {
    return sent.map((message) => {
        let decoded = '';
        let decodeError = '';
        try {
            decoded = htmlFromMime(message.mime);
        } catch (err) {
            decodeError = err.message;
        }
        return {
            to: message.to,
            from: message.from,
            html: message.html,
            decoded,
            decodeError,
            hrefs: extractHrefs(decoded || message.html || ''),
        };
    });
}

function assertNameIsTextAndLinksStay(html, name, allowedHrefs) {
    assert.equal(
        html.includes(name),
        false,
        `markup from the name is still live in the HTML: ${html}`
    );
    assert.deepEqual(extractHrefs(html), allowedHrefs, `links in the rendered HTML: ${html}`);
    const visible = html
        .replace(/<[^>]+>/g, '')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&');
    assert.equal(visible.includes(name), true, `encoded HTML dropped the name: ${html}`);
}

function seedStaff() {
    users.push(
        {
            id: 7,
            username: 'agentdefault',
            email: 'agent@example.test',
            role: 'agent',
            department_id: 1,
            company_id: 1,
            is_super_admin: 0,
            is_active: 1,
        },
        {
            id: 8,
            username: 'agentlimited',
            email: 'limited@example.test',
            role: 'agent',
            department_id: 1,
            company_id: 1,
            is_super_admin: 0,
            is_active: 1,
        },
        {
            id: 9,
            username: 'purchasing1',
            email: 'purchasing@example.test',
            role: 'purchasing',
            department_id: null,
            company_id: 1,
            is_super_admin: 0,
            is_active: 1,
        }
    );
    permissionRows.push({ user_id: 8, permission_key: 'tickets.view' });
}

describe('welcome email HTML injection', { concurrency: 1 }, () => {
    let server;
    let baseUrl;
    let agentToken;
    let limitedAgentToken;
    let purchasingToken;

    before(async () => {
        const app = express();
        app.use(express.json());
        app.use('/api/users', userRoutes);
        app.use('/api/auth', authRoutes);
        app.use('/api/suppliers', supplierRoutes);
        app.use((err, req, res, next) => {
            if (res.headersSent) return next(err);
            const status = res.statusCode >= 400 ? res.statusCode : 500;
            res.status(status).json({ success: false, message: err.message });
        });
        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
        agentToken = jwt.sign({ id: 7 }, process.env.JWT_SECRET);
        limitedAgentToken = jwt.sign({ id: 8 }, process.env.JWT_SECRET);
        purchasingToken = jwt.sign({ id: 9 }, process.env.JWT_SECRET);
    });

    after(async () => {
        if (!server) return;
        await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    });

    beforeEach(() => {
        users.length = 0;
        permissionRows.length = 0;
        queries.length = 0;
        sent.length = 0;
        nextId = 100;
        seedStaff();
    });

    async function postJson(urlPath, body, token) {
        const response = await fetch(`${baseUrl}${urlPath}`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                ...(token ? { authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify(body),
        });
        const text = await response.text();
        let json = null;
        try {
            json = text ? JSON.parse(text) : null;
        } catch {
            json = { raw: text };
        }
        return { status: response.status, body: json };
    }

    function createBody(overrides) {
        return {
            firstName: 'Ana',
            lastName: 'Perez',
            email: 'victim@example.test',
            password: PLACEHOLDER_PASSWORD,
            company_id: 1,
            ...overrides,
        };
    }

    it('sends a benign username as text beside the configured login link', async () => {
        const response = await postJson('/api/users', createBody({
            firstName: 'Juan',
            lastName: 'Perez',
            email: 'juan@example.test',
        }), agentToken);

        assert.equal(response.status, 201, JSON.stringify(response.body));
        assert.equal(sent.length, 1);
        const rendered = renderedMessages()[0];
        assert.equal(rendered.decodeError, '');
        assert.equal(rendered.to, 'juan@example.test');
        assert.equal(String(rendered.from).includes('mailer@example.test'), true);
        assert.deepEqual(rendered.hrefs, [loginUrl()]);
        assert.equal(rendered.decoded.includes('<strong>jperez</strong>'), true, rendered.decoded);
        assert.equal(response.body.data.username, 'jperez');
    });

    it('refuses a last name that contains markup before writing the account or sending mail', async () => {
        const before = users.length;
        const response = await postJson('/api/users', createBody({ lastName: MARKUP }), agentToken);
        const rendered = renderedMessages();

        assert.equal(
            response.status,
            400,
            `creation must be refused; got ${response.status} ${JSON.stringify(response.body)} hrefs ${JSON.stringify(rendered.map((message) => message.hrefs))} html ${rendered.map((message) => message.decoded || message.html).join('\n')}`
        );
        assert.equal(users.length, before);
        assert.deepEqual(mutations(), []);
        assert.equal(sent.length, 0);
    });

    it('refuses a first name that starts with an angle bracket before any write or mail', async () => {
        const before = users.length;
        const response = await postJson('/api/users', createBody({
            firstName: '<Ana',
            lastName: 'Perez',
            email: 'angle-first@example.test',
        }), agentToken);

        assert.equal(response.status, 400, JSON.stringify({ status: response.status, body: response.body, hrefs: renderedMessages().map((message) => message.hrefs) }));
        assert.equal(users.length, before);
        assert.deepEqual(mutations(), []);
        assert.equal(sent.length, 0);
    });

    it('refuses a last name that contains a closing angle bracket before any write or mail', async () => {
        const before = users.length;
        const response = await postJson('/api/users', createBody({
            lastName: 'Pere>z',
            email: 'angle-close@example.test',
        }), agentToken);

        assert.equal(response.status, 400, JSON.stringify(response.body));
        assert.equal(users.length, before);
        assert.deepEqual(mutations(), []);
        assert.equal(sent.length, 0);
    });

    it('does not update or email when reactivating an account with an angle bracket in the name', async () => {
        users.push({
            id: 40,
            username: 'oldname',
            email: 'inactive@example.test',
            password: 'stored-hash-placeholder',
            role: 'client',
            department_id: null,
            company_id: 1,
            first_name: 'Old',
            last_name: 'Name',
            is_active: 0,
            activation_token: null,
            activation_token_expires: null,
        });

        const response = await postJson('/api/users', createBody({
            firstName: 'Nueva',
            lastName: MARKUP,
            email: 'inactive@example.test',
        }), agentToken);

        const stored = users.find((row) => row.id === 40);
        assert.equal(response.status, 400, JSON.stringify({ status: response.status, body: response.body, hrefs: renderedMessages().map((message) => message.hrefs) }));
        assert.equal(stored.is_active, 0);
        assert.equal(stored.first_name, 'Old');
        assert.equal(stored.last_name, 'Name');
        assert.equal(stored.username, 'oldname');
        assert.deepEqual(mutations(), []);
        assert.equal(sent.length, 0);
    });

    it('encodes a stored username when the welcome mail is sent for activation', async () => {
        users.push({
            id: 41,
            username: MARKUP,
            email: 'pending@example.test',
            password: 'stored-hash-placeholder',
            role: 'client',
            company_id: 1,
            is_active: 0,
            activation_token: 'activation-token-placeholder',
            activation_token_expires: new Date(Date.now() + 60 * 60 * 1000),
        });

        const response = await postJson('/api/auth/activate', { token: 'activation-token-placeholder' });
        const rendered = renderedMessages();

        assert.equal(response.status, 200, JSON.stringify(response.body));
        assert.equal(rendered.length, 1);
        assert.equal(rendered[0].decodeError, '');
        assert.equal(rendered[0].to, 'pending@example.test');
        assertNameIsTextAndLinksStay(rendered[0].decoded, MARKUP, [loginUrl()]);
        assert.equal(rendered[0].html.includes(MARKUP), false);
    });

    it('encodes a stored username when creation reactivates an inactive account', async () => {
        users.push({
            id: 42,
            username: MARKUP,
            email: 'reactivate@example.test',
            password: 'stored-hash-placeholder',
            role: 'client',
            department_id: null,
            company_id: 1,
            first_name: 'Old',
            last_name: 'Name',
            is_active: 0,
            activation_token: null,
            activation_token_expires: null,
        });

        const response = await postJson('/api/users', createBody({
            firstName: 'Nueva',
            lastName: 'Limpio',
            email: 'reactivate@example.test',
        }), agentToken);
        const rendered = renderedMessages();

        assert.equal(response.status, 200, JSON.stringify(response.body));
        assert.equal(rendered.length, 1);
        assert.equal(rendered[0].decodeError, '');
        assertNameIsTextAndLinksStay(rendered[0].decoded, MARKUP, [loginUrl()]);
    });

    it('does not let an agent without users.create reach account creation', async () => {
        const before = users.length;
        const response = await postJson('/api/users', createBody({
            lastName: MARKUP,
            email: 'limited-target@example.test',
        }), limitedAgentToken);

        assert.equal(response.status, 403, JSON.stringify(response.body));
        assert.equal(users.length, before);
        assert.equal(sent.length, 0);
        assert.deepEqual(mutations(), []);
    });

    it('encodes the company name in the supplier invitation and keeps only the invitation link', async () => {
        const companyName = `</p><a href="${EVIL_HREF}">Establecer contraseña</a><p`;
        const response = await postJson('/api/suppliers', {
            companyName,
            email: 'supplier@example.test',
            contactName: 'Ana Lopez',
        }, purchasingToken);
        const rendered = renderedMessages();

        assert.equal(response.status, 201, JSON.stringify(response.body));
        assert.equal(rendered.length, 1);
        assert.equal(rendered[0].decodeError, '');
        assert.equal(rendered[0].to, 'supplier@example.test');
        assertNameIsTextAndLinksStay(rendered[0].decoded, companyName, [response.body.data.invitationLink]);
    });
});
