/**
 * Authorization spec for GET /api/depositarios/metrics.
 *
 * The route must use the same role and permission check as the depositary
 * list (admin, agent, client, boss, purchasing; staff need depositarios.view
 * or, for agents, tickets.view). Callers who are not staff (admin/agent)
 * receive only overdue depositaries of their own company. A caller with no
 * company receives an empty overdue list.
 *
 * These tests fail while any signed-in user can read every company's
 * overdue alias and company name.
 */
const assert = require('assert/strict');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { after, before, describe, test } = require('node:test');

const DB_NAME = 'tickets_metrics_auth';
const DB_USER = 'metrics_auth';
const NORTHWIND = 'Northwind Logistics';
const CONTOSO = 'Contoso Retail';
const OWN_OVERDUE = 'NW-OVERDUE';
const FOREIGN_OVERDUE = 'CS-OVERDUE';
const OWN_RECENT = 'NW-RECENT';
const FOREIGN_INACTIVE = 'CS-INACTIVE';

const dbPassword = crypto.randomBytes(18).toString('hex');
process.env.DB_HOST = '127.0.0.1';
process.env.DB_USER = DB_USER;
process.env.DB_PASSWORD = dbPassword;
process.env.DB_NAME = DB_NAME;
process.env.DB_PORT = '3306';
process.env.JWT_SECRET = crypto.randomBytes(24).toString('hex');

function provisionDatabase() {
    const sql = `
        CREATE DATABASE IF NOT EXISTS ${DB_NAME};
        CREATE USER IF NOT EXISTS '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${dbPassword}';
        ALTER USER '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${dbPassword}';
        GRANT ALL PRIVILEGES ON ${DB_NAME}.* TO '${DB_USER}'@'127.0.0.1';
        FLUSH PRIVILEGES;
    `;
    execFileSync('sudo', ['mysql', '--socket=/var/run/mysqld/mysqld.sock', '-e', sql], {
        stdio: 'pipe',
    });
}

function buildApp() {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/auth', require('../src/routes/authRoutes'));
    app.use('/api/depositarios', require('../src/routes/depositarioRoutes'));
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        res.status(statusCode).json({
            success: false,
            message: err.message || 'Error interno del servidor.',
        });
    });
    return app;
}

async function createSchema(pool) {
    await pool.query('DROP TABLE IF EXISTS user_permissions, mantenimientos, depositarios, users, companies');
    await pool.query(`
        CREATE TABLE companies (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL
        )
    `);
    await pool.query(`
        CREATE TABLE users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(255) NOT NULL UNIQUE,
            email VARCHAR(255) NOT NULL,
            password VARCHAR(255) NOT NULL,
            role ENUM('admin', 'agent', 'client', 'boss', 'purchasing', 'supplier') NOT NULL DEFAULT 'client',
            company_id INT NULL,
            department_id INT NULL,
            first_name VARCHAR(255) NULL,
            last_name VARCHAR(255) NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1,
            is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
            activation_token VARCHAR(255) NULL,
            activation_token_expires DATETIME NULL,
            supplier_invitation_token VARCHAR(64) NULL,
            supplier_invitation_expires DATETIME NULL
        )
    `);
    await pool.query(`
        CREATE TABLE user_permissions (
            user_id INT NOT NULL,
            permission_key VARCHAR(64) NOT NULL,
            PRIMARY KEY (user_id, permission_key)
        )
    `);
    await pool.query(`
        CREATE TABLE depositarios (
            id INT AUTO_INCREMENT PRIMARY KEY,
            alias VARCHAR(255) NOT NULL,
            company_id INT NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1
        )
    `);
    await pool.query(`
        CREATE TABLE mantenimientos (
            id INT AUTO_INCREMENT PRIMARY KEY,
            depositario_id INT NOT NULL,
            maintenance_date DATETIME NOT NULL
        )
    `);

    await pool.execute('INSERT INTO companies (id, name) VALUES (?, ?), (?, ?)', [
        1, NORTHWIND, 2, CONTOSO,
    ]);
    await pool.execute(
        'INSERT INTO depositarios (id, alias, company_id, is_active) VALUES (?, ?, ?, ?), (?, ?, ?, ?), (?, ?, ?, ?), (?, ?, ?, ?)',
        [
            1, OWN_OVERDUE, 1, 1,
            2, FOREIGN_OVERDUE, 2, 1,
            3, OWN_RECENT, 1, 1,
            4, FOREIGN_INACTIVE, 2, 0,
        ]
    );
    await pool.query(
        'INSERT INTO mantenimientos (depositario_id, maintenance_date) VALUES (2, DATE_SUB(NOW(), INTERVAL 40 DAY)), (3, DATE_SUB(NOW(), INTERVAL 1 DAY))'
    );
}

let baseUrl;
let server;
let pool;

function placeholderPassword() {
    return `placeholder-${crypto.randomBytes(8).toString('hex')}`;
}

async function insertUser({ username, email, role, companyId, superAdmin = 0, permissions = [] }) {
    const bcrypt = require('bcryptjs');
    const password = placeholderPassword();
    const hash = await bcrypt.hash(password, 10);
    const [result] = await pool.execute(
        `INSERT INTO users
            (username, email, password, role, company_id, department_id, first_name, last_name, is_active, is_super_admin)
         VALUES (?, ?, ?, ?, ?, 1, 'Test', 'User', 1, ?)`,
        [username, email, hash, role, companyId, superAdmin]
    );
    for (const key of permissions) {
        await pool.execute(
            'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
            [result.insertId, key]
        );
    }
    return password;
}

async function login(email, password) {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.ok(body.token);
    return body.token;
}

async function registerClient(email, companyId) {
    const password = placeholderPassword();
    const response = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            firstName: 'Nuevo',
            lastName: 'Cliente',
            email,
            password,
            company_id: companyId,
            department_id: 1,
        }),
    });
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
    return login(email, password);
}

async function getMetrics(token, query = '') {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${baseUrl}/api/depositarios/metrics${query}`, { headers });
    const body = await response.json();
    return { status: response.status, body };
}

function aliasesOf(body) {
    const list = body?.data?.criticalList;
    assert.ok(Array.isArray(list), `criticalList missing: ${JSON.stringify(body)}`);
    return list.map((row) => row.alias).sort();
}

function assertNoLeak(body) {
    const blob = JSON.stringify(body);
    assert.equal(blob.includes(OWN_OVERDUE), false);
    assert.equal(blob.includes(FOREIGN_OVERDUE), false);
    assert.equal(blob.includes(OWN_RECENT), false);
    assert.equal(blob.includes(FOREIGN_INACTIVE), false);
    assert.equal(blob.includes(NORTHWIND), false);
    assert.equal(blob.includes(CONTOSO), false);
}

describe('GET /api/depositarios/metrics authorization', () => {
    before(async () => {
        provisionDatabase();
        pool = require('../src/config/db');
        await createSchema(pool);
        const app = buildApp();
        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', resolve);
        });
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
        if (server) {
            await new Promise((resolve, reject) => {
                server.close((err) => (err ? reject(err) : resolve()));
            });
        }
        if (pool) await pool.end();
    });

    test('anonymous caller is rejected and learns no depositary', async () => {
        const { status, body } = await getMetrics(null);
        assert.equal(status, 401);
        assertNoLeak(body);
    });

    test('supplier is rejected and learns no depositary', async () => {
        const email = 'supplier@example.test';
        const password = await insertUser({
            username: 'supplier1',
            email,
            role: 'supplier',
            companyId: 1,
        });
        const token = await login(email, password);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 403);
        assertNoLeak(body);
    });

    test('self-registered client of another company sees only that company overdue list', async () => {
        const token = await registerClient('northwind.client@example.test', 1);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 200);
        assert.deepEqual(aliasesOf(body), [OWN_OVERDUE]);
        const row = body.data.criticalList[0];
        assert.equal(row.company_name, NORTHWIND);
        assert.equal(JSON.stringify(body).includes(CONTOSO), false);
        assert.equal(JSON.stringify(body).includes(FOREIGN_OVERDUE), false);
    });

    test('client cannot widen scope with companyId of another company', async () => {
        const token = await registerClient('northwind.bypass@example.test', 1);
        const { status, body } = await getMetrics(token, '?companyId=2');
        assert.equal(status, 200);
        assert.deepEqual(aliasesOf(body), [OWN_OVERDUE]);
        assert.equal(JSON.stringify(body).includes(CONTOSO), false);
        assert.equal(JSON.stringify(body).includes(FOREIGN_OVERDUE), false);
    });

    test('self-registered client of a company with no machines sees an empty overdue list', async () => {
        const token = await registerClient('unrelated.client@example.test', 999);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 200);
        assert.deepEqual(aliasesOf(body), []);
        assert.equal(JSON.stringify(body).includes(NORTHWIND), false);
        assert.equal(JSON.stringify(body).includes(CONTOSO), false);
        assert.equal(JSON.stringify(body).includes(OWN_OVERDUE), false);
        assert.equal(JSON.stringify(body).includes(FOREIGN_OVERDUE), false);
    });

    test('client with no company sees an empty overdue list', async () => {
        const email = 'nocompany.client@example.test';
        const password = await insertUser({
            username: 'nocompany',
            email,
            role: 'client',
            companyId: null,
        });
        const token = await login(email, password);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 200);
        assert.deepEqual(aliasesOf(body), []);
        assertNoLeak(body);
    });

    test('boss sees only the overdue list of their company', async () => {
        const email = 'boss@example.test';
        const password = await insertUser({
            username: 'boss1',
            email,
            role: 'boss',
            companyId: 2,
        });
        const token = await login(email, password);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 200);
        assert.deepEqual(aliasesOf(body), [FOREIGN_OVERDUE]);
        assert.equal(body.data.criticalList[0].company_name, CONTOSO);
        assert.equal(JSON.stringify(body).includes(NORTHWIND), false);
        assert.equal(JSON.stringify(body).includes(OWN_OVERDUE), false);
    });

    test('purchasing sees only the overdue list of their company', async () => {
        const email = 'purchasing@example.test';
        const password = await insertUser({
            username: 'purchasing1',
            email,
            role: 'purchasing',
            companyId: 1,
        });
        const token = await login(email, password);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 200);
        assert.deepEqual(aliasesOf(body), [OWN_OVERDUE]);
        assert.equal(JSON.stringify(body).includes(CONTOSO), false);
        assert.equal(JSON.stringify(body).includes(FOREIGN_OVERDUE), false);
    });

    test('admin without depositarios.view is rejected', async () => {
        const email = 'limited.admin@example.test';
        const password = await insertUser({
            username: 'limitedadmin',
            email,
            role: 'admin',
            companyId: null,
            permissions: ['dashboard.view'],
        });
        const token = await login(email, password);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 403);
        assertNoLeak(body);
    });

    test('admin with depositarios.view sees every overdue depositary', async () => {
        const email = 'depositary.admin@example.test';
        const password = await insertUser({
            username: 'depadmin',
            email,
            role: 'admin',
            companyId: 1,
            permissions: ['depositarios.view'],
        });
        const token = await login(email, password);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 200);
        assert.deepEqual(aliasesOf(body), [FOREIGN_OVERDUE, OWN_OVERDUE]);
        const companies = body.data.criticalList.map((row) => row.company_name).sort();
        assert.deepEqual(companies, [CONTOSO, NORTHWIND]);
    });

    test('super admin sees every overdue depositary', async () => {
        const email = 'super.admin@example.test';
        const password = await insertUser({
            username: 'superadmin',
            email,
            role: 'admin',
            companyId: null,
            superAdmin: 1,
        });
        const token = await login(email, password);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 200);
        assert.deepEqual(aliasesOf(body), [FOREIGN_OVERDUE, OWN_OVERDUE]);
    });

    test('agent with only tickets.view sees every overdue depositary', async () => {
        const email = 'agent.tickets@example.test';
        const password = await insertUser({
            username: 'agenttickets',
            email,
            role: 'agent',
            companyId: 1,
            permissions: ['tickets.view'],
        });
        const token = await login(email, password);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 200);
        assert.deepEqual(aliasesOf(body), [FOREIGN_OVERDUE, OWN_OVERDUE]);
    });

    test('agent whose stored permissions omit depositary and ticket view is rejected', async () => {
        const email = 'agent.other@example.test';
        const password = await insertUser({
            username: 'agentother',
            email,
            role: 'agent',
            companyId: 1,
            permissions: ['purchases.view'],
        });
        const token = await login(email, password);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 403);
        assertNoLeak(body);
    });

    test('agent with no stored permissions keeps the default depositary view', async () => {
        const email = 'agent.default@example.test';
        const password = await insertUser({
            username: 'agentdefault',
            email,
            role: 'agent',
            companyId: 1,
        });
        const token = await login(email, password);
        const { status, body } = await getMetrics(token);
        assert.equal(status, 200);
        assert.deepEqual(aliasesOf(body), [FOREIGN_OVERDUE, OWN_OVERDUE]);
    });
});
