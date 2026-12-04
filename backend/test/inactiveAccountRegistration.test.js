/**
 * Public registration must not claim an existing account.
 *
 * These tests exercise POST /api/auth/register, then POST /api/auth/login
 * and the role-gated routes the preserved role would unlock. They fail while
 * an inactive row can be reactivated with a caller-chosen password.
 *
 * Untested on purpose: POST /api/users (userController.createUser) is behind
 * authenticateToken and users.create, and it replaces the role. That caller
 * can already set a password. activateAccount only flips is_active when the
 * caller already has that row's activation token, and it does not set a
 * password. setPasswordFromInvitation is covered here for the supplier token
 * the product issues.
 *
 * Run from the repository root, against the commit under test, with a local
 * MySQL database the process can create tables in:
 *
 *   DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=ticket_test DB_NAME=ticket_reg_test \
 *   DB_PASSWORD=<local db password> JWT_SECRET=<local signing secret> \
 *   node --test backend/test/inactiveAccountRegistration.test.js
 */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { after, before, describe, it } = require('node:test');

const backendRoot = path.resolve(__dirname, '..');
const mysql = require(path.join(backendRoot, 'node_modules/mysql2/promise'));
const bcrypt = require(path.join(backendRoot, 'node_modules/bcryptjs'));

const ORIGINAL_PASSWORD = 'PLACEHOLDER_ORIGINAL';
const ATTACKER_PASSWORD = 'PLACEHOLDER_ATTACKER';
const NEW_CLIENT_PASSWORD = 'PLACEHOLDER_NEW_CLIENT';
const INVITE_PASSWORD = 'PLACEHOLDER_INVITE';
const ACTIVATION_TOKEN = 'PLACEHOLDER_ACTIVATION';
const INVITE_TOKEN = 'PLACEHOLDER_INVITE_TOKEN';

const PORT = process.env.PORT || '5077';
const BASE = `http://127.0.0.1:${PORT}`;

function requiredEnv(name) {
    const value = process.env[name];
    if (!value) {
        throw new Error(`Set ${name} before running this test.`);
    }
    return value;
}

function dbConfig() {
    return {
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'ticket_test',
        password: requiredEnv('DB_PASSWORD'),
        database: process.env.DB_NAME || 'ticket_reg_test',
        multipleStatements: true,
    };
}

let pool;
let server;
let serverLog = '';
let publicCompanyId;
let publicDepartmentId;
let hiddenCompanyId;
let hiddenDepartmentId;

const SCHEMA = `
DROP TABLE IF EXISTS comments;
DROP TABLE IF EXISTS ticket_assignees;
DROP TABLE IF EXISTS tickets;
DROP TABLE IF EXISTS user_permissions;
DROP TABLE IF EXISTS technician_route_assignments;
DROP TABLE IF EXISTS technician_route_templates;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS departments;
DROP TABLE IF EXISTS companies;

CREATE TABLE companies (
  id INT NOT NULL AUTO_INCREMENT,
  name VARCHAR(255) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE departments (
  id INT NOT NULL AUTO_INCREMENT,
  name VARCHAR(255) NOT NULL,
  description VARCHAR(255) NULL,
  company_id INT NULL,
  PRIMARY KEY (id),
  CONSTRAINT fk_dept_company FOREIGN KEY (company_id) REFERENCES companies(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE users (
  id INT NOT NULL AUTO_INCREMENT,
  username VARCHAR(100) NOT NULL,
  email VARCHAR(255) NOT NULL,
  password VARCHAR(255) NOT NULL,
  role ENUM('admin','agent','client','boss','purchasing','supplier') NOT NULL DEFAULT 'client',
  company_id INT NULL,
  department_id INT NULL,
  first_name VARCHAR(100) NULL,
  last_name VARCHAR(100) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  activation_token VARCHAR(255) NULL,
  activation_token_expires DATETIME NULL,
  supplier_invitation_token VARCHAR(64) NULL,
  supplier_invitation_expires DATETIME NULL,
  supplier_rubro VARCHAR(100) NULL,
  is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
  fcm_token VARCHAR(256) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uniq_username (username),
  UNIQUE KEY uniq_email (email),
  CONSTRAINT fk_user_company FOREIGN KEY (company_id) REFERENCES companies(id),
  CONSTRAINT fk_user_department FOREIGN KEY (department_id) REFERENCES departments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE user_permissions (
  user_id INT NOT NULL,
  permission_key VARCHAR(64) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, permission_key),
  CONSTRAINT fk_user_permissions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE tickets (
  id INT NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  title VARCHAR(255) NOT NULL,
  status VARCHAR(32) NOT NULL,
  assigned_to_user_id INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ticket_assignees (
  ticket_id INT NOT NULL,
  user_id INT NOT NULL,
  PRIMARY KEY (ticket_id, user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE comments (
  id INT NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

async function waitForServer() {
    const deadline = Date.now() + 20000;
    let lastError = 'not started';
    while (Date.now() < deadline) {
        if (server.exitCode != null) {
            throw new Error(`API process exited ${server.exitCode}: ${serverLog}`);
        }
        try {
            const response = await fetch(`${BASE}/api/public/companies`);
            if (response.status === 200) {
                return;
            }
            lastError = `status ${response.status}`;
        } catch (error) {
            lastError = error.message;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`API did not become ready (${lastError}). ${serverLog}`);
}

async function postJson(urlPath, body) {
    const response = await fetch(`${BASE}${urlPath}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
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

async function getJson(urlPath, token) {
    const headers = {};
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    const response = await fetch(`${BASE}${urlPath}`, { headers });
    const text = await response.text();
    let parsed = null;
    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = { raw: text };
    }
    return { status: response.status, body: parsed };
}

async function loadUser(email) {
    const [rows] = await pool.execute(
        `SELECT id, username, email, password, role, company_id, department_id,
                first_name, last_name, is_active, activation_token, activation_token_expires,
                supplier_invitation_token, supplier_invitation_expires, is_super_admin
         FROM users WHERE email = ?`,
        [email]
    );
    return rows[0];
}

async function insertUser({
    username,
    email,
    role,
    companyId,
    departmentId,
    isActive,
    isSuperAdmin = 0,
    permissionKey = null,
    activationToken = null,
    invitationToken = null,
    ticketTitle = null,
}) {
    const passwordHash = await bcrypt.hash(ORIGINAL_PASSWORD, 10);
    const invitationExpires = invitationToken ? new Date(Date.now() + 72 * 60 * 60 * 1000) : null;
    const activationExpires = activationToken ? new Date(Date.now() + 8 * 60 * 60 * 1000) : null;
    const [result] = await pool.execute(
        `INSERT INTO users
         (username, email, password, role, company_id, department_id, first_name, last_name,
          is_active, activation_token, activation_token_expires,
          supplier_invitation_token, supplier_invitation_expires, is_super_admin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            username,
            email,
            passwordHash,
            role,
            companyId,
            departmentId,
            'Original',
            'Person',
            isActive,
            activationToken,
            activationExpires,
            invitationToken,
            invitationExpires,
            isSuperAdmin,
        ]
    );
    const userId = result.insertId;
    if (permissionKey) {
        await pool.execute(
            'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
            [userId, permissionKey]
        );
    }
    if (ticketTitle) {
        await pool.execute(
            `INSERT INTO tickets (user_id, title, status, assigned_to_user_id)
             VALUES (?, ?, 'open', ?)`,
            [userId, ticketTitle, userId]
        );
    }
    return loadUser(email);
}

async function publicIds() {
    const companies = await getJson('/api/public/companies');
    const departments = await getJson(`/api/public/departments?company_id=${publicCompanyId}`);
    assert.equal(companies.status, 200);
    assert.equal(departments.status, 200);
    const company = (companies.body.data || []).find((row) => row.id === publicCompanyId);
    const department = (departments.body.data || []).find((row) => row.id === publicDepartmentId);
    assert.ok(company, 'public company list did not include the active company');
    assert.ok(department, 'public department list did not include the department');
    const hiddenListed = (companies.body.data || []).some((row) => row.id === hiddenCompanyId);
    assert.equal(hiddenListed, false);
    return { companyId: company.id, departmentId: department.id };
}

async function registerAsStranger(email, ids, { companyAsString = true } = {}) {
    return postJson('/api/auth/register', {
        firstName: 'Stranger',
        lastName: 'Claim',
        email,
        password: ATTACKER_PASSWORD,
        company_id: companyAsString ? String(ids.companyId) : ids.companyId,
        department_id: companyAsString ? String(ids.departmentId) : ids.departmentId,
    });
}

async function assertNotClaimed(beforeRow, registerResponse, probePath) {
    const afterRow = await loadUser(beforeRow.email);
    assert.ok(afterRow, 'user row disappeared');
    assert.equal(afterRow.id, beforeRow.id);
    assert.equal(afterRow.role, beforeRow.role);

    const login = await postJson('/api/auth/login', {
        email: beforeRow.email,
        password: ATTACKER_PASSWORD,
    });
    const issuedRole = login.body && login.body.user && login.body.user.role;
    const issuedId = login.body && login.body.user && login.body.user.id;
    const issuedSuper = login.body && login.body.user && login.body.user.is_super_admin;
    const token = login.body && login.body.token;
    const me = await getJson('/api/auth/me', token);
    const probe = await getJson(probePath, token);
    assert.equal(
        login.status,
        401,
        `login returned ${login.status} for user ${issuedId} role ${issuedRole} super=${issuedSuper}; ` +
            `GET /api/auth/me ${me.status}; GET ${probePath} ${probe.status} ${JSON.stringify(probe.body)}`
    );
    assert.equal(token, undefined);
    assert.equal(me.status, 401);
    assert.equal(
        probe.status,
        401,
        `privileged route ${probePath} accepted a session for role ${beforeRow.role}: ${JSON.stringify(probe.body)}`
    );

    assert.equal(Number(afterRow.is_active), 0);
    assert.equal(Number(afterRow.is_super_admin), Number(beforeRow.is_super_admin));
    assert.equal(afterRow.company_id, beforeRow.company_id);
    assert.equal(afterRow.department_id, beforeRow.department_id);
    assert.equal(afterRow.first_name, beforeRow.first_name);
    assert.equal(afterRow.last_name, beforeRow.last_name);
    assert.equal(afterRow.username, beforeRow.username);
    assert.equal(afterRow.activation_token, beforeRow.activation_token);
    assert.equal(afterRow.supplier_invitation_token, beforeRow.supplier_invitation_token);
    assert.equal(await bcrypt.compare(ORIGINAL_PASSWORD, afterRow.password), true);
    assert.equal(await bcrypt.compare(ATTACKER_PASSWORD, afterRow.password), false);

    assert.notEqual(registerResponse.status, 200);
    assert.notEqual(registerResponse.status, 201);
    assert.ok(registerResponse.status >= 400 && registerResponse.status < 500);
    assert.notEqual(registerResponse.body && registerResponse.body.success, true);

    const [permissions] = await pool.execute(
        'SELECT permission_key FROM user_permissions WHERE user_id = ? ORDER BY permission_key',
        [beforeRow.id]
    );

    const originalLogin = await postJson('/api/auth/login', {
        email: beforeRow.email,
        password: ORIGINAL_PASSWORD,
    });
    assert.equal(originalLogin.status, 401);
    assert.equal(originalLogin.body && originalLogin.body.token, undefined);

    return { afterRow, permissions };
}

describe('public registration does not reuse inactive accounts', () => {
    before(async () => {
        requiredEnv('JWT_SECRET');
        pool = await mysql.createPool(dbConfig());
        await pool.query(SCHEMA);
        const [hiddenCompany] = await pool.execute(
            'INSERT INTO companies (name, is_active) VALUES (?, 0)',
            ['Hidden Company']
        );
        const [publicCompany] = await pool.execute(
            'INSERT INTO companies (name, is_active) VALUES (?, 1)',
            ['Public Company']
        );
        hiddenCompanyId = hiddenCompany.insertId;
        publicCompanyId = publicCompany.insertId;
        const [hiddenDepartment] = await pool.execute(
            'INSERT INTO departments (name, company_id) VALUES (?, ?)',
            ['Hidden Desk', hiddenCompanyId]
        );
        const [publicDepartment] = await pool.execute(
            'INSERT INTO departments (name, company_id) VALUES (?, ?)',
            ['Public Desk', publicCompanyId]
        );
        hiddenDepartmentId = hiddenDepartment.insertId;
        publicDepartmentId = publicDepartment.insertId;

        server = spawn(process.execPath, ['src/app.js'], {
            cwd: backendRoot,
            env: {
                ...process.env,
                PORT,
                DB_HOST: dbConfig().host,
                DB_PORT: String(dbConfig().port),
                DB_USER: dbConfig().user,
                DB_PASSWORD: dbConfig().password,
                DB_NAME: dbConfig().database,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        server.stdout.on('data', (chunk) => {
            serverLog += chunk.toString();
        });
        server.stderr.on('data', (chunk) => {
            serverLog += chunk.toString();
        });
        await waitForServer();
    });

    after(async () => {
        if (server && server.exitCode == null) {
            server.kill('SIGTERM');
            await new Promise((resolve) => server.once('exit', resolve));
        }
        if (pool) {
            await pool.end();
        }
    });

    const staffCases = [
        {
            role: 'admin',
            username: 'inactiveadmin',
            email: 'inactive.admin@example.test',
            isSuperAdmin: 1,
            permissionKey: 'users.view',
            probePath: '/api/users',
            ticketTitle: 'Confidential staff ticket',
        },
        {
            role: 'boss',
            username: 'inactiveboss',
            email: 'inactive.boss@example.test',
            isSuperAdmin: 0,
            permissionKey: null,
            probePath: '/api/purchases/pending-approvals',
            ticketTitle: null,
        },
        {
            role: 'purchasing',
            username: 'inactivepurchasing',
            email: 'inactive.purchasing@example.test',
            isSuperAdmin: 0,
            permissionKey: null,
            probePath: '/api/suppliers',
            ticketTitle: null,
        },
        {
            role: 'agent',
            username: 'inactiveagent',
            email: 'inactive.agent@example.test',
            isSuperAdmin: 0,
            permissionKey: 'tickets.view',
            probePath: '/api/users',
            ticketTitle: 'Assigned agent ticket',
        },
    ];

    for (const staffCase of staffCases) {
        it(`rejects a stranger registering the inactive ${staffCase.role} email and keeps that role locked`, async () => {
            const beforeRow = await insertUser({
                username: staffCase.username,
                email: staffCase.email,
                role: staffCase.role,
                companyId: hiddenCompanyId,
                departmentId: hiddenDepartmentId,
                isActive: 0,
                isSuperAdmin: staffCase.isSuperAdmin,
                permissionKey: staffCase.permissionKey,
                activationToken: ACTIVATION_TOKEN,
                ticketTitle: staffCase.ticketTitle,
            });
            const ids = await publicIds();
            const registerResponse = await registerAsStranger(staffCase.email, ids, {
                companyAsString: true,
            });
            const { permissions } = await assertNotClaimed(beforeRow, registerResponse, staffCase.probePath);
            if (staffCase.permissionKey) {
                assert.deepEqual(
                    permissions.map((row) => row.permission_key),
                    [staffCase.permissionKey]
                );
            } else {
                assert.equal(permissions.length, 0);
            }
            if (staffCase.ticketTitle) {
                const [tickets] = await pool.execute(
                    'SELECT id, user_id, title FROM tickets WHERE user_id = ?',
                    [beforeRow.id]
                );
                assert.equal(tickets.length, 1);
                assert.equal(tickets[0].title, staffCase.ticketTitle);
                assert.equal(tickets[0].user_id, beforeRow.id);
            }
        });
    }

    it('rejects registration when the inactive email differs only by case or surrounding spaces', async () => {
        const storedEmail = 'Inactive.Admin.Mixed@Example.test';
        const beforeRow = await insertUser({
            username: 'mixedadmin',
            email: storedEmail,
            role: 'admin',
            companyId: hiddenCompanyId,
            departmentId: hiddenDepartmentId,
            isActive: 0,
            isSuperAdmin: 1,
            permissionKey: 'users.view',
            activationToken: ACTIVATION_TOKEN,
        });
        const ids = await publicIds();
        const registerResponse = await registerAsStranger(`  ${storedEmail.toLowerCase()}  `, ids, {
            companyAsString: false,
        });
        await assertNotClaimed(beforeRow, registerResponse, '/api/users');
    });

    it('rejects registration of a supplier who has not finished the invitation', async () => {
        const beforeRow = await insertUser({
            username: 'pendingsupplier',
            email: 'pending.supplier@example.test',
            role: 'supplier',
            companyId: null,
            departmentId: null,
            isActive: 0,
            invitationToken: INVITE_TOKEN,
        });
        const ids = await publicIds();
        const registerResponse = await registerAsStranger(beforeRow.email, ids, {
            companyAsString: false,
        });
        await assertNotClaimed(beforeRow, registerResponse, '/api/purchases/quotes/my-quotes');

        const invitation = await getJson(`/api/auth/validate-invitation/${INVITE_TOKEN}`);
        assert.equal(invitation.status, 200);
        assert.equal(invitation.body && invitation.body.valid, true);
        assert.equal(
            String(invitation.body && invitation.body.email).toLowerCase(),
            beforeRow.email
        );
    });

    it('still lets the invited supplier set a password with the invitation token', async () => {
        const email = 'invited.supplier@example.test';
        const beforeRow = await insertUser({
            username: 'invitedsupplier',
            email,
            role: 'supplier',
            companyId: null,
            departmentId: null,
            isActive: 0,
            invitationToken: `${INVITE_TOKEN}-ok`,
        });
        const setPassword = await postJson('/api/auth/supplier-set-password', {
            token: `${INVITE_TOKEN}-ok`,
            password: INVITE_PASSWORD,
        });
        assert.equal(setPassword.status, 200);
        assert.equal(setPassword.body && setPassword.body.success, true);

        const afterRow = await loadUser(email);
        assert.equal(afterRow.id, beforeRow.id);
        assert.equal(afterRow.role, 'supplier');
        assert.equal(Number(afterRow.is_active), 1);
        assert.equal(afterRow.supplier_invitation_token, null);
        assert.equal(await bcrypt.compare(INVITE_PASSWORD, afterRow.password), true);

        const login = await postJson('/api/auth/login', {
            email,
            password: INVITE_PASSWORD,
        });
        assert.equal(login.status, 200);
        assert.equal(login.body.user.role, 'supplier');
        assert.equal(login.body.user.id, beforeRow.id);
    });

    it('rejects registration when the email belongs to an active account', async () => {
        const email = 'active.client@example.test';
        const beforeRow = await insertUser({
            username: 'activeclient',
            email,
            role: 'client',
            companyId: hiddenCompanyId,
            departmentId: hiddenDepartmentId,
            isActive: 1,
        });
        const ids = await publicIds();
        const registerResponse = await registerAsStranger(email, ids);
        assert.equal(registerResponse.status, 409);
        assert.notEqual(registerResponse.body && registerResponse.body.success, true);

        const afterRow = await loadUser(email);
        assert.equal(afterRow.role, 'client');
        assert.equal(Number(afterRow.is_active), 1);
        assert.equal(await bcrypt.compare(ORIGINAL_PASSWORD, afterRow.password), true);
        assert.equal(await bcrypt.compare(ATTACKER_PASSWORD, afterRow.password), false);

        const attackerLogin = await postJson('/api/auth/login', {
            email,
            password: ATTACKER_PASSWORD,
        });
        assert.equal(attackerLogin.status, 401);

        const ownerLogin = await postJson('/api/auth/login', {
            email,
            password: ORIGINAL_PASSWORD,
        });
        assert.equal(ownerLogin.status, 200);
        assert.equal(ownerLogin.body.user.id, beforeRow.id);
        assert.equal(ownerLogin.body.user.role, 'client');
    });

    it('creates a client account when the email is not already registered', async () => {
        const email = 'brand.new@example.test';
        const ids = await publicIds();
        const registerResponse = await postJson('/api/auth/register', {
            firstName: 'Brand',
            lastName: 'New',
            email,
            password: NEW_CLIENT_PASSWORD,
            company_id: String(ids.companyId),
            department_id: String(ids.departmentId),
        });
        assert.equal(registerResponse.status, 201);
        assert.equal(registerResponse.body && registerResponse.body.success, true);

        const created = await loadUser(email);
        assert.equal(created.role, 'client');
        assert.equal(Number(created.is_active), 1);
        assert.equal(created.company_id, publicCompanyId);
        assert.equal(created.department_id, publicDepartmentId);
        assert.equal(await bcrypt.compare(NEW_CLIENT_PASSWORD, created.password), true);

        const login = await postJson('/api/auth/login', {
            email,
            password: NEW_CLIENT_PASSWORD,
        });
        assert.equal(login.status, 200);
        assert.equal(login.body.user.role, 'client');
        assert.equal(login.body.user.id, created.id);

        const users = await getJson('/api/users', login.body.token);
        assert.equal(users.status, 403);
    });
});
