'use strict';

/**
 * Assignment on ticket save must follow tickets.assign.
 *
 * These tests exercise PUT /api/tickets/:id and POST /api/tickets through the
 * real router, authenticateToken, authorizeAccess, and ticketController.
 * They fail while a caller who has tickets.edit and does not have
 * tickets.assign can replace assignees.
 *
 * Local disposable database (no application secret):
 *   DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=ticket_test DB_PASSWORD= \
 *   DB_NAME=ticket_assignment_permission_test \
 *   node --test test/ticketAssignmentPermission.test.js
 */

process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '3306';
process.env.DB_USER = 'ticket_test';
process.env.DB_PASSWORD = '';
process.env.DB_NAME = 'ticket_assignment_permission_test';
process.env.JWT_SECRET = 'test-jwt-secret-placeholder';
process.env.NODE_ENV = 'test';
delete process.env.VAPID_PRIVATE_KEY;
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.BACARNET_WEBHOOK_URL;
delete process.env.BACARNET_INTEGRATION_API_KEY;

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

const pool = require('../src/config/db');
const ticketRoutes = require('../src/routes/ticketRoutes');
const { PERMISSION_KEYS: P } = require('../src/constants/permissions');

const SCHEMA = [
    `CREATE TABLE IF NOT EXISTS companies (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(100) NOT NULL,
        email VARCHAR(255) NOT NULL,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(32) NOT NULL,
        department_id INT NULL,
        company_id INT NULL,
        first_name VARCHAR(100) NULL,
        last_name VARCHAR(100) NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        is_super_admin TINYINT(1) NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS user_permissions (
        user_id INT NOT NULL,
        permission_key VARCHAR(64) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, permission_key)
    )`,
    `CREATE TABLE IF NOT EXISTS departments (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(255) NOT NULL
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
        status VARCHAR(32) NOT NULL DEFAULT 'open',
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
        closed_at TIMESTAMP NULL
    )`,
    `CREATE TABLE IF NOT EXISTS ticket_assignees (
        ticket_id INT NOT NULL,
        user_id INT NOT NULL,
        is_primary TINYINT(1) NOT NULL DEFAULT 0,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (ticket_id, user_id)
    )`,
    `CREATE TABLE IF NOT EXISTS notifications (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NOT NULL,
        message TEXT,
        type VARCHAR(64),
        related_id VARCHAR(64) NULL,
        related_type VARCHAR(64) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS comments (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ticket_id INT NOT NULL,
        user_id INT NULL,
        comment_text TEXT,
        is_internal TINYINT(1) NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS ticket_attachments (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ticket_id INT NOT NULL,
        file_path VARCHAR(255),
        file_name VARCHAR(255),
        file_type VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
];

function ioChain() {
    return {
        to() {
            return ioChain();
        },
        emit() {},
    };
}

function tokenFor(userId) {
    return jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

function send(port, { method, path, token, body }) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port,
                path,
                method,
                headers: {
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    ...(payload
                        ? { 'Content-Type': 'application/json', 'Content-Length': payload.length }
                        : {}),
                },
            },
            (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const raw = Buffer.concat(chunks).toString('utf8');
                    let json = null;
                    try {
                        json = raw ? JSON.parse(raw) : null;
                    } catch {
                        json = null;
                    }
                    resolve({ status: res.statusCode, json, raw });
                });
            }
        );
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

async function snapshot(ticketId) {
    const [[ticket]] = await pool.execute(
        `SELECT id, title, description, priority, status, assigned_to_user_id
         FROM tickets WHERE id = ?`,
        [ticketId]
    );
    const [assignees] = await pool.execute(
        `SELECT user_id, is_primary FROM ticket_assignees
         WHERE ticket_id = ? ORDER BY user_id ASC`,
        [ticketId]
    );
    const [notes] = await pool.execute(
        `SELECT user_id, type FROM notifications
         WHERE related_type = 'ticket' AND related_id = ?
         ORDER BY id ASC`,
        [String(ticketId)]
    );
    return {
        ticket: {
            id: Number(ticket.id),
            title: ticket.title,
            description: ticket.description,
            priority: ticket.priority,
            status: ticket.status,
            assigned_to_user_id:
                ticket.assigned_to_user_id == null ? null : Number(ticket.assigned_to_user_id),
        },
        assignees: assignees.map((row) => ({
            user_id: Number(row.user_id),
            is_primary: Number(row.is_primary),
        })),
        notifications: notes.map((row) => ({
            user_id: Number(row.user_id),
            type: row.type,
        })),
    };
}

async function queueIds(port, userId) {
    const res = await send(port, {
        method: 'GET',
        path: '/api/tickets',
        token: tokenFor(userId),
    });
    assert.equal(res.status, 200, res.raw);
    return (res.json.data || []).map((row) => Number(row.id));
}

describe('ticket assignment permission on save', () => {
    let server;
    let port;
    let ids;

    before(async () => {
        for (const statement of SCHEMA) {
            await pool.query(statement);
        }
        await pool.query('DELETE FROM notifications');
        await pool.query('DELETE FROM ticket_assignees');
        await pool.query('DELETE FROM comments');
        await pool.query('DELETE FROM ticket_attachments');
        await pool.query('DELETE FROM tickets');
        await pool.query('DELETE FROM user_permissions');
        await pool.query('DELETE FROM users');
        await pool.query('DELETE FROM ticket_categories');
        await pool.query('DELETE FROM departments');
        await pool.query('DELETE FROM companies');

        const [company] = await pool.execute('INSERT INTO companies (name) VALUES (?)', ['Empresa prueba']);
        const [department] = await pool.execute('INSERT INTO departments (name) VALUES (?)', ['Mesa de ayuda']);
        const [category] = await pool.execute(
            'INSERT INTO ticket_categories (name, company_id) VALUES (?, ?)',
            ['General', company.insertId]
        );

        async function user({ username, role, first, last, superAdmin = 0, permissions = null }) {
            const [result] = await pool.execute(
                `INSERT INTO users
                    (username, email, password, role, company_id, department_id, first_name, last_name, is_active, is_super_admin)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
                [
                    username,
                    `${username}@example.test`,
                    'unused',
                    role,
                    company.insertId,
                    department.insertId,
                    first,
                    last,
                    superAdmin,
                ]
            );
            if (permissions) {
                for (const key of permissions) {
                    await pool.execute(
                        'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
                        [result.insertId, key]
                    );
                }
            }
            return result.insertId;
        }

        ids = {
            company: company.insertId,
            department: department.insertId,
            category: category.insertId,
            client: await user({ username: 'client', role: 'client', first: 'Cli', last: 'Ente' }),
            editor: await user({
                username: 'editor',
                role: 'agent',
                first: 'Edi',
                last: 'Tor',
                permissions: [P.TICKETS_VIEW, P.TICKETS_EDIT],
            }),
            limitedAdmin: await user({
                username: 'limited-admin',
                role: 'admin',
                first: 'Adm',
                last: 'Limitado',
                superAdmin: 0,
                permissions: [P.TICKETS_VIEW, P.TICKETS_EDIT],
            }),
            assigner: await user({
                username: 'assigner',
                role: 'agent',
                first: 'Asig',
                last: 'Nador',
                permissions: [P.TICKETS_VIEW, P.TICKETS_EDIT, P.TICKETS_ASSIGN],
            }),
            viewOnly: await user({
                username: 'view-only',
                role: 'agent',
                first: 'Solo',
                last: 'Vista',
                permissions: [P.TICKETS_VIEW],
            }),
            superAdmin: await user({
                username: 'super',
                role: 'admin',
                first: 'Super',
                last: 'Admin',
                superAdmin: 1,
            }),
            defaultAgent: await user({
                username: 'default-agent',
                role: 'agent',
                first: 'Def',
                last: 'Ault',
            }),
            original: await user({
                username: 'original',
                role: 'agent',
                first: 'Ori',
                last: 'Ginal',
            }),
            target: await user({
                username: 'target',
                role: 'agent',
                first: 'Tar',
                last: 'Get',
            }),
            other: await user({
                username: 'other',
                role: 'agent',
                first: 'Oth',
                last: 'Er',
            }),
        };

        const app = express();
        app.use(express.json());
        app.use((req, res, next) => {
            req.io = ioChain();
            next();
        });
        app.use('/api/tickets', ticketRoutes);
        app.use((err, req, res, next) => {
            if (res.headersSent) return next(err);
            const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
            const message = err.message || 'Error interno del servidor.';
            if (req.originalUrl.startsWith('/api')) {
                return res.status(statusCode).json({ success: false, message });
            }
            return res.status(statusCode).send(message);
        });

        await new Promise((resolve) => {
            server = app.listen(0, '127.0.0.1', resolve);
        });
        port = server.address().port;
    });

    after(async () => {
        if (server) {
            await new Promise((resolve, reject) => {
                server.close((err) => (err ? reject(err) : resolve()));
            });
        }
        await pool.end();
    });

    async function seedTicket({ title, assigneeId, description = 'Detalle original' }) {
        const [result] = await pool.execute(
            `INSERT INTO tickets
                (user_id, title, description, priority, category_id, department_id, status, assigned_to_user_id)
             VALUES (?, ?, ?, 'medium', ?, ?, 'open', ?)`,
            [ids.client, title, description, ids.category, ids.department, assigneeId]
        );
        await pool.execute(
            'INSERT INTO ticket_assignees (ticket_id, user_id, is_primary) VALUES (?, ?, 1)',
            [result.insertId, assigneeId]
        );
        return result.insertId;
    }

    async function assertAssignmentRefused({ token, ticketId, siblingId, body }) {
        const beforeTicket = await snapshot(ticketId);
        const beforeSibling = await snapshot(siblingId);
        const beforeOriginalQueue = await queueIds(port, ids.original);
        const beforeTargetQueue = await queueIds(port, ids.target);

        const res = await send(port, {
            method: 'PUT',
            path: `/api/tickets/${ticketId}`,
            token,
            body,
        });

        assert.equal(res.status, 403, res.raw);
        assert.notEqual(res.json && res.json.success, true);

        const afterTicket = await snapshot(ticketId);
        const afterSibling = await snapshot(siblingId);
        assert.deepEqual(afterTicket, beforeTicket);
        assert.deepEqual(afterSibling, beforeSibling);
        assert.deepEqual(await queueIds(port, ids.original), beforeOriginalQueue);
        assert.deepEqual(await queueIds(port, ids.target), beforeTargetQueue);
        assert.equal(afterTicket.ticket.assigned_to_user_id, ids.original);
        assert.ok(beforeOriginalQueue.includes(ticketId));
        assert.ok(!beforeTargetQueue.includes(ticketId));
    }

    it('refuses assigned_to_user_ids from an agent who can edit and cannot assign', async () => {
        const ticketId = await seedTicket({ title: 'ids-array', assigneeId: ids.original });
        const siblingId = await seedTicket({ title: 'ids-array-sibling', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.editor),
            ticketId,
            siblingId,
            body: { assigned_to_user_ids: [ids.target] },
        });
    });

    it('refuses a string assigned_to_user_ids list from that agent', async () => {
        const ticketId = await seedTicket({ title: 'ids-string', assigneeId: ids.original });
        const siblingId = await seedTicket({ title: 'ids-string-sibling', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.editor),
            ticketId,
            siblingId,
            body: { assigned_to_user_ids: `${ids.target},${ids.other}` },
        });
    });

    it('refuses assigned_to_user_id from that agent', async () => {
        const ticketId = await seedTicket({ title: 'id-singular', assigneeId: ids.original });
        const siblingId = await seedTicket({ title: 'id-singular-sibling', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.editor),
            ticketId,
            siblingId,
            body: { assigned_to_user_id: ids.target },
        });
    });

    it('refuses both assignee fields together from that agent', async () => {
        const ticketId = await seedTicket({ title: 'both-fields', assigneeId: ids.original });
        const siblingId = await seedTicket({ title: 'both-fields-sibling', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.editor),
            ticketId,
            siblingId,
            body: {
                assigned_to_user_ids: [ids.target],
                assigned_to_user_id: ids.other,
            },
        });
    });

    it('refuses clearing assignees with an empty list', async () => {
        const ticketId = await seedTicket({ title: 'clear-list', assigneeId: ids.original });
        const siblingId = await seedTicket({ title: 'clear-list-sibling', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.editor),
            ticketId,
            siblingId,
            body: { assigned_to_user_ids: [] },
        });
    });

    it('refuses clearing assignees with null or an empty string', async () => {
        const byNull = await seedTicket({ title: 'clear-null', assigneeId: ids.original });
        const sibling = await seedTicket({ title: 'clear-null-sibling', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.editor),
            ticketId: byNull,
            siblingId: sibling,
            body: { assigned_to_user_id: null },
        });

        const byEmptyIds = await seedTicket({ title: 'clear-empty-ids', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.editor),
            ticketId: byEmptyIds,
            siblingId: sibling,
            body: { assigned_to_user_ids: '' },
        });

        const byEmptyId = await seedTicket({ title: 'clear-empty-id', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.editor),
            ticketId: byEmptyId,
            siblingId: sibling,
            body: { assigned_to_user_id: '' },
        });
    });

    it('refuses a non-assignable id that would otherwise wipe the current assignee', async () => {
        const ticketId = await seedTicket({ title: 'wipe-client', assigneeId: ids.original });
        const siblingId = await seedTicket({ title: 'wipe-client-sibling', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.editor),
            ticketId,
            siblingId,
            body: { assigned_to_user_ids: [ids.client] },
        });
    });

    it('refuses a save that mixes a title change with an assignee change', async () => {
        const ticketId = await seedTicket({ title: 'mixed-before', assigneeId: ids.original });
        const siblingId = await seedTicket({ title: 'mixed-sibling', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.editor),
            ticketId,
            siblingId,
            body: { title: 'mixed-after', assigned_to_user_ids: [ids.target] },
        });
    });

    it('refuses the same assignee save from an admin who can edit and cannot assign', async () => {
        const ticketId = await seedTicket({ title: 'admin-ids', assigneeId: ids.original });
        const siblingId = await seedTicket({ title: 'admin-ids-sibling', assigneeId: ids.original });
        await assertAssignmentRefused({
            token: tokenFor(ids.limitedAdmin),
            ticketId,
            siblingId,
            body: { assigned_to_user_ids: [ids.target], assigned_to_user_id: ids.target },
        });
    });

    it('still lets that agent edit the title without tickets.assign', async () => {
        const ticketId = await seedTicket({ title: 'title-before', assigneeId: ids.original });
        const before = await snapshot(ticketId);
        const res = await send(port, {
            method: 'PUT',
            path: `/api/tickets/${ticketId}`,
            token: tokenFor(ids.editor),
            body: { title: 'title-after', description: 'Detalle editado' },
        });
        assert.equal(res.status, 200, res.raw);
        assert.equal(res.json.success, true);
        const after = await snapshot(ticketId);
        assert.equal(after.ticket.title, 'title-after');
        assert.equal(after.ticket.description, 'Detalle editado');
        assert.equal(after.ticket.assigned_to_user_id, before.ticket.assigned_to_user_id);
        assert.deepEqual(after.assignees, before.assignees);
        assert.deepEqual(after.notifications, before.notifications);
    });

    it('still rejects an edit from an agent who does not have tickets.edit', async () => {
        const ticketId = await seedTicket({ title: 'no-edit', assigneeId: ids.original });
        const before = await snapshot(ticketId);
        const res = await send(port, {
            method: 'PUT',
            path: `/api/tickets/${ticketId}`,
            token: tokenFor(ids.viewOnly),
            body: { title: 'should-not-stick', assigned_to_user_ids: [ids.target] },
        });
        assert.equal(res.status, 403, res.raw);
        assert.deepEqual(await snapshot(ticketId), before);
    });

    it('lets an agent who has tickets.assign replace the assignee list and move the queue', async () => {
        const ticketId = await seedTicket({ title: 'allowed-assign', assigneeId: ids.original });
        const res = await send(port, {
            method: 'PUT',
            path: `/api/tickets/${ticketId}`,
            token: tokenFor(ids.assigner),
            body: { assigned_to_user_ids: [ids.target, ids.other] },
        });
        assert.equal(res.status, 200, res.raw);
        assert.equal(res.json.success, true);
        const after = await snapshot(ticketId);
        assert.equal(after.ticket.assigned_to_user_id, ids.target);
        assert.equal(after.assignees.find((row) => row.user_id === ids.target).is_primary, 1);
        assert.equal(after.assignees.find((row) => row.user_id === ids.other).is_primary, 0);
        assert.equal(after.assignees.length, 2);
        const targetQueue = await queueIds(port, ids.target);
        const originalQueue = await queueIds(port, ids.original);
        const otherQueue = await queueIds(port, ids.other);
        assert.ok(targetQueue.includes(ticketId));
        assert.ok(otherQueue.includes(ticketId));
        assert.ok(!originalQueue.includes(ticketId));
    });

    it('lets a super admin and an agent with no stored permission rows assign', async () => {
        const superTicket = await seedTicket({ title: 'super-assign', assigneeId: ids.original });
        const superRes = await send(port, {
            method: 'PUT',
            path: `/api/tickets/${superTicket}`,
            token: tokenFor(ids.superAdmin),
            body: { assigned_to_user_id: ids.target },
        });
        assert.equal(superRes.status, 200, superRes.raw);
        assert.equal((await snapshot(superTicket)).ticket.assigned_to_user_id, ids.target);

        const defaultTicket = await seedTicket({ title: 'default-assign', assigneeId: ids.original });
        const defaultRes = await send(port, {
            method: 'PUT',
            path: `/api/tickets/${defaultTicket}`,
            token: tokenFor(ids.defaultAgent),
            body: { assigned_to_user_ids: [ids.other] },
        });
        assert.equal(defaultRes.status, 200, defaultRes.raw);
        assert.equal((await snapshot(defaultTicket)).ticket.assigned_to_user_id, ids.other);
    });

    it('keeps PUT /api/tickets/:id/reassign behind tickets.assign and sends that notification only then', async () => {
        const deniedTicket = await seedTicket({ title: 'reassign-denied', assigneeId: ids.original });
        const before = await snapshot(deniedTicket);
        const denied = await send(port, {
            method: 'PUT',
            path: `/api/tickets/${deniedTicket}/reassign`,
            token: tokenFor(ids.editor),
            body: { newAgentId: ids.target },
        });
        assert.equal(denied.status, 403, denied.raw);
        assert.deepEqual(await snapshot(deniedTicket), before);
        assert.ok(!(await queueIds(port, ids.target)).includes(deniedTicket));

        const allowedTicket = await seedTicket({ title: 'reassign-allowed', assigneeId: ids.original });
        const allowed = await send(port, {
            method: 'PUT',
            path: `/api/tickets/${allowedTicket}/reassign`,
            token: tokenFor(ids.assigner),
            body: { newAgentId: ids.target },
        });
        assert.equal(allowed.status, 200, allowed.raw);
        const after = await snapshot(allowedTicket);
        assert.equal(after.ticket.assigned_to_user_id, ids.target);
        assert.ok(after.assignees.some((row) => row.user_id === ids.target && row.is_primary === 1));
        assert.ok(after.notifications.some((row) => row.user_id === ids.target && row.type === 'ticket_assigned'));
        assert.ok((await queueIds(port, ids.target)).includes(allowedTicket));
    });

    it('refuses self-assign from an agent who does not have tickets.assign', async () => {
        const ticketId = await seedTicket({ title: 'self-assign', assigneeId: ids.original });
        const before = await snapshot(ticketId);
        const res = await send(port, {
            method: 'PUT',
            path: `/api/tickets/${ticketId}/assign`,
            token: tokenFor(ids.editor),
        });
        assert.equal(res.status, 403, res.raw);
        assert.deepEqual(await snapshot(ticketId), before);
    });

    it('does not let a client assign someone while creating a ticket', async () => {
        const title = `client-create-without-assign-${Date.now()}`;
        const res = await send(port, {
            method: 'POST',
            path: '/api/tickets',
            token: tokenFor(ids.client),
            body: {
                title,
                description: 'Alta de cliente con asignado',
                priority: 'medium',
                category_id: ids.category,
                department_id: ids.department,
                assigned_to_user_ids: [ids.target],
            },
        });
        const [rows] = await pool.execute(
            'SELECT id, assigned_to_user_id, status FROM tickets WHERE title = ?',
            [title]
        );
        if (res.status === 403) {
            assert.equal(rows.length, 0);
            return;
        }
        assert.equal(res.status, 201, res.raw);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].assigned_to_user_id, null);
        assert.equal(rows[0].status, 'open');
        const [assignees] = await pool.execute(
            'SELECT user_id FROM ticket_assignees WHERE ticket_id = ?',
            [rows[0].id]
        );
        assert.equal(assignees.length, 0);
    });

    it('does not let that agent assign someone while creating a ticket', async () => {
        const title = `create-without-assign-${Date.now()}`;
        const res = await send(port, {
            method: 'POST',
            path: '/api/tickets',
            token: tokenFor(ids.editor),
            body: {
                title,
                description: 'Alta sin permiso de asignacion',
                priority: 'medium',
                category_id: ids.category,
                department_id: ids.department,
                assigned_to_user_ids: [ids.target],
                assigned_to_user_id: ids.target,
            },
        });

        const [rows] = await pool.execute(
            'SELECT id, assigned_to_user_id, status FROM tickets WHERE title = ?',
            [title]
        );

        if (res.status === 403) {
            assert.equal(rows.length, 0);
            return;
        }

        assert.equal(res.status, 201, res.raw);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].assigned_to_user_id, null);
        assert.equal(rows[0].status, 'open');
        const [assignees] = await pool.execute(
            'SELECT user_id FROM ticket_assignees WHERE ticket_id = ?',
            [rows[0].id]
        );
        assert.equal(assignees.length, 0);
        assert.ok(!(await queueIds(port, ids.target)).includes(Number(rows[0].id)));
    });
});
