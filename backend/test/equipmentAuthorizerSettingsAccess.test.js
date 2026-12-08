/**
 * Autorizantes de equipamiento: quién puede leerlos y reemplazarlos, y a quién
 * llega después el enlace de un clic.
 *
 * El pool en memoria ejecuta las sentencias que el middleware y el servicio
 * mandan (no reimplementa su validación). Nodemailer 7.0.13 copia `to` al
 * encabezado To y de ahí al sobre SMTP
 * (node_modules/nodemailer/lib/mail-composer/index.js, node_modules/nodemailer/lib/mime-node/index.js).
 * El transporte de prueba guarda ese `to` en lugar de abrir una conexión SMTP.
 */
const assert = require('node:assert/strict');
const http = require('node:http');
const { before, after, test } = require('node:test');
const path = require('path');

process.env.JWT_SECRET = 'test-jwt-secret-placeholder';
process.env.EMAIL_HOST = 'smtp.example.test';
process.env.EMAIL_PORT = '587';
process.env.EMAIL_USER = 'tickets-test@example.test';
process.env.EMAIL_PASS = 'test-email-pass-placeholder';
process.env.FRONTEND_URL = 'http://frontend.test';
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.VAPID_PRIVATE_KEY;

const sentMail = [];
const nodemailerPath = require.resolve('nodemailer');
require.cache[nodemailerPath] = {
    id: nodemailerPath,
    filename: nodemailerPath,
    loaded: true,
    exports: {
        createTransport() {
            return {
                sendMail: async (opts) => {
                    sentMail.push({
                        from: opts.from,
                        to: opts.to,
                        subject: opts.subject,
                        html: opts.html,
                    });
                    return { messageId: 'test-message' };
                },
                verify: async () => true,
            };
        },
    },
};

const users = new Map();
const permissions = new Map();
const departments = new Map();
const companies = new Map();
const settings = new Map();
const tickets = new Map();
const authorizations = [];
const comments = [];
const notifications = [];
let nextAuthId = 1;
let nextNotifId = 1;

function norm(sql) {
    return String(sql).replace(/\s+/g, ' ').trim();
}

function authRow(fields) {
    const row = {
        id: nextAuthId++,
        ticket_id: fields.ticket_id,
        status: fields.status,
        request_data: fields.request_data,
        approver_name: fields.approver_name,
        approver_email: fields.approver_email,
        token_hash: fields.token_hash,
        expires_at: fields.expires_at,
        email_sent_at: null,
        email_error: fields.email_error || null,
        decided_at: null,
        decision_note: null,
        created_at: new Date(),
    };
    authorizations.push(row);
    return row;
}

function expiredFlag(row) {
    return row.expires_at && row.expires_at.getTime() < Date.now() ? 1 : 0;
}

function dispatch(sql, params) {
    const q = norm(sql);
    const p = params || [];

    if (q.includes('FROM users u') && q.includes('LEFT JOIN companies') && q.includes('WHERE u.id = ?')) {
        const user = users.get(p[0]);
        if (!user) return [[]];
        const company = companies.get(user.company_id);
        return [[{ ...user, company_name: company ? company.name : null }]];
    }

    if (q === 'SELECT role, is_super_admin FROM users WHERE id = ?') {
        const user = users.get(p[0]);
        return user ? [[{ role: user.role, is_super_admin: user.is_super_admin }]] : [[]];
    }

    if (q.startsWith('SELECT permission_key FROM user_permissions WHERE user_id = ?')) {
        const keys = permissions.get(p[0]) || [];
        return [keys.map((permission_key) => ({ permission_key }))];
    }

    if (q.includes('FROM departments d') && q.includes('users_count')) {
        const rows = [...departments.values()].map((d) => {
            const company = companies.get(d.company_id);
            const usersCount = [...users.values()].filter((u) => u.department_id === d.id).length;
            return { id: d.id, name: d.name, company_name: company ? company.name : null, users_count: usersCount };
        });
        return [rows];
    }

    if (q.startsWith('SELECT setting_value FROM app_settings WHERE setting_key = ?')) {
        if (!settings.has(p[0])) return [[]];
        return [[{ setting_value: settings.get(p[0]) }]];
    }

    if (q.startsWith('INSERT INTO app_settings')) {
        settings.set(p[0], p[1]);
        return [{ affectedRows: 1 }];
    }

    if (q.includes('FROM departments WHERE id IN')) {
        const ids = Array.isArray(p[0]) ? p[0] : p;
        const rows = ids.map((id) => departments.get(Number(id))).filter(Boolean).map((d) => ({ id: d.id, name: d.name }));
        return [rows];
    }

    if (q.includes('FROM tickets t') && q.includes('requester_department_id') && q.includes('WHERE t.id = ?')) {
        const ticket = tickets.get(p[0]);
        return ticket ? [[ticket]] : [[]];
    }

    if (q.startsWith('INSERT INTO ticket_authorizations') && q.includes('email_error')) {
        const days = p[3];
        const row = authRow({
            ticket_id: p[0],
            status: 'pending',
            request_data: p[1],
            approver_name: null,
            approver_email: '',
            token_hash: p[2],
            expires_at: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
            email_error: p[4],
        });
        return [{ insertId: row.id }];
    }

    if (q.startsWith('INSERT INTO ticket_authorizations')) {
        const days = p[5];
        const row = authRow({
            ticket_id: p[0],
            status: 'pending',
            request_data: p[1],
            approver_name: p[2],
            approver_email: p[3],
            token_hash: p[4],
            expires_at: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
        });
        return [{ insertId: row.id }];
    }

    if (q.startsWith('SELECT approver_name, approver_email FROM ticket_authorizations WHERE id = ?')) {
        const row = authorizations.find((a) => a.id === p[0]);
        return row ? [[{ approver_name: row.approver_name, approver_email: row.approver_email }]] : [[]];
    }

    if (q.startsWith('UPDATE ticket_authorizations SET email_sent_at = NOW(), email_error = NULL WHERE id = ?')) {
        const row = authorizations.find((a) => a.id === p[0]);
        if (row) {
            row.email_sent_at = new Date();
            row.email_error = null;
        }
        return [{ affectedRows: row ? 1 : 0 }];
    }

    if (q.startsWith('UPDATE ticket_authorizations SET email_error = ? WHERE id = ?')) {
        const row = authorizations.find((a) => a.id === p[1]);
        if (row) row.email_error = p[0];
        return [{ affectedRows: row ? 1 : 0 }];
    }

    if (q.includes('FROM ticket_authorizations WHERE ticket_id = ? ORDER BY id ASC')) {
        const rows = authorizations.filter((a) => a.ticket_id === p[0]).sort((a, b) => a.id - b.id);
        return [rows.map((a) => ({ ...a }))];
    }

    if (q.includes('token_hash = ?') && q.includes('FOR UPDATE') && q.includes('ticket_authorizations')) {
        const row = authorizations.find((a) => a.token_hash === p[0]);
        if (!row) return [[]];
        return [[
            {
                id: row.id,
                ticket_id: row.ticket_id,
                status: row.status,
                approver_name: row.approver_name,
                approver_email: row.approver_email,
                expired: expiredFlag(row),
            },
        ]];
    }

    if (q.includes("status IN ('approved', 'rejected')") && q.includes('ticket_authorizations')) {
        const row = authorizations.find((a) => a.ticket_id === p[0] && (a.status === 'approved' || a.status === 'rejected'));
        return row ? [[{ id: row.id }]] : [[]];
    }

    if (q.includes('token_hash = ?') && q.includes('AS expired')) {
        const row = authorizations.find((a) => a.token_hash === p[0]);
        if (!row) return [[]];
        return [[{ ...row, expired: expiredFlag(row) }]];
    }

    if (q.startsWith('UPDATE ticket_authorizations SET status = ?, decided_at = NOW(), decision_note = ? WHERE id = ?')) {
        const row = authorizations.find((a) => a.id === p[2]);
        if (row) {
            row.status = p[0];
            row.decided_at = new Date();
            row.decision_note = p[1];
        }
        return [{ affectedRows: row ? 1 : 0 }];
    }

    if (q.includes("SET status = 'cancelled'") && q.includes('id != ?')) {
        let n = 0;
        for (const row of authorizations) {
            if (row.ticket_id === p[0] && row.status === 'pending' && row.id !== p[1]) {
                row.status = 'cancelled';
                n += 1;
            }
        }
        return [{ affectedRows: n }];
    }

    if (q.startsWith("UPDATE ticket_authorizations SET status = 'cancelled' WHERE ticket_id = ? AND status = 'pending'")) {
        let n = 0;
        for (const row of authorizations) {
            if (row.ticket_id === p[0] && row.status === 'pending') {
                row.status = 'cancelled';
                n += 1;
            }
        }
        return [{ affectedRows: n }];
    }

    if (q.startsWith('INSERT INTO comments')) {
        comments.push({ ticket_id: p[0], user_id: null, comment_text: p[1], is_internal: 0 });
        return [{ insertId: comments.length }];
    }

    if (q.startsWith('UPDATE tickets SET updated_at = NOW() WHERE id = ?')) {
        return [{ affectedRows: tickets.has(p[0]) ? 1 : 0 }];
    }

    if (q.includes('SELECT DISTINCT u.id FROM users u')) {
        const ids = [...users.values()].filter((u) => u.role === 'admin' || u.role === 'agent').map((u) => ({ id: u.id }));
        return [ids];
    }

    if (q.startsWith('INSERT INTO notifications')) {
        const id = nextNotifId++;
        const row = { id, user_id: p[0], message: p[1], type: p[2], related_id: p[3], related_type: p[4] };
        notifications.push(row);
        return [{ insertId: id }];
    }

    if (q.startsWith('SELECT * FROM notifications WHERE id = ?')) {
        const row = notifications.find((n) => n.id === p[0]);
        return row ? [[row]] : [[]];
    }

    throw new Error(`Unhandled SQL: ${q}`);
}

const pool = {
    execute: (sql, params) => Promise.resolve(dispatch(sql, params)),
    query: (sql, params) => Promise.resolve(dispatch(sql, params)),
    async getConnection() {
        return {
            execute: (sql, params) => Promise.resolve(dispatch(sql, params)),
            query: (sql, params) => Promise.resolve(dispatch(sql, params)),
            beginTransaction: async () => {},
            commit: async () => {},
            rollback: async () => {},
            release() {},
        };
    },
};

const dbPath = path.join(__dirname, '..', 'src', 'config', 'db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: pool };

const jwt = require('jsonwebtoken');
const express = require('express');
const { ALL_PERMISSION_KEYS, LIMITED_ADMIN_PRESET } = require('../src/constants/permissions');
const service = require('../src/services/ticketAuthorizationService');

const UNRELATED_PERMISSIONS = [
    'dashboard.view',
    'tickets.view',
    'tickets.edit',
    'tickets.assign',
    'users.edit',
    'locations.manage',
    'problems.manage',
    'bacar_keys.manage',
    'permissions.manage',
];

const IDS = {
    super: 1,
    limited: 2,
    unrelated: 3,
    empty: 4,
    agent: 5,
    client: 6,
    boss: 7,
    purchasing: 8,
};

const GENERAL = { name: 'Compras centrales', email: 'compras@example.test' };
const DEPARTMENT = { name: 'Jefe de sistemas', email: 'area-sistemas@example.test' };
const ATTACKER = { name: 'Compras centrales', email: 'attacker-mailbox@example.test' };
const TICKET_ID = 42;
const DEPT_ID = 10;

const EQUIPMENT = {
    equipment_type: 'Notebook',
    purpose: 'Trabajo en depósito',
    software_options: [],
    assigned_person: 'Ana Perez',
    assigned_location: 'Depósito central',
};

function seed() {
    companies.set(1, { id: 1, name: 'Bacar' });
    departments.set(DEPT_ID, { id: DEPT_ID, name: 'Sistemas', company_id: 1 });

    const base = (id, role, extra) => ({
        id,
        username: `user${id}`,
        email: `user${id}@example.test`,
        role,
        department_id: DEPT_ID,
        company_id: 1,
        is_super_admin: 0,
        ...extra,
    });

    users.set(IDS.super, base(IDS.super, 'admin', { is_super_admin: 1, email: 'super@example.test' }));
    users.set(IDS.limited, base(IDS.limited, 'admin', { email: 'limited-admin@example.test' }));
    users.set(IDS.unrelated, base(IDS.unrelated, 'admin', { email: 'other-perms-admin@example.test' }));
    users.set(IDS.empty, base(IDS.empty, 'admin', { email: 'empty-perms-admin@example.test' }));
    users.set(IDS.agent, base(IDS.agent, 'agent', { email: 'agent@example.test' }));
    users.set(IDS.client, base(IDS.client, 'client', { email: 'ana@example.test', first_name: 'Ana', last_name: 'Perez' }));
    users.set(IDS.boss, base(IDS.boss, 'boss'));
    users.set(IDS.purchasing, base(IDS.purchasing, 'purchasing'));

    permissions.set(IDS.limited, [...LIMITED_ADMIN_PRESET]);
    permissions.set(IDS.unrelated, [...UNRELATED_PERMISSIONS]);
    permissions.set(IDS.empty, []);
    permissions.set(IDS.agent, [...ALL_PERMISSION_KEYS]);

    tickets.set(TICKET_ID, {
        id: TICKET_ID,
        title: 'Notebook para depósito',
        description: 'Hace falta una notebook',
        priority: 'medium',
        created_at: new Date('2026-12-01T12:00:00Z'),
        user_id: IDS.client,
        telefono_contacto: '1100000000',
        first_name: 'Ana',
        last_name: 'Perez',
        username: 'ana',
        email: 'ana@example.test',
        company_name: 'Bacar',
        department_name: 'Sistemas',
        category_name: 'Hardware',
        requester_department: 'Sistemas',
        requester_department_id: DEPT_ID,
    });
}

function resetFlow() {
    settings.clear();
    authorizations.splice(0, authorizations.length);
    comments.splice(0, comments.length);
    notifications.splice(0, notifications.length);
    sentMail.splice(0, sentMail.length);
    nextAuthId = 1;
    nextNotifId = 1;
}

function tokenFor(userId) {
    const user = users.get(userId);
    return jwt.sign(
        { id: user.id, role: user.role, company_id: user.company_id, department_id: user.department_id },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
    );
}

function tokenFromMail(html) {
    const match = String(html || '').match(/[?&]t=([a-f0-9]{64})/i);
    assert.ok(match, 'el correo no trae el enlace con el token');
    return match[1];
}

let server;
let port;

function request({ userId, method, urlPath, body, token }) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? null : JSON.stringify(body);
        const headers = {};
        if (payload) {
            headers['Content-Type'] = 'application/json';
            headers['Content-Length'] = Buffer.byteLength(payload);
        }
        if (token) headers.Authorization = `Bearer ${token}`;
        else if (userId) headers.Authorization = `Bearer ${tokenFor(userId)}`;
        const req = http.request(
            { hostname: '127.0.0.1', port, path: urlPath, method, headers },
            (res) => {
                const chunks = [];
                res.on('data', (c) => chunks.push(c));
                res.on('end', () => {
                    const raw = Buffer.concat(chunks).toString('utf8');
                    let parsed = raw;
                    try {
                        parsed = raw ? JSON.parse(raw) : null;
                    } catch {
                        parsed = raw;
                    }
                    resolve({ status: res.statusCode, body: parsed });
                });
            }
        );
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

before(async () => {
    seed();
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        const target = { to: () => target, emit: () => {} };
        req.io = { to: () => target };
        next();
    });
    app.use('/api/authorizations', require('../src/routes/ticketAuthorizationRoutes'));
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        res.status(statusCode).json({ success: false, message: err.message || 'Error interno del servidor.' });
    });
    await new Promise((resolve) => {
        server = app.listen(0, '127.0.0.1', resolve);
    });
    port = server.address().port;
});

after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
});

async function saveAsSuper(body) {
    const res = await request({
        userId: IDS.super,
        method: 'PUT',
        urlPath: '/api/authorizations/settings',
        body,
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res;
}

test('un administrador limitado no puede reemplazar los autorizantes generales ni redirigir el correo', async () => {
    resetFlow();
    await saveAsSuper({
        authorizers: [GENERAL],
        by_department: [],
    });
    sentMail.splice(0, sentMail.length);

    const attack = await request({
        userId: IDS.limited,
        method: 'PUT',
        urlPath: '/api/authorizations/settings',
        body: {
            authorizers: [ATTACKER],
            by_department: [{ department_id: DEPT_ID, authorizers: [ATTACKER] }],
        },
    });

    const stored = await request({ userId: IDS.super, method: 'GET', urlPath: '/api/authorizations/settings' });
    await service.requestAuthorization(TICKET_ID, EQUIPMENT);

    assert.deepEqual(
        {
            status: attack.status,
            bodyHasAuthorizers: Boolean(attack.body && attack.body.data && attack.body.data.authorizers),
            general: stored.body.data.authorizers.map((a) => a.email),
            byDepartment: stored.body.data.by_department.map((d) => ({
                department_id: d.department_id,
                emails: d.authorizers.map((a) => a.email),
            })),
            recipients: sentMail.map((m) => m.to),
        },
        {
            status: 403,
            bodyHasAuthorizers: false,
            general: [GENERAL.email],
            byDepartment: [],
            recipients: [GENERAL.email],
        }
    );
});

test('un admin con otros permisos no puede reemplazar los autorizantes de un área', async () => {
    resetFlow();
    await saveAsSuper({
        authorizers: [GENERAL],
        by_department: [{ department_id: DEPT_ID, authorizers: [DEPARTMENT] }],
    });
    sentMail.splice(0, sentMail.length);
    await service.requestAuthorization(TICKET_ID, EQUIPMENT);
    assert.deepEqual(sentMail.map((m) => m.to), [DEPARTMENT.email]);
    sentMail.splice(0, sentMail.length);

    const attack = await request({
        userId: IDS.unrelated,
        method: 'PUT',
        urlPath: '/api/authorizations/settings',
        body: {
            authorizers: [ATTACKER],
            by_department: [{ department_id: DEPT_ID, authorizers: [ATTACKER] }],
        },
    });

    const stored = await request({ userId: IDS.super, method: 'GET', urlPath: '/api/authorizations/settings' });
    await service.resendAuthorization(TICKET_ID);

    assert.deepEqual(
        {
            status: attack.status,
            general: stored.body.data.authorizers.map((a) => a.email),
            department: stored.body.data.by_department.find((d) => d.department_id === DEPT_ID).authorizers.map((a) => a.email),
            recipients: sentMail.map((m) => m.to),
        },
        {
            status: 403,
            general: [GENERAL.email],
            department: [DEPARTMENT.email],
            recipients: [DEPARTMENT.email],
        }
    );
});

test('un admin sin permisos no puede leer ni vaciar la lista de autorizantes', async () => {
    resetFlow();
    await saveAsSuper({ authorizers: [GENERAL], by_department: [] });

    const read = await request({ userId: IDS.empty, method: 'GET', urlPath: '/api/authorizations/settings' });
    const clear = await request({
        userId: IDS.empty,
        method: 'PUT',
        urlPath: '/api/authorizations/settings',
        body: { authorizers: [], by_department: [] },
    });
    const stored = await request({ userId: IDS.super, method: 'GET', urlPath: '/api/authorizations/settings' });
    sentMail.splice(0, sentMail.length);
    await service.requestAuthorization(TICKET_ID, EQUIPMENT);

    assert.deepEqual(
        {
            readStatus: read.status,
            readLeaksMailbox: JSON.stringify(read.body).includes(GENERAL.email),
            clearStatus: clear.status,
            stored: stored.body.data.authorizers.map((a) => a.email),
            recipients: sentMail.map((m) => m.to),
        },
        {
            readStatus: 403,
            readLeaksMailbox: false,
            clearStatus: 403,
            stored: [GENERAL.email],
            recipients: [GENERAL.email],
        }
    );
});

test('agente, cliente, jefe y compras no pueden leer ni guardar autorizantes', async () => {
    resetFlow();
    await saveAsSuper({ authorizers: [GENERAL] });
    for (const userId of [IDS.agent, IDS.client, IDS.boss, IDS.purchasing]) {
        const read = await request({ userId, method: 'GET', urlPath: '/api/authorizations/settings' });
        const write = await request({
            userId,
            method: 'PUT',
            urlPath: '/api/authorizations/settings',
            body: { authorizers: [ATTACKER] },
        });
        assert.equal(read.status, 403, `GET role user ${userId}`);
        assert.equal(write.status, 403, `PUT role user ${userId}`);
    }
    const stored = await request({ userId: IDS.super, method: 'GET', urlPath: '/api/authorizations/settings' });
    assert.deepEqual(
        stored.body.data.authorizers.map((a) => a.email),
        [GENERAL.email]
    );
});

test('sin token o con un token inválido no se pueden guardar autorizantes', async () => {
    resetFlow();
    await saveAsSuper({ authorizers: [GENERAL] });
    const missing = await request({ method: 'PUT', urlPath: '/api/authorizations/settings', body: { authorizers: [ATTACKER] } });
    const invalid = await request({
        method: 'PUT',
        urlPath: '/api/authorizations/settings',
        body: { authorizers: [ATTACKER] },
        token: 'not-a-jwt',
    });
    assert.equal(missing.status, 401);
    assert.equal(invalid.status, 401);
    const stored = await request({ userId: IDS.super, method: 'GET', urlPath: '/api/authorizations/settings' });
    assert.deepEqual(
        stored.body.data.authorizers.map((a) => a.email),
        [GENERAL.email]
    );
});

test('el super admin guarda el autorizante y el enlace público registra esa decisión', async () => {
    resetFlow();
    const saved = await saveAsSuper({
        authorizers: [{ name: 'Laura Gómez', email: 'laura@example.test' }],
        by_department: [],
    });
    assert.deepEqual(
        saved.body.data.authorizers.map((a) => a.email),
        ['laura@example.test']
    );

    const sent = await service.requestAuthorization(TICKET_ID, EQUIPMENT);
    assert.equal(sent.sent, 1);
    assert.equal(sentMail.length, 1);
    assert.equal(sentMail[0].to, 'laura@example.test');
    const token = tokenFromMail(sentMail[0].html);

    const review = await request({ method: 'GET', urlPath: `/api/authorizations/review?t=${token}` });
    assert.equal(review.status, 200);
    assert.equal(review.body.data.state, 'pending');
    assert.equal(review.body.data.approver.email, 'laura@example.test');

    const decision = await request({
        method: 'POST',
        urlPath: '/api/authorizations/decision',
        body: { t: token, decision: 'approve', note: 'ok' },
    });
    assert.equal(decision.status, 200);
    assert.equal(decision.body.data.decided_by_email, 'laura@example.test');
    assert.equal(decision.body.data.decided_by_name, 'Laura Gómez');
    assert.equal(decision.body.data.status, 'approved');

    const comment = comments.find((c) => c.ticket_id === TICKET_ID);
    assert.ok(comment);
    assert.equal(comment.user_id, null);
    assert.match(comment.comment_text, /Laura Gómez/);
    assert.match(comment.comment_text, /laura@example\.test/);

    const rejectSent = await service.requestAuthorization(TICKET_ID + 1, EQUIPMENT);
    assert.equal(rejectSent.sent, 0);
    tickets.set(TICKET_ID + 1, { ...tickets.get(TICKET_ID), id: TICKET_ID + 1 });
    sentMail.splice(0, sentMail.length);
    const second = await service.requestAuthorization(TICKET_ID + 1, EQUIPMENT);
    assert.equal(second.sent, 1);
    const rejectToken = tokenFromMail(sentMail[0].html);
    const rejected = await request({
        method: 'POST',
        urlPath: '/api/authorizations/decision',
        body: { t: rejectToken, decision: 'reject' },
    });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.data.status, 'rejected');
    assert.equal(rejected.body.data.decided_by_email, 'laura@example.test');

    const missingToken = await request({
        method: 'POST',
        urlPath: '/api/authorizations/decision',
        body: { t: 'ab'.repeat(32), decision: 'approve' },
    });
    assert.equal(missingToken.status, 404);
});
