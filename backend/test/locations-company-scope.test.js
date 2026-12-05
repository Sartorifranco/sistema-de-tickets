/**
 * Cross-tenant depositary locations.
 *
 * These tests exercise the mounted routes (GET /api/locations/:id and
 * GET /api/depositarios) through the real routers, auth middleware, and
 * controllers. They fail while a signed-in client, boss, purchasing user,
 * or supplier can read another company's active depositary alias, serial
 * number, or street address.
 *
 * Run from backend/ (MariaDB/MySQL must be reachable with the DB_* values
 * below; the test creates its tables):
 *   node --test test/locations-company-scope.test.js
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

const PLACEHOLDER_PASSWORD = 'placeholder-not-a-secret';
const DB_NAME = process.env.DB_NAME || 'tickets_locations_scope_test';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'placeholder-not-a-secret';
process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '3306';
process.env.DB_USER = process.env.DB_USER || 'tickets_test';
process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'placeholder-db-password';
process.env.DB_NAME = DB_NAME;
process.env.EMAIL_HOST = '';
process.env.EMAIL_USER = '';
process.env.EMAIL_PASS = '';
process.env.FIREBASE_CREDENTIALS = '';

const CALLER_COMPANY = 'Caller Transit Co';
const VICTIM_COMPANY = 'Victim Deposit Co';
const CALLER_SERIAL = 'SER-CALLER-11002';
const CALLER_ADDRESS = '15 Caller Avenue';
const VICTIM_SERIAL = 'SER-VICTIM-88421';
const VICTIM_ADDRESS = '742 Victim Street Site';
const VICTIM_SERIAL_2 = 'SER-VICTIM-99002';
const VICTIM_ADDRESS_2 = '88 Other Victim Road';
const INACTIVE_SERIAL = 'SER-VICTIM-INACTIVE';
const INACTIVE_ADDRESS = '9 Closed Victim Lane';
const VICTIM_MARKERS = [VICTIM_SERIAL, VICTIM_ADDRESS, VICTIM_SERIAL_2, VICTIM_ADDRESS_2, INACTIVE_SERIAL, INACTIVE_ADDRESS];

let pool;
let server;
let baseUrl;
let passwordHash;
let callerCompanyId;
let victimCompanyId;
let departmentId;
let tokens;

function dbConfig() {
    return {
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT),
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
    };
}

async function api(method, path, { token, body } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
        json = text ? JSON.parse(text) : {};
    } catch {
        json = { raw: text };
    }
    return { status: res.status, json };
}

function assertNoVictim(json) {
    const raw = JSON.stringify(json);
    for (const marker of VICTIM_MARKERS) {
        assert.equal(raw.includes(marker), false, `response leaked ${marker}`);
    }
}

function assertScopedToCaller(res) {
    assert.ok(
        res.status === 200 || res.status === 403,
        `expected 200 or 403, got ${res.status}`
    );
    assertNoVictim(res.json);
    if (res.status === 200 && Array.isArray(res.json.data)) {
        for (const row of res.json.data) {
            if (row.serial_number != null) {
                assert.equal(row.serial_number, CALLER_SERIAL);
            }
            if (row.address != null) {
                assert.equal(row.address, CALLER_ADDRESS);
            }
        }
    }
}

function assertSeesActiveVictim(res) {
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    const data = res.json.data || [];
    const serials = data.map((row) => row.serial_number);
    const addresses = data.map((row) => row.address);
    assert.ok(serials.includes(VICTIM_SERIAL));
    assert.ok(serials.includes(VICTIM_SERIAL_2));
    assert.ok(addresses.includes(VICTIM_ADDRESS));
    assert.ok(addresses.includes(VICTIM_ADDRESS_2));
    assert.equal(serials.includes(INACTIVE_SERIAL), false);
    assert.equal(addresses.includes(INACTIVE_ADDRESS), false);
}

async function login(email) {
    const res = await api('POST', '/api/auth/login', {
        body: { email, password: PLACEHOLDER_PASSWORD },
    });
    assert.equal(res.status, 200, res.json.message || 'login failed');
    assert.ok(res.json.token);
    return res.json.token;
}

async function insertUser({ email, username, role, companyId, isSuperAdmin = 0, permissions = [] }) {
    const [result] = await pool.execute(
        `INSERT INTO users
            (username, email, password, role, company_id, department_id, first_name, last_name, is_active, is_super_admin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [username, email, passwordHash, role, companyId, departmentId, role, 'Scope', isSuperAdmin]
    );
    for (const key of permissions) {
        await pool.execute(
            'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
            [result.insertId, key]
        );
    }
    return login(email);
}

before(async () => {
    const admin = await mysql.createConnection(dbConfig());
    await admin.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\``);
    await admin.end();

    pool = require('../src/config/db');
    passwordHash = await bcrypt.hash(PLACEHOLDER_PASSWORD, 10);

    await pool.query('DROP TABLE IF EXISTS user_permissions');
    await pool.query('DROP TABLE IF EXISTS mantenimientos');
    await pool.query('DROP TABLE IF EXISTS tickets');
    await pool.query('DROP TABLE IF EXISTS depositarios');
    await pool.query('DROP TABLE IF EXISTS users');
    await pool.query('DROP TABLE IF EXISTS departments');
    await pool.query('DROP TABLE IF EXISTS companies');

    await pool.query(`
        CREATE TABLE companies (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            is_active TINYINT NOT NULL DEFAULT 1
        )
    `);
    await pool.query(`
        CREATE TABLE departments (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            company_id INT NULL
        )
    `);
    await pool.query(`
        CREATE TABLE users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(255) NOT NULL,
            email VARCHAR(255) NOT NULL,
            password VARCHAR(255) NOT NULL,
            role ENUM('admin', 'agent', 'client', 'boss', 'purchasing', 'supplier') NOT NULL DEFAULT 'client',
            company_id INT NULL,
            department_id INT NULL,
            first_name VARCHAR(255) NULL,
            last_name VARCHAR(255) NULL,
            is_active TINYINT NOT NULL DEFAULT 1,
            activation_token VARCHAR(255) NULL,
            activation_token_expires DATETIME NULL,
            is_super_admin TINYINT NOT NULL DEFAULT 0,
            supplier_invitation_token VARCHAR(64) NULL,
            supplier_invitation_expires DATETIME NULL,
            supplier_rubro VARCHAR(255) NULL,
            fcm_token VARCHAR(512) NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `);
    await pool.query(`
        CREATE TABLE user_permissions (
            user_id INT NOT NULL,
            permission_key VARCHAR(64) NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, permission_key)
        )
    `);
    await pool.query(`
        CREATE TABLE depositarios (
            id INT AUTO_INCREMENT PRIMARY KEY,
            alias VARCHAR(255) NOT NULL,
            company_id INT NOT NULL,
            serial_number VARCHAR(100) NULL,
            owner VARCHAR(100) NULL,
            commercial_action VARCHAR(20) NULL,
            installed_on DATE NULL,
            install_date_source VARCHAR(32) NULL,
            location_description VARCHAR(255) NULL,
            address VARCHAR(255) NULL,
            km_from_base DECIMAL(10,2) NULL,
            duration_trip VARCHAR(50) NULL,
            lat DECIMAL(10,6) NULL,
            lng DECIMAL(10,6) NULL,
            maintenance_freq INT NULL,
            is_active TINYINT NOT NULL DEFAULT 1
        )
    `);
    await pool.query(`
        CREATE TABLE mantenimientos (
            id INT AUTO_INCREMENT PRIMARY KEY,
            depositario_id INT NOT NULL,
            maintenance_date DATETIME NULL,
            bill_counter INT NULL,
            usage_delta INT NULL
        )
    `);
    await pool.query(`
        CREATE TABLE tickets (
            id INT AUTO_INCREMENT PRIMARY KEY,
            depositario_id INT NULL,
            status VARCHAR(32) NULL,
            title VARCHAR(255) NULL
        )
    `);

    const [caller] = await pool.query('INSERT INTO companies (name, is_active) VALUES (?, 1)', [CALLER_COMPANY]);
    const [victim] = await pool.query('INSERT INTO companies (name, is_active) VALUES (?, 1)', [VICTIM_COMPANY]);
    callerCompanyId = caller.insertId;
    victimCompanyId = victim.insertId;
    const [dept] = await pool.query(
        'INSERT INTO departments (name, company_id) VALUES (?, ?)',
        ['Mantenimiento', callerCompanyId]
    );
    departmentId = dept.insertId;

    await pool.query(
        `INSERT INTO depositarios (alias, company_id, serial_number, address, is_active) VALUES
            ('Caller Machine', ?, ?, ?, 1),
            ('Victim Machine', ?, ?, ?, 1),
            ('Victim Machine B', ?, ?, ?, 1),
            ('Victim Closed', ?, ?, ?, 0)`,
        [
            callerCompanyId, CALLER_SERIAL, CALLER_ADDRESS,
            victimCompanyId, VICTIM_SERIAL, VICTIM_ADDRESS,
            victimCompanyId, VICTIM_SERIAL_2, VICTIM_ADDRESS_2,
            victimCompanyId, INACTIVE_SERIAL, INACTIVE_ADDRESS,
        ]
    );

    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/auth', require('../src/routes/authRoutes'));
    app.use('/api/public', require('../src/routes/publicDataRoutes'));
    app.use('/api/suppliers', require('../src/routes/supplierRoutes'));
    app.use('/api/depositarios', require('../src/routes/depositarioRoutes'));
    app.use('/api', require('../src/routes/dataRoutes'));
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        res.status(statusCode).json({ success: false, message: err.message || 'Error interno del servidor.' });
    });

    server = await new Promise((resolve) => {
        const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    tokens = {
        boss: await insertUser({
            email: 'boss-scope@example.test',
            username: 'bossScope',
            role: 'boss',
            companyId: callerCompanyId,
        }),
        purchasing: await insertUser({
            email: 'purchasing-scope@example.test',
            username: 'purchasingScope',
            role: 'purchasing',
            companyId: callerCompanyId,
        }),
        agent: await insertUser({
            email: 'agent-scope@example.test',
            username: 'agentScope',
            role: 'agent',
            companyId: callerCompanyId,
        }),
        agentTickets: await insertUser({
            email: 'agent-tickets-scope@example.test',
            username: 'agentTicketsScope',
            role: 'agent',
            companyId: callerCompanyId,
            permissions: ['tickets.view'],
        }),
        superAdmin: await insertUser({
            email: 'super-scope@example.test',
            username: 'superScope',
            role: 'admin',
            companyId: callerCompanyId,
            isSuperAdmin: 1,
        }),
        limitedAdmin: await insertUser({
            email: 'limited-admin-scope@example.test',
            username: 'limitedAdminScope',
            role: 'admin',
            companyId: callerCompanyId,
            permissions: ['tickets.view'],
        }),
    };
});

after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (pool) await pool.end();
});

test('public company list exposes the victim company id without authentication', async () => {
    const res = await api('GET', '/api/public/companies');
    assert.equal(res.status, 200);
    const ids = (res.json.data || []).map((row) => row.id);
    assert.ok(ids.includes(victimCompanyId));
    assert.ok(ids.includes(callerCompanyId));
    const departments = await api('GET', '/api/public/departments');
    assert.equal(departments.status, 200);
    assert.ok((departments.json.data || []).some((row) => row.id === departmentId));
});

test('a registered client cannot read another company depositary address or serial', async () => {
    const companies = await api('GET', '/api/public/companies');
    const victim = (companies.json.data || []).find((row) => row.name === VICTIM_COMPANY);
    const caller = (companies.json.data || []).find((row) => row.name === CALLER_COMPANY);
    assert.ok(victim && caller);

    const registered = await api('POST', '/api/auth/register', {
        body: {
            firstName: 'Caller',
            lastName: 'Client',
            email: 'client-scope@example.test',
            password: PLACEHOLDER_PASSWORD,
            company_id: caller.id,
            department_id: departmentId,
        },
    });
    assert.equal(registered.status, 201, registered.json.message);

    const token = await login('client-scope@example.test');
    const me = await api('GET', '/api/auth/me', { token });
    assert.equal(me.status, 200);
    assert.equal(Number(me.json.user.company_id), Number(caller.id));
    assert.notEqual(Number(me.json.user.company_id), Number(victim.id));

    const own = await api('GET', `/api/locations/${caller.id}`, { token });
    assert.equal(own.status, 200);
    assert.ok(JSON.stringify(own.json).includes(CALLER_SERIAL));
    assert.ok(JSON.stringify(own.json).includes(CALLER_ADDRESS));
    assertNoVictim(own.json);

    const foreign = await api('GET', `/api/locations/${victim.id}`, { token });
    assertScopedToCaller(foreign);

    const listed = await api('GET', `/api/depositarios?companyId=${victim.id}`, { token });
    assertScopedToCaller(listed);

    const unfiltered = await api('GET', '/api/depositarios', { token });
    assertScopedToCaller(unfiltered);
});

test('an invited supplier does not receive another company depositary address or serial', async () => {
    const created = await api('POST', '/api/suppliers', {
        token: tokens.purchasing,
        body: {
            companyName: 'Supplier Co',
            email: 'supplier-scope@example.test',
            contactName: 'Invited Supplier',
        },
    });
    assert.equal(created.status, 201, created.json.message);
    const invitationLink = created.json.data && created.json.data.invitationLink;
    assert.ok(invitationLink);
    const invitationToken = String(invitationLink).split('/').pop();

    const passwordSet = await api('POST', `/api/auth/set-password/${invitationToken}`, {
        body: { password: PLACEHOLDER_PASSWORD },
    });
    assert.equal(passwordSet.status, 200, passwordSet.json.message);

    const token = await login('supplier-scope@example.test');
    const foreign = await api('GET', `/api/locations/${victimCompanyId}`, { token });
    assert.ok(foreign.status === 200 || foreign.status === 403);
    assertNoVictim(foreign.json);
    if (foreign.status === 200) {
        assert.deepEqual(foreign.json.data, []);
    }

    const depositarios = await api('GET', `/api/depositarios?companyId=${victimCompanyId}`, { token });
    assert.equal(depositarios.status, 403);
    assertNoVictim(depositarios.json);
});

test('a boss stays inside the signed-in company for locations and depositarios', async () => {
    assertScopedToCaller(await api('GET', `/api/locations/${victimCompanyId}`, { token: tokens.boss }));
    assertScopedToCaller(await api('GET', `/api/depositarios?companyId=${victimCompanyId}`, { token: tokens.boss }));
    assertScopedToCaller(await api('GET', '/api/depositarios', { token: tokens.boss }));
});

test('a purchasing user stays inside the signed-in company for locations and depositarios', async () => {
    assertScopedToCaller(await api('GET', `/api/locations/${victimCompanyId}`, { token: tokens.purchasing }));
    assertScopedToCaller(
        await api('GET', `/api/depositarios?companyId=${victimCompanyId}`, { token: tokens.purchasing })
    );
    assertScopedToCaller(await api('GET', '/api/depositarios', { token: tokens.purchasing }));
});

test('an anonymous caller cannot read depositary locations', async () => {
    const res = await api('GET', `/api/locations/${victimCompanyId}`);
    assert.equal(res.status, 401);
    assertNoVictim(res.json);
});

test('staff allowed to see depositaries can still look up another company', async () => {
    assertSeesActiveVictim(await api('GET', `/api/locations/${victimCompanyId}`, { token: tokens.agent }));
    assertSeesActiveVictim(await api('GET', `/api/locations/${victimCompanyId}`, { token: tokens.agentTickets }));
    assertSeesActiveVictim(await api('GET', `/api/locations/${victimCompanyId}`, { token: tokens.superAdmin }));
    assertSeesActiveVictim(
        await api('GET', `/api/depositarios?companyId=${victimCompanyId}`, { token: tokens.agent })
    );
    assertSeesActiveVictim(
        await api('GET', `/api/depositarios?companyId=${victimCompanyId}`, { token: tokens.superAdmin })
    );
});

test('an admin without depositario access cannot read another company locations', async () => {
    const blocked = await api('GET', `/api/depositarios?companyId=${victimCompanyId}`, {
        token: tokens.limitedAdmin,
    });
    assert.equal(blocked.status, 403);
    assertNoVictim(blocked.json);

    assertScopedToCaller(
        await api('GET', `/api/locations/${victimCompanyId}`, { token: tokens.limitedAdmin })
    );
});
