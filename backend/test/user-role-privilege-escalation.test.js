/**
 * Spec for privilege escalation via staff user creation.
 *
 * These tests exercise the real auth middleware, user routes, user controller,
 * purchase routes, and equipment-authorizer routes. They assert the safe
 * outcome, so they fail while an agent can mint a boss, purchasing, or admin
 * account and use it. Firestore is not configured in this run; the purchase
 * documents live in an in-memory store that applies the same field update the
 * controller sends to DocumentReference.update (merge the given fields, and
 * refuse when the document is missing).
 *
 * Run from backend/:
 *   node --test test/user-role-privilege-escalation.test.js
 */
const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

process.env.JWT_SECRET = 'placeholder';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '3306';
process.env.DB_USER = 'ticket_test';
process.env.DB_PASSWORD = 'placeholder';
process.env.DB_NAME = 'ticket_priv_test';
process.env.EMAIL_HOST = '';
process.env.EMAIL_USER = '';
process.env.EMAIL_PASS = '';
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;

const PASSWORD = 'placeholder';
const COMPANY_ID = 1;
const DEPARTMENT_ID = 7;
const OTHER_DEPARTMENT_ID = 8;

const adminSdk = require('firebase-admin');
const serverTimestampSentinel = adminSdk.firestore.FieldValue.serverTimestamp();

function isServerTimestamp(value) {
    return value === serverTimestampSentinel;
}

/**
 * Stand-in for the Firestore client captured by purchaseController.
 * DocumentReference.update merges the field map into the existing document and
 * rejects a missing document (WriteBatch.update's default precondition
 * exists: true). serverTimestamp() sentinels become a Date, which is what the
 * backend stores for that transform; plain fields such as status are stored
 * as the controller sent them.
 */
function createPurchaseStore() {
    const collections = new Map();

    function bucket(name) {
        if (!collections.has(name)) collections.set(name, new Map());
        return collections.get(name);
    }

    function applyUpdate(col, id, fields) {
        const docs = bucket(col);
        if (!docs.has(id)) {
            const error = new Error(`No document to update: ${col}/${id}`);
            error.code = 5;
            throw error;
        }
        const next = { ...docs.get(id) };
        for (const [key, value] of Object.entries(fields)) {
            if (value === undefined) continue;
            next[key] = isServerTimestamp(value) ? new Date() : value;
        }
        docs.set(id, next);
    }

    class DocRef {
        constructor(col, id) {
            this.col = col;
            this.id = String(id);
            this.path = `${this.col}/${this.id}`;
        }

        async get() {
            const docs = bucket(this.col);
            const data = docs.get(this.id);
            const exists = data !== undefined;
            return {
                id: this.id,
                exists,
                ref: this,
                data: () => (exists ? { ...docs.get(this.id) } : undefined),
            };
        }

        async update(fields) {
            applyUpdate(this.col, this.id, fields);
        }
    }

    class Query {
        constructor(col, filters) {
            this.col = col;
            this.filters = filters;
        }

        where(field, op, value) {
            return new Query(this.col, this.filters.concat([{ field, op, value }]));
        }

        async get() {
            const docs = [];
            for (const [id, data] of bucket(this.col).entries()) {
                const matches = this.filters.every((filter) => {
                    const current = data[filter.field];
                    if (filter.op === '==') return current === filter.value;
                    if (filter.op === 'in') return filter.value.includes(current);
                    throw new Error(`Unsupported operator ${filter.op}`);
                });
                if (matches) {
                    const ref = new DocRef(this.col, id);
                    docs.push({
                        id,
                        ref,
                        data: () => ({ ...bucket(this.col).get(id) }),
                    });
                }
            }
            return { docs };
        }
    }

    class Batch {
        constructor() {
            this.ops = [];
        }

        update(ref, fields) {
            this.ops.push({ ref, fields });
            return this;
        }

        async commit() {
            const pending = this.ops.map((op) => ({
                col: op.ref.col,
                id: op.ref.id,
                fields: op.fields,
                current: bucket(op.ref.col).get(op.ref.id),
            }));
            if (pending.some((op) => op.current === undefined)) {
                const missing = pending.find((op) => op.current === undefined);
                const error = new Error(`No document to update: ${missing.col}/${missing.id}`);
                error.code = 5;
                throw error;
            }
            for (const op of pending) applyUpdate(op.col, op.id, op.fields);
        }
    }

    return {
        reset() {
            collections.clear();
        },
        seed(col, id, data) {
            bucket(col).set(String(id), { ...data });
        },
        read(col, id) {
            const data = bucket(col).get(String(id));
            return data ? { ...data } : undefined;
        },
        db: {
            collection(name) {
                return {
                    doc: (id) => new DocRef(name, id),
                    where: (field, op, value) => new Query(name, [{ field, op, value }]),
                    docPath: name,
                };
            },
            batch: () => new Batch(),
        },
    };
}

const purchaseStore = createPurchaseStore();
const firebasePath = require.resolve('../src/config/firebase');
require.cache[firebasePath] = {
    id: firebasePath,
    filename: firebasePath,
    loaded: true,
    exports: {
        db: purchaseStore.db,
        bucket: null,
        admin: adminSdk,
    },
};

const bcrypt = require('bcryptjs');
const pool = require('../src/config/db');
const express = require('express');

let server;
let baseUrl;

function createApp() {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
        req.io = {
            to() {
                return { emit() {} };
            },
        };
        next();
    });
    app.use('/api/auth', require('../src/routes/authRoutes'));
    app.use('/api/users', require('../src/routes/userRoutes'));
    app.use('/api/purchases', require('../src/routes/purchaseRoutes'));
    app.use('/api/suppliers', require('../src/routes/supplierRoutes'));
    app.use('/api/authorizations', require('../src/routes/ticketAuthorizationRoutes'));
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

async function request(method, path, token, body) {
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
    if (text) {
        try {
            parsed = JSON.parse(text);
        } catch {
            parsed = { raw: text };
        }
    }
    return { status: response.status, body: parsed };
}

async function login(email) {
    const result = await request('POST', '/api/auth/login', null, {
        email,
        password: PASSWORD,
    });
    return {
        status: result.status,
        token: result.body && result.body.token,
        user: result.body && result.body.user,
        body: result.body,
    };
}

async function countRole(role) {
    const [[row]] = await pool.execute('SELECT COUNT(*) AS c FROM users WHERE role = ?', [role]);
    return Number(row.c);
}

async function userByEmail(email) {
    const [rows] = await pool.execute(
        'SELECT id, email, role, is_active, department_id, is_super_admin FROM users WHERE email = ?',
        [email]
    );
    return rows[0] || null;
}

function refused(status) {
    return status >= 400 && status < 500;
}

describe('unchecked role on staff user creation', { concurrency: false }, () => {
    before(async () => {
        await pool.query('DROP TABLE IF EXISTS user_permissions');
        await pool.query('DROP TABLE IF EXISTS notifications');
        await pool.query('DROP TABLE IF EXISTS users');
        await pool.query('DROP TABLE IF EXISTS app_settings');
        await pool.query('DROP TABLE IF EXISTS departments');
        await pool.query('DROP TABLE IF EXISTS companies');
        await pool.query(`
            CREATE TABLE IF NOT EXISTS companies (
                id INT NOT NULL PRIMARY KEY,
                name VARCHAR(255) NOT NULL
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS departments (
                id INT NOT NULL PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                company_id INT NULL
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS users (
                id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(255) NOT NULL,
                email VARCHAR(255) NOT NULL,
                password VARCHAR(255) NOT NULL,
                role ENUM('admin', 'agent', 'client', 'boss', 'purchasing', 'supplier') NOT NULL DEFAULT 'client',
                department_id INT NULL,
                company_id INT NULL,
                first_name VARCHAR(255) NULL,
                last_name VARCHAR(255) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
                activation_token VARCHAR(255) NULL,
                activation_token_expires DATETIME NULL,
                notification_email VARCHAR(255) NULL,
                whatsapp_number VARCHAR(30) NULL,
                push_enabled TINYINT(1) NOT NULL DEFAULT 1,
                supplier_invitation_token VARCHAR(64) NULL,
                supplier_invitation_expires DATETIME NULL,
                supplier_rubro VARCHAR(100) NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS user_permissions (
                user_id INT NOT NULL,
                permission_key VARCHAR(64) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, permission_key),
                CONSTRAINT fk_user_permissions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS app_settings (
                setting_key VARCHAR(100) NOT NULL PRIMARY KEY,
                setting_value TEXT NULL,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS notifications (
                id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                message TEXT NULL,
                type VARCHAR(64) NULL,
                related_id VARCHAR(64) NULL,
                related_type VARCHAR(64) NULL
            )
        `);

        const app = createApp();
        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
    });

    after(async () => {
        if (server) await new Promise((resolve) => server.close(resolve));
        await pool.end();
    });

    beforeEach(async () => {
        purchaseStore.reset();
        await pool.query('DELETE FROM user_permissions');
        await pool.query('DELETE FROM notifications');
        await pool.query('DELETE FROM users');
        await pool.query('DELETE FROM app_settings');
        await pool.query('DELETE FROM departments');
        await pool.query('DELETE FROM companies');

        await pool.execute('INSERT INTO companies (id, name) VALUES (?, ?)', [COMPANY_ID, 'Bacar']);
        await pool.execute('INSERT INTO departments (id, name, company_id) VALUES (?, ?, ?)', [
            DEPARTMENT_ID,
            'Operaciones',
            COMPANY_ID,
        ]);
        await pool.execute('INSERT INTO departments (id, name, company_id) VALUES (?, ?, ?)', [
            OTHER_DEPARTMENT_ID,
            'Otra',
            COMPANY_ID,
        ]);

        const hash = await bcrypt.hash(PASSWORD, 4);
        await pool.execute(
            `INSERT INTO users (id, username, email, password, role, department_id, company_id, first_name, last_name, is_active, is_super_admin)
             VALUES (?, ?, ?, ?, 'agent', ?, ?, 'Ana', 'Agente', 1, 0)`,
            [10, 'aagente', 'agent@example.com', hash, DEPARTMENT_ID, COMPANY_ID]
        );
        await pool.execute(
            `INSERT INTO users (id, username, email, password, role, department_id, company_id, first_name, last_name, is_active, is_super_admin)
             VALUES (?, ?, ?, ?, 'agent', ?, ?, 'Lia', 'Limitada', 1, 0)`,
            [11, 'llimitada', 'limited-agent@example.com', hash, DEPARTMENT_ID, COMPANY_ID]
        );
        await pool.execute(
            'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
            [11, 'tickets.view']
        );
        await pool.execute(
            `INSERT INTO users (id, username, email, password, role, department_id, company_id, first_name, last_name, is_active, is_super_admin)
             VALUES (?, ?, ?, ?, 'agent', ?, ?, 'Eva', 'Creadora', 1, 0)`,
            [12, 'ecreadora', 'creator-agent@example.com', hash, DEPARTMENT_ID, COMPANY_ID]
        );
        await pool.execute(
            'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
            [12, 'users.create']
        );
        await pool.execute(
            `INSERT INTO users (id, username, email, password, role, department_id, company_id, first_name, last_name, is_active, is_super_admin)
             VALUES (?, ?, ?, ?, 'admin', ?, ?, 'Ada', 'Admin', 1, 0)`,
            [13, 'aadmin', 'admin@example.com', hash, DEPARTMENT_ID, COMPANY_ID]
        );
        await pool.execute(
            'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
            [13, 'users.create']
        );
    });

    test('an agent on the default preset cannot create a boss who approves that department', async () => {
        const [permissionRows] = await pool.execute(
            'SELECT permission_key FROM user_permissions WHERE user_id = ?',
            [10]
        );
        assert.equal(permissionRows.length, 0);

        const session = await login('agent@example.com');
        assert.equal(session.status, 200);
        assert.ok(session.user.permissions.includes('users.create'));

        const direct = await request('PUT', '/api/purchases/pr-dept-7/approve', session.token, { approved: true });
        assert.equal(direct.status, 403);

        purchaseStore.seed('purchase_requests', 'pr-dept-7', {
            status: 'Pendiente de Aprobación',
            departmentId: DEPARTMENT_ID,
            productOrService: 'Toner',
        });
        purchaseStore.seed('purchase_requests', 'pr-dept-8', {
            status: 'Pendiente de Aprobación',
            departmentId: OTHER_DEPARTMENT_ID,
            productOrService: 'Sillas',
        });

        const created = await request('POST', '/api/users', session.token, {
            firstName: 'Beto',
            lastName: 'Jefe',
            email: 'boss@example.com',
            password: PASSWORD,
            company_id: COMPANY_ID,
            department_id: DEPARTMENT_ID,
            role: 'boss',
        });

        let approveSame = null;
        let approveOther = null;
        if (created.status < 400) {
            const boss = await login('boss@example.com');
            assert.equal(boss.status, 200, 'minted boss could not sign in');
            assert.equal(boss.user.role, 'boss');
            approveSame = await request('PUT', '/api/purchases/pr-dept-7/approve', boss.token, { approved: true });
            approveOther = await request('PUT', '/api/purchases/pr-dept-8/approve', boss.token, { approved: true });
        }

        const row = await userByEmail('boss@example.com');
        assert.deepEqual(
            {
                createRefused: refused(created.status),
                storedRole: row ? row.role : null,
                approveSame: approveSame ? approveSame.status : null,
                approveOther: approveOther ? approveOther.status : null,
                sameDepartment: purchaseStore.read('purchase_requests', 'pr-dept-7').status,
                otherDepartment: purchaseStore.read('purchase_requests', 'pr-dept-8').status,
            },
            {
                createRefused: true,
                storedRole: null,
                approveSame: null,
                approveOther: null,
                sameDepartment: 'Pendiente de Aprobación',
                otherDepartment: 'Pendiente de Aprobación',
            }
        );
    });

    test('an agent on the default preset cannot create a purchasing user who runs the desk', async () => {
        purchaseStore.seed('purchase_requests', 'pr-approved', {
            status: 'Aprobado',
            departmentId: OTHER_DEPARTMENT_ID,
            productOrService: 'Papel',
        });
        purchaseStore.seed('purchase_quotes', 'quote-a', {
            status: 'submitted',
            purchaseRequestId: 'pr-approved',
            supplierId: 1,
            supplierEmail: 'supplier-a@example.com',
        });
        purchaseStore.seed('purchase_quotes', 'quote-b', {
            status: 'submitted',
            purchaseRequestId: 'pr-approved',
            supplierId: 2,
            supplierEmail: 'supplier-b@example.com',
        });
        purchaseStore.seed('purchase_requests', 'pr-items', {
            status: 'Esperando presupuesto',
            departmentId: OTHER_DEPARTMENT_ID,
            productOrService: 'Silla',
            items: [{ name: 'Silla' }],
        });
        purchaseStore.seed('purchase_quotes', 'quote-item', {
            status: 'submitted',
            purchaseRequestId: 'pr-items',
            supplierId: 3,
            supplierEmail: 'supplier-c@example.com',
        });

        const session = await login('agent@example.com');
        const directList = await request('GET', '/api/purchases/all', session.token);
        assert.equal(directList.status, 403);

        const created = await request('POST', '/api/users', session.token, {
            firstName: 'Paula',
            lastName: 'Compras',
            email: 'purchasing@example.com',
            password: PASSWORD,
            company_id: COMPANY_ID,
            department_id: DEPARTMENT_ID,
            role: 'purchasing',
        });

        let listStatus = null;
        let listedIds = [];
        let winnerStatus = null;
        let itemStatus = null;
        let supplierStatus = null;
        if (created.status < 400) {
            const buyer = await login('purchasing@example.com');
            assert.equal(buyer.status, 200);
            assert.equal(buyer.user.role, 'purchasing');
            const list = await request('GET', '/api/purchases/all', buyer.token);
            listStatus = list.status;
            listedIds = (list.body && list.body.data ? list.body.data : []).map((row) => row.id);
            winnerStatus = (
                await request('PUT', '/api/purchases/quotes/quote-a/select-winner', buyer.token, {})
            ).status;
            itemStatus = (
                await request('PUT', '/api/purchases/pr-items/item-winners', buyer.token, {
                    itemWinners: [{ itemIndex: 0, quoteId: 'quote-item' }],
                })
            ).status;
            supplierStatus = (
                await request('POST', '/api/suppliers', buyer.token, {
                    companyName: 'Proveedor Nuevo',
                    email: 'new-supplier@example.com',
                    contactName: 'Nora Proveedora',
                })
            ).status;
        }

        const row = await userByEmail('purchasing@example.com');
        const supplier = await userByEmail('new-supplier@example.com');
        assert.deepEqual(
            {
                createRefused: refused(created.status),
                storedRole: row ? row.role : null,
                listStatus,
                listedIds,
                winnerStatus,
                itemStatus,
                supplierStatus,
                supplierRole: supplier ? supplier.role : null,
                purchaseStatus: purchaseStore.read('purchase_requests', 'pr-approved').status,
                winningQuote: purchaseStore.read('purchase_quotes', 'quote-a').status,
                otherQuote: purchaseStore.read('purchase_quotes', 'quote-b').status,
                itemPurchase: purchaseStore.read('purchase_requests', 'pr-items').status,
                itemQuote: purchaseStore.read('purchase_quotes', 'quote-item').status,
            },
            {
                createRefused: true,
                storedRole: null,
                listStatus: null,
                listedIds: [],
                winnerStatus: null,
                itemStatus: null,
                supplierStatus: null,
                supplierRole: null,
                purchaseStatus: 'Aprobado',
                winningQuote: 'submitted',
                otherQuote: 'submitted',
                itemPurchase: 'Esperando presupuesto',
                itemQuote: 'submitted',
            }
        );
    });

    test('an agent on the default preset cannot create an admin who replaces equipment authorizers', async () => {
        const original = [{ name: 'Laura', email: 'laura@example.com' }];
        await pool.execute(
            'INSERT INTO app_settings (setting_key, setting_value) VALUES (?, ?)',
            ['equipment_authorizers', JSON.stringify(original)]
        );

        const session = await login('agent@example.com');
        const direct = await request('PUT', '/api/authorizations/settings', session.token, {
            authorizers: [{ name: 'Nueva', email: 'nueva@example.com' }],
        });
        assert.equal(direct.status, 403);

        const created = await request('POST', '/api/users', session.token, {
            firstName: 'Aldo',
            lastName: 'Admin',
            email: 'minted-admin@example.com',
            password: PASSWORD,
            company_id: COMPANY_ID,
            department_id: DEPARTMENT_ID,
            role: 'admin',
        });

        let updateStatus = null;
        if (created.status < 400) {
            const minted = await login('minted-admin@example.com');
            assert.equal(minted.status, 200);
            assert.equal(minted.user.role, 'admin');
            assert.equal(minted.user.is_super_admin, false);
            updateStatus = (
                await request('PUT', '/api/authorizations/settings', minted.token, {
                    authorizers: [{ name: 'Nueva', email: 'nueva@example.com' }],
                })
            ).status;
        }

        const [[stored]] = await pool.execute(
            'SELECT setting_value FROM app_settings WHERE setting_key = ?',
            ['equipment_authorizers']
        );
        const row = await userByEmail('minted-admin@example.com');
        assert.deepEqual(
            {
                createRefused: refused(created.status),
                storedRole: row ? row.role : null,
                updateStatus,
                authorizers: JSON.parse(stored.setting_value),
            },
            {
                createRefused: true,
                storedRole: null,
                updateStatus: null,
                authorizers: original,
            }
        );
    });

    test('an agent on the default preset cannot reactivate an inactive account into a privileged role', async () => {
        const hash = await bcrypt.hash(PASSWORD, 4);
        await pool.execute(
            `INSERT INTO users (username, email, password, role, department_id, company_id, first_name, last_name, is_active)
             VALUES ('cliente', 'inactive@example.com', ?, 'client', ?, ?, 'Ines', 'Inactiva', 0)`,
            [hash, DEPARTMENT_ID, COMPANY_ID]
        );

        const session = await login('agent@example.com');
        const created = await request('POST', '/api/users', session.token, {
            firstName: 'Ines',
            lastName: 'Inactiva',
            email: 'inactive@example.com',
            password: PASSWORD,
            company_id: COMPANY_ID,
            department_id: DEPARTMENT_ID,
            role: 'admin',
        });

        const row = await userByEmail('inactive@example.com');
        let settingsStatus = null;
        if (Number(row.is_active) === 1 && row.role === 'admin') {
            const minted = await login('inactive@example.com');
            settingsStatus = (
                await request('PUT', '/api/authorizations/settings', minted.token, {
                    authorizers: [{ name: 'Nueva', email: 'nueva@example.com' }],
                })
            ).status;
        }

        assert.deepEqual(
            {
                createRefused: refused(created.status),
                role: row.role,
                active: Number(row.is_active),
                settingsStatus,
            },
            {
                createRefused: true,
                role: 'client',
                active: 0,
                settingsStatus: null,
            }
        );
    });

    test('an agent on the default preset cannot create an internal boss, purchasing, or admin account', async () => {
        const session = await login('agent@example.com');
        const before = {
            boss: await countRole('boss'),
            purchasing: await countRole('purchasing'),
            admin: await countRole('admin'),
        };

        const statuses = [];
        for (const role of ['boss', 'purchasing', 'admin']) {
            const created = await request('POST', '/api/users', session.token, {
                firstName: 'Interno',
                lastName: role,
                company_id: COMPANY_ID,
                department_id: DEPARTMENT_ID,
                role,
                isInternal: true,
            });
            statuses.push(created.status);
        }

        assert.deepEqual(
            {
                refused: statuses.map((status) => refused(status)),
                boss: await countRole('boss'),
                purchasing: await countRole('purchasing'),
                admin: await countRole('admin'),
            },
            {
                refused: [true, true, true],
                boss: before.boss,
                purchasing: before.purchasing,
                admin: before.admin,
            }
        );
    });

    test('an agent who only has users.create still cannot assign boss, purchasing, or admin', async () => {
        const [permissionRows] = await pool.execute(
            'SELECT permission_key FROM user_permissions WHERE user_id = ?',
            [12]
        );
        assert.deepEqual(
            permissionRows.map((row) => row.permission_key),
            ['users.create']
        );

        const session = await login('creator-agent@example.com');
        assert.equal(session.status, 200);
        assert.deepEqual(session.user.permissions, ['users.create']);

        const statuses = [];
        for (const role of ['boss', 'purchasing', 'admin']) {
            const created = await request('POST', '/api/users', session.token, {
                firstName: 'Extra',
                lastName: role,
                email: `${role}-by-creator@example.com`,
                password: PASSWORD,
                company_id: COMPANY_ID,
                department_id: DEPARTMENT_ID,
                role,
            });
            statuses.push({ role, status: created.status, stored: await userByEmail(`${role}-by-creator@example.com`) });
        }

        assert.deepEqual(
            statuses.map((entry) => ({
                role: entry.role,
                refused: refused(entry.status),
                storedRole: entry.stored ? entry.stored.role : null,
            })),
            [
                { role: 'boss', refused: true, storedRole: null },
                { role: 'purchasing', refused: true, storedRole: null },
                { role: 'admin', refused: true, storedRole: null },
            ]
        );
    });

    test('an admin with users.create can create a boss who approves only that department', async () => {
        purchaseStore.seed('purchase_requests', 'pr-admin-dept', {
            status: 'Pendiente de Aprobación',
            departmentId: DEPARTMENT_ID,
            productOrService: 'Cables',
        });
        purchaseStore.seed('purchase_requests', 'pr-admin-other', {
            status: 'Pendiente de Aprobación',
            departmentId: OTHER_DEPARTMENT_ID,
            productOrService: 'Monitores',
        });

        const session = await login('admin@example.com');
        assert.equal(session.status, 200);

        const created = await request('POST', '/api/users', session.token, {
            firstName: 'Bruno',
            lastName: 'Jefe',
            email: 'legit-boss@example.com',
            password: PASSWORD,
            company_id: COMPANY_ID,
            department_id: DEPARTMENT_ID,
            role: 'boss',
        });
        assert.equal(created.status, 201);
        assert.equal(created.body.data.role, 'boss');

        const boss = await login('legit-boss@example.com');
        assert.equal(boss.status, 200);
        const same = await request('PUT', '/api/purchases/pr-admin-dept/approve', boss.token, { approved: true });
        const other = await request('PUT', '/api/purchases/pr-admin-other/approve', boss.token, { approved: true });
        assert.equal(same.status, 200);
        assert.equal(same.body.data.status, 'Aprobado');
        assert.equal(purchaseStore.read('purchase_requests', 'pr-admin-dept').status, 'Aprobado');
        assert.equal(other.status, 403);
        assert.equal(purchaseStore.read('purchase_requests', 'pr-admin-other').status, 'Pendiente de Aprobación');
    });

    test('an agent cannot assign a privileged role through the user update route', async () => {
        const session = await login('agent@example.com');
        const updated = await request('PUT', '/api/users/13', session.token, { role: 'boss' });
        const [[row]] = await pool.execute('SELECT role FROM users WHERE id = ?', [13]);
        assert.equal(updated.status, 403);
        assert.equal(row.role, 'admin');
    });

    test('an agent whose stored permissions omit users.create cannot create a user', async () => {
        const session = await login('limited-agent@example.com');
        assert.equal(session.status, 200);
        assert.equal(session.user.permissions.includes('users.create'), false);

        const created = await request('POST', '/api/users', session.token, {
            firstName: 'Cliente',
            lastName: 'Nuevo',
            email: 'client@example.com',
            password: PASSWORD,
            company_id: COMPANY_ID,
            department_id: DEPARTMENT_ID,
            role: 'client',
        });
        assert.equal(created.status, 403);
        assert.equal(await userByEmail('client@example.com'), null);
    });
});
