/**
 * Spec for the department directory authorization gap.
 * These tests exercise the real register, login, and department routes.
 * They fail while GET /api/departments returns every company's
 * description and company mapping to any signed-in user.
 */
const assert = require('node:assert/strict');
const { before, after, describe, test } = require('node:test');
const express = require('express');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'placeholder-jwt-secret';
process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '3306';
process.env.DB_USER = process.env.DB_USER || 'tickets_test';
process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'placeholder-db-password';
process.env.DB_NAME = process.env.DB_NAME || 'tickets_authz_test';
process.env.NODE_ENV = 'test';

const pool = require('../src/config/db');
const authRoutes = require('../src/routes/authRoutes');
const departmentRoutes = require('../src/routes/departmentRoutes');
const publicDataRoutes = require('../src/routes/publicDataRoutes');
const bcrypt = require('bcryptjs');
const { PERMISSION_KEYS: P, LIMITED_ADMIN_PRESET, LIMITED_AGENT_PRESET } = require('../src/constants/permissions');

const PASSWORD = 'placeholder-password';

const FOREIGN_DESCRIPTION = 'CONTOSO-VAULT-ACCESS-NOTES';
const THIRD_DESCRIPTION = 'FABRIKAM-WARD-NOTES';
const OWN_DESCRIPTION = 'NORTHWIND-PAYROLL-NOTES';
const OWN_DEPT_DESCRIPTION = 'NORTHWIND-DOCK-NOTES';

const ids = {};
let baseUrl;
let server;

function buildApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/departments', departmentRoutes);
    app.use('/api/public', publicDataRoutes);
    // Same status handling as backend/src/app.js error middleware.
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        res.status(statusCode).json({ success: false, message: err.message || 'Error interno del servidor.' });
    });
    return app;
}

async function api(method, path, { token, body } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
            'content-type': 'application/json',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed;
    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = text;
    }
    return { status: response.status, body: parsed };
}

async function insertUser({ username, email, role, companyId, departmentId, superAdmin = 0, permissions = null }) {
    const hash = await bcrypt.hash(PASSWORD, 10);
    const [result] = await pool.execute(
        `INSERT INTO users
            (username, email, password, role, company_id, department_id, first_name, last_name, is_active, is_super_admin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [username, email, hash, role, companyId, departmentId, username, 'Test', superAdmin]
    );
    if (permissions && permissions.length) {
        for (const key of permissions) {
            await pool.execute(
                'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
                [result.insertId, key]
            );
        }
    }
    return result.insertId;
}

async function login(email) {
    const response = await api('POST', '/api/auth/login', { body: { email, password: PASSWORD } });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.ok(response.body.token);
    return response.body.token;
}

function rowsOf(body) {
    assert.equal(body && body.success, true);
    assert.ok(Array.isArray(body.data));
    return body.data;
}

function serialized(rows) {
    return JSON.stringify(rows);
}

describe('department list authorization', { concurrency: 1 }, () => {
    before(async () => {
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS companies (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            ) ENGINE=InnoDB
        `);
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS departments (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                description TEXT NULL,
                company_id INT NULL
            ) ENGINE=InnoDB
        `);
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(255) NOT NULL,
                email VARCHAR(255) NOT NULL,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(32) NOT NULL,
                department_id INT NULL,
                company_id INT NULL,
                first_name VARCHAR(255) NULL,
                last_name VARCHAR(255) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                activation_token VARCHAR(255) NULL,
                activation_token_expires DATETIME NULL,
                is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
                supplier_invitation_token VARCHAR(255) NULL,
                supplier_invitation_expires DATETIME NULL,
                supplier_rubro VARCHAR(255) NULL,
                fcm_token VARCHAR(512) NULL,
                UNIQUE KEY uniq_username (username),
                UNIQUE KEY uniq_email (email)
            ) ENGINE=InnoDB
        `);
        await pool.execute(`
            CREATE TABLE IF NOT EXISTS user_permissions (
                user_id INT NOT NULL,
                permission_key VARCHAR(64) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, permission_key)
            ) ENGINE=InnoDB
        `);

        await pool.execute('DELETE FROM user_permissions');
        await pool.execute('DELETE FROM users');
        await pool.execute('DELETE FROM departments');
        await pool.execute('DELETE FROM companies');

        const [northwind] = await pool.execute(
            'INSERT INTO companies (name, is_active) VALUES (?, 1)',
            ['Northwind Logistics']
        );
        const [contoso] = await pool.execute(
            'INSERT INTO companies (name, is_active) VALUES (?, 1)',
            ['Contoso Retail']
        );
        const [fabrikam] = await pool.execute(
            'INSERT INTO companies (name, is_active) VALUES (?, 1)',
            ['Fabrikam Health']
        );
        ids.northwind = northwind.insertId;
        ids.contoso = contoso.insertId;
        ids.fabrikam = fabrikam.insertId;

        const [reception] = await pool.execute(
            'INSERT INTO departments (name, description, company_id) VALUES (?, ?, ?)',
            ['Recepcion', OWN_DEPT_DESCRIPTION, ids.northwind]
        );
        const [payroll] = await pool.execute(
            'INSERT INTO departments (name, description, company_id) VALUES (?, ?, ?)',
            ['Nomina', OWN_DESCRIPTION, ids.northwind]
        );
        const [treasury] = await pool.execute(
            'INSERT INTO departments (name, description, company_id) VALUES (?, ?, ?)',
            ['Tesoreria', FOREIGN_DESCRIPTION, ids.contoso]
        );
        const [clinic] = await pool.execute(
            'INSERT INTO departments (name, description, company_id) VALUES (?, ?, ?)',
            ['Clinica', THIRD_DESCRIPTION, ids.fabrikam]
        );
        ids.reception = reception.insertId;
        ids.payroll = payroll.insertId;
        ids.treasury = treasury.insertId;
        ids.clinic = clinic.insertId;

        ids.supplier = await insertUser({
            username: 'suppliercaller',
            email: 'suppliercaller@example.test',
            role: 'supplier',
            companyId: null,
            departmentId: ids.reception,
        });
        ids.boss = await insertUser({
            username: 'bosscaller',
            email: 'bosscaller@example.test',
            role: 'boss',
            companyId: ids.northwind,
            departmentId: ids.reception,
        });
        ids.purchasing = await insertUser({
            username: 'purchasingcaller',
            email: 'purchasingcaller@example.test',
            role: 'purchasing',
            companyId: ids.northwind,
            departmentId: ids.treasury,
        });
        ids.superAdmin = await insertUser({
            username: 'superadmincaller',
            email: 'superadmincaller@example.test',
            role: 'admin',
            companyId: ids.northwind,
            departmentId: ids.reception,
            superAdmin: 1,
        });
        ids.adminView = await insertUser({
            username: 'adminviewcaller',
            email: 'adminviewcaller@example.test',
            role: 'admin',
            companyId: ids.northwind,
            departmentId: ids.reception,
            permissions: [P.COMPANIES_VIEW],
        });
        ids.adminManage = await insertUser({
            username: 'adminmanagecaller',
            email: 'adminmanagecaller@example.test',
            role: 'admin',
            companyId: ids.northwind,
            departmentId: ids.reception,
            permissions: [P.COMPANIES_MANAGE],
        });
        ids.limitedAdmin = await insertUser({
            username: 'limitedadmincaller',
            email: 'limitedadmincaller@example.test',
            role: 'admin',
            companyId: ids.northwind,
            departmentId: ids.reception,
            permissions: [...LIMITED_ADMIN_PRESET],
        });
        ids.agentCompanies = await insertUser({
            username: 'agentcompaniescaller',
            email: 'agentcompaniescaller@example.test',
            role: 'agent',
            companyId: ids.northwind,
            departmentId: ids.reception,
            permissions: [P.COMPANIES_VIEW],
        });
        ids.defaultAgent = await insertUser({
            username: 'defaultagentcaller',
            email: 'defaultagentcaller@example.test',
            role: 'agent',
            companyId: ids.northwind,
            departmentId: ids.reception,
        });
        ids.limitedAgent = await insertUser({
            username: 'limitedagentcaller',
            email: 'limitedagentcaller@example.test',
            role: 'agent',
            companyId: ids.northwind,
            departmentId: ids.reception,
            permissions: [...LIMITED_AGENT_PRESET],
        });

        server = buildApp().listen(0, '127.0.0.1');
        await new Promise((resolve) => server.once('listening', resolve));
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
    });

    after(async () => {
        if (server) {
            await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
        }
        await pool.end();
    });

    test('public signup list exposes names only, without descriptions or company linkage', async () => {
        const response = await api('GET', '/api/public/departments');
        assert.equal(response.status, 200);
        const rows = rowsOf(response.body);
        assert.ok(rows.some((row) => row.name === 'Tesoreria'));
        assert.ok(rows.some((row) => row.name === 'Recepcion'));
        for (const row of rows) {
            assert.deepEqual(Object.keys(row).sort(), ['id', 'name']);
        }
        const blob = serialized(rows);
        assert.equal(blob.includes(FOREIGN_DESCRIPTION), false);
        assert.equal(blob.includes(OWN_DESCRIPTION), false);
        assert.equal(blob.includes('Contoso Retail'), false);
        assert.equal(blob.includes('company_id'), false);
    });

    test('a newly registered client cannot read another company through the department list', async () => {
        const registered = await api('POST', '/api/auth/register', {
            body: {
                firstName: 'Ada',
                lastName: 'Client',
                email: 'adaclient@example.test',
                password: PASSWORD,
                company_id: ids.northwind,
                department_id: ids.reception,
            },
        });
        assert.equal(registered.status, 201, JSON.stringify(registered.body));

        const token = await login('adaclient@example.test');
        const listed = await api('GET', '/api/departments', { token });
        assert.equal(listed.status, 200, JSON.stringify(listed.body));
        const rows = rowsOf(listed.body);
        const names = rows.map((row) => row.name);

        assert.ok(names.includes('Recepcion'));
        assert.ok(names.includes('Nomina'));
        assert.equal(names.includes('Tesoreria'), false);
        assert.equal(names.includes('Clinica'), false);

        const blob = serialized(rows);
        assert.equal(blob.includes(FOREIGN_DESCRIPTION), false);
        assert.equal(blob.includes(THIRD_DESCRIPTION), false);
        assert.equal(blob.includes('Contoso Retail'), false);
        assert.equal(blob.includes('Fabrikam Health'), false);
        assert.equal(blob.includes(OWN_DESCRIPTION), false);
        assert.equal(blob.includes(OWN_DEPT_DESCRIPTION), false);
        for (const row of rows) {
            assert.ok(row.description == null || row.description === '');
            assert.equal(Number(row.company_id), ids.northwind);
        }

        const other = await api('GET', `/api/departments/${ids.treasury}`, { token });
        assert.equal(other.status, 403);
        const own = await api('GET', `/api/departments/${ids.payroll}`, { token });
        assert.equal(own.status, 200);
        assert.equal(own.body.data.company_id, ids.northwind);
        assert.equal(own.body.data.description, OWN_DESCRIPTION);
    });

    test('a supplier token cannot read another company through the department list', async () => {
        const token = await login('suppliercaller@example.test');
        const listed = await api('GET', '/api/departments', { token });
        assert.equal(listed.status, 200, JSON.stringify(listed.body));
        const rows = rowsOf(listed.body);
        assert.deepEqual(rows.map((row) => row.name).sort(), ['Recepcion']);
        const blob = serialized(rows);
        assert.equal(blob.includes(FOREIGN_DESCRIPTION), false);
        assert.equal(blob.includes(OWN_DESCRIPTION), false);
        assert.equal(blob.includes(OWN_DEPT_DESCRIPTION), false);
        assert.equal(blob.includes('Contoso Retail'), false);
        for (const row of rows) {
            assert.ok(row.description == null || row.description === '');
        }

        const other = await api('GET', `/api/departments/${ids.treasury}`, { token });
        assert.equal(other.status, 403);
        const own = await api('GET', `/api/departments/${ids.reception}`, { token });
        assert.equal(own.status, 200);
    });

    test('a boss token cannot read another company through the department list', async () => {
        const token = await login('bosscaller@example.test');
        const listed = await api('GET', '/api/departments', { token });
        assert.equal(listed.status, 200, JSON.stringify(listed.body));
        const rows = rowsOf(listed.body);
        const names = rows.map((row) => row.name).sort();
        assert.deepEqual(names, ['Nomina', 'Recepcion']);
        const blob = serialized(rows);
        assert.equal(blob.includes(FOREIGN_DESCRIPTION), false);
        assert.equal(blob.includes(THIRD_DESCRIPTION), false);
        assert.equal(blob.includes('Contoso Retail'), false);
        for (const row of rows) {
            assert.equal(Number(row.company_id), ids.northwind);
        }

        const other = await api('GET', `/api/departments/${ids.clinic}`, { token });
        assert.equal(other.status, 403);
    });

    test('a purchasing token sees only the company check used by the single-department lookup', async () => {
        const token = await login('purchasingcaller@example.test');
        const listed = await api('GET', '/api/departments', { token });
        assert.equal(listed.status, 200, JSON.stringify(listed.body));
        const rows = rowsOf(listed.body);
        const names = rows.map((row) => row.name).sort();
        assert.deepEqual(names, ['Nomina', 'Recepcion', 'Tesoreria']);
        assert.equal(serialized(rows).includes(THIRD_DESCRIPTION), false);
        assert.equal(serialized(rows).includes('Fabrikam Health'), false);
        assert.equal(names.includes('Clinica'), false);

        const third = await api('GET', `/api/departments/${ids.clinic}`, { token });
        assert.equal(third.status, 403);
        const assigned = await api('GET', `/api/departments/${ids.treasury}`, { token });
        assert.equal(assigned.status, 200);
        assert.equal(assigned.body.data.id, ids.treasury);
    });

    test('an administrator or agent with the companies permission still receives every department', async () => {
        for (const email of [
            'superadmincaller@example.test',
            'adminviewcaller@example.test',
            'adminmanagecaller@example.test',
            'agentcompaniescaller@example.test',
        ]) {
            const token = await login(email);
            const listed = await api('GET', '/api/departments', { token });
            assert.equal(listed.status, 200, `${email} ${JSON.stringify(listed.body)}`);
            const rows = rowsOf(listed.body);
            const blob = serialized(rows);
            assert.ok(blob.includes(FOREIGN_DESCRIPTION), email);
            assert.ok(blob.includes(THIRD_DESCRIPTION), email);
            assert.ok(blob.includes(OWN_DESCRIPTION), email);
            assert.ok(rows.some((row) => row.name === 'Tesoreria' && row.company_name === 'Contoso Retail'), email);
            assert.ok(rows.some((row) => row.name === 'Clinica' && Number(row.company_id) === ids.fabrikam), email);
        }
    });

    test('staff without the companies permission cannot read another company through the department list', async () => {
        for (const email of [
            'limitedadmincaller@example.test',
            'defaultagentcaller@example.test',
            'limitedagentcaller@example.test',
        ]) {
            const token = await login(email);
            const listed = await api('GET', '/api/departments', { token });
            assert.equal(listed.status, 200, `${email} ${JSON.stringify(listed.body)}`);
            const rows = rowsOf(listed.body);
            const names = rows.map((row) => row.name);
            assert.ok(names.includes('Recepcion'), email);
            assert.ok(names.includes('Nomina'), email);
            assert.equal(names.includes('Tesoreria'), false, email);
            assert.equal(names.includes('Clinica'), false, email);
            const blob = serialized(rows);
            assert.equal(blob.includes(FOREIGN_DESCRIPTION), false, email);
            assert.equal(blob.includes(THIRD_DESCRIPTION), false, email);
            assert.equal(blob.includes('Contoso Retail'), false, email);
            for (const row of rows) {
                assert.equal(Number(row.company_id), ids.northwind, email);
            }
        }
    });

    test('the department list rejects a caller with no token', async () => {
        const response = await api('GET', '/api/departments');
        assert.equal(response.status, 401);
        assert.equal(response.body.code, 'NO_TOKEN');
    });
});
