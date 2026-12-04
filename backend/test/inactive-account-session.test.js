/**
 * Session renewal must stop when an account is deactivated.
 *
 * These tests exercise the real login, user-update, refresh, profile,
 * push-token, and Socket.IO paths. They fail while a refresh token or
 * access token issued before deactivation is still accepted.
 *
 * Requires MariaDB on 127.0.0.1:3306. The process bootstraps its own
 * database through the local root socket (sudo mysql) and does not use
 * application credentials.
 *
 * Run from the repository root:
 *   node --test backend/test/inactive-account-session.test.js
 *
 * Purchase magic-approve and magic-reject are not covered. Those handlers
 * return before loading the user when Firestore is not configured.
 */

const assert = require('node:assert/strict');
const crypto = require('crypto');
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const { after, before, describe, test } = require('node:test');

const socketIoSocketPath = path.join(__dirname, '../node_modules/socket.io/dist/socket.js');

const PLACEHOLDER_PASSWORD = 'placeholder-password';
const PLACEHOLDER_FCM_TOKEN = 'placeholder-fcm-token';
const DB_NAME = 'ticket_system_inactive_session';
const DB_USER = 'ticket_inactive_test';

const listeningServers = [];
const serverSockets = new Map();

let apiBase;
let socketBase;
let pool;
let passwordHash;
let originalListen;
let originalJoin;

function redact(body) {
    if (!body || typeof body !== 'object') return body;
    const copy = { ...body };
    if (copy.token) copy.token = '[redacted]';
    if (copy.refreshToken) copy.refreshToken = '[redacted]';
    if (copy.user) copy.user = { id: copy.user.id, role: copy.user.role };
    return copy;
}

function runMysql(sql) {
    return new Promise((resolve, reject) => {
        const child = spawn('sudo', ['mysql', '--socket=/run/mysqld/mysqld.sock', '-u', 'root'], {
            stdio: ['pipe', 'pipe', 'pipe'],
        });
        let stderr = '';
        child.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
        });
        child.on('error', reject);
        child.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`mysql bootstrap exited ${code}: ${stderr}`));
        });
        child.stdin.end(sql);
    });
}

async function request(method, path, { token, body } = {}) {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${apiBase}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = text;
    try {
        parsed = text ? JSON.parse(text) : null;
    } catch {
        parsed = text;
    }
    return { status: response.status, body: parsed };
}

async function login(email) {
    const response = await request('POST', '/api/auth/login', {
        body: { email, password: PLACEHOLDER_PASSWORD },
    });
    if (response.status !== 200 || typeof response.body?.token !== 'string' || typeof response.body?.refreshToken !== 'string') {
        assert.fail(`login for ${email} failed with status ${response.status} message ${response.body?.message || ''}`);
    }
    return response.body;
}

function assertDenied(response, label) {
    const statusOk = response.status === 401 || response.status === 403;
    assert.ok(
        statusOk,
        `${label}: expected 401 or 403, got ${response.status} body ${JSON.stringify(redact(response.body))}`
    );
    const issued = response.body && typeof response.body.token === 'string' && response.body.token.length > 0;
    assert.equal(issued, false, `${label}: response included an access token`);
    assert.notEqual(response.body?.success, true, `${label}: response was successful`);
}

async function seedAccounts({ victimRole, victimSuperAdmin }) {
    await pool.query('DELETE FROM user_permissions').catch((error) => {
        if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
    });
    await pool.query('DELETE FROM technician_route_assignments').catch((error) => {
        if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
    });
    await pool.query('DELETE FROM technician_route_templates').catch((error) => {
        if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
    });
    await pool.query('DELETE FROM users');
    await pool.query('DELETE FROM companies');

    const [company] = await pool.execute('INSERT INTO companies (name, is_active) VALUES (?, 1)', ['Session Co']);
    const companyId = company.insertId;

    async function insertUser({ username, email, role, departmentId, superAdmin, firstName }) {
        const [result] = await pool.execute(
            `INSERT INTO users
                (username, email, password, role, company_id, department_id, first_name, last_name, is_active, is_super_admin)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
            [username, email, passwordHash, role, companyId, departmentId, firstName, 'Account', superAdmin ? 1 : 0]
        );
        return { id: result.insertId, email, role, departmentId, firstName };
    }

    const operator = await insertUser({
        username: 'operator.admin',
        email: 'operator@example.test',
        role: 'admin',
        departmentId: 1,
        superAdmin: true,
        firstName: 'Operator',
    });
    const victim = await insertUser({
        username: `victim.${victimRole}`,
        email: 'victim@example.test',
        role: victimRole,
        departmentId: 4,
        superAdmin: victimSuperAdmin,
        firstName: 'Victim',
    });
    const decoy = await insertUser({
        username: 'decoy.client',
        email: 'decoy@example.test',
        role: 'client',
        departmentId: 8,
        superAdmin: false,
        firstName: 'Original',
    });
    return { operator, victim, decoy };
}

async function deactivate(operatorToken, victimId) {
    const response = await request('PUT', `/api/users/${victimId}`, {
        token: operatorToken,
        body: { is_active: false },
    });
    assert.equal(response.status, 200, `deactivation failed: ${JSON.stringify(response.body)}`);
    const [rows] = await pool.execute('SELECT is_active FROM users WHERE id = ?', [victimId]);
    assert.equal(Number(rows[0].is_active), 0);
}

function accountRooms(user) {
    return [`user-${user.id}`, user.role, `department-${user.departmentId}`];
}

function connectSocket(token, decoyId) {
    const { io } = require('socket.io-client');
    return new Promise((resolve, reject) => {
        const socket = io(socketBase, {
            auth: { token, id: decoyId, userId: decoyId },
            transports: ['websocket'],
            reconnection: false,
            timeout: 5000,
            forceNew: true,
        });
        const timer = setTimeout(() => {
            socket.close();
            reject(new Error('socket connection timed out'));
        }, 5000);
        socket.on('connect', () => {
            clearTimeout(timer);
            setTimeout(() => resolve(socket), 30);
        });
        socket.on('connect_error', (error) => {
            clearTimeout(timer);
            socket.close();
            reject(error);
        });
    });
}

function roomsFor(socketId) {
    const serverSocket = serverSockets.get(socketId);
    if (!serverSocket) return [];
    return [...serverSocket.rooms];
}

describe('deactivated account session renewal', { concurrency: false }, () => {
    before(async () => {
        const dbPassword = crypto.randomBytes(18).toString('hex');
        const jwtSecret = crypto.randomBytes(24).toString('hex');
        await runMysql(`
            CREATE DATABASE IF NOT EXISTS ${DB_NAME} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
            CREATE USER IF NOT EXISTS '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${dbPassword}';
            ALTER USER '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${dbPassword}';
            GRANT ALL PRIVILEGES ON ${DB_NAME}.* TO '${DB_USER}'@'127.0.0.1';
            FLUSH PRIVILEGES;
            USE ${DB_NAME};
            DROP TABLE IF EXISTS technician_route_assignments;
            DROP TABLE IF EXISTS technician_route_templates;
            DROP TABLE IF EXISTS user_permissions;
            DROP TABLE IF EXISTS users;
            DROP TABLE IF EXISTS companies;
            CREATE TABLE companies (
                id INT NOT NULL AUTO_INCREMENT,
                name VARCHAR(191) NOT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                PRIMARY KEY (id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
            CREATE TABLE users (
                id INT NOT NULL AUTO_INCREMENT,
                username VARCHAR(191) NOT NULL,
                email VARCHAR(191) NOT NULL,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(32) NOT NULL,
                company_id INT NULL,
                department_id INT NULL,
                first_name VARCHAR(191) NULL,
                last_name VARCHAR(191) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
                activation_token VARCHAR(255) NULL,
                activation_token_expires DATETIME NULL,
                supplier_invitation_token VARCHAR(255) NULL,
                supplier_invitation_expires DATETIME NULL,
                fcm_token VARCHAR(256) NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_users_email (email),
                UNIQUE KEY uq_users_username (username)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
            CREATE TABLE user_permissions (
                user_id INT NOT NULL,
                permission_key VARCHAR(64) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, permission_key),
                CONSTRAINT fk_user_permissions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
        `);

        process.env.DB_HOST = '127.0.0.1';
        process.env.DB_PORT = '3306';
        process.env.DB_USER = DB_USER;
        process.env.DB_PASSWORD = dbPassword;
        process.env.DB_NAME = DB_NAME;
        process.env.JWT_SECRET = jwtSecret;
        process.env.PORT = '0';
        delete process.env.FIREBASE_CREDENTIALS;

        const bcrypt = require('bcryptjs');
        passwordHash = await bcrypt.hash(PLACEHOLDER_PASSWORD, 4);

        originalListen = http.Server.prototype.listen;
        http.Server.prototype.listen = function listenSpy(...args) {
            listeningServers.push(this);
            return originalListen.apply(this, args);
        };
        const { Socket } = require(socketIoSocketPath);
        originalJoin = Socket.prototype.join;
        Socket.prototype.join = function joinSpy(rooms) {
            serverSockets.set(this.id, this);
            return originalJoin.apply(this, arguments);
        };

        const express = require('express');
        pool = require('../src/config/db');
        const api = express();
        api.use(express.json());
        api.use('/api/auth', require('../src/routes/authRoutes'));
        api.use('/api/users', require('../src/routes/userRoutes'));
        api.use((error, req, res, next) => {
            if (res.headersSent) return next(error);
            const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
            res.status(statusCode).json({ success: false, message: error.message });
        });
        const apiServer = http.createServer(api);
        await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
        apiBase = `http://127.0.0.1:${apiServer.address().port}`;

        require('../src/app');
        process.removeAllListeners('uncaughtException');
        process.removeAllListeners('unhandledRejection');
        const appServer = listeningServers.find((server) => server !== apiServer);
        await new Promise((resolve, reject) => {
            if (appServer.listening) return resolve();
            appServer.once('listening', resolve);
            appServer.once('error', reject);
        });
        socketBase = `http://127.0.0.1:${appServer.address().port}`;
    });

    after(async () => {
        if (originalListen) http.Server.prototype.listen = originalListen;
        if (originalJoin) {
            const { Socket } = require(socketIoSocketPath);
            Socket.prototype.join = originalJoin;
        }
        try {
            const cron = require('node-cron');
            for (const task of cron.getTasks().values()) task.stop();
        } catch {
            // Cron is only loaded with the full application.
        }
        await Promise.all(
            listeningServers.map(
                (server) =>
                    new Promise((resolve) => {
                        server.close(() => resolve());
                        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
                    })
            )
        );
        if (pool) await pool.end();
    });

    test('active account can log in, refresh, and read its profile', async () => {
        const { victim } = await seedAccounts({ victimRole: 'admin', victimSuperAdmin: true });
        const session = await login(victim.email);
        const refreshed = await request('POST', '/api/auth/refresh', {
            body: { refreshToken: session.refreshToken },
        });
        assert.equal(refreshed.status, 200, JSON.stringify(redact(refreshed.body)));
        assert.equal(typeof refreshed.body.token, 'string');
        const profile = await request('GET', '/api/auth/me', { token: refreshed.body.token });
        assert.equal(profile.status, 200);
        assert.equal(profile.body.user.id, victim.id);
        assert.equal(profile.body.user.role, 'admin');
    });

    test('login refuses an account after an administrator deactivates it', async () => {
        const { operator, victim } = await seedAccounts({ victimRole: 'admin', victimSuperAdmin: true });
        const operatorSession = await login(operator.email);
        await login(victim.email);
        await deactivate(operatorSession.token, victim.id);
        const response = await request('POST', '/api/auth/login', {
            body: { email: victim.email, password: PLACEHOLDER_PASSWORD },
        });
        assert.equal(response.status, 401);
        assert.notEqual(response.body?.success, true);
    });

    for (const role of ['admin', 'agent']) {
        test(`deactivated ${role} cannot renew a session, including when another active user id is supplied`, async () => {
            const { operator, victim, decoy } = await seedAccounts({
                victimRole: role,
                victimSuperAdmin: role === 'admin',
            });
            const operatorSession = await login(operator.email);
            const victimSession = await login(victim.email);
            await deactivate(operatorSession.token, victim.id);

            const refreshed = await request('POST', '/api/auth/refresh', {
                body: {
                    refreshToken: victimSession.refreshToken,
                    id: decoy.id,
                    userId: decoy.id,
                    user_id: decoy.id,
                },
            });
            assertDenied(refreshed, `${role} refresh`);

            if (typeof refreshed.body?.token === 'string') {
                const profile = await request('GET', '/api/auth/me', { token: refreshed.body.token });
                assertDenied(profile, `${role} profile from renewed token`);
                assert.notEqual(profile.body?.user?.id, victim.id);
            }
        });

        test(`deactivated ${role} access token is rejected and cannot write a push token`, async () => {
            const { operator, victim, decoy } = await seedAccounts({
                victimRole: role,
                victimSuperAdmin: role === 'admin',
            });
            const operatorSession = await login(operator.email);
            const victimSession = await login(victim.email);
            await deactivate(operatorSession.token, victim.id);

            const [before] = await pool.execute('SELECT fcm_token FROM users WHERE id = ?', [victim.id]);
            const profile = await request('GET', `/api/auth/me?id=${decoy.id}&userId=${decoy.id}`, {
                token: victimSession.token,
            });
            const push = await request('PUT', '/api/auth/me/fcm-token', {
                token: victimSession.token,
                body: { fcm_token: PLACEHOLDER_FCM_TOKEN, userId: decoy.id },
            });
            const [after] = await pool.execute('SELECT fcm_token FROM users WHERE id = ?', [victim.id]);
            assert.equal(
                after[0].fcm_token,
                before[0].fcm_token,
                `${role} push token was stored before the request was refused`
            );
            assertDenied(profile, `${role} profile`);
            assert.notEqual(profile.body?.user?.id, victim.id);
            assertDenied(push, `${role} push token`);
        });
    }

    test('deactivated administrator cannot edit another user with the old access token', async () => {
        const { operator, victim, decoy } = await seedAccounts({ victimRole: 'admin', victimSuperAdmin: true });
        const operatorSession = await login(operator.email);
        const victimSession = await login(victim.email);
        await deactivate(operatorSession.token, victim.id);

        const response = await request('PUT', `/api/users/${decoy.id}?userId=${decoy.id}`, {
            token: victimSession.token,
            body: { first_name: 'DisabledWrite', id: decoy.id, userId: decoy.id },
        });
        const [rows] = await pool.execute('SELECT first_name FROM users WHERE id = ?', [decoy.id]);
        assert.equal(rows[0].first_name, 'Original', 'deactivated admin changed another user before the request was refused');
        assertDenied(response, 'deactivated admin edit');
    });

    test('active account socket joins that account rooms and not another user', async () => {
        const { victim, decoy } = await seedAccounts({ victimRole: 'admin', victimSuperAdmin: true });
        const session = await login(victim.email);
        const socket = await connectSocket(session.token, decoy.id);
        try {
            const extra = roomsFor(socket.id).filter((room) => room !== socket.id);
            for (const room of accountRooms(victim)) {
                assert.ok(extra.includes(room), `missing room ${room} in ${extra.join(',')}`);
            }
            assert.equal(extra.includes(`user-${decoy.id}`), false);
        } finally {
            socket.close();
        }
    });

    test('deactivated account socket does not join account rooms from the old access token', async () => {
        const { operator, victim, decoy } = await seedAccounts({ victimRole: 'admin', victimSuperAdmin: true });
        const operatorSession = await login(operator.email);
        const victimSession = await login(victim.email);
        await deactivate(operatorSession.token, victim.id);

        let socket;
        try {
            socket = await connectSocket(victimSession.token, decoy.id);
        } catch {
            return;
        }
        try {
            const extra = roomsFor(socket.id).filter((room) => room !== socket.id);
            const forbidden = [...accountRooms(victim), `user-${decoy.id}`, decoy.role, `department-${decoy.departmentId}`];
            const joined = extra.filter((room) => forbidden.includes(room));
            assert.deepEqual(joined, [], `deactivated socket joined ${joined.join(',')}`);
        } finally {
            socket.close();
        }
    });
});
