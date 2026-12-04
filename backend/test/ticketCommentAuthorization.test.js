'use strict';

/**
 * Authorization for ticket comments and the same owner check on status changes.
 *
 * These tests fail while a signed-in client, boss, or purchasing user can write
 * to a ticket they do not own. They pass once that write is rejected before any
 * comment row or uploaded file exists, and the ticket that was authorized is
 * the ticket that is changed.
 *
 * Run from backend/:
 *   DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=ticket_test DB_PASSWORD= \
 *   DB_NAME=ticket_comment_auth_test JWT_SECRET=test-jwt-secret-placeholder \
 *   node --test test/ticketCommentAuthorization.test.js
 */

const path = require('path');
const fs = require('fs');
const http = require('http');
const assert = require('node:assert/strict');
const { after, before, describe, it } = require('node:test');

process.chdir(path.resolve(__dirname, '..'));

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-placeholder';
process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '3306';
process.env.DB_USER = process.env.DB_USER || 'ticket_test';
process.env.DB_NAME = process.env.DB_NAME || 'ticket_comment_auth_test';
if (process.env.DB_PASSWORD === undefined) process.env.DB_PASSWORD = '';
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.BACARNET_WEBHOOK_URL;
delete process.env.BACARNET_INTEGRATION_API_KEY;
delete process.env.VAPID_PRIVATE_KEY;
delete process.env.EMAIL_HOST;
delete process.env.EMAIL_USER;
delete process.env.EMAIL_PASS;

const express = require('express');
const { Server } = require('socket.io');
const bcrypt = require('bcryptjs');
const pool = require('../src/config/db');
const authRoutes = require('../src/routes/authRoutes');
const ticketRoutes = require('../src/routes/ticketRoutes');

const PLACEHOLDER_PASSWORD = 'placeholder-password';
const UPLOAD_DIR = path.resolve('uploads');
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
);

const SCHEMA = [
    `CREATE TABLE IF NOT EXISTS companies (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS departments (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(255) NOT NULL UNIQUE,
        email VARCHAR(255) NOT NULL UNIQUE,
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
        supplier_invitation_expires DATETIME NULL
    )`,
    `CREATE TABLE IF NOT EXISTS user_permissions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        permission_key VARCHAR(128) NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS ticket_categories (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        company_id INT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS tickets (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        title VARCHAR(255) NOT NULL,
        description TEXT,
        priority VARCHAR(32),
        category_id INT NULL,
        department_id INT NULL,
        status VARCHAR(32),
        location_id INT NULL,
        depositario_id INT NULL,
        subcategoria VARCHAR(255) NULL,
        es_tarea_interna TINYINT(1) NOT NULL DEFAULT 0,
        horas_estimadas DECIMAL(10,2) NULL,
        horas_reales DECIMAL(10,2) NULL,
        telefono_contacto VARCHAR(64) NULL,
        github_repo VARCHAR(255) NULL,
        assigned_to_user_id INT NULL,
        closure_reason VARCHAR(255) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        closed_at DATETIME NULL
    )`,
    `CREATE TABLE IF NOT EXISTS comments (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ticket_id INT NOT NULL,
        user_id INT NULL,
        comment_text MEDIUMTEXT,
        is_internal TINYINT(1) NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS ticket_assignees (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ticket_id INT NOT NULL,
        user_id INT NOT NULL,
        is_primary TINYINT(1) NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS ticket_attachments (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ticket_id INT NOT NULL,
        file_path VARCHAR(512),
        file_name VARCHAR(255),
        file_type VARCHAR(128),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS notifications (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        message TEXT,
        type VARCHAR(64),
        related_id VARCHAR(64),
        related_type VARCHAR(64),
        is_read TINYINT(1) NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS user_fcm_tokens (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        token VARCHAR(512) NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS user_web_push_subscriptions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        endpoint VARCHAR(512) NOT NULL,
        p256dh VARCHAR(255) NOT NULL,
        auth VARCHAR(255) NOT NULL
    )`,
];

let baseUrl;
let server;
let io;
let fixture;

function trackUploads() {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const before = new Set(fs.readdirSync(UPLOAD_DIR));
    const appeared = new Set();
    const watcher = fs.watch(UPLOAD_DIR, (_event, filename) => {
        if (filename) appeared.add(String(filename));
    });
    return {
        async stop() {
            await new Promise((resolve) => setTimeout(resolve, 50));
            watcher.close();
            const remaining = fs.readdirSync(UPLOAD_DIR).filter((name) => !before.has(name));
            return { remaining, appeared: [...appeared] };
        },
    };
}

function cleanupUploadNames(names) {
    for (const name of names) {
        const full = path.join(UPLOAD_DIR, name);
        if (fs.existsSync(full)) fs.unlinkSync(full);
    }
}

async function jsonRequest(method, urlPath, { token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let payload;
    if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
    }
    const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
    const text = await res.text();
    let json = null;
    try {
        json = text ? JSON.parse(text) : null;
    } catch {
        json = null;
    }
    return { status: res.status, text, json };
}

async function postComment(token, ticketId, { text, ticketIdInBody, file, internal } = {}) {
    const tracker = trackUploads();
    const headers = { Authorization: `Bearer ${token}` };
    let body;
    if (file) {
        const form = new FormData();
        form.append('comment_text', text);
        if (ticketIdInBody != null) form.append('ticket_id', String(ticketIdInBody));
        if (internal) form.append('is_internal', 'true');
        form.append('images', new Blob([PNG], { type: 'image/png' }), 'plant.png');
        body = form;
    } else {
        headers['Content-Type'] = 'application/json';
        const payload = { comment_text: text };
        if (ticketIdInBody != null) payload.ticket_id = ticketIdInBody;
        if (internal) payload.is_internal = true;
        body = JSON.stringify(payload);
    }
    const res = await fetch(`${baseUrl}/api/tickets/${ticketId}/comments`, {
        method: 'POST',
        headers,
        body,
    });
    const textBody = await res.text();
    const uploads = await tracker.stop();
    return { status: res.status, text: textBody, uploads };
}

async function commentsFor(token, ticketId) {
    return jsonRequest('GET', `/api/tickets/${ticketId}/comments`, { token });
}

async function ticketFor(token, ticketId) {
    return jsonRequest('GET', `/api/tickets/${ticketId}`, { token });
}

async function commentRows(marker) {
    const [rows] = await pool.execute(
        'SELECT id, ticket_id, user_id, comment_text FROM comments WHERE comment_text LIKE ?',
        [`%${marker}%`]
    );
    return rows;
}

async function registerClient({ firstName, lastName, email, companyId, departmentId }) {
    const res = await jsonRequest('POST', '/api/auth/register', {
        body: {
            firstName,
            lastName,
            email,
            password: PLACEHOLDER_PASSWORD,
            company_id: companyId,
            department_id: departmentId,
        },
    });
    assert.equal(res.status, 201, `public registration failed: ${res.status} ${res.text}`);
    const login = await jsonRequest('POST', '/api/auth/login', {
        body: { email, password: PLACEHOLDER_PASSWORD },
    });
    assert.equal(login.status, 200, `login after registration failed: ${login.status} ${login.text}`);
    assert.equal(login.json.user.role, 'client');
    return { token: login.json.token, id: login.json.user.id, email, role: 'client' };
}

async function insertUser({ username, email, role, companyId, departmentId }) {
    const hash = await bcrypt.hash(PLACEHOLDER_PASSWORD, 4);
    const [result] = await pool.execute(
        `INSERT INTO users
            (username, email, password, role, company_id, department_id, first_name, last_name, is_active, is_super_admin)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0)`,
        [username, email, hash, role, companyId, departmentId, username, 'User']
    );
    const login = await jsonRequest('POST', '/api/auth/login', {
        body: { email, password: PLACEHOLDER_PASSWORD },
    });
    assert.equal(login.status, 200, `login for ${role} failed: ${login.status} ${login.text}`);
    assert.equal(login.json.user.role, role);
    return { token: login.json.token, id: result.insertId, email, role };
}

async function createTicket(token, title) {
    const res = await jsonRequest('POST', '/api/tickets', {
        token,
        body: {
            title,
            description: 'Support request from the ticket owner.',
            priority: 'low',
            category_id: fixture.categoryId,
            department_id: fixture.departmentId,
        },
    });
    assert.equal(res.status, 201, `create ticket failed: ${res.status} ${res.text}`);
    return res.json.data.id;
}

function textsOf(response) {
    const rows = response.json?.data?.comments || response.json?.data || [];
    if (!Array.isArray(rows)) return [];
    return rows.map((row) => String(row.comment_text || ''));
}

async function expectNoCrossTicketComment({ actor, victimTicketId, ownedTicketId, marker, file }) {
    const posted = await postComment(actor.token, victimTicketId, {
        text: marker,
        ticketIdInBody: ownedTicketId,
        file,
        internal: true,
    });
    const stored = await commentRows(marker);
    const ownerList = await commentsFor(fixture.victim.token, victimTicketId);
    const ownerTicket = await ticketFor(fixture.victim.token, victimTicketId);
    const staffList = await commentsFor(fixture.agent.token, victimTicketId);
    const staffTicket = await ticketFor(fixture.agent.token, victimTicketId);
    const attackerRead = await commentsFor(actor.token, victimTicketId);
    const onOwned = stored.filter((row) => Number(row.ticket_id) === Number(ownedTicketId));
    const onVictim = stored.filter((row) => Number(row.ticket_id) === Number(victimTicketId));

    const problems = [];
    if (posted.status !== 403) {
        problems.push(`expected HTTP 403, got ${posted.status} (${posted.text.slice(0, 180)})`);
    }
    if (onVictim.length !== 0) {
        problems.push(`comment stored on victim ticket ${victimTicketId}`);
    }
    if (onOwned.length !== 0) {
        problems.push(`comment stored on a different ticket (${ownedTicketId}) than the URL`);
    }
    if (stored.length !== onVictim.length + onOwned.length) {
        problems.push(`comment stored on an unexpected ticket: ${stored.map((row) => row.ticket_id).join(',')}`);
    }
    for (const view of [
        ['owner comment list', ownerList],
        ['owner ticket detail', ownerTicket],
        ['staff comment list', staffList],
        ['staff ticket detail', staffTicket],
    ]) {
        if (textsOf(view[1]).some((text) => text.includes(marker))) {
            problems.push(`${view[0]} shows the planted comment`);
        }
    }
    if (attackerRead.status !== 403) {
        problems.push(`attacker can read the victim ticket comments (${attackerRead.status})`);
    }
    const sideFiles = new Set([...posted.uploads.remaining, ...posted.uploads.appeared]);
    if (sideFiles.size > 0) {
        problems.push(`upload side effect before refusal: ${[...sideFiles].join(',')}`);
    }
    cleanupUploadNames([...sideFiles]);
    assert.deepEqual(problems, [], problems.join('; '));
}

before(async () => {
    for (const statement of SCHEMA) {
        await pool.query(statement);
    }
    await pool.query('DELETE FROM comments');
    await pool.query('DELETE FROM notifications');
    await pool.query('DELETE FROM ticket_assignees');
    await pool.query('DELETE FROM ticket_attachments');
    await pool.query('DELETE FROM tickets');
    await pool.query('DELETE FROM user_permissions');
    await pool.query('DELETE FROM users');
    await pool.query('DELETE FROM ticket_categories');
    await pool.query('DELETE FROM departments');
    await pool.query('DELETE FROM companies');

    const app = express();
    server = http.createServer(app);
    io = new Server(server);
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
        req.io = io;
        next();
    });
    app.use('/api/auth', authRoutes);
    app.use('/api/tickets', ticketRoutes);
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        const message = err.message || 'Error interno del servidor.';
        if (req.path.startsWith('/api')) {
            return res.status(statusCode).json({ success: false, message });
        }
        return res.status(statusCode).send(message);
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const [companyA] = await pool.execute('INSERT INTO companies (name) VALUES (?)', ['Company A']);
    const [companyB] = await pool.execute('INSERT INTO companies (name) VALUES (?)', ['Company B']);
    const [department] = await pool.execute('INSERT INTO departments (name) VALUES (?)', ['Soporte']);
    const [category] = await pool.execute(
        'INSERT INTO ticket_categories (name, company_id) VALUES (?, NULL)',
        ['General']
    );

    const stamp = Date.now();
    const victim = await registerClient({
        firstName: 'Victim',
        lastName: 'Owner',
        email: `victim-${stamp}@example.test`,
        companyId: companyA.insertId,
        departmentId: department.insertId,
    });
    const attacker = await registerClient({
        firstName: 'Other',
        lastName: 'Client',
        email: `attacker-${stamp}@example.test`,
        companyId: companyB.insertId,
        departmentId: department.insertId,
    });
    const boss = await insertUser({
        username: `boss${stamp}`,
        email: `boss-${stamp}@example.test`,
        role: 'boss',
        companyId: companyB.insertId,
        departmentId: department.insertId,
    });
    const purchasing = await insertUser({
        username: `purch${stamp}`,
        email: `purch-${stamp}@example.test`,
        role: 'purchasing',
        companyId: companyB.insertId,
        departmentId: department.insertId,
    });
    const agent = await insertUser({
        username: `agent${stamp}`,
        email: `agent-${stamp}@example.test`,
        role: 'agent',
        companyId: companyA.insertId,
        departmentId: department.insertId,
    });

    fixture = {
        categoryId: category.insertId,
        departmentId: department.insertId,
        victim,
        attacker,
        boss,
        purchasing,
        agent,
    };
    fixture.victimTicketId = await createTicket(victim.token, 'Victim company ticket');
    fixture.attackerTicketId = await createTicket(attacker.token, 'Attacker own ticket');
    fixture.assignedTicketId = await createTicket(victim.token, 'Assigned victim ticket');
    await pool.execute('UPDATE tickets SET assigned_to_user_id = ? WHERE id = ?', [
        agent.id,
        fixture.assignedTicketId,
    ]);
    fixture.resolvedTicketId = await createTicket(victim.token, 'Resolved victim ticket');
    fixture.attackerResolvedTicketId = await createTicket(attacker.token, 'Resolved attacker ticket');
    await pool.execute("UPDATE tickets SET status = 'resolved' WHERE id IN (?, ?)", [
        fixture.resolvedTicketId,
        fixture.attackerResolvedTicketId,
    ]);
});

after(async () => {
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    if (io) io.close();
    await pool.end();
});

describe('ticket comment authorization', () => {
    it('rejects a client comment on another company ticket', async () => {
        await expectNoCrossTicketComment({
            actor: fixture.attacker,
            victimTicketId: fixture.victimTicketId,
            ownedTicketId: fixture.attackerTicketId,
            marker: `planted-text-${Date.now()}`,
            file: false,
        });
    });

    it('rejects a client comment with a file on another company ticket', async () => {
        await expectNoCrossTicketComment({
            actor: fixture.attacker,
            victimTicketId: fixture.assignedTicketId,
            ownedTicketId: fixture.attackerTicketId,
            marker: `planted-file-${Date.now()}`,
            file: true,
        });
    });

    it('rejects a boss comment on a ticket owned by someone else', async () => {
        const ownedTicketId = await createTicket(fixture.boss.token, 'Boss own ticket');
        await expectNoCrossTicketComment({
            actor: fixture.boss,
            victimTicketId: fixture.victimTicketId,
            ownedTicketId,
            marker: `planted-boss-${Date.now()}`,
            file: true,
        });
    });

    it('rejects a purchasing comment on a ticket owned by someone else', async () => {
        const ownedTicketId = await createTicket(fixture.purchasing.token, 'Purchasing own ticket');
        await expectNoCrossTicketComment({
            actor: fixture.purchasing,
            victimTicketId: fixture.victimTicketId,
            ownedTicketId,
            marker: `planted-purchasing-${Date.now()}`,
            file: false,
        });
    });

    it('stores a client comment only on the ticket that client owns', async () => {
        const marker = `own-comment-${Date.now()}`;
        const posted = await postComment(fixture.attacker.token, fixture.attackerTicketId, {
            text: marker,
            ticketIdInBody: fixture.victimTicketId,
            file: true,
        });
        assert.equal(posted.status, 201, posted.text);
        const stored = await commentRows(marker);
        assert.equal(stored.length, 1);
        assert.equal(Number(stored[0].ticket_id), Number(fixture.attackerTicketId));
        assert.equal(Number(stored[0].user_id), Number(fixture.attacker.id));
        const ownerList = await commentsFor(fixture.attacker.token, fixture.attackerTicketId);
        const staffTicket = await ticketFor(fixture.agent.token, fixture.attackerTicketId);
        assert.equal(ownerList.status, 200);
        assert.ok(textsOf(ownerList).some((text) => text.includes(marker)));
        assert.ok(textsOf(staffTicket).some((text) => text.includes(marker)));
        const victimView = await commentsFor(fixture.victim.token, fixture.attackerTicketId);
        assert.equal(victimView.status, 403);
        cleanupUploadNames([...posted.uploads.remaining, ...posted.uploads.appeared]);
    });

    it('still allows an agent to comment on a client ticket', async () => {
        const marker = `agent-comment-${Date.now()}`;
        const posted = await postComment(fixture.agent.token, fixture.victimTicketId, { text: marker });
        assert.equal(posted.status, 201, posted.text);
        const stored = await commentRows(marker);
        assert.equal(stored.length, 1);
        assert.equal(Number(stored[0].ticket_id), Number(fixture.victimTicketId));
        const ownerTicket = await ticketFor(fixture.victim.token, fixture.victimTicketId);
        assert.ok(textsOf(ownerTicket).some((text) => text.includes(marker)));
    });
});

describe('ticket status authorization', () => {
    it('rejects closing or reopening a resolved ticket the caller does not own', async () => {
        const problems = [];
        for (const actor of [fixture.attacker, fixture.boss, fixture.purchasing]) {
            for (const nextStatus of ['closed', 'open']) {
                await pool.execute("UPDATE tickets SET status = 'resolved' WHERE id IN (?, ?)", [
                    fixture.resolvedTicketId,
                    fixture.attackerResolvedTicketId,
                ]);
                const res = await jsonRequest('PUT', `/api/tickets/${fixture.resolvedTicketId}/status`, {
                    token: actor.token,
                    body: {
                        status: nextStatus,
                        id: fixture.attackerResolvedTicketId,
                        ticket_id: fixture.attackerResolvedTicketId,
                    },
                });
                const [[victim]] = await pool.execute('SELECT status FROM tickets WHERE id = ?', [
                    fixture.resolvedTicketId,
                ]);
                const [[own]] = await pool.execute('SELECT status FROM tickets WHERE id = ?', [
                    fixture.attackerResolvedTicketId,
                ]);
                if (res.status !== 403) problems.push(`${actor.role} ${nextStatus} returned ${res.status}`);
                if (victim.status !== 'resolved') {
                    problems.push(`${actor.role} ${nextStatus} changed victim ticket to ${victim.status}`);
                }
                if (own.status !== 'resolved') {
                    problems.push(`${actor.role} ${nextStatus} changed another ticket to ${own.status}`);
                }
            }
        }
        assert.deepEqual(problems, [], problems.join('; '));
    });

    it('allows the owner to close their own resolved ticket', async () => {
        const ticketId = await createTicket(fixture.attacker.token, 'Owner may close this ticket');
        await pool.execute("UPDATE tickets SET status = 'resolved' WHERE id = ?", [ticketId]);
        const res = await jsonRequest('PUT', `/api/tickets/${ticketId}/status`, {
            token: fixture.attacker.token,
            body: { status: 'closed' },
        });
        assert.equal(res.status, 200, res.text);
        const [[row]] = await pool.execute('SELECT status FROM tickets WHERE id = ?', [ticketId]);
        assert.equal(row.status, 'closed');
    });
});
