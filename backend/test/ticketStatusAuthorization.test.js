/**
 * Spec for PUT /api/tickets/:id/status.
 *
 * A client, boss, or purchasing user may close or reopen only a resolved ticket
 * that belongs to them. The write, the owner notification, and the Bacarnet
 * status webhook must all be for that same ticket. These tests fail while a
 * caller can change a ticket they do not own.
 *
 * Run from backend/:
 *   node --test --test-concurrency=1 test/ticketStatusAuthorization.test.js
 *
 * Requires MySQL or MariaDB on 127.0.0.1:3306 and a user that can create the
 * schema in DB_NAME (defaults below). Override with DB_HOST, DB_PORT, DB_USER,
 * DB_PASSWORD, and DB_NAME.
 */
const http = require('http');
const { once } = require('events');
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '3306';
process.env.DB_USER = process.env.DB_USER || 'ticket_test';
process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'ticket-test-placeholder';
process.env.DB_NAME = process.env.DB_NAME || 'ticket_system_test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'jwt-test-placeholder';
process.env.NODE_ENV = 'test';
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.VAPID_PRIVATE_KEY;
delete process.env.BACARNET_INTEGRATION_API_KEY;

const jwt = require('jsonwebtoken');
const express = require('express');
const { Server } = require('socket.io');
const pool = require('../src/config/db');
const ticketRoutes = require('../src/routes/ticketRoutes');
const {
    resetLastBacarnetWebhookAttempt,
    peekLastBacarnetWebhookAttempt,
} = require('../src/services/bacarnetWebhookService');

const CUSTOMER_ROLES = ['client', 'boss', 'purchasing'];
const webhooks = [];

let apiServer;
let apiPort;
let webhookServer;
let swapAfterTicketRead = null;
const statusWrites = [];

const originalExecute = pool.execute.bind(pool);
pool.execute = async function patchedExecute(sql, params) {
    const result = await originalExecute(sql, params);
    const text = String(sql);
    if (swapAfterTicketRead && /from\s+tickets/i.test(text) && /user_id/i.test(text)) {
        const swap = swapAfterTicketRead;
        swapAfterTicketRead = null;
        await originalExecute('UPDATE tickets SET user_id = ? WHERE id = ?', [swap.newUserId, swap.ticketId]);
    }
    if (/^UPDATE\s+tickets\s+SET\s+status\b/i.test(text)) {
        statusWrites.push({ sql: text, params: params ? [...params] : [] });
    }
    return result;
};

function listen(server) {
    server.listen(0, '127.0.0.1');
    return once(server, 'listening').then(() => server.address().port);
}

async function settle(ms) {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForWebhook(ticketId, timeoutMs) {
    const started = Date.now();
    return new Promise((resolve) => {
        const tick = () => {
            const hit = webhooks.find((row) => Number(row.stTicketId) === Number(ticketId));
            if (hit) return resolve(hit);
            if (Date.now() - started >= timeoutMs) return resolve(null);
            setTimeout(tick, 20);
        };
        tick();
    });
}

let chain = Promise.resolve();
function exclusive(work) {
    const run = chain.then(work, work);
    chain = run.then(
        () => {},
        () => {}
    );
    return run;
}

async function resetTables() {
    webhooks.length = 0;
    statusWrites.length = 0;
    swapAfterTicketRead = null;
    resetLastBacarnetWebhookAttempt();
    await pool.query('DELETE FROM notifications');
    await pool.query('DELETE FROM tickets');
    await pool.query('DELETE FROM user_permissions');
    await pool.query('DELETE FROM users');
    await pool.query('DELETE FROM departments');
    await pool.query('DELETE FROM companies');
}

async function insertCompany(name) {
    const [result] = await pool.query('INSERT INTO companies (name) VALUES (?)', [name]);
    return result.insertId;
}

async function insertUser({ username, email, role, companyId }) {
    const [result] = await pool.query(
        `INSERT INTO users
            (username, email, password, role, company_id, first_name, last_name, is_active, is_super_admin)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [username, email, 'not-a-password', role, companyId, username, 'Test', role === 'admin' ? 1 : 0]
    );
    return result.insertId;
}

async function insertTicket({ userId, departmentId, status, title, horasReales, internalTask, assigneeId }) {
    const [result] = await pool.query(
        `INSERT INTO tickets
            (user_id, assigned_to_user_id, title, description, status, horas_reales, es_tarea_interna, department_id, priority)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'medium')`,
        [
            userId,
            assigneeId || null,
            title,
            'detalle',
            status,
            horasReales == null ? null : horasReales,
            internalTask ? 1 : 0,
            departmentId,
        ]
    );
    return result.insertId;
}

async function ticketRow(id) {
    const [rows] = await pool.query(
        'SELECT id, user_id, status, closed_at, title FROM tickets WHERE id = ?',
        [id]
    );
    return rows[0] || null;
}

async function notificationsFor(ticketId) {
    const [rows] = await pool.query(
        `SELECT id, user_id, message, type, related_id, related_type
         FROM notifications
         WHERE related_type = 'ticket' AND related_id = ?`,
        [String(ticketId)]
    );
    return rows;
}

function signToken(userId, role, companyId) {
    return jwt.sign(
        { id: userId, role, company_id: companyId, department_id: null },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
    );
}

async function putStatus(user, ticketId, body) {
    const token = signToken(user.id, user.role, user.companyId);
    const response = await fetch(`http://127.0.0.1:${apiPort}/api/tickets/${ticketId}/status`, {
        method: 'PUT',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
    });
    const raw = await response.text();
    let parsed = {};
    try {
        parsed = raw ? JSON.parse(raw) : {};
    } catch {
        parsed = { raw };
    }
    return { status: response.status, body: parsed };
}

async function seedWorld() {
    await resetTables();
    const acme = await insertCompany('Acme');
    const other = await insertCompany('Otra Empresa');
    const [deptResult] = await pool.query('INSERT INTO departments (name, company_id) VALUES (?, ?)', [
        'Soporte',
        acme,
    ]);
    const [devResult] = await pool.query('INSERT INTO departments (name, company_id) VALUES (?, ?)', [
        'Desarrollo',
        other,
    ]);
    const users = {};
    users.client = {
        id: await insertUser({
            username: 'client.acme',
            email: 'client.acme@example.test',
            role: 'client',
            companyId: acme,
        }),
        role: 'client',
        companyId: acme,
        email: 'client.acme@example.test',
    };
    users.boss = {
        id: await insertUser({
            username: 'boss.acme',
            email: 'boss.acme@example.test',
            role: 'boss',
            companyId: acme,
        }),
        role: 'boss',
        companyId: acme,
    };
    users.purchasing = {
        id: await insertUser({
            username: 'purchasing.acme',
            email: 'purchasing.acme@example.test',
            role: 'purchasing',
            companyId: acme,
        }),
        role: 'purchasing',
        companyId: acme,
    };
    users.stranger = {
        id: await insertUser({
            username: 'client.other',
            email: 'client.other@example.test',
            role: 'client',
            companyId: other,
        }),
        role: 'client',
        companyId: other,
        email: 'client.other@example.test',
    };
    users.third = {
        id: await insertUser({
            username: 'client.third',
            email: 'client.third@example.test',
            role: 'client',
            companyId: other,
        }),
        role: 'client',
        companyId: other,
    };
    users.agent = {
        id: await insertUser({
            username: 'agent.staff',
            email: 'agent.staff@example.test',
            role: 'agent',
            companyId: acme,
        }),
        role: 'agent',
        companyId: acme,
    };
    users.admin = {
        id: await insertUser({
            username: 'admin.staff',
            email: 'admin.staff@example.test',
            role: 'admin',
            companyId: acme,
        }),
        role: 'admin',
        companyId: acme,
    };
    const supportId = deptResult.insertId;
    const desarrolloId = devResult.insertId;
    const tickets = {
        ownResolved: await insertTicket({
            userId: users.client.id,
            departmentId: supportId,
            status: 'resolved',
            title: 'Propio resuelto',
            assigneeId: users.agent.id,
        }),
        ownOpen: await insertTicket({
            userId: users.client.id,
            departmentId: supportId,
            status: 'open',
            title: 'Propio abierto',
        }),
        foreignResolved: await insertTicket({
            userId: users.stranger.id,
            departmentId: supportId,
            status: 'resolved',
            title: 'Ajeno resuelto',
            assigneeId: users.agent.id,
        }),
        colleagueResolved: await insertTicket({
            userId: users.boss.id,
            departmentId: supportId,
            status: 'resolved',
            title: 'Colega misma empresa',
        }),
        desarrolloResolved: await insertTicket({
            userId: users.stranger.id,
            departmentId: desarrolloId,
            status: 'resolved',
            title: 'Ajeno desarrollo',
            horasReales: 2,
        }),
    };
    return { users, tickets };
}

async function expectUnchanged(ticketId, status) {
    const row = await ticketRow(ticketId);
    assert.ok(row, `ticket ${ticketId} missing`);
    if (row.status !== status || row.closed_at != null) {
        const notes = await notificationsFor(ticketId);
        const hook = await waitForWebhook(ticketId, 1500);
        const forwarded = hook
            ? `webhook status=${hook.status} source=${hook.source} ticket=${hook.stTicketId}`
            : 'no webhook';
        assert.fail(
            `ticket ${ticketId} is ${row.status} (closed_at=${row.closed_at ? 'set' : 'null'}), expected ${status}. notifications=${notes.length}. ${forwarded}`
        );
    }
    const notes = await notificationsFor(ticketId);
    assert.equal(notes.length, 0, `notification was stored for ticket ${ticketId}`);
    const hook = await waitForWebhook(ticketId, 1500);
    assert.equal(hook, null, `Bacarnet webhook was sent for ticket ${ticketId}`);
    const peeked = peekLastBacarnetWebhookAttempt();
    if (peeked && peeked.payload) {
        assert.notEqual(Number(peeked.payload.stTicketId), Number(ticketId));
    }
}

describe('PUT /api/tickets/:id/status authorization', () => {
    before(async () => {
        webhookServer = http.createServer((req, res) => {
            const chunks = [];
            req.on('data', (chunk) => chunks.push(chunk));
            req.on('end', () => {
                const raw = Buffer.concat(chunks).toString('utf8');
                try {
                    webhooks.push(JSON.parse(raw));
                } catch {
                    webhooks.push({ raw });
                }
                res.writeHead(204);
                res.end();
            });
        });
        const webhookPort = await listen(webhookServer);
        process.env.BACARNET_WEBHOOK_URL = `http://127.0.0.1:${webhookPort}/bacarnet-status`;

        await pool.query(`
            CREATE TABLE IF NOT EXISTS companies (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS departments (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                company_id INT NULL
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(255) NOT NULL,
                email VARCHAR(255) NOT NULL,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(32) NOT NULL,
                department_id INT NULL,
                company_id INT NULL,
                first_name VARCHAR(255) NULL,
                last_name VARCHAR(255) NULL,
                is_active TINYINT NOT NULL DEFAULT 1,
                is_super_admin TINYINT NOT NULL DEFAULT 0
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS user_permissions (
                user_id INT NOT NULL,
                permission_key VARCHAR(64) NOT NULL,
                PRIMARY KEY (user_id, permission_key)
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS tickets (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                assigned_to_user_id INT NULL,
                title VARCHAR(255) NOT NULL,
                description TEXT NULL,
                status VARCHAR(32) NOT NULL,
                horas_reales DECIMAL(10,2) NULL,
                es_tarea_interna TINYINT NOT NULL DEFAULT 0,
                department_id INT NULL,
                closed_at DATETIME NULL,
                priority VARCHAR(32) NULL,
                category_id INT NULL
            )
        `);
        await pool.query(`
            CREATE TABLE IF NOT EXISTS notifications (
                id INT AUTO_INCREMENT PRIMARY KEY,
                user_id INT NOT NULL,
                message TEXT NOT NULL,
                type VARCHAR(64) NOT NULL,
                related_id VARCHAR(64) NULL,
                related_type VARCHAR(64) NULL,
                is_read TINYINT NOT NULL DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        const app = express();
        apiServer = http.createServer(app);
        const io = new Server(apiServer);
        app.use(express.json());
        app.use((req, _res, next) => {
            req.io = io;
            next();
        });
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
        apiPort = await listen(apiServer);
    });

    after(async () => {
        if (apiServer) await new Promise((resolve) => apiServer.close(resolve));
        if (webhookServer) await new Promise((resolve) => webhookServer.close(resolve));
        pool.execute = originalExecute;
        await pool.end();
    });

    for (const role of CUSTOMER_ROLES) {
        for (const nextStatus of ['closed', 'open']) {
            it(`rejects ${role} changing another company's resolved ticket to ${nextStatus}`, async () => {
                await exclusive(async () => {
                    const { users, tickets } = await seedWorld();
                    const caller = role === 'client' ? users.client : users[role];
                    const response = await putStatus(caller, tickets.foreignResolved, {
                        status: nextStatus,
                        id: tickets.ownResolved,
                        ticketId: tickets.ownResolved,
                    });
                    await expectUnchanged(tickets.foreignResolved, 'resolved');
                    await expectUnchanged(tickets.ownResolved, 'resolved');
                    assert.equal(response.status, 403);
                    const callerRow = await ticketRow(tickets.ownResolved);
                    assert.equal(callerRow.user_id, users.client.id);
                    const foreignRow = await ticketRow(tickets.foreignResolved);
                    assert.equal(foreignRow.user_id, users.stranger.id);
                });
            });
        }
    }

    it('rejects a client closing a resolved ticket owned by another user in the same company', async () => {
        await exclusive(async () => {
            const { users, tickets } = await seedWorld();
            const response = await putStatus(users.client, tickets.colleagueResolved, { status: 'closed' });
            await expectUnchanged(tickets.colleagueResolved, 'resolved');
            assert.equal(response.status, 403);
        });
    });

    it('rejects a boss reopening a purchasing colleague ticket and a purchasing user closing a boss ticket', async () => {
        await exclusive(async () => {
            const { users, tickets } = await seedWorld();
            const [depts] = await pool.query("SELECT id FROM departments WHERE name = 'Soporte' LIMIT 1");
            const purchasingTicket = await insertTicket({
                userId: users.purchasing.id,
                departmentId: depts[0].id,
                status: 'resolved',
                title: 'Compras',
            });
            const asBoss = await putStatus(users.boss, purchasingTicket, { status: 'open' });
            await expectUnchanged(purchasingTicket, 'resolved');
            assert.equal(asBoss.status, 403);

            webhooks.length = 0;
            resetLastBacarnetWebhookAttempt();
            const asPurchasing = await putStatus(users.purchasing, tickets.colleagueResolved, { status: 'closed' });
            await expectUnchanged(tickets.colleagueResolved, 'resolved');
            assert.equal(asPurchasing.status, 403);
        });
    });

    it('rejects closing or reopening a resolved Desarrollo ticket that belongs to someone else', async () => {
        await exclusive(async () => {
            const { users, tickets } = await seedWorld();
            const closed = await putStatus(users.client, tickets.desarrolloResolved, { status: 'closed' });
            await expectUnchanged(tickets.desarrolloResolved, 'resolved');
            assert.equal(closed.status, 403);

            webhooks.length = 0;
            resetLastBacarnetWebhookAttempt();
            const reopened = await putStatus(users.boss, tickets.desarrolloResolved, { status: 'open' });
            assert.equal(reopened.status, 403);
            const row = await ticketRow(tickets.desarrolloResolved);
            assert.equal(row.status, 'resolved');
            assert.equal((await notificationsFor(tickets.desarrolloResolved)).length, 0);
            assert.equal(await waitForWebhook(tickets.desarrolloResolved, 1500), null);
        });
    });

    it('keeps the transition limits for the owner', async () => {
        await exclusive(async () => {
            const { users, tickets } = await seedWorld();
            const denied = await putStatus(users.client, tickets.ownOpen, { status: 'closed' });
            assert.equal(denied.status, 403);
            assert.match(denied.body.message, /permiso/i);
            await expectUnchanged(tickets.ownOpen, 'open');

            webhooks.length = 0;
            resetLastBacarnetWebhookAttempt();
            const alsoDenied = await putStatus(users.client, tickets.ownResolved, { status: 'in-progress' });
            assert.equal(alsoDenied.status, 403);
            await expectUnchanged(tickets.ownResolved, 'resolved');
        });
    });

    it('lets the owner close and reopen their own resolved ticket and notifies Bacarnet about that ticket', async () => {
        await exclusive(async () => {
            const { users, tickets } = await seedWorld();
            const closed = await putStatus(users.client, tickets.ownResolved, {
                status: 'closed',
                id: tickets.foreignResolved,
                ticketId: tickets.foreignResolved,
            });
            assert.equal(closed.status, 200);
            const closedRow = await ticketRow(tickets.ownResolved);
            assert.equal(closedRow.status, 'closed');
            assert.ok(closedRow.closed_at);
            const foreign = await ticketRow(tickets.foreignResolved);
            assert.equal(foreign.status, 'resolved');
            assert.equal(foreign.closed_at, null);
            const hook = await waitForWebhook(tickets.ownResolved, 1500);
            assert.ok(hook, 'owner status change must reach Bacarnet');
            assert.equal(hook.status, 'closed');
            assert.equal(hook.previousStatus, 'resolved');
            assert.equal(hook.source, 'client');
            assert.equal(hook.requesterEmail, users.client.email);
            assert.equal(Number(hook.stTicketId), tickets.ownResolved);
            assert.equal(await waitForWebhook(tickets.foreignResolved, 200), null);
            assert.equal((await notificationsFor(tickets.foreignResolved)).length, 0);

            const [depts] = await pool.query("SELECT id FROM departments WHERE name = 'Soporte' LIMIT 1");
            const reopenId = await insertTicket({
                userId: users.client.id,
                departmentId: depts[0].id,
                status: 'resolved',
                title: 'Propio para reabrir',
                assigneeId: users.agent.id,
            });
            webhooks.length = 0;
            resetLastBacarnetWebhookAttempt();
            const reopened = await putStatus(users.client, reopenId, { status: 'open' });
            assert.equal(reopened.status, 200);
            const openRow = await ticketRow(reopenId);
            assert.equal(openRow.status, 'open');
            assert.equal((await ticketRow(tickets.foreignResolved)).status, 'resolved');
            const reopenHook = await waitForWebhook(reopenId, 1500);
            assert.ok(reopenHook);
            assert.equal(reopenHook.status, 'open');
            assert.equal(reopenHook.previousStatus, 'resolved');
            assert.equal(reopenHook.source, 'client');
            assert.equal(reopenHook.requesterEmail, users.client.email);
        });
    });

    it('still lets an agent and an admin change a resolved ticket they do not own', async () => {
        await exclusive(async () => {
            const { users, tickets } = await seedWorld();
            const byAgent = await putStatus(users.agent, tickets.foreignResolved, { status: 'closed' });
            assert.equal(byAgent.status, 200);
            const closedRow = await ticketRow(tickets.foreignResolved);
            assert.equal(closedRow.status, 'closed');
            const hook = await waitForWebhook(tickets.foreignResolved, 1500);
            assert.ok(hook);
            assert.equal(hook.source, 'agent');
            assert.equal(hook.requesterEmail, users.stranger.email);

            await pool.query("UPDATE tickets SET status = 'resolved', closed_at = NULL WHERE id = ?", [
                tickets.foreignResolved,
            ]);
            webhooks.length = 0;
            resetLastBacarnetWebhookAttempt();
            const byAdmin = await putStatus(users.admin, tickets.foreignResolved, { status: 'open' });
            assert.equal(byAdmin.status, 200);
            assert.equal((await ticketRow(tickets.foreignResolved)).status, 'open');
        });
    });

    it('does not write a status that was authorized for a different owner than the row at update time', async () => {
        await exclusive(async () => {
            const { users, tickets } = await seedWorld();
            swapAfterTicketRead = {
                ticketId: tickets.ownResolved,
                newUserId: users.third.id,
            };
            const response = await putStatus(users.client, tickets.ownResolved, { status: 'closed' });
            const row = await ticketRow(tickets.ownResolved);
            assert.equal(row.user_id, users.third.id);
            assert.equal(row.status, 'resolved');
            assert.equal(row.closed_at, null);
            assert.equal((await notificationsFor(tickets.ownResolved)).length, 0);
            assert.equal(await waitForWebhook(tickets.ownResolved, 1500), null);
            assert.notEqual(response.status, 200);
            const writeForTicket = statusWrites.filter((write) =>
                write.params.some((value) => Number(value) === Number(tickets.ownResolved))
            );
            for (const write of writeForTicket) {
                assert.match(write.sql, /user_id/i);
                assert.ok(
                    write.params.some((value) => Number(value) === Number(users.client.id)),
                    'status write must be constrained to the authorized caller'
                );
            }
        });
    });

    it('rejects a missing ticket and a missing token without writing', async () => {
        await exclusive(async () => {
            const { users, tickets } = await seedWorld();
            const anonymous = await fetch(
                `http://127.0.0.1:${apiPort}/api/tickets/${tickets.foreignResolved}/status`,
                {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ status: 'closed' }),
                }
            );
            assert.equal(anonymous.status, 401);
            await expectUnchanged(tickets.foreignResolved, 'resolved');

            webhooks.length = 0;
            resetLastBacarnetWebhookAttempt();
            const unknownUser = await putStatus(
                { id: 999999, role: 'client', companyId: null },
                tickets.foreignResolved,
                { status: 'closed' }
            );
            assert.equal(unknownUser.status, 401);
            const stillThere = await ticketRow(tickets.foreignResolved);
            assert.equal(stillThere.status, 'resolved');

            const absent = await putStatus(users.client, 999999, { status: 'closed' });
            assert.equal(absent.status, 404);
            assert.equal(await waitForWebhook(999999, 300), null);
            assert.equal(await waitForWebhook(tickets.foreignResolved, 200), null);
        });
    });
});
