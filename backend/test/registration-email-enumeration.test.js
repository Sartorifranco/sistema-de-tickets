/**
 * Contrato de seguridad del alta pública.
 *
 * POST /api/auth/register no debe decir si un email ya es una cuenta.
 * La misma petición, sin sesión, tiene que verse igual para un email nuevo,
 * uno activo y uno inactivo: mismo status y mismo cuerpo, sin un código que
 * signifique "esta cuenta existe".
 *
 * Sondear un email que ya existe no puede cambiar esa cuenta (contraseña,
 * is_active, ni activar un alta pendiente).
 *
 * Estos tests fallan mientras el controlador responde 409 EMAIL_IN_USE para
 * una cuenta activa, o 200 con otro mensaje y reescribe la cuenta inactiva.
 */
const http = require('http');
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');

const PLACEHOLDER_PASSWORD = 'placeholder-password';

const users = [];
let nextId = 1;

const pool = {
    async execute(sql, params = []) {
        const text = String(sql).replace(/\s+/g, ' ').trim();

        if (text === 'SELECT id FROM users WHERE username = ?') {
            const rows = users
                .filter((user) => user.username === params[0])
                .map((user) => ({ id: user.id }));
            return [rows];
        }

        if (text === 'SELECT id, is_active FROM users WHERE email = ?') {
            const user = users.find((row) => row.email === params[0]);
            return [user ? [{ id: user.id, is_active: user.is_active }] : []];
        }

        if (text.startsWith('UPDATE users SET password = ?')) {
            const [password, companyId, departmentId, firstName, lastName, id] = params;
            const user = users.find((row) => row.id === id);
            if (!user) {
                return [{ affectedRows: 0 }];
            }
            user.password = password;
            user.company_id = companyId;
            user.department_id = departmentId;
            user.first_name = firstName;
            user.last_name = lastName;
            user.activation_token = null;
            user.activation_token_expires = null;
            user.is_active = 1;
            return [{ affectedRows: 1 }];
        }

        if (text.startsWith('INSERT INTO users')) {
            const [
                username,
                email,
                password,
                role,
                companyId,
                departmentId,
                firstName,
                lastName,
                isActive,
            ] = params;
            const id = nextId;
            nextId += 1;
            users.push({
                id,
                username,
                email,
                password,
                role,
                company_id: companyId,
                department_id: departmentId,
                first_name: firstName,
                last_name: lastName,
                is_active: isActive ? 1 : 0,
                activation_token: null,
                activation_token_expires: null,
            });
            return [{ insertId: id }];
        }

        throw new Error(`Consulta no prevista por el doble de users: ${text}`);
    },
};

const dbPath = require.resolve('../src/config/db');
require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: pool,
};

const express = require('express');
const authRoutes = require('../src/routes/authRoutes');

function buildApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use((err, req, res, next) => {
        if (res.headersSent) {
            next(err);
            return;
        }
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        const message = err.message || 'Error interno del servidor.';
        res.status(statusCode).json({ success: false, message });
    });
    return app;
}

function resetStore() {
    users.splice(0, users.length);
    nextId = 1;
}

function seedUser({ email, isActive, passwordHash }) {
    const id = nextId;
    nextId += 1;
    const user = {
        id,
        username: `seed${id}`,
        email,
        password: passwordHash,
        role: 'client',
        company_id: 1,
        department_id: 1,
        first_name: 'Seed',
        last_name: 'User',
        is_active: isActive ? 1 : 0,
        activation_token: null,
        activation_token_expires: null,
    };
    users.push(user);
    return user;
}

function snapshot(user) {
    return {
        id: user.id,
        email: user.email,
        password: user.password,
        is_active: user.is_active,
        role: user.role,
        username: user.username,
    };
}

function registrationBody(email, names) {
    return {
        firstName: names.firstName,
        lastName: names.lastName,
        email,
        password: PLACEHOLDER_PASSWORD,
        company_id: 1,
        department_id: 1,
    };
}

function postJson(port, pathname, body) {
    const payload = JSON.stringify(body);
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port,
                path: pathname,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(payload),
                },
            },
            (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const raw = Buffer.concat(chunks).toString('utf8');
                    let parsed = null;
                    try {
                        parsed = raw ? JSON.parse(raw) : null;
                    } catch (err) {
                        reject(err);
                        return;
                    }
                    resolve({ status: res.statusCode, body: parsed });
                });
            }
        );
        req.on('error', reject);
        req.write(payload);
        req.end();
    });
}

function canonical(response) {
    return { status: response.status, body: response.body };
}

let server;
let port;
let gate = Promise.resolve();

function withStore(fn) {
    const run = gate.then(fn, fn);
    gate = run.then(
        () => undefined,
        () => undefined
    );
    return run;
}

before(async () => {
    server = http.createServer(buildApp());
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
});

after(async () => {
    if (!server) return;
    await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
    });
});

test('el alta pública responde igual para un email activo y para uno que no existe', async () => {
    await withStore(async () => {
        resetStore();
        const existing = seedUser({
            email: 'staff.active@example.com',
            isActive: true,
            passwordHash: 'stored-hash-active',
        });
        const before = snapshot(existing);

        const known = await postJson(
            port,
            '/api/auth/register',
            registrationBody('staff.active@example.com', { firstName: 'Ana', lastName: 'Lopez' })
        );
        const fresh = await postJson(
            port,
            '/api/auth/register',
            registrationBody('nobody.new@example.com', { firstName: 'Bea', lastName: 'Perez' })
        );

        assert.deepEqual(canonical(known), canonical(fresh));
        assert.ok(known.status >= 200 && known.status < 300);
        assert.equal(known.body && known.body.code, undefined);
        assert.equal(JSON.stringify(known.body).includes('EMAIL_IN_USE'), false);
        assert.deepEqual(snapshot(existing), before);
        assert.equal(
            users.filter((user) => user.email === 'nobody.new@example.com').length,
            1
        );
    });
});

test('el alta pública no distingue ni reactiva un email inactivo', async () => {
    await withStore(async () => {
        resetStore();
        const existing = seedUser({
            email: 'former.client@example.com',
            isActive: false,
            passwordHash: 'stored-hash-inactive',
        });
        const before = snapshot(existing);

        const known = await postJson(
            port,
            '/api/auth/register',
            registrationBody('former.client@example.com', { firstName: 'Carla', lastName: 'Diaz' })
        );
        const fresh = await postJson(
            port,
            '/api/auth/register',
            registrationBody('other.new@example.com', { firstName: 'Dario', lastName: 'Suarez' })
        );

        assert.deepEqual(canonical(known), canonical(fresh));
        assert.ok(known.status >= 200 && known.status < 300);
        assert.equal(known.body && known.body.code, undefined);
        assert.deepEqual(snapshot(existing), before);
        assert.equal(
            users.filter((user) => user.email === 'former.client@example.com').length,
            1
        );
    });
});

test('un email activo con mayúsculas o espacios no revela la cuenta ni crea otra', async () => {
    await withStore(async () => {
        resetStore();
        const existing = seedUser({
            email: 'agent.list@example.com',
            isActive: true,
            passwordHash: 'stored-hash-case',
        });
        const before = snapshot(existing);

        const known = await postJson(
            port,
            '/api/auth/register',
            registrationBody('  Agent.List@Example.com  ', { firstName: 'Elena', lastName: 'Ruiz' })
        );
        const fresh = await postJson(
            port,
            '/api/auth/register',
            registrationBody('fresh.case@example.com', { firstName: 'Felipe', lastName: 'Nunez' })
        );

        assert.deepEqual(canonical(known), canonical(fresh));
        assert.ok(known.status >= 200 && known.status < 300);
        assert.equal(JSON.stringify(known.body).includes('EMAIL_IN_USE'), false);
        assert.deepEqual(snapshot(existing), before);
        assert.equal(
            users.filter((user) => user.email === 'agent.list@example.com').length,
            1
        );
    });
});

test('sondear un email activo no reemplaza la contraseña guardada', async () => {
    await withStore(async () => {
        resetStore();
        const existing = seedUser({
            email: 'locked.staff@example.com',
            isActive: true,
            passwordHash: 'stored-hash-must-stay',
        });

        const known = await postJson(
            port,
            '/api/auth/register',
            registrationBody('locked.staff@example.com', { firstName: 'Greta', lastName: 'Paz' })
        );

        assert.equal(existing.password, 'stored-hash-must-stay');
        assert.equal(existing.is_active, 1);
        assert.ok(known.status >= 200 && known.status < 300);
        assert.equal(known.body && known.body.code, undefined);
    });
});

test('faltan campos: el alta sigue rechazando la petición y no crea un usuario', async () => {
    await withStore(async () => {
        resetStore();
        const response = await postJson(port, '/api/auth/register', {
            email: 'incomplete@example.com',
            password: PLACEHOLDER_PASSWORD,
        });

        assert.equal(response.status, 400);
        assert.equal(users.length, 0);
    });
});
