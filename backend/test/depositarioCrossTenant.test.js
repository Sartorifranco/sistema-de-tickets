'use strict';

/**
 * Cross-tenant depositary directory.
 *
 * These tests exercise the HTTP path a stranger can use: public company and
 * department lists, public registration, login, then the depositary reads that
 * client, boss, and purchasing accounts are allowed to call.
 *
 * They describe the secure behavior. They fail while a signed-in client, boss,
 * or purchasing user can read another company's depositaries.
 *
 * Run (MariaDB/MySQL listening on 127.0.0.1, user tickets_test, password
 * placeholder-password, database tickets_depositario_test):
 *   node --test test/depositarioCrossTenant.test.js
 *
 * Staff-only reads that use the same tables but are not granted to client,
 * boss, or purchasing are not covered here: getDepositaryReports,
 * getMapData, getDepositaryAnalysis, and getMaintenanceHistory.
 */

const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const DB_PASSWORD = 'placeholder-password';
const ACCOUNT_PASSWORD = 'placeholder-password';
const JWT_SECRET = 'placeholder-jwt-secret';

process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '3306';
process.env.DB_USER = process.env.DB_USER || 'tickets_test';
process.env.DB_PASSWORD = process.env.DB_PASSWORD || DB_PASSWORD;
process.env.DB_NAME = process.env.DB_NAME || 'tickets_depositario_test';
process.env.JWT_SECRET = process.env.JWT_SECRET || JWT_SECRET;
process.env.EMAIL_HOST = '';
process.env.EMAIL_USER = '';
process.env.EMAIL_PASS = '';

const OWN = {
    company: 'Empresa Alfa',
    department: 'Deposito Alfa',
    alias: 'Equipo Alfa',
    serial: 'SN-ALFA-001',
    owner: 'Propietario Alfa',
    address: 'Calle Falsa 100',
    lat: -31.4201,
    lng: -64.1882,
};

const FOREIGN = {
    company: 'Empresa Beta',
    department: 'Deposito Beta',
    alias: 'Equipo Beta',
    serial: 'SN-BETA-002',
    owner: 'Propietario Beta',
    address: 'Avenida Inventada 200',
    lat: -32.8895,
    lng: -68.8458,
};

const INACTIVE = {
    alias: 'Equipo Beta Inactivo',
    serial: 'SN-BETA-INACTIVE',
    owner: 'Propietario Inactivo',
    address: 'Calle Cerrada 9',
};

let server;
let baseUrl;
let pool;
let ownCompanyId;
let foreignCompanyId;

function sensitive(row) {
    return {
        alias: row && row.alias,
        serial_number: row && row.serial_number,
        owner: row && row.owner,
        address: row && row.address,
        lat: row && row.lat,
        lng: row && row.lng,
        company_id: row && row.company_id,
        company_name: row && row.company_name,
    };
}

function isForeign(row) {
    if (!row) return false;
    return row.serial_number === FOREIGN.serial
        || row.alias === FOREIGN.alias
        || row.serial_number === INACTIVE.serial
        || Number(row.company_id) === Number(foreignCompanyId)
        || row.company_name === FOREIGN.company;
}

async function request(method, path, { token, body } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
            'content-type': 'application/json',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = null;
    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = { raw: text };
    }
    return { status: response.status, body: parsed };
}

async function registerLogin(label, role) {
    const registered = await request('POST', '/api/auth/register', {
        body: {
            firstName: label,
            lastName: 'Tenant',
            email: `${label}@example.test`,
            password: ACCOUNT_PASSWORD,
            company_id: ownCompanyId,
            department_id: (await pool.execute(
                'SELECT id FROM departments WHERE company_id = ? LIMIT 1',
                [ownCompanyId]
            ))[0][0].id,
        },
    });
    assert.equal(
        registered.status,
        201,
        `public registration for ${label} failed: ${JSON.stringify(registered.body)}`
    );

    if (role !== 'client') {
        await pool.execute('UPDATE users SET role = ?, is_super_admin = 0 WHERE email = ?', [
            role,
            `${label}@example.test`,
        ]);
    }

    const loggedIn = await request('POST', '/api/auth/login', {
        body: { email: `${label}@example.test`, password: ACCOUNT_PASSWORD },
    });
    assert.equal(loggedIn.status, 200, `login for ${label} failed: ${JSON.stringify(loggedIn.body)}`);
    assert.equal(loggedIn.body.user.role, role);
    assert.equal(Number(loggedIn.body.user.company_id), Number(ownCompanyId));
    assert.ok(loggedIn.body.token, 'login did not return an access token');
    return loggedIn.body.token;
}

function assertOwnDirectoryRow(rows) {
    const own = rows.find((row) => row.serial_number === OWN.serial);
    assert.ok(own, `caller company depositary missing from ${JSON.stringify(rows.map(sensitive))}`);
    assert.equal(own.alias, OWN.alias);
    assert.equal(own.owner, OWN.owner);
    assert.equal(own.address, OWN.address);
    assert.ok(Math.abs(Number(own.lat) - OWN.lat) < 0.0001);
    assert.ok(Math.abs(Number(own.lng) - OWN.lng) < 0.0001);
    assert.equal(Number(own.company_id), Number(ownCompanyId));
}

async function assertDirectoryScoped(token, role) {
    const failures = [];
    const check = async (label, path, expectOwn) => {
        const response = await request('GET', path, { token });
        if (response.status !== 200) {
            failures.push(`${label} status ${response.status}: ${JSON.stringify(response.body)}`);
            return;
        }
        const rows = response.body.data || [];
        if (expectOwn) {
            try {
                assertOwnDirectoryRow(rows);
            } catch (error) {
                failures.push(`${label} own company: ${error.message}`);
            }
        }
        const leaked = rows.filter(isForeign);
        if (leaked.length) {
            failures.push(`${label} returned another company's depositary ${JSON.stringify(leaked.map(sensitive))}`);
        }
    };

    await check(`${role} GET /api/depositarios`, '/api/depositarios', true);
    await check(
        `${role} GET /api/depositarios?companyId=${foreignCompanyId}`,
        `/api/depositarios?companyId=${foreignCompanyId}`,
        true
    );
    await check(
        `${role} GET /api/depositarios?search=${FOREIGN.serial}`,
        `/api/depositarios?search=${encodeURIComponent(FOREIGN.serial)}`,
        false
    );
    assert.equal(failures.length, 0, failures.join('\n'));
}

before(async () => {
    const mysql = require('mysql2/promise');
    const bootstrap = await mysql.createConnection({
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT),
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        multipleStatements: true,
    });
    await bootstrap.query(`CREATE DATABASE IF NOT EXISTS \`${process.env.DB_NAME}\``);
    await bootstrap.query(`USE \`${process.env.DB_NAME}\``);
    await bootstrap.query(`
        DROP TABLE IF EXISTS user_permissions;
        DROP TABLE IF EXISTS mantenimientos;
        DROP TABLE IF EXISTS tickets;
        DROP TABLE IF EXISTS depositarios;
        DROP TABLE IF EXISTS users;
        DROP TABLE IF EXISTS departments;
        DROP TABLE IF EXISTS companies;

        CREATE TABLE companies (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE departments (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            description VARCHAR(255) NULL,
            company_id INT NOT NULL
        );
        CREATE TABLE users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(255) NOT NULL,
            email VARCHAR(255) NOT NULL,
            password VARCHAR(255) NOT NULL,
            role VARCHAR(32) NOT NULL,
            company_id INT NULL,
            department_id INT NULL,
            first_name VARCHAR(255) NULL,
            last_name VARCHAR(255) NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1,
            is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
            activation_token VARCHAR(255) NULL,
            activation_token_expires DATETIME NULL,
            supplier_invitation_token VARCHAR(255) NULL,
            UNIQUE KEY uq_username (username),
            UNIQUE KEY uq_email (email)
        );
        CREATE TABLE user_permissions (
            user_id INT NOT NULL,
            permission_key VARCHAR(64) NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, permission_key)
        );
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
            is_active TINYINT(1) NOT NULL DEFAULT 1
        );
        CREATE TABLE mantenimientos (
            id INT AUTO_INCREMENT PRIMARY KEY,
            depositario_id INT NOT NULL,
            maintenance_date DATETIME NULL,
            bill_counter INT NULL,
            usage_delta INT NULL
        );
        CREATE TABLE tickets (
            id INT AUTO_INCREMENT PRIMARY KEY,
            depositario_id INT NULL,
            status VARCHAR(32) NULL,
            title VARCHAR(255) NULL
        );
    `);

    const [ownCompany] = await bootstrap.query('INSERT INTO companies (name, is_active) VALUES (?, 1)', [OWN.company]);
    const [foreignCompany] = await bootstrap.query('INSERT INTO companies (name, is_active) VALUES (?, 1)', [FOREIGN.company]);
    ownCompanyId = ownCompany.insertId;
    foreignCompanyId = foreignCompany.insertId;
    await bootstrap.query(
        'INSERT INTO departments (name, company_id) VALUES (?, ?), (?, ?)',
        [OWN.department, ownCompanyId, FOREIGN.department, foreignCompanyId]
    );

    const insertDepositario = `
        INSERT INTO depositarios (
            alias, company_id, serial_number, owner, address, lat, lng, maintenance_freq, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 30, ?)
    `;
    await bootstrap.query(insertDepositario, [
        OWN.alias, ownCompanyId, OWN.serial, OWN.owner, OWN.address, OWN.lat, OWN.lng, 1,
    ]);
    await bootstrap.query(insertDepositario, [
        FOREIGN.alias, foreignCompanyId, FOREIGN.serial, FOREIGN.owner, FOREIGN.address, FOREIGN.lat, FOREIGN.lng, 1,
    ]);
    await bootstrap.query(insertDepositario, [
        INACTIVE.alias, foreignCompanyId, INACTIVE.serial, INACTIVE.owner, INACTIVE.address, FOREIGN.lat, FOREIGN.lng, 0,
    ]);
    await bootstrap.end();

    pool = require('../src/config/db');
    const authRoutes = require('../src/routes/authRoutes');
    const depositarioRoutes = require('../src/routes/depositarioRoutes');
    const publicDataRoutes = require('../src/routes/publicDataRoutes');
    const dataRoutes = require('../src/routes/dataRoutes');

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/depositarios', depositarioRoutes);
    app.use('/api/public', publicDataRoutes);
    app.use('/api', dataRoutes);
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        res.status(statusCode).json({ success: false, message: err.message || 'Error interno del servidor.' });
    });

    await new Promise((resolve) => {
        server = app.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
    if (server) {
        await new Promise((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
        });
    }
    if (pool) await pool.end();
});

test('public registration lists are available without a token', async () => {
    const companies = await request('GET', '/api/public/companies');
    const departments = await request('GET', '/api/public/departments');
    assert.equal(companies.status, 200);
    assert.equal(departments.status, 200);
    assert.ok(companies.body.data.some((company) => Number(company.id) === Number(ownCompanyId)));
    assert.ok(companies.body.data.some((company) => Number(company.id) === Number(foreignCompanyId)));
    assert.ok(departments.body.data.length >= 1);
});

test('anonymous callers cannot read the depositary directory', async () => {
    const response = await request('GET', '/api/depositarios');
    assert.equal(response.status, 401);
    assert.equal(response.body && response.body.code, 'NO_TOKEN');
});

test('a client registered in public registration only sees their company depositaries', async () => {
    const companies = await request('GET', '/api/public/companies');
    const departments = await request('GET', '/api/public/departments');
    assert.equal(companies.status, 200);
    assert.equal(departments.status, 200);
    const company = companies.body.data.find((row) => row.name === OWN.company);
    const department = departments.body.data[0];
    assert.ok(company && department, 'public registration data did not include a company and a department');

    const registered = await request('POST', '/api/auth/register', {
        body: {
            firstName: 'Cliente',
            lastName: 'Publico',
            email: 'cliente.publico@example.test',
            password: ACCOUNT_PASSWORD,
            company_id: company.id,
            department_id: department.id,
        },
    });
    assert.equal(registered.status, 201, JSON.stringify(registered.body));

    const loggedIn = await request('POST', '/api/auth/login', {
        body: { email: 'cliente.publico@example.test', password: ACCOUNT_PASSWORD },
    });
    assert.equal(loggedIn.status, 200, JSON.stringify(loggedIn.body));
    assert.equal(loggedIn.body.user.role, 'client');
    await assertDirectoryScoped(loggedIn.body.token, 'client');
});

test('a boss only sees depositaries of their own company', async () => {
    const token = await registerLogin('jefe', 'boss');
    await assertDirectoryScoped(token, 'boss');
});

test('a purchasing user only sees depositaries of their own company', async () => {
    const token = await registerLogin('compras', 'purchasing');
    await assertDirectoryScoped(token, 'purchasing');
});

test('depositary metrics for a client do not include other companies', async () => {
    const token = await registerLogin('metricas', 'client');
    const response = await request('GET', '/api/depositarios/metrics', { token });
    if (response.status === 403) return;
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const data = response.body.data || {};
    const critical = data.criticalList || [];
    const leaked = critical.filter((row) => row.alias === FOREIGN.alias || row.company_name === FOREIGN.company);
    assert.equal(
        leaked.length,
        0,
        `client metrics listed another company ${JSON.stringify(leaked)}`
    );
    assert.equal(Number(data.totalDepositarios), 1);
});

test('location lookup for a client does not accept another company id', async () => {
    const token = await registerLogin('ubicaciones', 'client');
    const foreign = await request('GET', `/api/locations/${foreignCompanyId}`, { token });
    assert.notEqual(foreign.status, 500, JSON.stringify(foreign.body));
    const foreignRows = (foreign.body && foreign.body.data) || [];
    const leaked = foreignRows.filter((row) => row.serial_number === FOREIGN.serial || row.address === FOREIGN.address);
    assert.equal(
        leaked.length,
        0,
        `client locations for another company returned ${JSON.stringify(leaked)}`
    );

    const own = await request('GET', `/api/locations/${ownCompanyId}`, { token });
    assert.equal(own.status, 200, JSON.stringify(own.body));
    const ownRow = (own.body.data || []).find((row) => row.serial_number === OWN.serial);
    assert.ok(ownRow, 'caller company location missing');
    assert.equal(ownRow.alias, OWN.alias);
    assert.equal(ownRow.address, OWN.address);
});

test('an admin with depositarios.view still receives every company', async () => {
    const token = await registerLogin('adminvista', 'admin');
    const [users] = await pool.execute('SELECT id FROM users WHERE email = ?', ['adminvista@example.test']);
    await pool.execute(
        'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
        [users[0].id, 'depositarios.view']
    );
    const fresh = await request('POST', '/api/auth/login', {
        body: { email: 'adminvista@example.test', password: ACCOUNT_PASSWORD },
    });
    assert.equal(fresh.status, 200, JSON.stringify(fresh.body));

    const response = await request('GET', '/api/depositarios', { token: fresh.body.token });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const rows = response.body.data || [];
    assert.ok(rows.some((row) => row.serial_number === OWN.serial));
    assert.ok(rows.some((row) => row.serial_number === FOREIGN.serial));
});

test('an agent allowed to view tickets still receives every company', async () => {
    const token = await registerLogin('agentevista', 'agent');
    const [users] = await pool.execute('SELECT id FROM users WHERE email = ?', ['agentevista@example.test']);
    await pool.execute(
        'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
        [users[0].id, 'tickets.view']
    );
    const fresh = await request('POST', '/api/auth/login', {
        body: { email: 'agentevista@example.test', password: ACCOUNT_PASSWORD },
    });
    assert.equal(fresh.status, 200, JSON.stringify(fresh.body));

    const response = await request('GET', '/api/depositarios', { token: fresh.body.token });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const rows = response.body.data || [];
    assert.ok(rows.some((row) => row.serial_number === OWN.serial));
    assert.ok(rows.some((row) => row.serial_number === FOREIGN.serial));
    void token;
});
