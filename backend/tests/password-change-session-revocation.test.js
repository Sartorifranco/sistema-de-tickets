/**
 * Sessions must end when a password is replaced.
 *
 * These tests fail while the vulnerability is present: login issues a 7-day
 * access token and a 30-day refresh token, and changing or resetting the
 * password only updates the stored hash. Previously issued tokens keep
 * calling the API and POST /api/auth/refresh keeps minting access tokens.
 *
 * A fix should reject access and refresh tokens issued before that user's
 * password change, and a login after the change must still succeed. Revoking
 * one user must not revoke anyone else.
 *
 * Not covered here: the Socket.IO handshake in backend/src/app.js joins a
 * user room after jwt.verify and does not expose that join to the client, so
 * a test cannot observe it without changing product code. Magic-link purchase
 * tokens are approval links, not login sessions, and are out of scope.
 *
 * Run (MariaDB on 127.0.0.1:3306, database ticket_session_tests,
 * user ticket_test, password placeholder-db-password):
 *   node --test backend/tests/password-change-session-revocation.test.js
 */

const { describe, before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2/promise');

process.env.JWT_SECRET = 'placeholder-jwt-secret';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_USER = 'ticket_test';
process.env.DB_PASSWORD = 'placeholder-db-password';
process.env.DB_NAME = 'ticket_session_tests';
process.env.DB_PORT = '3306';
process.env.NODE_ENV = 'test';
delete process.env.EMAIL_HOST;
delete process.env.EMAIL_USER;
delete process.env.EMAIL_PASS;
delete process.env.FIREBASE_CREDENTIALS;

const CURRENT_PASSWORD = 'placeholder-current-password';
const NEW_PASSWORD = 'placeholder-new-password';
const DAY_SECONDS = 24 * 60 * 60;

let server;
let baseUrl;
let fixture;

function dbConfig() {
    return {
        host: process.env.DB_HOST,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        port: Number(process.env.DB_PORT),
    };
}

function wait(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

async function statusOf(response) {
    await response.arrayBuffer();
    return response.status;
}

async function login(email, password) {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
    });
    const status = response.status;
    const body = await response.json();
    if (status !== 200) {
        assert.fail(`login failed with status ${status}`);
    }
    assert.equal(typeof body.token, 'string');
    assert.equal(typeof body.refreshToken, 'string');
    return { access: body.token, refresh: body.refreshToken };
}

async function accessStatus(accessToken) {
    return statusOf(await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
    }));
}

async function preferencesStatus(accessToken) {
    return statusOf(await fetch(`${baseUrl}/api/users/me/notification-preferences`, {
        headers: { Authorization: `Bearer ${accessToken}` },
    }));
}

async function refreshStatus(refreshToken) {
    return statusOf(await fetch(`${baseUrl}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
    }));
}

async function assertSessionWorks(session) {
    assert.equal(await accessStatus(session.access), 200);
    assert.equal(await preferencesStatus(session.access), 200);
}

async function assertSessionRevoked(session) {
    assert.equal(await accessStatus(session.access), 401);
    assert.equal(await preferencesStatus(session.access), 401);
    assert.equal(await refreshStatus(session.refresh), 401);
}

async function assertPasswordIs(userId, plainPassword) {
    const [rows] = await fixture.execute('SELECT password FROM users WHERE id = ?', [userId]);
    assert.equal(rows.length, 1);
    const matches = await bcrypt.compare(plainPassword, rows[0].password);
    assert.equal(matches, true);
}

async function insertUser({
    username,
    email,
    password = CURRENT_PASSWORD,
    role = 'client',
    isActive = 1,
    isSuperAdmin = 0,
    invitationToken = null,
}) {
    const hash = await bcrypt.hash(password, 10);
    const expires = invitationToken ? new Date(Date.now() + DAY_SECONDS * 1000) : null;
    const [result] = await fixture.execute(
        `INSERT INTO users (
            username, email, password, role, company_id, department_id,
            first_name, last_name, is_active, is_super_admin,
            supplier_invitation_token, supplier_invitation_expires
        ) VALUES (?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?)`,
        [username, email, hash, role, username, 'User', isActive, isSuperAdmin, invitationToken, expires]
    );
    return result.insertId;
}

describe('password change session revocation', { concurrency: 1 }, () => {
    before(async () => {
        const setup = await mysql.createConnection({
            host: process.env.DB_HOST,
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            port: Number(process.env.DB_PORT),
            multipleStatements: true,
        });
        await setup.query(`
            CREATE DATABASE IF NOT EXISTS ticket_session_tests
                CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
            USE ticket_session_tests;
            DROP TABLE IF EXISTS user_permissions;
            DROP TABLE IF EXISTS users;
            DROP TABLE IF EXISTS companies;
            CREATE TABLE companies (
                id INT NOT NULL AUTO_INCREMENT,
                name VARCHAR(255) NOT NULL,
                PRIMARY KEY (id)
            );
            CREATE TABLE users (
                id INT NOT NULL AUTO_INCREMENT,
                username VARCHAR(100) NOT NULL,
                email VARCHAR(255) NOT NULL,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(32) NOT NULL,
                company_id INT NULL,
                department_id INT NULL,
                first_name VARCHAR(100) NULL,
                last_name VARCHAR(100) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
                activation_token VARCHAR(255) NULL,
                activation_token_expires DATETIME NULL,
                supplier_invitation_token VARCHAR(64) NULL,
                supplier_invitation_expires DATETIME NULL,
                fcm_token VARCHAR(256) NULL,
                notification_email VARCHAR(255) NULL,
                whatsapp_number VARCHAR(30) NULL,
                push_enabled TINYINT(1) NOT NULL DEFAULT 1,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_users_email (email),
                UNIQUE KEY uq_users_username (username)
            );
            CREATE TABLE user_permissions (
                user_id INT NOT NULL,
                permission_key VARCHAR(64) NOT NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, permission_key)
            );
            INSERT INTO companies (id, name) VALUES (1, 'Session Test Co');
        `);
        await setup.end();

        fixture = await mysql.createConnection(dbConfig());

        const express = require('express');
        const authRoutes = require('../src/routes/authRoutes');
        const userRoutes = require('../src/routes/userRoutes');
        const app = express();
        app.use(express.json());
        app.use('/api/auth', authRoutes);
        app.use('/api/users', userRoutes);
        app.use((err, req, res, next) => {
            if (res.headersSent) {
                return next(err);
            }
            const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
            return res.status(statusCode).json({
                success: false,
                message: err.message || 'Error interno del servidor.',
            });
        });

        server = app.listen(0, '127.0.0.1');
        await new Promise((resolve) => server.once('listening', resolve));
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
    });

    after(async () => {
        if (server) {
            await new Promise((resolve, reject) => {
                server.close((err) => (err ? reject(err) : resolve()));
            });
        }
        if (fixture) {
            await fixture.end();
        }
        const pool = require('../src/config/db');
        await pool.end();
    });

    test('login issues a seven-day access token and a thirty-day refresh token', async () => {
        const userId = await insertUser({
            username: 'lifetimeuser',
            email: 'lifetime@example.test',
        });
        const session = await login('lifetime@example.test', CURRENT_PASSWORD);
        const access = jwt.decode(session.access);
        const refresh = jwt.decode(session.refresh);
        assert.equal(access.id, userId);
        assert.equal(access.exp - access.iat, 7 * DAY_SECONDS);
        assert.equal(refresh.id, userId);
        assert.equal(refresh.type, 'refresh');
        assert.equal(refresh.exp - refresh.iat, 30 * DAY_SECONDS);
        assert.equal(await accessStatus(session.access), 200);
        assert.equal(await refreshStatus(session.refresh), 200);
    });

    test('changePassword revokes that user access and refresh tokens only', async () => {
        const userId = await insertUser({
            username: 'selfchange',
            email: 'self-change@example.test',
        });
        const bystanderId = await insertUser({
            username: 'selfbystander',
            email: 'self-bystander@example.test',
        });
        const session = await login('self-change@example.test', CURRENT_PASSWORD);
        const bystander = await login('self-bystander@example.test', CURRENT_PASSWORD);
        await assertSessionWorks(session);

        await wait(1100);
        const response = await fetch(`${baseUrl}/api/users/change-password`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${session.access}`,
            },
            body: JSON.stringify({
                currentPassword: CURRENT_PASSWORD,
                newPassword: NEW_PASSWORD,
                confirmPassword: NEW_PASSWORD,
            }),
        });
        assert.equal(await statusOf(response), 200);
        await assertPasswordIs(userId, NEW_PASSWORD);

        await wait(1100);
        await assertSessionRevoked(session);
        await assertSessionWorks(bystander);
        assert.equal(await refreshStatus(bystander.refresh), 200);

        const fresh = await login('self-change@example.test', NEW_PASSWORD);
        await assertSessionWorks(fresh);
        assert.equal(await refreshStatus(fresh.refresh), 200);
        assert.notEqual(bystanderId, userId);
    });

    test('adminResetPassword revokes the target user and leaves the admin session', async () => {
        const adminId = await insertUser({
            username: 'resetadmin',
            email: 'reset-admin@example.test',
            role: 'admin',
            isSuperAdmin: 1,
        });
        const targetId = await insertUser({
            username: 'resettarget',
            email: 'reset-target@example.test',
        });
        const bystanderId = await insertUser({
            username: 'resetbystander',
            email: 'reset-bystander@example.test',
        });
        const admin = await login('reset-admin@example.test', CURRENT_PASSWORD);
        const target = await login('reset-target@example.test', CURRENT_PASSWORD);
        const bystander = await login('reset-bystander@example.test', CURRENT_PASSWORD);
        await assertSessionWorks(target);
        await assertSessionWorks(admin);

        await wait(1100);
        const response = await fetch(`${baseUrl}/api/users/${targetId}/reset-password`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${admin.access}`,
            },
            body: JSON.stringify({ newPassword: NEW_PASSWORD }),
        });
        assert.equal(await statusOf(response), 200);
        await assertPasswordIs(targetId, NEW_PASSWORD);
        await assertPasswordIs(adminId, CURRENT_PASSWORD);

        await wait(1100);
        await assertSessionRevoked(target);
        await assertSessionWorks(admin);
        assert.equal(await refreshStatus(admin.refresh), 200);
        await assertSessionWorks(bystander);
        assert.equal(await refreshStatus(bystander.refresh), 200);

        const fresh = await login('reset-target@example.test', NEW_PASSWORD);
        await assertSessionWorks(fresh);
        assert.notEqual(bystanderId, targetId);
    });

    test('updateUser password revokes the edited user only', async () => {
        const adminId = await insertUser({
            username: 'editadmin',
            email: 'edit-admin@example.test',
            role: 'admin',
            isSuperAdmin: 1,
        });
        const targetId = await insertUser({
            username: 'edittarget',
            email: 'edit-target@example.test',
        });
        const bystanderId = await insertUser({
            username: 'editbystander',
            email: 'edit-bystander@example.test',
        });
        const admin = await login('edit-admin@example.test', CURRENT_PASSWORD);
        const target = await login('edit-target@example.test', CURRENT_PASSWORD);
        const bystander = await login('edit-bystander@example.test', CURRENT_PASSWORD);
        await assertSessionWorks(target);

        await wait(1100);
        const response = await fetch(`${baseUrl}/api/users/${targetId}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${admin.access}`,
            },
            body: JSON.stringify({ password: NEW_PASSWORD }),
        });
        assert.equal(await statusOf(response), 200);
        await assertPasswordIs(targetId, NEW_PASSWORD);
        await assertPasswordIs(adminId, CURRENT_PASSWORD);

        await wait(1100);
        await assertSessionRevoked(target);
        await assertSessionWorks(admin);
        assert.equal(await refreshStatus(admin.refresh), 200);
        await assertSessionWorks(bystander);
        assert.notEqual(bystanderId, targetId);

        const fresh = await login('edit-target@example.test', NEW_PASSWORD);
        await assertSessionWorks(fresh);
    });

    test('setPasswordFromInvitation revokes the supplier session on both routes', async () => {
        const pathToken = 'placeholder-invitation-path';
        const bodyToken = 'placeholder-invitation-body';
        const pathUserId = await insertUser({
            username: 'supplierpath',
            email: 'supplier-path@example.test',
            role: 'supplier',
            invitationToken: pathToken,
        });
        const bodyUserId = await insertUser({
            username: 'supplierbody',
            email: 'supplier-body@example.test',
            role: 'supplier',
            invitationToken: bodyToken,
        });
        const bystanderId = await insertUser({
            username: 'supplierbystander',
            email: 'supplier-bystander@example.test',
        });
        const pathSession = await login('supplier-path@example.test', CURRENT_PASSWORD);
        const bodySession = await login('supplier-body@example.test', CURRENT_PASSWORD);
        const bystander = await login('supplier-bystander@example.test', CURRENT_PASSWORD);
        await assertSessionWorks(pathSession);
        await assertSessionWorks(bodySession);

        await wait(1100);
        const pathResponse = await fetch(`${baseUrl}/api/auth/set-password/${pathToken}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: NEW_PASSWORD }),
        });
        assert.equal(await statusOf(pathResponse), 200);
        const bodyResponse = await fetch(`${baseUrl}/api/auth/supplier-set-password`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token: bodyToken, password: NEW_PASSWORD }),
        });
        assert.equal(await statusOf(bodyResponse), 200);
        await assertPasswordIs(pathUserId, NEW_PASSWORD);
        await assertPasswordIs(bodyUserId, NEW_PASSWORD);

        await wait(1100);
        await assertSessionRevoked(pathSession);
        await assertSessionRevoked(bodySession);
        await assertSessionWorks(bystander);
        assert.notEqual(bystanderId, pathUserId);

        const fresh = await login('supplier-path@example.test', NEW_PASSWORD);
        await assertSessionWorks(fresh);
        const freshBody = await login('supplier-body@example.test', NEW_PASSWORD);
        await assertSessionWorks(freshBody);
    });

    test('registerUser password overwrite revokes the reactivated account session', async () => {
        const userId = await insertUser({
            username: 'registerold',
            email: 'register-reactivate@example.test',
        });
        const bystanderId = await insertUser({
            username: 'registerbystander',
            email: 'register-bystander@example.test',
        });
        const session = await login('register-reactivate@example.test', CURRENT_PASSWORD);
        const bystander = await login('register-bystander@example.test', CURRENT_PASSWORD);
        await assertSessionWorks(session);
        await fixture.execute('UPDATE users SET is_active = 0 WHERE id = ?', [userId]);

        await wait(1100);
        const response = await fetch(`${baseUrl}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                firstName: 'Register',
                lastName: 'Reactivate',
                email: 'register-reactivate@example.test',
                password: NEW_PASSWORD,
                company_id: 1,
                department_id: 1,
            }),
        });
        assert.equal(await statusOf(response), 200);
        const [rows] = await fixture.execute('SELECT is_active FROM users WHERE id = ?', [userId]);
        assert.equal(Number(rows[0].is_active), 1);
        await assertPasswordIs(userId, NEW_PASSWORD);

        await wait(1100);
        await assertSessionRevoked(session);
        await assertSessionWorks(bystander);
        assert.notEqual(bystanderId, userId);

        const fresh = await login('register-reactivate@example.test', NEW_PASSWORD);
        await assertSessionWorks(fresh);
    });

    test('createUser password overwrite revokes the reactivated account session', async () => {
        const adminId = await insertUser({
            username: 'createadmin',
            email: 'create-admin@example.test',
            role: 'admin',
            isSuperAdmin: 1,
        });
        const userId = await insertUser({
            username: 'createold',
            email: 'create-reactivate@example.test',
        });
        const bystanderId = await insertUser({
            username: 'createbystander',
            email: 'create-bystander@example.test',
        });
        const admin = await login('create-admin@example.test', CURRENT_PASSWORD);
        const session = await login('create-reactivate@example.test', CURRENT_PASSWORD);
        const bystander = await login('create-bystander@example.test', CURRENT_PASSWORD);
        await assertSessionWorks(session);
        await assertSessionWorks(admin);
        await fixture.execute('UPDATE users SET is_active = 0 WHERE id = ?', [userId]);

        await wait(1100);
        const response = await fetch(`${baseUrl}/api/users`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${admin.access}`,
            },
            body: JSON.stringify({
                firstName: 'Create',
                lastName: 'Reactivate',
                email: 'create-reactivate@example.test',
                password: NEW_PASSWORD,
                company_id: 1,
                department_id: 1,
                role: 'client',
            }),
        });
        assert.equal(await statusOf(response), 200);
        const [rows] = await fixture.execute('SELECT is_active FROM users WHERE id = ?', [userId]);
        assert.equal(Number(rows[0].is_active), 1);
        await assertPasswordIs(userId, NEW_PASSWORD);
        await assertPasswordIs(adminId, CURRENT_PASSWORD);

        await wait(1100);
        await assertSessionRevoked(session);
        await assertSessionWorks(admin);
        assert.equal(await refreshStatus(admin.refresh), 200);
        await assertSessionWorks(bystander);
        assert.notEqual(bystanderId, userId);

        const fresh = await login('create-reactivate@example.test', NEW_PASSWORD);
        await assertSessionWorks(fresh);
    });
});
