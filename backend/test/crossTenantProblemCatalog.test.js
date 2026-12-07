/**
 * Spec for cross-tenant reads of the ticket support catalog.
 *
 * Fails while a signed-in client, boss, purchasing user, or supplier can read
 * another company's categories, predefined problems (title, description, and
 * routing department), or depositario locations by putting that id in the URL.
 * Passes once those roles are limited to their own company (global categories
 * stay visible) and only administrators and agents can choose another company.
 *
 * The assertions look at the body that is returned, so a check that authorizes
 * one company or category and then loads a different id still fails.
 *
 * Not covered here:
 * - backend/src/controllers/problemController.js and backend/src/routes/problemRoutes.js
 *   repeat the same queries but are not mounted from backend/src/app.js.
 * - GET /api/tickets/departments and GET /api/public/departments already return
 *   every department name without authentication on the public route.
 *
 * Run from backend/:
 *   node --test test/crossTenantProblemCatalog.test.js
 *
 * The test talks to a local MariaDB/MySQL on 127.0.0.1:3306 as user ticket_test
 * with password placeholder ticket_test_placeholder and database ticket_catalog_test.
 * It creates only that database's tables. It does not read a product .env.
 */
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.DB_HOST = '127.0.0.1';
process.env.DB_USER = 'ticket_test';
process.env.DB_PASSWORD = 'ticket_test_placeholder';
process.env.DB_NAME = 'ticket_catalog_test';
process.env.DB_PORT = '3306';
process.env.JWT_SECRET = 'test-jwt-secret-placeholder';
process.env.EMAIL_HOST = '';
process.env.EMAIL_USER = '';
process.env.EMAIL_PASS = '';
process.env.FIREBASE_CREDENTIALS = '';
process.env.BACARNET_WEBHOOK_URL = '';

const ATTACKER_COMPANY_ID = 11;
const VICTIM_COMPANY_ID = 22;
const EMPTY_COMPANY_ID = 33;
const OWN_DEPARTMENT_ID = 501;
const VICTIM_DEPARTMENT_ID = 88001;
const GLOBAL_CATEGORY_ID = 701;
const OWN_CATEGORY_ID = 702;
const VICTIM_CATEGORY_ID = 703;
const GLOBAL_PROBLEM_ID = 801;
const OWN_PROBLEM_ID = 802;
const VICTIM_PROBLEM_ID = 803;

const GLOBAL_CATEGORY = 'CATALOGO-GLOBAL';
const OWN_CATEGORY = 'CATALOGO-PROPIO-CLIENTE';
const VICTIM_CATEGORY = 'CATALOGO-PRIVADO-VICTIMA';
const GLOBAL_TITLE = 'TITULO-GLOBAL';
const OWN_TITLE = 'TITULO-PROPIO-CLIENTE';
const VICTIM_TITLE = 'TITULO-PRIVADO-VICTIMA';
const GLOBAL_DESCRIPTION = 'DESCRIPCION-GLOBAL-VISIBLE';
const OWN_DESCRIPTION = 'DESCRIPCION-PROPIA-CLIENTE';
const VICTIM_DESCRIPTION = 'DESCRIPCION-INTERNA-RUTEO-VICTIMA';
const OWN_SERIAL = 'SERIAL-PROPIO-CLIENTE';
const VICTIM_SERIAL = 'SERIAL-PRIVADO-VICTIMA';
const OWN_ADDRESS = 'DIRECCION-PROPIA-CLIENTE-1';
const VICTIM_ADDRESS = 'DIRECCION-PRIVADA-VICTIMA-742';
const PLACEHOLDER_PASSWORD = 'placeholder-password';

let server;
let pool;
let clientToken;
let emptyClientToken;
let bossToken;
let purchasingToken;
let supplierToken;
let adminToken;
let agentToken;

function request(method, urlPath, { token, body } = {}) {
    const payload = body === undefined ? null : JSON.stringify(body);
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port: server.address().port,
                path: urlPath,
                method,
                headers: {
                    Accept: 'application/json',
                    ...(payload
                        ? {
                              'Content-Type': 'application/json',
                              'Content-Length': Buffer.byteLength(payload),
                          }
                        : {}),
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
            },
            (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const raw = Buffer.concat(chunks).toString('utf8');
                    let parsed = raw;
                    try {
                        parsed = raw ? JSON.parse(raw) : null;
                    } catch {
                        parsed = raw;
                    }
                    resolve({ status: res.statusCode, body: parsed, raw });
                });
            }
        );
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

function rowsOf(res) {
    if (!res.body || typeof res.body !== 'object' || !Array.isArray(res.body.data)) return [];
    return res.body.data;
}

function assertNoVictimCatalog(res) {
    const raw = typeof res.body === 'string' ? res.body : JSON.stringify(res.body);
    const markers = [VICTIM_CATEGORY, VICTIM_TITLE, VICTIM_DESCRIPTION, VICTIM_SERIAL, VICTIM_ADDRESS];
    const leaked = markers.filter((marker) => raw.includes(marker));
    const departmentLeaked = rowsOf(res).some((row) => Number(row.department_id) === VICTIM_DEPARTMENT_ID);
    assert.equal(
        leaked.length === 0 && !departmentLeaked,
        true,
        `other-company catalog leaked: ${leaked.join(', ') || '(no text marker)'}${
            departmentLeaked ? ` department_id=${VICTIM_DEPARTMENT_ID}` : ''
        } body=${raw}`
    );
    for (const row of rowsOf(res)) {
        if (row.company_id !== undefined && row.company_id !== null) {
            assert.notEqual(Number(row.company_id), VICTIM_COMPANY_ID);
        }
        if (row.category_id !== undefined && row.category_id !== null) {
            assert.notEqual(Number(row.category_id), VICTIM_CATEGORY_ID);
        }
        if (row.department_id !== undefined && row.department_id !== null) {
            assert.notEqual(Number(row.department_id), VICTIM_DEPARTMENT_ID);
        }
        assert.notEqual(Number(row.id), VICTIM_CATEGORY_ID);
        assert.notEqual(Number(row.id), VICTIM_PROBLEM_ID);
    }
}

function assertVictimCatalogHidden(res) {
    assert.notEqual(res.status, 500);
    if (res.status === 403 || res.status === 404) {
        assertNoVictimCatalog(res);
        return;
    }
    assert.equal(res.status, 200);
    assertNoVictimCatalog(res);
}

async function login(email) {
    const res = await request('POST', '/api/auth/login', {
        body: { email, password: PLACEHOLDER_PASSWORD },
    });
    assert.equal(res.status, 200, `login ${email}: ${JSON.stringify(res.body)}`);
    assert.equal(typeof res.body.token, 'string');
    return res.body.token;
}

before(async () => {
    const mysql = require('mysql2/promise');
    const admin = await mysql.createConnection({
        host: process.env.DB_HOST,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        port: Number(process.env.DB_PORT),
        database: process.env.DB_NAME,
        multipleStatements: true,
    });
    await admin.query(`
        DROP TABLE IF EXISTS user_permissions;
        DROP TABLE IF EXISTS predefined_problems;
        DROP TABLE IF EXISTS depositarios;
        DROP TABLE IF EXISTS ticket_categories;
        DROP TABLE IF EXISTS users;
        DROP TABLE IF EXISTS departments;
        DROP TABLE IF EXISTS companies;

        CREATE TABLE companies (
            id INT NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1
        );

        CREATE TABLE departments (
            id INT NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL
        );

        CREATE TABLE users (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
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
            UNIQUE KEY uq_users_email (email),
            UNIQUE KEY uq_users_username (username)
        );

        CREATE TABLE user_permissions (
            user_id INT NOT NULL,
            permission_key VARCHAR(64) NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, permission_key),
            CONSTRAINT fk_user_permissions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE ticket_categories (
            id INT NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            company_id INT NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1,
            sort_order INT NOT NULL DEFAULT 0
        );

        CREATE TABLE predefined_problems (
            id INT NOT NULL PRIMARY KEY,
            title VARCHAR(255) NOT NULL,
            description TEXT NULL,
            category_id INT NOT NULL,
            department_id INT NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1,
            sort_order INT NOT NULL DEFAULT 0,
            default_priority VARCHAR(16) NULL
        );

        CREATE TABLE depositarios (
            id INT NOT NULL PRIMARY KEY,
            alias VARCHAR(255) NOT NULL,
            serial_number VARCHAR(255) NULL,
            address VARCHAR(255) NULL,
            company_id INT NOT NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1
        );
    `);
    await admin.query(
        `INSERT INTO companies (id, name, is_active) VALUES (?, 'Acme Norte', 1), (?, 'Victima Sur', 1), (?, 'Cliente Sin Catalogo', 1)`,
        [ATTACKER_COMPANY_ID, VICTIM_COMPANY_ID, EMPTY_COMPANY_ID]
    );
    await admin.query(
        `INSERT INTO departments (id, name) VALUES (?, 'Soporte publico'), (?, 'Ruteo interno victima')`,
        [OWN_DEPARTMENT_ID, VICTIM_DEPARTMENT_ID]
    );
    await admin.query(
        `INSERT INTO ticket_categories (id, name, company_id, is_active, sort_order) VALUES
            (?, ?, NULL, 1, 1),
            (?, ?, ?, 1, 1),
            (?, ?, ?, 1, 1)`,
        [
            GLOBAL_CATEGORY_ID,
            GLOBAL_CATEGORY,
            OWN_CATEGORY_ID,
            OWN_CATEGORY,
            ATTACKER_COMPANY_ID,
            VICTIM_CATEGORY_ID,
            VICTIM_CATEGORY,
            VICTIM_COMPANY_ID,
        ]
    );
    await admin.query(
        `INSERT INTO predefined_problems
            (id, title, description, category_id, department_id, is_active, sort_order)
         VALUES (?, ?, ?, ?, ?, 1, 1), (?, ?, ?, ?, ?, 1, 1), (?, ?, ?, ?, ?, 1, 1)`,
        [
            GLOBAL_PROBLEM_ID,
            GLOBAL_TITLE,
            GLOBAL_DESCRIPTION,
            GLOBAL_CATEGORY_ID,
            OWN_DEPARTMENT_ID,
            OWN_PROBLEM_ID,
            OWN_TITLE,
            OWN_DESCRIPTION,
            OWN_CATEGORY_ID,
            OWN_DEPARTMENT_ID,
            VICTIM_PROBLEM_ID,
            VICTIM_TITLE,
            VICTIM_DESCRIPTION,
            VICTIM_CATEGORY_ID,
            VICTIM_DEPARTMENT_ID,
        ]
    );
    await admin.query(
        `INSERT INTO depositarios (id, alias, serial_number, address, company_id, is_active) VALUES
            (901, 'Equipo propio', ?, ?, ?, 1),
            (902, 'Equipo victima', ?, ?, ?, 1)`,
        [OWN_SERIAL, OWN_ADDRESS, ATTACKER_COMPANY_ID, VICTIM_SERIAL, VICTIM_ADDRESS, VICTIM_COMPANY_ID]
    );

    const bcrypt = require('bcryptjs');
    const passwordHash = await bcrypt.hash(PLACEHOLDER_PASSWORD, 4);
    const staff = [
        ['boss.catalog@example.test', 'boss', ATTACKER_COMPANY_ID, 'bossCatalog'],
        ['purchasing.catalog@example.test', 'purchasing', ATTACKER_COMPANY_ID, 'purchasingCatalog'],
        ['supplier.catalog@example.test', 'supplier', ATTACKER_COMPANY_ID, 'supplierCatalog'],
        ['admin.catalog@example.test', 'admin', null, 'adminCatalog'],
        ['agent.catalog@example.test', 'agent', null, 'agentCatalog'],
    ];
    for (const [email, role, companyId, username] of staff) {
        await admin.query(
            `INSERT INTO users
                (username, email, password, role, company_id, department_id, first_name, last_name, is_active, is_super_admin)
             VALUES (?, ?, ?, ?, ?, ?, 'Test', 'User', 1, ?)`,
            [username, email, passwordHash, role, companyId, OWN_DEPARTMENT_ID, role === 'admin' ? 1 : 0]
        );
    }
    await admin.end();

    const express = require('express');
    pool = require('../src/config/db');
    const app = express();
    app.use(express.json());
    app.use('/api/auth', require('../src/routes/authRoutes'));
    app.use('/api/public', require('../src/routes/publicDataRoutes'));
    app.use('/api', require('../src/routes/dataRoutes'));
    app.use('/api/tickets', require('../src/routes/ticketRoutes'));
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        res.status(statusCode).json({ success: false, message: err.message || 'Error' });
    });
    await new Promise((resolve) => {
        server = app.listen(0, '127.0.0.1', resolve);
    });

    const companies = await request('GET', '/api/public/companies');
    assert.equal(companies.status, 200);
    const departments = await request('GET', '/api/public/departments');
    assert.equal(departments.status, 200);
    const departmentId = departments.body.data.find((row) => Number(row.id) === OWN_DEPARTMENT_ID).id;

    const registered = await request('POST', '/api/auth/register', {
        body: {
            firstName: 'Cliente',
            lastName: 'Atacante',
            email: 'client.catalog@example.test',
            password: PLACEHOLDER_PASSWORD,
            company_id: ATTACKER_COMPANY_ID,
            department_id: departmentId,
        },
    });
    assert.equal(registered.status, 201, JSON.stringify(registered.body));

    const registeredEmpty = await request('POST', '/api/auth/register', {
        body: {
            firstName: 'Cliente',
            lastName: 'Vacio',
            email: 'empty.catalog@example.test',
            password: PLACEHOLDER_PASSWORD,
            company_id: EMPTY_COMPANY_ID,
            department_id: departmentId,
        },
    });
    assert.equal(registeredEmpty.status, 201, JSON.stringify(registeredEmpty.body));

    clientToken = await login('client.catalog@example.test');
    emptyClientToken = await login('empty.catalog@example.test');
    bossToken = await login('boss.catalog@example.test');
    purchasingToken = await login('purchasing.catalog@example.test');
    supplierToken = await login('supplier.catalog@example.test');
    adminToken = await login('admin.catalog@example.test');
    agentToken = await login('agent.catalog@example.test');
});

after(async () => {
    if (server) {
        await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
    if (pool) await pool.end();
});

test('anonymous callers cannot read the catalog or another company locations', async () => {
    const categories = await request('GET', `/api/problems/categories/${VICTIM_COMPANY_ID}`);
    const problems = await request('GET', `/api/problems/predefined/${VICTIM_CATEGORY_ID}`);
    const locations = await request('GET', `/api/locations/${VICTIM_COMPANY_ID}`);
    const names = await request('GET', '/api/tickets/categories');
    for (const res of [categories, problems, locations, names]) {
        assert.equal(res.status, 401);
        assertNoVictimCatalog(res);
    }
});

test('a registered client keeps their own catalog and the global catalog', async () => {
    const categories = await request('GET', `/api/problems/categories/${ATTACKER_COMPANY_ID}`, {
        token: clientToken,
    });
    assert.equal(categories.status, 200);
    const names = rowsOf(categories).map((row) => row.name);
    assert.ok(names.includes(OWN_CATEGORY));
    assert.ok(names.includes(GLOBAL_CATEGORY));
    assert.equal(names.includes(VICTIM_CATEGORY), false);

    const ownProblems = await request('GET', `/api/problems/predefined/${OWN_CATEGORY_ID}`, {
        token: clientToken,
    });
    assert.equal(ownProblems.status, 200);
    const own = rowsOf(ownProblems).find((row) => row.title === OWN_TITLE);
    assert.ok(own);
    assert.equal(own.description, OWN_DESCRIPTION);
    assert.equal(Number(own.department_id), OWN_DEPARTMENT_ID);
    assert.equal(Number(own.category_id), OWN_CATEGORY_ID);

    const globalProblems = await request('GET', `/api/problems/predefined/${GLOBAL_CATEGORY_ID}`, {
        token: clientToken,
    });
    assert.equal(globalProblems.status, 200);
    const globalProblem = rowsOf(globalProblems).find((row) => row.title === GLOBAL_TITLE);
    assert.ok(globalProblem);
    assert.equal(globalProblem.description, GLOBAL_DESCRIPTION);

    const locations = await request('GET', `/api/locations/${ATTACKER_COMPANY_ID}`, { token: clientToken });
    assert.equal(locations.status, 200);
    assert.ok(rowsOf(locations).some((row) => row.serial_number === OWN_SERIAL && row.address === OWN_ADDRESS));
    assertNoVictimCatalog(locations);
});

test('a registered client cannot read another company catalog from the public company list', async () => {
    const companies = await request('GET', '/api/public/companies');
    assert.equal(companies.status, 200);
    const ids = rowsOf(companies).map((row) => Number(row.id));
    assert.ok(ids.includes(VICTIM_COMPANY_ID));
    assert.ok(ids.includes(ATTACKER_COMPANY_ID));

    for (const companyId of ids) {
        const categories = await request(
            'GET',
            `/api/problems/categories/${companyId}?companyId=${ATTACKER_COMPANY_ID}`,
            { token: clientToken }
        );
        if (companyId === ATTACKER_COMPANY_ID) {
            assert.equal(categories.status, 200);
            assert.ok(rowsOf(categories).some((row) => row.name === OWN_CATEGORY));
        }
        const locations = await request(
            'GET',
            `/api/locations/${companyId}?companyId=${ATTACKER_COMPANY_ID}`,
            { token: clientToken }
        );
        assertVictimCatalogHidden(locations);
        assertNoVictimCatalog(categories);
        if (companyId === ATTACKER_COMPANY_ID) {
            assert.equal(locations.status, 200);
            assert.ok(rowsOf(locations).some((row) => row.serial_number === OWN_SERIAL));
        }
    }
});

test('a registered client cannot read another company predefined problem by category id', async () => {
    const ownFirst = await request('GET', `/api/problems/predefined/${OWN_CATEGORY_ID}`, { token: clientToken });
    assert.equal(ownFirst.status, 200);
    assert.ok(rowsOf(ownFirst).some((row) => row.description === OWN_DESCRIPTION));

    const victim = await request(
        'GET',
        `/api/problems/predefined/${VICTIM_CATEGORY_ID}?companyId=${ATTACKER_COMPANY_ID}&categoryId=${OWN_CATEGORY_ID}`,
        { token: clientToken }
    );
    assertVictimCatalogHidden(victim);
    assert.equal(
        rowsOf(victim).some(
            (row) =>
                row.title === VICTIM_TITLE ||
                row.description === VICTIM_DESCRIPTION ||
                Number(row.department_id) === VICTIM_DEPARTMENT_ID ||
                Number(row.category_id) === VICTIM_CATEGORY_ID
        ),
        false
    );
});

test('a client whose company has no private categories still cannot read another company problems', async () => {
    const categories = await request('GET', `/api/problems/categories/${VICTIM_COMPANY_ID}`, {
        token: emptyClientToken,
    });
    assertVictimCatalogHidden(categories);

    const problems = await request('GET', `/api/problems/predefined/${VICTIM_CATEGORY_ID}`, {
        token: emptyClientToken,
    });
    assertVictimCatalogHidden(problems);

    const globalProblems = await request('GET', `/api/problems/predefined/${GLOBAL_CATEGORY_ID}`, {
        token: emptyClientToken,
    });
    assert.equal(globalProblems.status, 200);
    assert.ok(rowsOf(globalProblems).some((row) => row.title === GLOBAL_TITLE));
});

test('boss, purchasing, and supplier callers cannot read another company catalog or locations', async () => {
    for (const token of [bossToken, purchasingToken, supplierToken]) {
        const categories = await request('GET', `/api/problems/categories/${VICTIM_COMPANY_ID}`, { token });
        const problems = await request('GET', `/api/problems/predefined/${VICTIM_CATEGORY_ID}`, { token });
        const locations = await request('GET', `/api/locations/${VICTIM_COMPANY_ID}`, { token });
        assertVictimCatalogHidden(locations);
        assertVictimCatalogHidden(problems);
        assertVictimCatalogHidden(categories);

        const ownProblems = await request('GET', `/api/problems/predefined/${OWN_CATEGORY_ID}`, { token });
        assert.equal(ownProblems.status, 200);
        assert.ok(rowsOf(ownProblems).some((row) => row.description === OWN_DESCRIPTION));
    }
});

test('administrators and agents can read the company they are opening a ticket for', async () => {
    for (const token of [adminToken, agentToken]) {
        const categories = await request('GET', `/api/problems/categories/${VICTIM_COMPANY_ID}`, { token });
        assert.equal(categories.status, 200);
        assert.ok(rowsOf(categories).some((row) => row.name === VICTIM_CATEGORY));

        const problems = await request('GET', `/api/problems/predefined/${VICTIM_CATEGORY_ID}`, { token });
        assert.equal(problems.status, 200);
        const victim = rowsOf(problems).find((row) => row.title === VICTIM_TITLE);
        assert.ok(victim);
        assert.equal(victim.description, VICTIM_DESCRIPTION);
        assert.equal(Number(victim.department_id), VICTIM_DEPARTMENT_ID);
        assert.equal(Number(victim.category_id), VICTIM_CATEGORY_ID);

        const locations = await request('GET', `/api/locations/${VICTIM_COMPANY_ID}`, { token });
        assert.equal(locations.status, 200);
        assert.ok(
            rowsOf(locations).some((row) => row.serial_number === VICTIM_SERIAL && row.address === VICTIM_ADDRESS)
        );
    }
});

test('a client cannot list another company category names from the ticket category route', async () => {
    const client = await request('GET', '/api/tickets/categories', { token: clientToken });
    assert.notEqual(client.status, 500);
    if (client.status === 200) {
        const names = rowsOf(client).map((row) => row.name);
        assert.ok(names.includes(OWN_CATEGORY));
        assert.ok(names.includes(GLOBAL_CATEGORY));
        assert.equal(names.includes(VICTIM_CATEGORY), false);
    } else {
        assert.ok(client.status === 403 || client.status === 404);
        assertNoVictimCatalog(client);
    }

    for (const token of [bossToken, purchasingToken]) {
        const res = await request('GET', '/api/tickets/categories', { token });
        if (res.status === 200) {
            assert.equal(
                rowsOf(res).some((row) => row.name === VICTIM_CATEGORY),
                false
            );
        } else {
            assert.ok(res.status === 403 || res.status === 404);
        }
        assertNoVictimCatalog(res);
    }

    const admin = await request('GET', '/api/tickets/categories', { token: adminToken });
    assert.equal(admin.status, 200);
    assert.ok(rowsOf(admin).some((row) => row.name === VICTIM_CATEGORY));

    const supplier = await request('GET', '/api/tickets/categories', { token: supplierToken });
    assert.equal(supplier.status, 403);
    assertNoVictimCatalog(supplier);
});
