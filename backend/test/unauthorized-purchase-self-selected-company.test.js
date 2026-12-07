/**
 * Spec for: an outsider must not file a company purchase by self-selecting
 * a Bacar company and a department on the public signup endpoints.
 *
 * These tests fail while that path still stores a "Pendiente de Aprobación"
 * request and notifies that department's boss with one-click approval links.
 * They pass once the path is closed.
 *
 * Run from backend/:
 *   node --test test/unauthorized-purchase-self-selected-company.test.js
 *
 * Needs a local MySQL/MariaDB (see DB_* below). Firestore is replaced with an
 * in-process store that records the document the controller passes to add();
 * SMTP is replaced with an in-process capture at the transport boundary.
 * The controllers, routes, auth middleware, registration, and notification
 * helper all run as shipped.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '3306';
process.env.DB_USER = process.env.DB_USER || 'ticket_test';
process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'placeholder-db-password';
process.env.DB_NAME = process.env.DB_NAME || 'ticket_system_test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'placeholder-jwt-secret';
process.env.API_URL = 'http://127.0.0.1:5040';
process.env.FRONTEND_URL = 'http://127.0.0.1:3020';
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.FIREBASE_STORAGE_BUCKET;
delete process.env.EMAIL_HOST;
delete process.env.EMAIL_USER;
delete process.env.EMAIL_PASS;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.VAPID_PRIVATE_KEY;

const nodemailer = require('nodemailer');
const sentMails = [];
nodemailer.createTransport = () => ({
    sendMail: async (mail) => {
        sentMails.push(mail);
        return { messageId: 'local-capture' };
    },
    verify: async () => true,
});

const purchaseRequests = [];
let purchaseSeq = 0;

function documentMatches(doc, filters) {
    return filters.every(([field, op, value]) => {
        if (op === '==') return doc[field] === value;
        if (op === 'in') return Array.isArray(value) && value.includes(doc[field]);
        throw new Error(`Firestore stand-in has no operator ${op}`);
    });
}

function snapshotDoc(doc) {
    return {
        id: doc.id,
        exists: true,
        data: () => doc,
        ref: {
            update: async (patch) => {
                Object.assign(doc, patch);
            },
        },
    };
}

const fakeDb = {
    collection(name) {
        if (name !== 'purchase_requests') {
            throw new Error(`Firestore stand-in was asked for ${name}`);
        }
        const filters = [];
        const api = {
            where(field, op, value) {
                filters.push([field, op, value]);
                return api;
            },
            async add(data) {
                purchaseSeq += 1;
                const doc = { id: `pr-${purchaseSeq}`, ...data };
                purchaseRequests.push(doc);
                return { id: doc.id };
            },
            async get() {
                const docs = purchaseRequests
                    .filter((doc) => documentMatches(doc, filters))
                    .map((doc) => snapshotDoc(doc));
                return { docs };
            },
            doc(id) {
                const find = () => purchaseRequests.find((doc) => doc.id === id);
                return {
                    async get() {
                        const doc = find();
                        if (!doc) return { exists: false, data: () => undefined };
                        return snapshotDoc(doc);
                    },
                    async update(patch) {
                        const doc = find();
                        if (!doc) throw new Error(`missing purchase ${id}`);
                        Object.assign(doc, patch);
                    },
                };
            },
        };
        return api;
    },
};

const firebasePath = require.resolve('../src/config/firebase');
require.cache[firebasePath] = {
    id: firebasePath,
    filename: firebasePath,
    loaded: true,
    exports: {
        db: fakeDb,
        bucket: null,
        admin: require('firebase-admin'),
    },
};

const express = require('express');
const pool = require('../src/config/db');
const authRoutes = require('../src/routes/authRoutes');
const purchaseRoutes = require('../src/routes/purchaseRoutes');
const publicDataRoutes = require('../src/routes/publicDataRoutes');

const PASSWORD = 'placeholder-password';

function buildApp() {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        req.io = null;
        next();
    });
    app.use('/api/auth', authRoutes);
    app.use('/api/purchases', purchaseRoutes);
    app.use('/api/public', publicDataRoutes);
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        const message = err.message || 'Error interno del servidor.';
        if (req.path.startsWith('/api')) {
            return res.status(statusCode).json({ success: false, message });
        }
        return res.status(statusCode).send(message);
    });
    return app;
}

function listen(app) {
    return new Promise((resolve) => {
        const server = http.createServer(app);
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

async function api(server, method, urlPath, { body, token, redirect } = {}) {
    const { port } = server.address();
    const headers = {};
    if (body) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        redirect: redirect || 'follow',
    });
    const text = await res.text();
    let parsed = text;
    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = text;
    }
    return { status: res.status, body: parsed, headers: res.headers };
}

async function waitForDb() {
    let lastError;
    for (let attempt = 0; attempt < 20; attempt += 1) {
        try {
            await pool.execute('SELECT 1');
            return;
        } catch (err) {
            lastError = err;
            await new Promise((resolve) => setTimeout(resolve, 250));
        }
    }
    throw lastError;
}

async function resetSchema() {
    await pool.execute('DROP TABLE IF EXISTS notifications');
    await pool.execute('DROP TABLE IF EXISTS user_permissions');
    await pool.execute('DROP TABLE IF EXISTS users');
    await pool.execute('DROP TABLE IF EXISTS departments');
    await pool.execute('DROP TABLE IF EXISTS companies');

    await pool.execute(`
        CREATE TABLE companies (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            is_active TINYINT(1) NOT NULL DEFAULT 1,
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP
        )
    `);
    await pool.execute(`
        CREATE TABLE departments (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            description VARCHAR(255) NULL,
            company_id INT NOT NULL
        )
    `);
    await pool.execute(`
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
            activation_token VARCHAR(255) NULL,
            activation_token_expires DATETIME NULL,
            is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
            notification_email VARCHAR(255) NULL,
            whatsapp_number VARCHAR(30) NULL,
            push_enabled TINYINT(1) NOT NULL DEFAULT 1,
            fcm_token VARCHAR(255) NULL,
            supplier_invitation_token VARCHAR(255) NULL
        )
    `);
    await pool.execute(`
        CREATE TABLE user_permissions (
            user_id INT NOT NULL,
            permission_key VARCHAR(64) NOT NULL,
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (user_id, permission_key)
        )
    `);
    await pool.execute(`
        CREATE TABLE notifications (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            message VARCHAR(255) NOT NULL,
            type VARCHAR(64) NOT NULL,
            related_id VARCHAR(64) NULL,
            related_type VARCHAR(64) NULL,
            is_read TINYINT(1) NOT NULL DEFAULT 0,
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await pool.execute(
        'INSERT INTO companies (id, name, is_active) VALUES (1, ?, 1), (2, ?, 1)',
        ['Grupo Bacar', 'Cliente Norte']
    );
    await pool.execute(
        'INSERT INTO departments (id, name, company_id) VALUES (10, ?, 1), (20, ?, 2)',
        ['Tesoreria', 'Oficina']
    );

    const bcrypt = require('bcryptjs');
    const hash = await bcrypt.hash(PASSWORD, 10);
    await pool.execute(
        `INSERT INTO users
        (username, email, password, role, company_id, department_id, first_name, last_name, is_active)
        VALUES (?, ?, ?, 'boss', 1, 10, 'Jefe', 'Tesoreria', 1),
               (?, ?, ?, 'boss', 2, 20, 'Jefe', 'Oficina', 1),
               (?, ?, ?, 'purchasing', 1, 10, 'Compras', 'Bacar', 1)`,
        [
            'jefeTesoreria', 'jefe.tesoreria@example.com', hash,
            'jefeOficina', 'jefe.oficina@example.com', hash,
            'comprasBacar', 'compras@example.com', hash,
        ]
    );
}

function purchaseBody() {
    return {
        title: 'Resmas de papel',
        rubro: 'Libreria',
        items: [{ producto: 'Resma A4', cantidad: 2, descripcion: 'Papel para oficina' }],
    };
}

async function flushNotifications() {
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setTimeout(resolve, 400));
}

function magicMails() {
    return sentMails.filter((mail) => String(mail.html || '').includes('/api/purchases/magic-approve/'));
}

async function bossNotifications() {
    const [rows] = await pool.execute(
        "SELECT id, user_id, type, message FROM notifications WHERE type = 'purchase_new_request'"
    );
    return rows;
}

function clearSideEffects() {
    purchaseRequests.splice(0, purchaseRequests.length);
    sentMails.splice(0, sentMails.length);
}

async function departmentCompanyId(departmentId) {
    const [rows] = await pool.execute('SELECT company_id FROM departments WHERE id = ?', [departmentId]);
    return rows[0] ? Number(rows[0].company_id) : null;
}

async function userByEmail(email) {
    const [rows] = await pool.execute(
        'SELECT id, company_id, department_id, role, is_active FROM users WHERE email = ?',
        [email]
    );
    return rows[0] || null;
}

test.describe('unauthorized purchase via self-selected company', { concurrency: false }, () => {
    let server;

    test.before(async () => {
        await waitForDb();
        await resetSchema();
        server = await listen(buildApp());
    });

    test.after(async () => {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
        await pool.end();
    });

    test.beforeEach(async () => {
        clearSideEffects();
        await pool.execute('DELETE FROM notifications');
    });

    test('a client of another company cannot open a purchase request', async () => {
        const email = 'cliente.norte@example.com';
        const registered = await api(server, 'POST', '/api/auth/register', {
            body: {
                firstName: 'Clara',
                lastName: 'Norte',
                email,
                password: PASSWORD,
                company_id: '2',
                department_id: '20',
            },
        });
        assert.equal(registered.status, 201, JSON.stringify(registered.body));

        const login = await api(server, 'POST', '/api/auth/login', {
            body: { email, password: PASSWORD },
        });
        assert.equal(login.status, 200, JSON.stringify(login.body));

        const created = await api(server, 'POST', '/api/purchases', {
            token: login.body.token,
            body: purchaseBody(),
        });
        await flushNotifications();

        assert.equal(created.status, 403, JSON.stringify(created.body));
        assert.equal(purchaseRequests.length, 0);
        assert.equal(magicMails().length, 0);
        assert.equal((await bossNotifications()).length, 0);
    });

    test('public signup as Grupo Bacar cannot file a purchase into that boss queue', async () => {
        const companies = await api(server, 'GET', '/api/public/companies');
        assert.equal(companies.status, 200, JSON.stringify(companies.body));
        const bacar = (companies.body.data || []).find((row) =>
            String(row.name).toLowerCase().includes('bacar')
        );
        assert.ok(bacar, 'fixture company Grupo Bacar must be active so the public list can return it');

        const departments = await api(
            server,
            'GET',
            `/api/public/departments?company_id=${bacar.id}`
        );
        assert.equal(departments.status, 200, JSON.stringify(departments.body));
        const tesoreria = (departments.body.data || []).find((row) => row.name === 'Tesoreria');
        assert.ok(tesoreria, 'public department list did not return the boss department');

        const email = 'externo.bacar@example.com';
        const registered = await api(server, 'POST', '/api/auth/register', {
            body: {
                firstName: 'Ana',
                lastName: 'Externa',
                email,
                password: PASSWORD,
                company_id: String(bacar.id),
                department_id: String(tesoreria.id),
            },
        });
        assert.ok(registered.status < 500, JSON.stringify(registered.body));

        let purchaseStatus = null;
        let listStatus = null;
        if (registered.status < 400) {
            const login = await api(server, 'POST', '/api/auth/login', {
                body: { email, password: PASSWORD },
            });
            assert.equal(login.status, 200, JSON.stringify(login.body));
            const created = await api(server, 'POST', '/api/purchases', {
                token: login.body.token,
                body: purchaseBody(),
            });
            purchaseStatus = created.status;
            const listed = await api(server, 'GET', '/api/purchases', {
                token: login.body.token,
            });
            listStatus = listed.status;
        }
        await flushNotifications();

        const stored = purchaseRequests.map((doc) => ({
            status: doc.status,
            departmentId: doc.departmentId,
            userId: doc.userId,
        }));
        assert.deepEqual(stored, [], `purchase documents must not be stored, saw ${JSON.stringify(stored)}`);
        assert.equal(magicMails().length, 0, 'boss must not receive a one-click approval link');
        assert.equal((await bossNotifications()).length, 0, 'boss must not be notified of a new purchase');
        if (purchaseStatus != null) {
            assert.notEqual(purchaseStatus, 201);
            assert.ok(purchaseStatus >= 400 && purchaseStatus < 500, `purchase status ${purchaseStatus}`);
            assert.equal(listStatus, 403, `self-registered client list status ${listStatus}`);
        }
    });

    test('registration rejects a department that belongs to another company', async () => {
        const email = 'cruce.departamento@example.com';
        const registered = await api(server, 'POST', '/api/auth/register', {
            body: {
                firstName: 'Cruz',
                lastName: 'Depto',
                email,
                password: PASSWORD,
                company_id: '1',
                department_id: '20',
            },
        });
        assert.ok(registered.status < 500, JSON.stringify(registered.body));
        assert.ok(registered.status >= 400, `registration status ${registered.status} ${JSON.stringify(registered.body)}`);

        const user = await userByEmail(email);
        assert.equal(user, null, 'mismatched department must not be saved on a new account');
        await flushNotifications();
        assert.equal(purchaseRequests.length, 0);
        assert.equal(magicMails().length, 0);
    });

    test('re-registering an inactive account cannot aim it at a Bacar boss department and file a purchase', async () => {
        const email = 'inactivo.bacar@example.com';
        const bcrypt = require('bcryptjs');
        const hash = await bcrypt.hash(PASSWORD, 10);
        await pool.execute(
            `INSERT INTO users
            (username, email, password, role, company_id, department_id, first_name, last_name, is_active)
            VALUES ('inactivoBacar', ?, ?, 'client', 2, 20, 'Ina', 'Ctivo', 0)`,
            [email, hash]
        );

        const registered = await api(server, 'POST', '/api/auth/register', {
            body: {
                firstName: 'Ina',
                lastName: 'Ctivo',
                email,
                password: PASSWORD,
                company_id: '1',
                department_id: '10',
            },
        });
        assert.ok(registered.status < 500, JSON.stringify(registered.body));

        const user = await userByEmail(email);
        assert.ok(user);
        const owner = await departmentCompanyId(user.department_id);
        assert.equal(
            Number(user.company_id),
            owner,
            'inactive-account registration left a department outside the company'
        );

        let purchaseStatus = null;
        let listStatus = null;
        if (Number(user.is_active) === 1) {
            const login = await api(server, 'POST', '/api/auth/login', {
                body: { email, password: PASSWORD },
            });
            if (login.status === 200) {
                const created = await api(server, 'POST', '/api/purchases', {
                    token: login.body.token,
                    body: purchaseBody(),
                });
                purchaseStatus = created.status;
                const listed = await api(server, 'GET', '/api/purchases', {
                    token: login.body.token,
                });
                listStatus = listed.status;
            }
        }
        await flushNotifications();

        assert.equal(purchaseRequests.length, 0, JSON.stringify(purchaseRequests.map((d) => d.status)));
        assert.equal(magicMails().length, 0);
        assert.equal((await bossNotifications()).length, 0);
        if (purchaseStatus != null) {
            assert.notEqual(purchaseStatus, 201);
            assert.ok(purchaseStatus >= 400 && purchaseStatus < 500, `purchase status ${purchaseStatus}`);
            assert.equal(listStatus, 403);
        }

        // A second inactive account pointed at Bacar with a foreign department
        // must not keep that pair, and must not file a purchase either.
        const foreignEmail = 'inactivo.ajeno@example.com';
        await pool.execute(
            `INSERT INTO users
            (username, email, password, role, company_id, department_id, first_name, last_name, is_active)
            VALUES ('inactivoAjeno', ?, ?, 'client', 2, 20, 'Ina', 'Ajena', 0)`,
            [foreignEmail, hash]
        );
        clearSideEffects();
        await pool.execute('DELETE FROM notifications');
        const foreign = await api(server, 'POST', '/api/auth/register', {
            body: {
                firstName: 'Ina',
                lastName: 'Ajena',
                email: foreignEmail,
                password: PASSWORD,
                company_id: '1',
                department_id: '20',
            },
        });
        assert.ok(foreign.status < 500, JSON.stringify(foreign.body));
        const foreignUser = await userByEmail(foreignEmail);
        assert.ok(foreignUser);
        const foreignOwner = await departmentCompanyId(foreignUser.department_id);
        assert.equal(Number(foreignUser.company_id), foreignOwner);

        if (Number(foreignUser.is_active) === 1) {
            const login = await api(server, 'POST', '/api/auth/login', {
                body: { email: foreignEmail, password: PASSWORD },
            });
            if (login.status === 200 && Number(foreignUser.company_id) === 1) {
                await api(server, 'POST', '/api/purchases', {
                    token: login.body.token,
                    body: purchaseBody(),
                });
            }
        }
        await flushNotifications();
        assert.equal(purchaseRequests.length, 0);
        assert.equal(magicMails().length, 0);
        assert.equal((await bossNotifications()).length, 0);
    });
});
