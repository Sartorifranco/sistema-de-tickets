/**
 * Spec for unbounded password attempts on the public auth routes.
 *
 * These tests fail while the vulnerability is present and pass once login,
 * registration, and change-password stop accepting unlimited guesses.
 *
 * Contract:
 * - POST /api/auth/login, per account: after 5 failed attempts for one email,
 *   the next attempt for that email is HTTP 429, with no access token, no
 *   refresh token, and no Set-Cookie, even when the password matches the
 *   stored hash. A different account on the same client is still able to
 *   log in on its first try, as long as the client is under the IP cap.
 * - POST /api/auth/login, per IP: after 20 failed attempts from one client,
 *   spread across distinct emails (one failure each, under the account cap),
 *   the next login from that client is HTTP 429 with no tokens, even when
 *   the password matches.
 * - POST /api/auth/register, per IP: after 10 requests from one client, the
 *   next request is HTTP 429, does not write a user, and does not answer
 *   code EMAIL_IN_USE, including when that email belongs to an active account.
 * - PUT /api/users/change-password: after 5 failed current-password checks,
 *   the next attempt is HTTP 429 and does not update the stored password,
 *   even when currentPassword matches.
 * - Fewer than those failures still behaves as today: a wrong password is
 *   401, and a matching password returns tokens that the ticket and purchase
 *   routers accept.
 *
 * Not covered here, because they do not guess an existing password:
 * POST /api/auth/supplier-set-password, POST /api/auth/set-password/:token,
 * PUT /api/users/:id/reset-password, POST /api/auth/refresh, POST /api/auth/activate.
 *
 * The HTTP app is the product routers and the error handler from
 * backend/src/app.js. The database pool is an in-memory stand-in for the
 * mysql2 pool those handlers call; password checks and token signing use the
 * real bcryptjs and jsonwebtoken the controllers require.
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { test } = require('node:test');

process.env.JWT_SECRET = 'placeholder-jwt-secret';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '9';
process.env.DB_USER = 'placeholder';
process.env.DB_PASSWORD = 'placeholder';
process.env.DB_NAME = 'placeholder';
delete process.env.FIREBASE_CREDENTIALS;

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const ACCOUNT_FAILURE_LIMIT = 5;
const IP_FAILURE_LIMIT = 20;
const REGISTER_ATTEMPT_LIMIT = 10;
const CHANGE_PASSWORD_FAILURE_LIMIT = 5;

const PASSWORD = 'placeholder-password';
const WRONG_PASSWORD = 'placeholder-wrong';
const PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 10);

const DB_PATH = path.resolve(__dirname, '../src/config/db.js');
const SRC_MARKER = `${path.sep}backend${path.sep}src${path.sep}`;

function clearAppModules() {
    for (const key of Object.keys(require.cache)) {
        if (key.includes(SRC_MARKER)) {
            delete require.cache[key];
        }
    }
}

function createState() {
    return {
        nextId: 1,
        users: new Map(),
        companies: new Map([[1, 'Bacar']]),
        mutations: [],
    };
}

function seedUser(state, fields) {
    const email = String(fields.email).trim().toLowerCase();
    const user = {
        id: state.nextId++,
        username: fields.username || `user${state.nextId}`,
        email,
        password: fields.passwordHash || PASSWORD_HASH,
        role: fields.role || 'client',
        company_id: 1,
        department_id: 2,
        first_name: fields.firstName || 'Ada',
        last_name: fields.lastName || 'Lovelace',
        is_active: 1,
        is_super_admin: 0,
        supplier_invitation_token: null,
    };
    state.users.set(email, user);
    return user;
}

function userById(state, id) {
    for (const user of state.users.values()) {
        if (Number(user.id) === Number(id)) return user;
    }
    return null;
}

function createPool(state) {
    return {
        async execute(sql, params = []) {
            const text = String(sql).replace(/\s+/g, ' ').trim();
            const q = text.toLowerCase();

            if (q.startsWith('insert') || q.startsWith('update') || q.startsWith('delete')) {
                state.mutations.push(text);
            }

            if (q.startsWith('insert into users')) {
                const [username, email, password, role, companyId, departmentId, firstName, lastName, isActive] = params;
                const user = {
                    id: state.nextId++,
                    username,
                    email,
                    password,
                    role,
                    company_id: companyId,
                    department_id: departmentId,
                    first_name: firstName,
                    last_name: lastName,
                    is_active: isActive ? 1 : 0,
                    is_super_admin: 0,
                    supplier_invitation_token: null,
                };
                state.users.set(email, user);
                return [{ insertId: user.id }, []];
            }

            if (q.startsWith('update users set password = ? where id = ?')) {
                const [password, id] = params;
                const user = userById(state, id);
                if (user) user.password = password;
                return [{ affectedRows: user ? 1 : 0 }, []];
            }

            if (q.startsWith('update users set password')) {
                return [{ affectedRows: 1 }, []];
            }

            if (q.includes('from users u')) {
                const user = userById(state, params[0]);
                if (!user) return [[], []];
                return [[{
                    id: user.id,
                    username: user.username,
                    email: user.email,
                    role: user.role,
                    department_id: user.department_id,
                    company_id: user.company_id,
                    is_super_admin: user.is_super_admin,
                    company_name: state.companies.get(user.company_id) || null,
                }], []];
            }

            if (q.includes('permission_key from user_permissions')) {
                return [[], []];
            }

            if (q.includes('from ticket_categories')) {
                return [[{ id: 1, name: 'General' }], []];
            }

            if (q.includes('from companies where id')) {
                const name = state.companies.get(Number(params[0])) || null;
                return [[{ name }], []];
            }

            if (q.includes('from users where email')) {
                const user = state.users.get(params[0]) || null;
                if (q.startsWith('select id, is_active')) {
                    return [user ? [{ id: user.id, is_active: user.is_active }] : [], []];
                }
                return [user ? [user] : [], []];
            }

            if (q.includes('from users where username')) {
                const username = params[0];
                const found = [...state.users.values()].find((user) => user.username === username);
                return [found ? [{ id: found.id }] : [], []];
            }

            if (q.includes('select role, is_super_admin from users where id')) {
                const user = userById(state, params[0]);
                return [user ? [{ role: user.role, is_super_admin: user.is_super_admin }] : [], []];
            }

            if (q.includes('select password from users where id')) {
                const user = userById(state, params[0]);
                return [user ? [{ password: user.password }] : [], []];
            }

            throw new Error(`Unexpected SQL in auth rate-limit stand-in: ${text}`);
        },
        async getConnection() {
            throw new Error('getConnection is not part of the login path under test');
        },
    };
}

function installPool(state) {
    const pool = createPool(state);
    require.cache[DB_PATH] = {
        id: DB_PATH,
        filename: DB_PATH,
        loaded: true,
        exports: pool,
    };
    return pool;
}

function loadApp(state) {
    clearAppModules();
    installPool(state);
    const express = require('express');
    const authRoutes = require('../src/routes/authRoutes');
    const userRoutes = require('../src/routes/userRoutes');
    const ticketRoutes = require('../src/routes/ticketRoutes');
    const purchaseRoutes = require('../src/routes/purchaseRoutes');

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/users', userRoutes);
    app.use('/api/tickets', ticketRoutes);
    app.use('/api/purchases', purchaseRoutes);

    // Same response shape as the API error handler in backend/src/app.js.
    app.use((err, req, res, next) => {
        if (res.headersSent) {
            return next(err);
        }
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        const message = err.message || 'Error interno del servidor.';
        if (req.path.startsWith('/api')) {
            return res.status(statusCode).json({ success: false, message });
        }
        return res.status(statusCode).send(message);
    });

    return app;
}

function request(port, { method, urlPath, body, token }) {
    const payload = body === undefined ? null : JSON.stringify(body);
    return new Promise((resolve, reject) => {
        const req = http.request({
            hostname: '127.0.0.1',
            port,
            method,
            path: urlPath,
            headers: {
                ...(payload
                    ? {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(payload),
                    }
                    : {}),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
        }, (res) => {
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
                resolve({ status: res.statusCode, json, headers: res.headers });
            });
        });
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

async function listen(app) {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    return server;
}

function close(server) {
    return new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
    });
}

function assertRefused(res, label) {
    assert.equal(res.status, 429, label);
    const body = res.json || {};
    assert.equal(Object.prototype.hasOwnProperty.call(body, 'token'), false, label);
    assert.equal(Object.prototype.hasOwnProperty.call(body, 'refreshToken'), false, label);
    assert.equal(res.headers['set-cookie'], undefined, label);
}

async function login(port, email, password) {
    return request(port, {
        method: 'POST',
        urlPath: '/api/auth/login',
        body: { email, password },
    });
}

async function withServer(run) {
    const state = createState();
    const app = loadApp(state);
    const server = await listen(app);
    try {
        const port = server.address().port;
        await run({ state, port, seed: (fields) => seedUser(state, fields) });
    } finally {
        await close(server);
    }
}

test('login under the failure cap still issues tokens the ticket and purchase routes accept', async () => {
    await withServer(async ({ port, seed }) => {
        const user = seed({
            email: 'buyer@example.test',
            username: 'buyerPerson',
            role: 'purchasing',
        });

        const wrong = await login(port, user.email, WRONG_PASSWORD);
        assert.equal(wrong.status, 401);

        const session = await login(port, user.email, PASSWORD);
        assert.equal(session.status, 200);
        assert.equal(typeof session.json.token, 'string');
        assert.equal(typeof session.json.refreshToken, 'string');

        const access = jwt.verify(session.json.token, process.env.JWT_SECRET);
        assert.equal(access.id, user.id);
        assert.equal(access.role, 'purchasing');
        const refresh = jwt.verify(session.json.refreshToken, process.env.JWT_SECRET);
        assert.equal(refresh.id, user.id);
        assert.equal(refresh.type, 'refresh');

        const tickets = await request(port, {
            method: 'GET',
            urlPath: '/api/tickets/categories',
            token: session.json.token,
        });
        assert.equal(tickets.status, 200);
        assert.equal(tickets.json.success, true);

        const anonymousTickets = await request(port, {
            method: 'GET',
            urlPath: '/api/tickets/categories',
        });
        assert.equal(anonymousTickets.status, 401);

        const purchases = await request(port, {
            method: 'GET',
            urlPath: '/api/purchases',
            token: session.json.token,
        });
        assert.equal(purchases.status, 503);
        assert.match(purchases.json.message, /FIREBASE_CREDENTIALS/);

        const anonymousPurchases = await request(port, {
            method: 'GET',
            urlPath: '/api/purchases',
        });
        assert.equal(anonymousPurchases.status, 401);
    });
});

test('repeated failures for one account block the next guess, including a matching password', async () => {
    await withServer(async ({ port, seed }) => {
        const victim = seed({ email: 'victim@example.test', username: 'victimPerson' });
        const other = seed({ email: 'other@example.test', username: 'otherPerson' });

        for (let attempt = 0; attempt < ACCOUNT_FAILURE_LIMIT; attempt += 1) {
            const failed = await login(port, victim.email, WRONG_PASSWORD);
            assert.equal(failed.status, 401, `account failure ${attempt + 1}`);
        }

        const blocked = await login(port, victim.email, PASSWORD);
        assertRefused(blocked, 'account lockout');

        const otherSession = await login(port, other.email, PASSWORD);
        assert.equal(otherSession.status, 200);
        assert.equal(typeof otherSession.json.token, 'string');
    });
});

test('repeated failures from one client block the next login even for a new account', async () => {
    await withServer(async ({ port, seed }) => {
        for (let attempt = 0; attempt < IP_FAILURE_LIMIT; attempt += 1) {
            const email = `spray-${attempt}@example.test`;
            seed({ email, username: `spray${attempt}` });
            const failed = await login(port, email, WRONG_PASSWORD);
            assert.equal(failed.status, 401, `ip failure ${attempt + 1}`);
        }

        const fresh = seed({ email: 'fresh@example.test', username: 'freshPerson' });
        const blocked = await login(port, fresh.email, PASSWORD);
        assertRefused(blocked, 'ip lockout');
    });
});

test('repeated registration attempts stop exposing active emails', async () => {
    await withServer(async ({ port, seed, state }) => {
        const known = seed({ email: 'known-active@example.test', username: 'knownPerson' });

        for (let attempt = 0; attempt < REGISTER_ATTEMPT_LIMIT; attempt += 1) {
            const created = await request(port, {
                method: 'POST',
                urlPath: '/api/auth/register',
                body: {
                    firstName: 'Nuevo',
                    lastName: `Usuario${attempt}`,
                    email: `new-${attempt}@example.test`,
                    password: PASSWORD,
                    company_id: 1,
                    department_id: 2,
                },
            });
            assert.equal(created.status, 201, `register ${attempt + 1}`);
        }

        const writesBefore = state.mutations.length;
        const probe = await request(port, {
            method: 'POST',
            urlPath: '/api/auth/register',
            body: {
                firstName: 'Nuevo',
                lastName: 'Sonda',
                email: known.email,
                password: PASSWORD,
                company_id: 1,
                department_id: 2,
            },
        });

        assert.equal(probe.status, 429, 'register lockout');
        assert.notEqual(probe.json && probe.json.code, 'EMAIL_IN_USE');
        assert.equal(state.mutations.length, writesBefore, 'register lockout must not write a user');
    });
});

test('repeated current-password guesses do not change the password', async () => {
    await withServer(async ({ port, seed, state }) => {
        const user = seed({ email: 'member@example.test', username: 'memberPerson' });
        const session = await login(port, user.email, PASSWORD);
        assert.equal(session.status, 200);

        for (let attempt = 0; attempt < CHANGE_PASSWORD_FAILURE_LIMIT; attempt += 1) {
            const failed = await request(port, {
                method: 'PUT',
                urlPath: '/api/users/change-password',
                token: session.json.token,
                body: {
                    currentPassword: WRONG_PASSWORD,
                    newPassword: 'placeholder-new',
                    confirmPassword: 'placeholder-new',
                },
            });
            assert.equal(failed.status, 401, `change-password failure ${attempt + 1}`);
        }

        const writesBefore = state.mutations.length;
        const blocked = await request(port, {
            method: 'PUT',
            urlPath: '/api/users/change-password',
            token: session.json.token,
            body: {
                currentPassword: PASSWORD,
                newPassword: 'placeholder-new',
                confirmPassword: 'placeholder-new',
            },
        });

        assert.equal(blocked.status, 429, 'change-password lockout');
        assert.equal(state.mutations.length, writesBefore, 'change-password lockout must not update the password');
        assert.equal(user.password, PASSWORD_HASH);
    });
});
