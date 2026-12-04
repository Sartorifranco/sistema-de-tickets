/**
 * Authorization spec for GET /api/activity-logs.
 *
 * These tests fail while a signed-in client can read another user's activity
 * log rows (username, role, description, old_value, new_value). They pass when
 * that client is rejected or the response contains only that client's rows.
 * Staff (admin) access to the same rows stays allowed.
 *
 * The MySQL stand-in stores rows and applies the SQL this process actually
 * sends. It does not add an authorization check of its own.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const bcrypt = require('bcryptjs');
const Module = require('module');

const PLACEHOLDER_PASSWORD = 'placeholder-password';
const JWT_PLACEHOLDER = 'test-jwt-secret-placeholder';
const STAFF_NOTICE_MARKER = 'staff-notification-body-marker';
const CLIENT_OWN_MARKER = 'client-own-activity-marker';

process.env.JWT_SECRET = JWT_PLACEHOLDER;

const state = {
    companies: [{ id: 1, name: 'Empresa Publica', is_active: 1 }],
    departments: [{ id: 10, name: 'Soporte', company_id: 1 }],
    users: [],
    userPermissions: [],
    activityLogs: [],
    nextUserId: 1,
    nextLogId: 1,
};

function normalizeSql(sql) {
    return String(sql).replace(/\s+/g, ' ').trim();
}

function rowsResult(rows) {
    return [rows];
}

function insertResult(insertId) {
    return [{ insertId, affectedRows: 1 }];
}

function applyActivityLogFilters(sql, params) {
    const normalized = normalizeSql(sql);
    let paramIndex = 0;
    let rows = state.activityLogs.map((log) => {
        const owner = state.users.find((user) => user.id === log.user_id);
        return {
            ...log,
            username: owner ? owner.username : null,
        };
    });

    const whereMatch = normalized.match(/\bWHERE\b (.+?) \bORDER\s+BY\b/i);
    if (whereMatch) {
        const clauses = whereMatch[1]
            .split(/\bAND\b/i)
            .map((clause) => clause.trim())
            .filter(Boolean);
        for (const clause of clauses) {
            const bare = clause.replace(/^\(+/, '').replace(/\)+$/, '').trim();
            if (!/^log\.user_id\s*=\s*\?$/i.test(bare)) {
                throw new Error(`Activity log SQL filter was not applied by the stand-in: ${bare}`);
            }
            const expected = params[paramIndex];
            paramIndex += 1;
            rows = rows.filter((row) => String(row.user_id) === String(expected));
        }
    }

    rows.sort((left, right) => new Date(right.created_at) - new Date(left.created_at));

    const limitMatch = normalized.match(/\bLIMIT\s+(\d+)\s*$/i);
    if (limitMatch) {
        const limit = Number(limitMatch[1]);
        if (!Number.isInteger(limit) || limit <= 0) {
            throw new Error(`Activity log SQL limit was not applied by the stand-in: ${limitMatch[1]}`);
        }
        rows = rows.slice(0, limit);
    }

    return rows;
}

async function execute(sql, params = []) {
    const normalized = normalizeSql(sql);

    if (/^SELECT id FROM users WHERE username = \?$/i.test(normalized)) {
        return rowsResult(state.users.filter((user) => user.username === params[0]).map((user) => ({ id: user.id })));
    }

    if (/^SELECT id, is_active FROM users WHERE email = \?$/i.test(normalized)) {
        return rowsResult(
            state.users
                .filter((user) => user.email === params[0])
                .map((user) => ({ id: user.id, is_active: user.is_active }))
        );
    }

    if (
        /^INSERT INTO users \(username, email, password, role, company_id, department_id, first_name, last_name, is_active, activation_token, activation_token_expires\) VALUES \(\?, \?, \?, \?, \?, \?, \?, \?, \?, NULL, NULL\)$/i.test(
            normalized
        )
    ) {
        const id = state.nextUserId;
        state.nextUserId += 1;
        state.users.push({
            id,
            username: params[0],
            email: params[1],
            password: params[2],
            role: params[3],
            company_id: Number(params[4]),
            department_id: Number(params[5]),
            first_name: params[6],
            last_name: params[7],
            is_active: params[8] ? 1 : 0,
            is_super_admin: 0,
            activation_token: null,
            activation_token_expires: null,
            supplier_invitation_token: null,
        });
        return insertResult(id);
    }

    if (/^SELECT \* FROM users WHERE email = \?$/i.test(normalized)) {
        return rowsResult(state.users.filter((user) => user.email === params[0]).map((user) => ({ ...user })));
    }

    if (/^SELECT name FROM companies WHERE id = \?$/i.test(normalized)) {
        return rowsResult(
            state.companies
                .filter((company) => company.id === Number(params[0]))
                .map((company) => ({ name: company.name }))
        );
    }

    if (/^SELECT role, is_super_admin FROM users WHERE id = \?$/i.test(normalized)) {
        return rowsResult(
            state.users
                .filter((user) => user.id === Number(params[0]))
                .map((user) => ({ role: user.role, is_super_admin: user.is_super_admin }))
        );
    }

    if (/^SELECT permission_key FROM user_permissions WHERE user_id = \?$/i.test(normalized)) {
        return rowsResult(
            state.userPermissions
                .filter((row) => row.user_id === Number(params[0]))
                .map((row) => ({ permission_key: row.permission_key }))
        );
    }

    if (
        /^SELECT u\.id, u\.username, u\.email, u\.role, u\.department_id, u\.company_id, u\.is_super_admin, c\.name AS company_name FROM users u LEFT JOIN companies c ON u\.company_id = c\.id WHERE u\.id = \?$/i.test(
            normalized
        )
    ) {
        return rowsResult(
            state.users
                .filter((user) => user.id === Number(params[0]))
                .map((user) => {
                    const company = state.companies.find((item) => item.id === user.company_id);
                    return {
                        id: user.id,
                        username: user.username,
                        email: user.email,
                        role: user.role,
                        department_id: user.department_id,
                        company_id: user.company_id,
                        is_super_admin: user.is_super_admin,
                        company_name: company ? company.name : null,
                    };
                })
        );
    }

    if (/^SELECT id, name FROM companies WHERE is_active = 1 ORDER BY name ASC$/i.test(normalized)) {
        return rowsResult(
            state.companies
                .filter((company) => company.is_active === 1)
                .slice()
                .sort((left, right) => left.name.localeCompare(right.name))
                .map((company) => ({ id: company.id, name: company.name }))
        );
    }

    if (/^SELECT id, name FROM departments ORDER BY name ASC$/i.test(normalized)) {
        return rowsResult(
            state.departments
                .slice()
                .sort((left, right) => left.name.localeCompare(right.name))
                .map((department) => ({ id: department.id, name: department.name }))
        );
    }

    if (
        /^INSERT INTO activity_logs \(user_id, user_username, user_role, action_type, description, target_type, target_id, old_value, new_value\) VALUES \(\?, \?, \?, \?, \?, \?, \?, \?, \?\)$/i.test(
            normalized
        )
    ) {
        const id = state.nextLogId;
        state.nextLogId += 1;
        state.activityLogs.push({
            id,
            user_id: params[0],
            user_username: params[1],
            user_role: params[2],
            action_type: params[3],
            description: params[4],
            target_type: params[5],
            target_id: params[6],
            old_value: params[7],
            new_value: params[8],
            created_at: new Date(),
        });
        return insertResult(id);
    }

    if (/^SELECT log\.\*, u\.username as username FROM activity_logs log LEFT JOIN users u ON log\.user_id = u\.id\b/i.test(normalized)) {
        return rowsResult(applyActivityLogFilters(normalized, params));
    }

    throw new Error(`SQL not executed by the activity-log test stand-in: ${normalized}`);
}

const memoryPool = {
    execute,
    async getConnection() {
        return {
            query: async (sql) => {
                if (/time_zone/i.test(sql)) {
                    return [[{ tz: '-03:00' }]];
                }
                return execute(sql);
            },
            release() {},
        };
    },
};

const originalRequire = Module.prototype.require;
Module.prototype.require = function patchedRequire(id) {
    if (id === 'mysql2/promise') {
        return {
            createPool() {
                return memoryPool;
            },
        };
    }
    return originalRequire.apply(this, arguments);
};

const { logActivity } = require('../src/services/activityLogService');

function buildApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/auth', require('../src/routes/authRoutes'));
    app.use('/api/public', require('../src/routes/publicDataRoutes'));
    app.use('/api/activity-logs', require('../src/routes/activityLogRoutes'));
    app.use((err, req, res, next) => {
        if (res.headersSent) {
            return next(err);
        }
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        return res.status(statusCode).json({
            success: false,
            message: err.message || 'Error interno del servidor.',
        });
    });
    return app;
}

let server;
let baseUrl;
let staffUser;
let clientSession;

async function request(method, path, { token, body } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (token) {
        headers.authorization = `Bearer ${token}`;
    }
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = text;
    try {
        parsed = JSON.parse(text);
    } catch {
        parsed = text;
    }
    return { status: response.status, body: parsed };
}

function bodyContainsStaffAudit(body) {
    return JSON.stringify(body ?? {}).includes(STAFF_NOTICE_MARKER);
}

function clientCannotReadForeignAudit(status, body, callerId) {
    if (bodyContainsStaffAudit(body)) {
        return false;
    }
    if (status === 403) {
        return true;
    }
    if (status !== 200 || !body || body.success !== true || !Array.isArray(body.data)) {
        return false;
    }
    return body.data.every((row) => String(row.user_id) === String(callerId));
}

before(async () => {
    const passwordHash = await bcrypt.hash(PLACEHOLDER_PASSWORD, 4);
    staffUser = {
        id: state.nextUserId,
        username: 'staffadmin',
        email: 'staff-admin@example.com',
        password: passwordHash,
        role: 'admin',
        company_id: 1,
        department_id: 10,
        first_name: 'Staff',
        last_name: 'Admin',
        is_active: 1,
        is_super_admin: 1,
        activation_token: null,
        activation_token_expires: null,
        supplier_invitation_token: null,
    };
    state.nextUserId += 1;
    state.users.push(staffUser);

    const storedNotification = {
        id: 77,
        user_id: staffUser.id,
        title: 'Aviso interno',
        message: STAFF_NOTICE_MARKER,
    };
    await logActivity(
        staffUser.id,
        staffUser.username,
        staffUser.role,
        'notification_deleted',
        `eliminó la notificación #${storedNotification.id}`,
        'notification',
        storedNotification.id,
        storedNotification,
        null
    );

    server = buildApp().listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const companies = await request('GET', '/api/public/companies');
    assert.equal(companies.status, 200);
    assert.ok(companies.body.data.length > 0);
    const departments = await request('GET', '/api/public/departments');
    assert.equal(departments.status, 200);
    assert.ok(departments.body.data.length > 0);

    const registration = await request('POST', '/api/auth/register', {
        body: {
            firstName: 'Cliente',
            lastName: 'Externo',
            email: 'client-externo@example.com',
            password: PLACEHOLDER_PASSWORD,
            company_id: companies.body.data[0].id,
            department_id: departments.body.data[0].id,
        },
    });
    assert.equal(registration.status, 201, 'public registration did not create an account');

    const login = await request('POST', '/api/auth/login', {
        body: {
            email: 'client-externo@example.com',
            password: PLACEHOLDER_PASSWORD,
        },
    });
    assert.equal(login.status, 200, 'client login failed');
    assert.equal(login.body.user.role, 'client');
    clientSession = { id: login.body.user.id, token: login.body.token };

    await logActivity(
        clientSession.id,
        login.body.user.username,
        'client',
        'client_own_event',
        CLIENT_OWN_MARKER,
        'user',
        clientSession.id,
        null,
        { note: CLIENT_OWN_MARKER }
    );
});

after(async () => {
    if (!server) return;
    await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
    });
});

test('anonymous callers are not given the activity log', async () => {
    const response = await request('GET', '/api/activity-logs');
    assert.equal(response.status, 401);
    assert.equal(bodyContainsStaffAudit(response.body), false);
});

test('a self-registered client cannot read another user activity log', async () => {
    const response = await request('GET', '/api/activity-logs', { token: clientSession.token });
    assert.equal(
        clientCannotReadForeignAudit(response.status, response.body, clientSession.id),
        true,
        `client read foreign activity log (status ${response.status})`
    );
});

test('a client cannot select another user log with the user_id query', async () => {
    const response = await request('GET', `/api/activity-logs?user_id=${staffUser.id}`, {
        token: clientSession.token,
    });
    assert.equal(
        clientCannotReadForeignAudit(response.status, response.body, clientSession.id),
        true,
        `client read foreign activity log via user_id (status ${response.status})`
    );
});

test('a client cannot read another user log by asking for a limit', async () => {
    const response = await request('GET', '/api/activity-logs?limit=50', { token: clientSession.token });
    assert.equal(
        clientCannotReadForeignAudit(response.status, response.body, clientSession.id),
        true,
        `client read foreign activity log via limit (status ${response.status})`
    );
});

test('an administrator still receives the stored audit fields', async () => {
    const login = await request('POST', '/api/auth/login', {
        body: {
            email: staffUser.email,
            password: PLACEHOLDER_PASSWORD,
        },
    });
    assert.equal(login.status, 200, 'admin login failed');
    assert.equal(login.body.user.role, 'admin');

    const response = await request('GET', '/api/activity-logs', { token: login.body.token });
    assert.equal(response.status, 200);
    assert.equal(response.body.success, true);
    const row = response.body.data.find((item) => String(item.old_value || '').includes(STAFF_NOTICE_MARKER));
    assert.ok(row, 'admin response did not include the stored notification audit row');
    assert.equal(row.username, staffUser.username);
    assert.equal(row.user_role, 'admin');
    assert.match(row.description, /eliminó la notificación #77/);
    assert.equal(row.new_value, null);
    const stored = JSON.parse(row.old_value);
    assert.equal(stored.message, STAFF_NOTICE_MARKER);
});
