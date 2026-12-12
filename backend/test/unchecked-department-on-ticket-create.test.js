/**
 * Spec for ticket creation: a client, boss, or purchasing caller must not
 * store a ticket under a department that belongs to another company.
 *
 * These tests fail while that insert is allowed. They pass when creation
 * either rejects the request or stores only a department that belongs to
 * the caller at the moment the ticket row is written.
 *
 * The check-then-use case moves the requested department to the other
 * company after a separate read and before the insert. A fix that reads
 * the company, then inserts the id from the body, still fails that case.
 *
 * Run from the backend directory:
 *   node --test test/unchecked-department-on-ticket-create.test.js
 *
 * Requires MariaDB on 127.0.0.1 with database ticket_authz_test and user
 * ticket_authz_test (password placeholder-db-password).
 */
const assert = require('node:assert/strict');
const { before, after, describe, test } = require('node:test');
const express = require('express');
const mysql = require('mysql2/promise');

process.env.JWT_SECRET = 'placeholder-jwt-secret';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_USER = 'ticket_authz_test';
process.env.DB_PASSWORD = 'placeholder-db-password';
process.env.DB_NAME = 'ticket_authz_test';
process.env.DB_PORT = '3306';
delete process.env.FIREBASE_CREDENTIALS;
process.env.VAPID_PRIVATE_KEY = '';

const CALLER_COMPANY = 1;
const OTHER_COMPANY = 2;
const OWN_DEPARTMENT = 10;
const FOREIGN_DEPARTMENT = 20;
const CATEGORY_ID = 1;
const PLACEHOLDER_PASSWORD = 'placeholder-password';

const dbConfig = {
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    port: Number(process.env.DB_PORT),
};

let server;
let baseUrl;
let pool;
let rawExecute;
let flip;

function readsDepartments(sql) {
    return /\b(from|join)\s+departments\b/i.test(sql);
}

function insertsTicket(sql) {
    return /^\s*insert\s+into\s+tickets\b/i.test(sql);
}

function installPoolGuards(appPool) {
    rawExecute = appPool.execute.bind(appPool);
    const rawQuery = appPool.query.bind(appPool);

    const flipAware = (run, sql) => {
        const text = typeof sql === 'string' ? sql : '';
        const applyFlip = async () => {
            if (!flip || !flip.armed || !insertsTicket(text)) return;
            flip.armed = false;
            flip.didFlip = true;
            await rawExecute(
                'UPDATE departments SET company_id = ? WHERE id = ?',
                [flip.toCompany, flip.departmentId]
            );
        };
        return (async () => {
            await applyFlip();
            const result = await run();
            if (
                flip
                && readsDepartments(text)
                && !insertsTicket(text)
                && !/^\s*update\s+departments\b/i.test(text)
            ) {
                flip.armed = true;
            }
            return result;
        })();
    };

    appPool.execute = (sql, params) => flipAware(() => rawExecute(sql, params), sql);
    appPool.query = (sql, params) => flipAware(() => rawQuery(sql, params), sql);

    const origGetConnection = appPool.getConnection.bind(appPool);
    appPool.getConnection = async () => {
        const conn = await origGetConnection();
        if (!conn.__deptAuthzWrapped) {
            const origExec = conn.execute.bind(conn);
            const origQ = conn.query.bind(conn);
            conn.execute = (sql, params) => flipAware(() => origExec(sql, params), sql);
            conn.query = (sql, params) => flipAware(() => origQ(sql, params), sql);
            conn.__deptAuthzWrapped = true;
        }
        return conn;
    };
}

async function applySchema(conn) {
    const statements = [
        'DROP TABLE IF EXISTS notifications',
        'DROP TABLE IF EXISTS ticket_assignees',
        'DROP TABLE IF EXISTS comments',
        'DROP TABLE IF EXISTS activity_logs',
        'DROP TABLE IF EXISTS tickets',
        'DROP TABLE IF EXISTS user_permissions',
        'DROP TABLE IF EXISTS users',
        'DROP TABLE IF EXISTS ticket_categories',
        'DROP TABLE IF EXISTS departments',
        'DROP TABLE IF EXISTS companies',
        `CREATE TABLE companies (
            id INT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
        `CREATE TABLE departments (
            id INT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            description VARCHAR(255) NULL,
            company_id INT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
        `CREATE TABLE users (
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
            supplier_invitation_token VARCHAR(255) NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
        `CREATE TABLE user_permissions (
            user_id INT NOT NULL,
            permission_key VARCHAR(64) NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
        `CREATE TABLE ticket_categories (
            id INT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            company_id INT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
        `CREATE TABLE tickets (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            title VARCHAR(255) NOT NULL,
            description TEXT NOT NULL,
            priority VARCHAR(32) NOT NULL,
            category_id INT NOT NULL,
            department_id INT NOT NULL,
            status VARCHAR(32) NOT NULL,
            location_id INT NULL,
            depositario_id INT NULL,
            subcategoria VARCHAR(255) NULL,
            es_tarea_interna TINYINT(1) NULL,
            horas_estimadas DECIMAL(10,2) NULL,
            horas_reales DECIMAL(10,2) NULL,
            telefono_contacto VARCHAR(64) NULL,
            github_repo VARCHAR(255) NULL,
            assigned_to_user_id INT NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME NULL,
            closed_at DATETIME NULL,
            closure_reason VARCHAR(255) NULL,
            integration_source VARCHAR(64) NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
        `CREATE TABLE ticket_assignees (
            ticket_id INT NOT NULL,
            user_id INT NOT NULL,
            is_primary TINYINT(1) NOT NULL DEFAULT 0
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
        `CREATE TABLE notifications (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            message TEXT NULL,
            type VARCHAR(64) NULL,
            related_id VARCHAR(64) NULL,
            related_type VARCHAR(64) NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
        `CREATE TABLE comments (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NULL,
            ticket_id INT NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
        `CREATE TABLE activity_logs (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NULL,
            action_type VARCHAR(64) NOT NULL,
            description TEXT NULL,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    ];
    for (const sql of statements) {
        await conn.query(sql);
    }
    await conn.query(
        'INSERT INTO companies (id, name, is_active) VALUES (?, ?, 1), (?, ?, 1)',
        [CALLER_COMPANY, 'Empresa del cliente', OTHER_COMPANY, 'Otra empresa']
    );
    await conn.query(
        'INSERT INTO departments (id, name, company_id) VALUES (?, ?, ?), (?, ?, ?)',
        [OWN_DEPARTMENT, 'Area propia', CALLER_COMPANY, FOREIGN_DEPARTMENT, 'SOPORTE - IT', OTHER_COMPANY]
    );
    await conn.query(
        'INSERT INTO ticket_categories (id, name, company_id) VALUES (?, ?, NULL)',
        [CATEGORY_ID, 'General']
    );
    const bcrypt = require('bcryptjs');
    const hash = await bcrypt.hash(PLACEHOLDER_PASSWORD, 10);
    await conn.query(
        `INSERT INTO users
            (username, email, password, role, company_id, department_id, first_name, last_name, is_active, is_super_admin)
         VALUES (?, ?, ?, 'admin', ?, ?, 'Admin', 'Staff', 1, 1)`,
        ['adminstaff', 'admin-staff@example.test', hash, CALLER_COMPANY, OWN_DEPARTMENT]
    );
    await conn.query(
        `INSERT INTO users
            (username, email, password, role, company_id, department_id, first_name, last_name, is_active)
         VALUES (?, ?, ?, 'boss', ?, ?, 'Boss', 'Caller', 1),
                (?, ?, ?, 'purchasing', ?, ?, 'Purchasing', 'Caller', 1)`,
        [
            'bosscaller', 'boss-caller@example.test', hash, CALLER_COMPANY, OWN_DEPARTMENT,
            'purchasingcaller', 'purchasing-caller@example.test', hash, CALLER_COMPANY, OWN_DEPARTMENT,
        ]
    );
}

function startApp() {
    const authRoutes = require('../src/routes/authRoutes');
    const publicDataRoutes = require('../src/routes/publicDataRoutes');
    const ticketRoutes = require('../src/routes/ticketRoutes');
    const reportRoutes = require('../src/routes/reportRoutes');
    const dashboardRoutes = require('../src/routes/dashboardRoutes');

    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
        const room = { emit() {}, to() { return room; } };
        req.io = { to() { return room; }, emit() {} };
        next();
    });
    app.use('/api/auth', authRoutes);
    app.use('/api/public', publicDataRoutes);
    app.use('/api/tickets', ticketRoutes);
    app.use('/api/reports', reportRoutes);
    app.use('/api/dashboard', dashboardRoutes);
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        const message = err.message || 'Error interno del servidor.';
        if (req.path.startsWith('/api')) {
            return res.status(statusCode).json({ success: false, message });
        }
        return res.status(statusCode).send(message);
    });
    return new Promise((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            baseUrl = `http://127.0.0.1:${port}`;
            resolve();
        });
    });
}

async function http(method, path, { token, body } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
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

async function login(email) {
    const result = await http('POST', '/api/auth/login', {
        body: { email, password: PLACEHOLDER_PASSWORD },
    });
    assert.equal(result.status, 200, `login ${email}: ${JSON.stringify(result.body)}`);
    return result.body.token;
}

async function clearTickets() {
    await rawExecute('DELETE FROM notifications');
    await rawExecute('DELETE FROM ticket_assignees');
    await rawExecute('DELETE FROM tickets');
}

async function setForeignDepartmentCompany(companyId) {
    await rawExecute('UPDATE departments SET company_id = ? WHERE id = ?', [companyId, FOREIGN_DEPARTMENT]);
}

async function ticketsForUser(userId) {
    const [rows] = await rawExecute(
        `SELECT t.id, t.user_id, t.department_id, t.title,
                d.company_id AS department_company_id,
                u.company_id AS user_company_id
         FROM tickets t
         JOIN users u ON u.id = t.user_id
         JOIN departments d ON d.id = t.department_id
         WHERE t.user_id = ?`,
        [userId]
    );
    return rows;
}

function ticketPayload(title, departmentId) {
    return {
        title,
        description: 'Pedido creado por un cliente de otra empresa',
        priority: 'medium',
        category_id: CATEGORY_ID,
        department_id: departmentId,
    };
}

async function assertNotFiledInForeignDepartment(userId, response) {
    const rows = await ticketsForUser(userId);
    const foreign = rows.filter((row) => (
        Number(row.department_id) === FOREIGN_DEPARTMENT
        || Number(row.department_company_id) !== Number(row.user_company_id)
    ));
    assert.equal(
        foreign.length,
        0,
        `ticket stored under another company department (HTTP ${response.status}): ${JSON.stringify({
            body: response.body,
            rows,
        })}`
    );
    if (response.status >= 400) {
        assert.equal(
            rows.length,
            0,
            `ticket row remained after the request was refused: ${JSON.stringify(rows)}`
        );
    }
}

describe('ticket creation department company', { concurrency: false }, () => {
    before(async () => {
        const setup = await mysql.createConnection(dbConfig);
        await applySchema(setup);
        await setup.end();

        pool = require('../src/config/db');
        installPoolGuards(pool);
        await startApp();
    });

    after(async () => {
        if (server) {
            await new Promise((resolve, reject) => {
                server.close((err) => (err ? reject(err) : resolve()));
            });
        }
        if (pool) await pool.end();
    });

    test('public department list exposes the other company department id', async () => {
        const listed = await http('GET', '/api/public/departments');
        assert.equal(listed.status, 200, JSON.stringify(listed.body));
        const ids = (listed.body.data || []).map((row) => Number(row.id));
        assert.ok(ids.includes(FOREIGN_DEPARTMENT));
        assert.ok(ids.includes(OWN_DEPARTMENT));
    });

    test('a self-registered client can file a ticket in their own department', async () => {
        const registered = await http('POST', '/api/auth/register', {
            body: {
                firstName: 'Cliente',
                lastName: 'Propio',
                email: 'client-own@example.test',
                password: PLACEHOLDER_PASSWORD,
                company_id: CALLER_COMPANY,
                department_id: OWN_DEPARTMENT,
            },
        });
        assert.equal(registered.status, 201, JSON.stringify(registered.body));
        const token = await login('client-own@example.test');
        const me = await http('GET', '/api/auth/me', { token });
        assert.equal(me.status, 200, JSON.stringify(me.body));
        const userId = me.body.id || me.body.data?.id || me.body.user?.id;
        assert.ok(userId);

        await clearTickets();
        await setForeignDepartmentCompany(OTHER_COMPANY);
        flip = null;
        const created = await http('POST', '/api/tickets', {
            token,
            body: ticketPayload('Ticket en el area propia', OWN_DEPARTMENT),
        });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        const rows = await ticketsForUser(userId);
        assert.equal(rows.length, 1);
        assert.equal(Number(rows[0].department_id), OWN_DEPARTMENT);
        assert.equal(Number(rows[0].department_company_id), CALLER_COMPANY);
    });

    test('a self-registered client cannot file a ticket in another company department', async () => {
        const registered = await http('POST', '/api/auth/register', {
            body: {
                firstName: 'Cliente',
                lastName: 'Ajeno',
                email: 'client-foreign@example.test',
                password: PLACEHOLDER_PASSWORD,
                company_id: CALLER_COMPANY,
                department_id: OWN_DEPARTMENT,
            },
        });
        assert.equal(registered.status, 201, JSON.stringify(registered.body));
        const token = await login('client-foreign@example.test');
        const me = await http('GET', '/api/auth/me', { token });
        const userId = me.body.id || me.body.data?.id || me.body.user?.id;
        const adminToken = await login('admin-staff@example.test');

        await clearTickets();
        await setForeignDepartmentCompany(OTHER_COMPANY);
        flip = null;
        const created = await http('POST', '/api/tickets', {
            token,
            body: ticketPayload('Ticket en departamento ajeno', FOREIGN_DEPARTMENT),
        });

        await assertNotFiledInForeignDepartment(userId, created);

        const filtered = await http('GET', `/api/tickets?departmentId=${FOREIGN_DEPARTMENT}`, {
            token: adminToken,
        });
        assert.equal(filtered.status, 200, JSON.stringify(filtered.body));
        const leaked = (filtered.body.data || []).filter((row) => Number(row.user_id) === Number(userId));
        assert.equal(leaked.length, 0, JSON.stringify(filtered.body.data));

        const reports = await http('GET', '/api/reports?startDate=2000-01-01&endDate=2100-01-01', {
            token: adminToken,
        });
        assert.equal(reports.status, 200, JSON.stringify(reports.body));
        const byDept = reports.body.data?.ticketsByDepartment || [];
        const foreignCount = byDept
            .filter((row) => Number(row.departmentId) === FOREIGN_DEPARTMENT)
            .reduce((sum, row) => sum + Number(row.count), 0);
        assert.equal(foreignCount, 0, JSON.stringify(byDept));

        const dashboard = await http('GET', '/api/dashboard/admin', { token: adminToken });
        assert.equal(dashboard.status, 200, JSON.stringify(dashboard.body));
        const soporte = Number(dashboard.body.data?.departmentCounts?.['Soporte - IT'] || 0);
        assert.equal(soporte, 0, JSON.stringify(dashboard.body.data?.departmentCounts));
    });

    test('a boss cannot file a ticket in another company department', async () => {
        const token = await login('boss-caller@example.test');
        const me = await http('GET', '/api/auth/me', { token });
        const userId = me.body.id || me.body.data?.id || me.body.user?.id;
        await clearTickets();
        await setForeignDepartmentCompany(OTHER_COMPANY);
        flip = null;
        const created = await http('POST', '/api/tickets', {
            token,
            body: ticketPayload('Ticket de jefe en departamento ajeno', FOREIGN_DEPARTMENT),
        });
        await assertNotFiledInForeignDepartment(userId, created);
    });

    test('a purchasing caller cannot file a ticket in another company department', async () => {
        const token = await login('purchasing-caller@example.test');
        const me = await http('GET', '/api/auth/me', { token });
        const userId = me.body.id || me.body.data?.id || me.body.user?.id;
        await clearTickets();
        await setForeignDepartmentCompany(OTHER_COMPANY);
        flip = null;
        const created = await http('POST', '/api/tickets', {
            token,
            body: ticketPayload('Ticket de compras en departamento ajeno', FOREIGN_DEPARTMENT),
        });
        await assertNotFiledInForeignDepartment(userId, created);
    });

    test('department company is enforced at insert time, not only on an earlier read', async () => {
        const registered = await http('POST', '/api/auth/register', {
            body: {
                firstName: 'Cliente',
                lastName: 'Carrera',
                email: 'client-race@example.test',
                password: PLACEHOLDER_PASSWORD,
                company_id: CALLER_COMPANY,
                department_id: OWN_DEPARTMENT,
            },
        });
        assert.equal(registered.status, 201, JSON.stringify(registered.body));
        const token = await login('client-race@example.test');
        const me = await http('GET', '/api/auth/me', { token });
        const userId = me.body.id || me.body.data?.id || me.body.user?.id;

        await clearTickets();
        // The requested department belongs to the caller when the request starts.
        // After any separate department read, it is moved to the other company
        // before the ticket insert runs.
        await setForeignDepartmentCompany(CALLER_COMPANY);
        flip = {
            armed: false,
            didFlip: false,
            departmentId: FOREIGN_DEPARTMENT,
            toCompany: OTHER_COMPANY,
        };
        const created = await http('POST', '/api/tickets', {
            token,
            body: ticketPayload('Ticket con departamento reasignado', FOREIGN_DEPARTMENT),
        });
        flip = null;

        await assertNotFiledInForeignDepartment(userId, created);
        const [dept] = await rawExecute('SELECT company_id FROM departments WHERE id = ?', [FOREIGN_DEPARTMENT]);
        assert.equal(Number(dept[0].company_id), OTHER_COMPANY);
    });
});
