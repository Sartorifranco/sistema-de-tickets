/**
 * Live notifications keep the socket in the role and department rooms taken from
 * the access token. HTTP authorization reloads the user from `users`.
 *
 * These tests fail while that gap is present. They pass when a connection loads
 * the current role, department, and is_active flag before joining rooms, and when
 * an already-open socket stops receiving staff or previous-department events after
 * those columns change.
 *
 * Run from backend/:
 *   node --test test/staleRoleLiveNotifications.test.js
 *
 * Database defaults are local placeholders (DB_USER, DB_PASSWORD, DB_NAME below).
 * Point DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, and DB_NAME at a MySQL or MariaDB
 * the test may create tables in. JWT_SECRET and BACARNET_INTEGRATION_API_KEY
 * default to placeholders as well.
 */
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { after, before, describe, it } = require('node:test');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2/promise');

const PLACEHOLDER_PASSWORD = 'placeholder-password';
const PLACEHOLDER_JWT_SECRET = 'placeholder-jwt-secret';
const PLACEHOLDER_BACARNET_KEY = 'placeholder-bacarnet-api-key';
const PLACEHOLDER_DB_PASSWORD = 'placeholder';
const PLACEHOLDER_AUTH_TOKEN = 'placeholder-authorization-token';

process.env.JWT_SECRET = process.env.JWT_SECRET || PLACEHOLDER_JWT_SECRET;
process.env.BACARNET_INTEGRATION_API_KEY = process.env.BACARNET_INTEGRATION_API_KEY || PLACEHOLDER_BACARNET_KEY;
process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '3306';
process.env.DB_USER = process.env.DB_USER || 'stale_role_test';
process.env.DB_PASSWORD = process.env.DB_PASSWORD || PLACEHOLDER_DB_PASSWORD;
process.env.DB_NAME = process.env.DB_NAME || 'stale_role_live_test';
process.env.PORT = '0';
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.VAPID_PRIVATE_KEY;
delete process.env.EMAIL_HOST;
delete process.env.EMAIL_USER;
delete process.env.EMAIL_PASS;
delete process.env.BACARNET_WEBHOOK_URL;

const socketIoPath = require.resolve('socket.io');
const socketIo = require(socketIoPath);
const OriginalServer = socketIo.Server;
const ioServers = [];
function PatchedServer(...args) {
    const io = new OriginalServer(...args);
    ioServers.push(io);
    return io;
}
require.cache[socketIoPath].exports = Object.assign({}, socketIo, { Server: PatchedServer });

const { io: ioClient } = require('socket.io-client');

let pool;
let baseUrl;
let passwordHash;
let seq = 0;
const openSockets = [];

function nextEmail(prefix) {
    seq += 1;
    return `${prefix}-${seq}@example.test`;
}

function dbConfig() {
    return {
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT),
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        timezone: '-03:00',
    };
}

async function schema() {
    const conn = await mysql.createConnection({ ...dbConfig(), multipleStatements: true });
    await conn.query(`
        SET FOREIGN_KEY_CHECKS = 0;
        DROP TABLE IF EXISTS technician_route_assignments;
        DROP TABLE IF EXISTS technician_route_templates;
        DROP TABLE IF EXISTS ticket_authorizations;
        DROP TABLE IF EXISTS ticket_assignees;
        DROP TABLE IF EXISTS ticket_attachments;
        DROP TABLE IF EXISTS activity_logs;
        DROP TABLE IF EXISTS comments;
        DROP TABLE IF EXISTS notifications;
        DROP TABLE IF EXISTS user_permissions;
        DROP TABLE IF EXISTS tickets;
        DROP TABLE IF EXISTS ticket_categories;
        DROP TABLE IF EXISTS departments;
        DROP TABLE IF EXISTS companies;
        DROP TABLE IF EXISTS users;
        SET FOREIGN_KEY_CHECKS = 1;

        CREATE TABLE companies (
            id INT NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL
        );
        CREATE TABLE departments (
            id INT NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            company_id INT NULL
        );
        CREATE TABLE ticket_categories (
            id INT NOT NULL PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            company_id INT NULL
        );
        CREATE TABLE users (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(100) NOT NULL,
            email VARCHAR(255) NOT NULL,
            password VARCHAR(255) NOT NULL,
            role VARCHAR(32) NOT NULL,
            department_id INT NULL,
            company_id INT NULL,
            first_name VARCHAR(100) NULL,
            last_name VARCHAR(100) NULL,
            is_active TINYINT NOT NULL DEFAULT 1,
            is_super_admin TINYINT NOT NULL DEFAULT 0,
            activation_token VARCHAR(255) NULL,
            activation_token_expires DATETIME NULL,
            supplier_invitation_token VARCHAR(255) NULL,
            supplier_invitation_expires DATETIME NULL,
            fcm_token VARCHAR(512) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uq_users_email (email),
            UNIQUE KEY uq_users_username (username)
        );
        CREATE TABLE tickets (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            title VARCHAR(255) NOT NULL,
            description TEXT NULL,
            priority VARCHAR(32) NULL,
            category_id INT NULL,
            department_id INT NULL,
            status VARCHAR(32) NOT NULL DEFAULT 'open',
            location_id INT NULL,
            depositario_id INT NULL,
            subcategoria VARCHAR(255) NULL,
            es_tarea_interna TINYINT NOT NULL DEFAULT 0,
            horas_estimadas DECIMAL(8,2) NULL,
            horas_reales DECIMAL(8,2) NULL,
            telefono_contacto VARCHAR(64) NULL,
            github_repo VARCHAR(255) NULL,
            assigned_to_user_id INT NULL,
            integration_source VARCHAR(64) NULL,
            closure_reason VARCHAR(255) NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            closed_at DATETIME NULL,
            resolved_at DATETIME NULL
        );
        CREATE TABLE comments (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            ticket_id INT NOT NULL,
            user_id INT NULL,
            comment_text TEXT NULL,
            is_internal TINYINT NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE notifications (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            message TEXT NOT NULL,
            type VARCHAR(64) NULL,
            related_id INT NULL,
            related_type VARCHAR(64) NULL,
            is_read TINYINT NOT NULL DEFAULT 0,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE ticket_assignees (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            ticket_id INT NOT NULL,
            user_id INT NOT NULL,
            is_primary TINYINT NOT NULL DEFAULT 0
        );
        CREATE TABLE ticket_attachments (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            ticket_id INT NOT NULL,
            file_path VARCHAR(255) NOT NULL,
            file_name VARCHAR(255) NOT NULL,
            file_type VARCHAR(255) NULL
        );
        CREATE TABLE activity_logs (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            user_id INT NULL,
            user_username VARCHAR(100) NULL,
            user_role VARCHAR(32) NULL,
            action_type VARCHAR(64) NULL,
            description TEXT NULL,
            target_type VARCHAR(64) NULL,
            target_id INT NULL,
            old_value TEXT NULL,
            new_value TEXT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE ticket_authorizations (
            id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
            ticket_id INT NOT NULL,
            status VARCHAR(32) NOT NULL,
            token_hash CHAR(64) NOT NULL,
            approver_name VARCHAR(255) NULL,
            approver_email VARCHAR(255) NULL,
            request_data JSON NULL,
            expires_at DATETIME NOT NULL,
            decided_at DATETIME NULL,
            decision_note TEXT NULL,
            email_sent_at DATETIME NULL,
            email_error TEXT NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE user_permissions (
            user_id INT NOT NULL,
            permission_key VARCHAR(128) NOT NULL
        );

        INSERT INTO companies (id, name) VALUES (1, 'Bacar');
        INSERT INTO departments (id, name, company_id) VALUES
            (10, 'General', 1),
            (16, 'Soporte IT', 1),
            (20, 'Otra area', 1),
            (52, 'Implementaciones', 1);
        INSERT INTO ticket_categories (id, name, company_id) VALUES (1, 'General', 1);
    `);
    await conn.end();
}

async function insertUser({ role, departmentId, active = 1, superAdmin = 0, email, username }) {
    const mail = email || nextEmail(role);
    const name = username || mail.split('@')[0].replace(/[^a-z0-9]/gi, '').slice(0, 40);
    const [result] = await pool.execute(
        `INSERT INTO users
            (username, email, password, role, department_id, company_id, first_name, last_name, is_active, is_super_admin)
         VALUES (?, ?, ?, ?, ?, 1, 'Test', 'User', ?, ?)`,
        [name, mail, passwordHash, role, departmentId, active, superAdmin]
    );
    return { id: result.insertId, email: mail, username: name };
}

async function login(email) {
    const res = await request('POST', '/api/auth/login', { body: { email, password: PLACEHOLDER_PASSWORD } });
    if (res.status !== 200 || !res.json.token) {
        throw new Error(`login failed ${res.status}: ${res.json.message || 'no token'}`);
    }
    return res.json.token;
}

async function request(method, path, { token, apiKey, body } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    if (apiKey) headers['X-Api-Key'] = apiKey;
    const res = await fetch(baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
        json = text ? JSON.parse(text) : {};
    } catch {
        json = { raw: text };
    }
    return { status: res.status, json, text };
}

function assertHttp(res, label) {
    if (res.status >= 400) {
        throw new Error(`${label} failed ${res.status}: ${res.json.message || res.text}`);
    }
    return res.json;
}

function connect(token) {
    return new Promise((resolve, reject) => {
        const socket = ioClient(baseUrl, {
            auth: { token },
            transports: ['websocket'],
            forceNew: true,
        });
        const timer = setTimeout(() => {
            socket.close();
            reject(new Error('socket connect timed out'));
        }, 5000);
        socket.on('connect', () => {
            clearTimeout(timer);
            openSockets.push(socket);
            resolve(socket);
        });
        socket.on('connect_error', (err) => {
            clearTimeout(timer);
            socket.close();
            reject(err);
        });
    });
}

function track(socket, eventName) {
    const events = [];
    socket.on(eventName, (payload) => events.push(payload));
    return events;
}

async function until(predicate, ms = 3000) {
    const start = Date.now();
    while (Date.now() - start < ms) {
        const value = await predicate();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return null;
}

function appIo() {
    const io = ioServers[0];
    if (!io) throw new Error('application socket server was not created');
    return io;
}

async function createOpenTicket(actorToken, ownerId) {
    const res = await request('POST', '/api/tickets', {
        token: actorToken,
        body: {
            title: 'Staff only update',
            description: 'Visible to staff live channel',
            priority: 'medium',
            category_id: 1,
            department_id: 10,
            user_id: ownerId,
        },
    });
    const json = assertHttp(res, 'create ticket');
    return json.data.id;
}

async function putStatus(actorToken, ticketId, status) {
    const res = await request('PUT', `/api/tickets/${ticketId}/status`, {
        token: actorToken,
        body: { status },
    });
    assertHttp(res, `update status ${status}`);
}

describe('stale role claim on live notifications', () => {
    before(async () => {
        passwordHash = await bcrypt.hash(PLACEHOLDER_PASSWORD, 8);
        await schema();
        require('../src/app');
        const io = await until(() => ioServers[0], 10000);
        if (!io) throw new Error('socket server did not start');
        await until(() => io.httpServer && io.httpServer.listening, 10000);
        const address = io.httpServer.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
        pool = require('../src/config/db');
        await until(async () => {
            try {
                await pool.execute('SELECT 1');
                return true;
            } catch {
                return false;
            }
        }, 10000);
    });

    after(async () => {
        for (const socket of openSockets) socket.close();
        try {
            const cron = require('node-cron');
            if (typeof cron.getTasks === 'function') {
                for (const task of cron.getTasks().values()) {
                    if (task && typeof task.stop === 'function') task.stop();
                }
            }
        } catch {
            // cron registry is only needed so the test process can exit
        }
        const io = ioServers[0];
        if (io) {
            await new Promise((resolve) => io.close(() => resolve()));
            if (io.httpServer) {
                await new Promise((resolve) => io.httpServer.close(() => resolve()));
            }
        }
        if (pool) await pool.end();
    });

    it('live staff socket receives ticket status text while the database role is still admin', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const staff = await insertUser({ role: 'admin', departmentId: 10 });
        const owner = await insertUser({ role: 'client', departmentId: 10 });
        const actorToken = await login(actor.email);
        const staffToken = await login(staff.email);
        assert.equal(jwt.decode(staffToken).role, 'admin');

        const socket = await connect(staffToken);
        const updates = track(socket, 'dashboard_update');
        const ticketId = await createOpenTicket(actorToken, owner.id);
        await putStatus(actorToken, ticketId, 'in-progress');

        const received = await until(
            () => updates.find((event) => event.message === `Estado del ticket #${ticketId} actualizado`),
            3000
        );
        assert.ok(received, 'staff socket did not receive the status update the ticket route emits');
    });

    it('open admin socket stops receiving staff ticket updates after updateUser demotes the account to client', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const victim = await insertUser({ role: 'admin', departmentId: 10 });
        const owner = await insertUser({ role: 'client', departmentId: 10 });
        const actorToken = await login(actor.email);
        const victimToken = await login(victim.email);
        assert.equal(jwt.decode(victimToken).role, 'admin');

        const victimSocket = await connect(victimToken);
        const actorSocket = await connect(actorToken);
        const victimUpdates = track(victimSocket, 'dashboard_update');
        const actorUpdates = track(actorSocket, 'dashboard_update');
        const ticketId = await createOpenTicket(actorToken, owner.id);

        const demotion = await request('PUT', `/api/users/${victim.id}`, {
            token: actorToken,
            body: { role: 'client' },
        });
        assertHttp(demotion, 'demote admin to client');

        const victimMark = victimUpdates.length;
        const actorMark = actorUpdates.length;
        await putStatus(actorToken, ticketId, 'in-progress');

        const staffSaw = await until(
            () => actorUpdates.slice(actorMark).some((event) => event.message === `Estado del ticket #${ticketId} actualizado`),
            3000
        );
        assert.ok(staffSaw, 'a current admin did not receive the status update, so the emit did not happen');
        await new Promise((resolve) => setTimeout(resolve, 200));
        const leaked = victimUpdates.slice(victimMark).filter((event) => String(event.message || '').includes(`#${ticketId}`));
        assert.deepEqual(
            leaked,
            [],
            `demoted admin still received staff status text while connected=${victimSocket.connected}`
        );

        const list = await request('GET', '/api/tickets', { token: victimToken });
        assert.equal(list.status, 200);
        const foreign = (list.json.data || []).filter((ticket) => ticket.id === ticketId);
        assert.equal(foreign.length, 0, 'HTTP ticket list still returned another user ticket after demotion');
    });

    it('open agent socket stops receiving staff comment updates after updateUser demotes the account to client', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const agent = await insertUser({ role: 'agent', departmentId: 10 });
        const owner = await insertUser({ role: 'client', departmentId: 10 });
        const actorToken = await login(actor.email);
        const agentToken = await login(agent.email);
        assert.equal(jwt.decode(agentToken).role, 'agent');

        const agentSocket = await connect(agentToken);
        const actorSocket = await connect(actorToken);
        const agentUpdates = track(agentSocket, 'dashboard_update');
        const actorUpdates = track(actorSocket, 'dashboard_update');
        const ticketId = await createOpenTicket(actorToken, owner.id);

        const demotion = await request('PUT', `/api/users/${agent.id}`, {
            token: actorToken,
            body: { role: 'client' },
        });
        assertHttp(demotion, 'demote agent to client');

        const agentMark = agentUpdates.length;
        const actorMark = actorUpdates.length;
        const comment = await request('POST', `/api/tickets/${ticketId}/comments`, {
            token: actorToken,
            body: { comment_text: 'Staff note' },
        });
        assertHttp(comment, 'add comment');

        const staffSaw = await until(
            () => actorUpdates.slice(actorMark).some((event) => event.message === `Nuevo comentario en ticket #${ticketId}`),
            3000
        );
        assert.ok(staffSaw, 'current admin did not receive the comment broadcast');
        await new Promise((resolve) => setTimeout(resolve, 200));
        const leaked = agentUpdates.slice(agentMark).filter((event) => String(event.message || '').includes(`#${ticketId}`));
        assert.deepEqual(leaked, [], `demoted agent still received staff comment text while connected=${agentSocket.connected}`);
    });

    it('open admin socket stops receiving staff updates after the users.role row changes to client', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const victim = await insertUser({ role: 'admin', departmentId: 10 });
        const owner = await insertUser({ role: 'client', departmentId: 10 });
        const actorToken = await login(actor.email);
        const victimToken = await login(victim.email);
        const victimSocket = await connect(victimToken);
        const actorSocket = await connect(actorToken);
        const victimUpdates = track(victimSocket, 'dashboard_update');
        const actorUpdates = track(actorSocket, 'dashboard_update');
        const ticketId = await createOpenTicket(actorToken, owner.id);

        await pool.execute('UPDATE users SET role = ? WHERE id = ?', ['client', victim.id]);

        const victimMark = victimUpdates.length;
        const actorMark = actorUpdates.length;
        await putStatus(actorToken, ticketId, 'resolved');

        const staffSaw = await until(
            () => actorUpdates.slice(actorMark).some((event) => event.message === `Estado del ticket #${ticketId} actualizado`),
            3000
        );
        assert.ok(staffSaw, 'current admin did not receive the status update after the direct role change');
        await new Promise((resolve) => setTimeout(resolve, 200));
        const leaked = victimUpdates.slice(victimMark).filter((event) => String(event.message || '').includes(`#${ticketId}`));
        assert.deepEqual(leaked, [], `socket kept the admin room after users.role changed while connected=${victimSocket.connected}`);
    });

    it('access token minted for admin does not receive staff updates when users.role is already client', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const victim = await insertUser({ role: 'admin', departmentId: 10 });
        const owner = await insertUser({ role: 'client', departmentId: 10 });
        const actorToken = await login(actor.email);
        const victimToken = await login(victim.email);
        assert.equal(jwt.decode(victimToken).role, 'admin');

        const demotion = await request('PUT', `/api/users/${victim.id}`, {
            token: actorToken,
            body: { role: 'client' },
        });
        assertHttp(demotion, 'demote before connect');

        const victimSocket = await connect(victimToken);
        const actorSocket = await connect(actorToken);
        const victimUpdates = track(victimSocket, 'dashboard_update');
        const actorUpdates = track(actorSocket, 'dashboard_update');
        const ticketId = await createOpenTicket(actorToken, owner.id);
        await putStatus(actorToken, ticketId, 'in-progress');

        const staffSaw = await until(
            () => actorUpdates.some((event) => event.message === `Estado del ticket #${ticketId} actualizado`),
            3000
        );
        assert.ok(staffSaw, 'current admin did not receive the status update');
        await new Promise((resolve) => setTimeout(resolve, 200));
        const leaked = victimUpdates.filter((event) => String(event.message || '').includes(`#${ticketId}`));
        assert.deepEqual(leaked, [], 'reconnect with the old admin token joined the staff room');
    });

    it('open admin socket stops receiving staff updates after updateUser changes the role to boss', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const victim = await insertUser({ role: 'admin', departmentId: 10 });
        const owner = await insertUser({ role: 'client', departmentId: 10 });
        const actorToken = await login(actor.email);
        const victimToken = await login(victim.email);
        const victimSocket = await connect(victimToken);
        const actorSocket = await connect(actorToken);
        const victimUpdates = track(victimSocket, 'dashboard_update');
        const actorUpdates = track(actorSocket, 'dashboard_update');
        const ticketId = await createOpenTicket(actorToken, owner.id);

        const change = await request('PUT', `/api/users/${victim.id}`, {
            token: actorToken,
            body: { role: 'boss' },
        });
        assertHttp(change, 'change admin to boss');

        const victimMark = victimUpdates.length;
        const actorMark = actorUpdates.length;
        await putStatus(actorToken, ticketId, 'in-progress');
        const staffSaw = await until(
            () => actorUpdates.slice(actorMark).some((event) => event.message === `Estado del ticket #${ticketId} actualizado`),
            3000
        );
        assert.ok(staffSaw, 'current admin did not receive the status update');
        await new Promise((resolve) => setTimeout(resolve, 200));
        const leaked = victimUpdates.slice(victimMark).filter((event) => String(event.message || '').includes(`#${ticketId}`));
        assert.deepEqual(leaked, [], `boss role stayed in the admin room while connected=${victimSocket.connected}`);
    });

    it('open admin socket stops receiving staff updates after the account is deactivated', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const victim = await insertUser({ role: 'admin', departmentId: 10 });
        const owner = await insertUser({ role: 'client', departmentId: 10 });
        const actorToken = await login(actor.email);
        const victimToken = await login(victim.email);
        const victimSocket = await connect(victimToken);
        const actorSocket = await connect(actorToken);
        const victimUpdates = track(victimSocket, 'dashboard_update');
        const actorUpdates = track(actorSocket, 'dashboard_update');
        const ticketId = await createOpenTicket(actorToken, owner.id);

        const change = await request('PUT', `/api/users/${victim.id}`, {
            token: actorToken,
            body: { is_active: false },
        });
        assertHttp(change, 'deactivate admin');

        const victimMark = victimUpdates.length;
        const actorMark = actorUpdates.length;
        await putStatus(actorToken, ticketId, 'in-progress');
        const staffSaw = await until(
            () => actorUpdates.slice(actorMark).some((event) => event.message === `Estado del ticket #${ticketId} actualizado`),
            3000
        );
        assert.ok(staffSaw, 'current admin did not receive the status update');
        await new Promise((resolve) => setTimeout(resolve, 200));
        const leaked = victimUpdates.slice(victimMark).filter((event) => String(event.message || '').includes(`#${ticketId}`));
        assert.deepEqual(leaked, [], `deactivated admin still received staff text while connected=${victimSocket.connected}`);
    });

    it('access token minted for admin does not receive staff updates when the account is already deactivated', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const victim = await insertUser({ role: 'admin', departmentId: 10 });
        const owner = await insertUser({ role: 'client', departmentId: 10 });
        const actorToken = await login(actor.email);
        const victimToken = await login(victim.email);
        const change = await request('PUT', `/api/users/${victim.id}`, {
            token: actorToken,
            body: { is_active: false },
        });
        assertHttp(change, 'deactivate before connect');

        const victimSocket = await connect(victimToken);
        const actorSocket = await connect(actorToken);
        const victimUpdates = track(victimSocket, 'dashboard_update');
        const actorUpdates = track(actorSocket, 'dashboard_update');
        const ticketId = await createOpenTicket(actorToken, owner.id);
        await putStatus(actorToken, ticketId, 'in-progress');
        const staffSaw = await until(
            () => actorUpdates.some((event) => event.message === `Estado del ticket #${ticketId} actualizado`),
            3000
        );
        assert.ok(staffSaw, 'current admin did not receive the status update');
        await new Promise((resolve) => setTimeout(resolve, 200));
        const leaked = victimUpdates.filter((event) => String(event.message || '').includes(`#${ticketId}`));
        assert.deepEqual(leaked, [], 'deactivated account joined the staff room from the token');
    });

    it('socket joins the department stored in the database, not the department stored in the token', async () => {
        const agent = await insertUser({ role: 'agent', departmentId: 10 });
        const token = await login(agent.email);
        assert.equal(jwt.decode(token).department_id, 10);
        await pool.execute('UPDATE users SET department_id = ? WHERE id = ?', [20, agent.id]);

        const socket = await connect(token);
        const notices = track(socket, 'newNotification');
        const io = appIo();
        io.to('department-10').emit('newNotification', {
            type: 'new_comment',
            message: 'Nuevo comentario en ticket #701 del departamento.',
            ticketId: 701,
            relatedType: 'comment',
        });
        io.to('department-20').emit('newNotification', {
            type: 'new_comment',
            message: 'Nuevo comentario en ticket #702 del departamento.',
            ticketId: 702,
            relatedType: 'comment',
        });

        const current = await until(() => notices.find((event) => event.ticketId === 702), 2000);
        await new Promise((resolve) => setTimeout(resolve, 200));
        const stale = notices.filter((event) => event.ticketId === 701);
        assert.deepEqual(stale, [], 'socket joined the department id from the token');
        assert.ok(current, 'socket did not join the department id stored on the user row');
    });

    it('open socket leaves the previous department after department_id changes', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const agent = await insertUser({ role: 'agent', departmentId: 10 });
        const actorToken = await login(actor.email);
        const agentToken = await login(agent.email);
        const socket = await connect(agentToken);
        const notices = track(socket, 'newNotification');

        const change = await request('PUT', `/api/users/${agent.id}`, {
            token: actorToken,
            body: { department_id: 20 },
        });
        assertHttp(change, 'move agent to another department');

        let live = socket;
        let liveNotices = notices;
        if (!live.connected) {
            live = await connect(agentToken);
            liveNotices = track(live, 'newNotification');
        }
        const mark = liveNotices.length;
        const io = appIo();
        io.to('department-10').emit('newNotification', {
            type: 'new_comment',
            message: 'Nuevo comentario en ticket #801 del departamento.',
            ticketId: 801,
            relatedType: 'comment',
        });
        io.to('department-20').emit('newNotification', {
            type: 'new_comment',
            message: 'Nuevo comentario en ticket #802 del departamento.',
            ticketId: 802,
            relatedType: 'comment',
        });
        const current = await until(() => liveNotices.slice(mark).find((event) => event.ticketId === 802), 2000);
        await new Promise((resolve) => setTimeout(resolve, 200));
        const stale = liveNotices.slice(mark).filter((event) => event.ticketId === 801);
        assert.deepEqual(stale, [], `socket stayed in the old department room while connected=${live.connected}`);
        assert.ok(current, 'socket did not join the department stored on the user row');
    });

    it('demoted admin does not receive staff broadcasts from ticket, bacarnet, or authorization operations', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const victim = await insertUser({ role: 'admin', departmentId: 10 });
        const assignee = await insertUser({ role: 'agent', departmentId: 10 });
        const owner = await insertUser({ role: 'client', departmentId: 10 });
        const actorToken = await login(actor.email);
        const victimToken = await login(victim.email);
        const assigneeToken = await login(assignee.email);
        const victimSocket = await connect(victimToken);
        const actorSocket = await connect(actorToken);
        const victimUpdates = track(victimSocket, 'dashboard_update');
        const actorUpdates = track(actorSocket, 'dashboard_update');

        const demotion = await request('PUT', `/api/users/${victim.id}`, {
            token: actorToken,
            body: { role: 'client' },
        });
        assertHttp(demotion, 'demote before broadcasts');

        const leaks = [];
        async function expectOnlyStaff(label, run, messageIncludes) {
            const victimMark = victimUpdates.length;
            const actorMark = actorUpdates.length;
            try {
                await run();
            } catch (err) {
                leaks.push(`${label}: ${err.message}`);
                return;
            }
            const staffSaw = await until(
                () => actorUpdates.slice(actorMark).some((event) => String(event.message || '').includes(messageIncludes)),
                4000
            );
            if (!staffSaw) {
                leaks.push(`${label}: current admin did not receive ${messageIncludes}`);
                return;
            }
            await new Promise((resolve) => setTimeout(resolve, 150));
            const leaked = victimUpdates.slice(victimMark).filter((event) => String(event.message || '').includes(messageIncludes));
            if (leaked.length) {
                leaks.push(`${label}: demoted socket received ${JSON.stringify(leaked)} while connected=${victimSocket.connected}`);
            }
        }

        let ticketId;
        await expectOnlyStaff('create ticket', async () => {
            ticketId = await createOpenTicket(actorToken, owner.id);
        }, 'Nuevo ticket creado #');

        await expectOnlyStaff('self assign', async () => {
            const res = await request('PUT', `/api/tickets/${ticketId}/assign`, { token: assigneeToken });
            assertHttp(res, 'self assign');
        }, `Ticket #${ticketId} auto-asignado`);

        await expectOnlyStaff('reassign', async () => {
            const res = await request('PUT', `/api/tickets/${ticketId}/reassign`, {
                token: actorToken,
                body: { newAgentId: actor.id },
            });
            assertHttp(res, 'reassign');
        }, `Ticket #${ticketId} reasignado`);

        await expectOnlyStaff('comment', async () => {
            const res = await request('POST', `/api/tickets/${ticketId}/comments`, {
                token: actorToken,
                body: { comment_text: 'Follow up' },
            });
            assertHttp(res, 'comment');
        }, `Nuevo comentario en ticket #${ticketId}`);

        await expectOnlyStaff('status', async () => {
            await putStatus(actorToken, ticketId, 'resolved');
        }, `Estado del ticket #${ticketId} actualizado`);

        const requesterEmail = nextEmail('bacarnet');
        let bacarnetId;
        await expectOnlyStaff('bacarnet create', async () => {
            const res = await request('POST', '/api/integrations/bacarnet/tickets', {
                apiKey: process.env.BACARNET_INTEGRATION_API_KEY,
                body: {
                    requesterEmail,
                    requesterNombre: 'Cliente Bacarnet',
                    title: 'Alta desde integracion',
                    description: 'Detalle',
                    priority: 'medium',
                    department_id: 16,
                    category_id: 1,
                },
            });
            const json = assertHttp(res, 'bacarnet create');
            bacarnetId = json.stTicketId;
        }, '(Bacarnet)');
        if (!actorUpdates.some((event) => event.message === `Nuevo ticket creado #${bacarnetId} (Bacarnet)`)) {
            leaks.push('bacarnet create message did not match the controller text');
        }

        await expectOnlyStaff('bacarnet comment', async () => {
            const res = await request('POST', `/api/integrations/bacarnet/tickets/${bacarnetId}/comentarios`, {
                apiKey: process.env.BACARNET_INTEGRATION_API_KEY,
                body: { requesterEmail, texto: 'Comentario del solicitante' },
            });
            assertHttp(res, 'bacarnet comment');
        }, `Nuevo comentario en ticket #${bacarnetId} (Bacarnet)`);

        await expectOnlyStaff('bacarnet assign', async () => {
            const res = await request('PUT', `/api/integrations/bacarnet/tickets/${bacarnetId}/asignar`, {
                apiKey: process.env.BACARNET_INTEGRATION_API_KEY,
                body: { agentId: assignee.id },
            });
            assertHttp(res, 'bacarnet assign');
        }, `Ticket #${bacarnetId} asignado (Bacarnet)`);

        await expectOnlyStaff('bacarnet hours', async () => {
            const res = await request('POST', `/api/integrations/bacarnet/tickets/${bacarnetId}/horas`, {
                apiKey: process.env.BACARNET_INTEGRATION_API_KEY,
                body: { agentId: assignee.id, minutos: 60, descripcion: 'Trabajo' },
            });
            assertHttp(res, 'bacarnet hours');
        }, `Horas cargadas en ticket #${bacarnetId}`);

        await expectOnlyStaff('bacarnet resolve', async () => {
            const res = await request('PUT', `/api/integrations/bacarnet/tickets/${bacarnetId}/estado`, {
                apiKey: process.env.BACARNET_INTEGRATION_API_KEY,
                body: { requesterEmail, accion: 'resolver' },
            });
            assertHttp(res, 'bacarnet resolve');
        }, `Estado del ticket #${bacarnetId} actualizado (Bacarnet)`);

        await expectOnlyStaff('bacarnet close', async () => {
            const res = await request('PUT', `/api/integrations/bacarnet/tickets/${bacarnetId}/estado`, {
                apiKey: process.env.BACARNET_INTEGRATION_API_KEY,
                body: { requesterEmail, accion: 'cerrar' },
            });
            assertHttp(res, 'bacarnet close');
        }, `Estado del ticket #${bacarnetId} actualizado (Bacarnet)`);

        const [extraTicket] = await pool.execute(
            `INSERT INTO tickets
                (user_id, title, description, priority, category_id, department_id, status, integration_source)
             VALUES (?, 'Cierre completo', 'Detalle', 'medium', 1, 16, 'open', 'bacarnet')`,
            [owner.id]
        );
        const closeId = extraTicket.insertId;
        await expectOnlyStaff('bacarnet close complete', async () => {
            const res = await request('PUT', `/api/integrations/bacarnet/tickets/${closeId}/cerrar-completo`, {
                apiKey: process.env.BACARNET_INTEGRATION_API_KEY,
                body: { agentId: assignee.id, minutos: 60, descripcion: 'Cierre' },
            });
            assertHttp(res, 'bacarnet close complete');
        }, `Ticket #${closeId} cerrado por la integración Bacarnet`);

        const tokenHash = crypto.createHash('sha256').update(PLACEHOLDER_AUTH_TOKEN).digest('hex');
        await pool.execute(
            `INSERT INTO ticket_authorizations
                (ticket_id, status, token_hash, approver_name, approver_email, request_data, expires_at)
             VALUES (?, 'pending', ?, 'Autorizante', 'authorizer@example.test', ?, DATE_ADD(NOW(), INTERVAL 7 DAY))`,
            [ticketId, tokenHash, JSON.stringify({ equipment_type: 'PC', purpose: 'Uso interno', software: [], assigned_to: 'stock' })]
        );
        await expectOnlyStaff('authorization decision', async () => {
            const res = await request('POST', '/api/authorizations/decision', {
                body: { t: PLACEHOLDER_AUTH_TOKEN, decision: 'approve', note: 'ok' },
            });
            assertHttp(res, 'authorization decision');
        }, `Autorización respondida en ticket #${ticketId}`);
        assert.deepEqual(leaks, []);
    });

    it('ticket list for the demoted token follows the database role', async () => {
        const actor = await insertUser({ role: 'admin', departmentId: 10, superAdmin: 1 });
        const victim = await insertUser({ role: 'admin', departmentId: 10 });
        const owner = await insertUser({ role: 'client', departmentId: 10 });
        const actorToken = await login(actor.email);
        const victimToken = await login(victim.email);
        const ticketId = await createOpenTicket(actorToken, owner.id);
        const demotion = await request('PUT', `/api/users/${victim.id}`, {
            token: actorToken,
            body: { role: 'client' },
        });
        assertHttp(demotion, 'demote for HTTP check');
        const list = await request('GET', '/api/tickets', { token: victimToken });
        assert.equal(list.status, 200);
        const ids = (list.json.data || []).map((ticket) => ticket.id);
        assert.equal(ids.includes(ticketId), false);
    });
});
