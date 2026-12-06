/**
 * Spec for PUT /api/tickets/:id/status.
 *
 * These tests drive the real ticket router, auth middleware, and
 * updateTicketStatus handler. The MySQL pool is an in-process stand-in that
 * applies only the statements that handler and the JWT middleware execute.
 * It does not decide permissions.
 *
 * Staff (admin or agent) may change a ticket to open, in-progress, resolved,
 * or closed only when they have tickets.edit (super admins included). Any
 * other status is refused. client, boss, and purchasing keep the existing
 * resolved→open and resolved→closed limits. A refusal must not update the
 * ticket, insert a notification, emit a socket event, or POST to Bacarnet.
 *
 * The ticket that changes is the id in the URL. An id in the body is ignored.
 */
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');

process.env.JWT_SECRET = 'placeholder-jwt-secret-for-tests';
delete process.env.BACARNET_INTEGRATION_API_KEY;
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.VAPID_PRIVATE_KEY;

const STAFF_STATUSES = ['open', 'in-progress', 'resolved', 'closed'];

const CLIENT = 1;
const VIEW_AGENT = 2;
const EDIT_AGENT = 3;
const VIEW_ADMIN = 4;
const SUPER_ADMIN = 5;
const DEFAULT_AGENT = 6;
const BOSS = 7;
const PURCHASING = 8;
const ASSIGN_ONLY_AGENT = 9;
const SUPPLIER = 16;

const VICTIM = 10;
const DECOY = 11;
const CLIENT_TICKET = 12;
const BOSS_TICKET = 13;
const PURCHASING_TICKET = 14;
const DEV_TICKET = 15;

function user(id, role, extra = {}) {
    return {
        id,
        username: `user${id}`,
        email: `user${id}@example.com`,
        role,
        department_id: null,
        company_id: 1,
        is_super_admin: 0,
        is_active: 1,
        ...extra,
    };
}

function ticket(id, fields) {
    return {
        id,
        user_id: CLIENT,
        assigned_to_user_id: EDIT_AGENT,
        title: `Ticket ${id}`,
        status: 'open',
        horas_reales: null,
        es_tarea_interna: 0,
        department_id: 1,
        closed_at: null,
        ...fields,
    };
}

function initialState() {
    return {
        companies: [{ id: 1, name: 'Cliente SA' }],
        departments: [
            { id: 1, name: 'Soporte' },
            { id: 2, name: 'Desarrollo' },
        ],
        users: [
            user(CLIENT, 'client', { email: 'requester@example.com' }),
            user(VIEW_AGENT, 'agent'),
            user(EDIT_AGENT, 'agent'),
            user(VIEW_ADMIN, 'admin'),
            user(SUPER_ADMIN, 'admin', { is_super_admin: 1 }),
            user(DEFAULT_AGENT, 'agent'),
            user(BOSS, 'boss'),
            user(PURCHASING, 'purchasing'),
            user(ASSIGN_ONLY_AGENT, 'agent'),
            user(SUPPLIER, 'supplier'),
        ],
        permissions: [
            { user_id: VIEW_AGENT, permission_key: 'tickets.view' },
            { user_id: EDIT_AGENT, permission_key: 'tickets.view' },
            { user_id: EDIT_AGENT, permission_key: 'tickets.edit' },
            { user_id: VIEW_ADMIN, permission_key: 'tickets.view' },
            { user_id: ASSIGN_ONLY_AGENT, permission_key: 'tickets.view' },
            { user_id: ASSIGN_ONLY_AGENT, permission_key: 'tickets.assign' },
        ],
        tickets: [
            ticket(VICTIM, { title: 'Impresora de otro cliente' }),
            ticket(DECOY, { title: 'Ticket señuelo', assigned_to_user_id: null }),
            ticket(CLIENT_TICKET, { title: 'Ticket del cliente', status: 'resolved', assigned_to_user_id: null }),
            ticket(BOSS_TICKET, { title: 'Ticket del jefe', status: 'resolved', user_id: BOSS, assigned_to_user_id: null }),
            ticket(PURCHASING_TICKET, {
                title: 'Ticket de compras',
                status: 'resolved',
                user_id: PURCHASING,
                assigned_to_user_id: null,
            }),
            ticket(DEV_TICKET, { title: 'Ticket de desarrollo', department_id: 2 }),
        ],
        notifications: [],
        nextNotificationId: 1,
    };
}

const state = initialState();

function sameId(left, right) {
    return Number(left) === Number(right);
}

function normSql(sql) {
    return String(sql).replace(/\s+/g, ' ').trim();
}

/**
 * Applies the parameterized statements read from authMiddleware,
 * userPermissionsService, and updateTicketStatus. A statement this path
 * does not execute fails the test instead of being skipped.
 */
async function execute(sql, params = []) {
    const query = normSql(sql);

    if (query.includes('FROM users u') && query.includes('WHERE u.id = ?')) {
        const found = state.users.find((row) => sameId(row.id, params[0]));
        if (!found) return [[], []];
        const company = state.companies.find((row) => sameId(row.id, found.company_id));
        return [[{
            id: found.id,
            username: found.username,
            email: found.email,
            role: found.role,
            department_id: found.department_id,
            company_id: found.company_id,
            is_super_admin: found.is_super_admin,
            company_name: company ? company.name : null,
        }], []];
    }

    if (query === 'SELECT role, is_super_admin FROM users WHERE id = ?') {
        const found = state.users.find((row) => sameId(row.id, params[0]));
        return [found ? [{ role: found.role, is_super_admin: found.is_super_admin }] : [], []];
    }

    if (query === 'SELECT permission_key FROM user_permissions WHERE user_id = ?') {
        const rows = state.permissions
            .filter((row) => sameId(row.user_id, params[0]))
            .map((row) => ({ permission_key: row.permission_key }));
        return [rows, []];
    }

    if (query.includes('FROM tickets t') && query.includes('requester_email') && query.includes('WHERE t.id = ?')) {
        const found = state.tickets.find((row) => sameId(row.id, params[0]));
        if (!found) return [[], []];
        const department = state.departments.find((row) => sameId(row.id, found.department_id));
        const requester = state.users.find((row) => sameId(row.id, found.user_id));
        return [[{
            user_id: found.user_id,
            assigned_to_user_id: found.assigned_to_user_id,
            title: found.title,
            status: found.status,
            horas_reales: found.horas_reales,
            es_tarea_interna: found.es_tarea_interna,
            department_name: department ? department.name : null,
            requester_email: requester ? requester.email : null,
        }], []];
    }

    if (query === 'UPDATE tickets SET status = ? WHERE id = ?') {
        const found = state.tickets.find((row) => sameId(row.id, params[1]));
        if (!found) return [{ affectedRows: 0, insertId: 0 }, []];
        found.status = params[0];
        return [{ affectedRows: 1, insertId: 0 }, []];
    }

    if (query === 'UPDATE tickets SET status = ?, closed_at = NOW() WHERE id = ?') {
        const found = state.tickets.find((row) => sameId(row.id, params[1]));
        if (!found) return [{ affectedRows: 0, insertId: 0 }, []];
        found.status = params[0];
        found.closed_at = 'now';
        return [{ affectedRows: 1, insertId: 0 }, []];
    }

    if (query === 'INSERT INTO notifications (user_id, message, type, related_id, related_type) VALUES (?, ?, ?, ?, ?)') {
        const row = {
            id: state.nextNotificationId,
            user_id: params[0],
            message: params[1],
            type: params[2],
            related_id: params[3],
            related_type: params[4],
        };
        state.nextNotificationId += 1;
        state.notifications.push(row);
        return [{ insertId: row.id, affectedRows: 1 }, []];
    }

    if (query === 'SELECT * FROM notifications WHERE id = ?') {
        const row = state.notifications.find((item) => sameId(item.id, params[0]));
        return [row ? [row] : [], []];
    }

    if (query === "SELECT id FROM users WHERE role IN ('admin', 'agent') AND is_active != 0") {
        const rows = state.users
            .filter((item) => (item.role === 'admin' || item.role === 'agent') && item.is_active != 0)
            .map((item) => ({ id: item.id }));
        return [rows, []];
    }

    throw new Error(`Unexpected SQL on the ticket status path: ${query}`);
}

const dbPath = require.resolve('../src/config/db');
require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: { execute, query: execute },
};

const express = require('express');
const jwt = require('jsonwebtoken');
const ticketRoutes = require('../src/routes/ticketRoutes');
const {
    peekLastBacarnetWebhookAttempt,
    resetLastBacarnetWebhookAttempt,
} = require('../src/services/bacarnetWebhookService');

const webhookPosts = [];
const socketEmits = [];
let apiServer;
let webhookServer;
let apiPort;

function snapshot() {
    return JSON.parse(JSON.stringify({
        tickets: state.tickets,
        notifications: state.notifications,
    }));
}

function resetObservations() {
    webhookPosts.length = 0;
    socketEmits.length = 0;
    resetLastBacarnetWebhookAttempt();
}

function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForWebhook(ticketId) {
    const started = Date.now();
    while (Date.now() - started < 2000) {
        const match = webhookPosts.find((post) => post.stTicketId === Number(ticketId));
        if (match) return match;
        await delay(20);
    }
    return null;
}

async function waitForQuiet() {
    const started = Date.now();
    while (Date.now() - started < 1000) {
        if (webhookPosts.length > 0 || peekLastBacarnetWebhookAttempt()) {
            await delay(50);
            return true;
        }
        await delay(20);
    }
    return false;
}

function signToken(userId) {
    return jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

async function requestJson(method, urlPath, { userId, body, token } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (typeof token === 'string') {
        headers.Authorization = token;
    } else if (userId !== undefined) {
        headers.Authorization = `Bearer ${signToken(userId)}`;
    }
    const response = await fetch(`http://127.0.0.1:${apiPort}${urlPath}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = null;
    if (text) {
        try {
            parsed = JSON.parse(text);
        } catch {
            parsed = text;
        }
    }
    return { status: response.status, body: parsed };
}

async function putStatus(userId, ticketId, body, options = {}) {
    const before = snapshot();
    resetObservations();
    const response = await requestJson('PUT', `/api/tickets/${ticketId}/status`, {
        userId,
        body,
        token: options.token,
    });
    return { response, before };
}

function ticketRow(id) {
    return state.tickets.find((row) => sameId(row.id, id));
}

function assertUnchanged(before) {
    assert.deepEqual(state.tickets, before.tickets);
    assert.deepEqual(state.notifications, before.notifications);
    assert.equal(socketEmits.length, 0);
    assert.equal(webhookPosts.length, 0);
    assert.equal(peekLastBacarnetWebhookAttempt(), null);
}

function conflictingBody(status) {
    return { status, id: DECOY, ticketId: DECOY };
}

describe('PUT /api/tickets/:id/status permission gate', { concurrency: false }, () => {
    before(async () => {
        webhookServer = http.createServer((req, res) => {
            const chunks = [];
            req.on('data', (chunk) => chunks.push(chunk));
            req.on('end', () => {
                const raw = Buffer.concat(chunks).toString('utf8');
                webhookPosts.push(JSON.parse(raw));
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end('{"ok":true}');
            });
        });
        await new Promise((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
        const webhookPort = webhookServer.address().port;
        process.env.BACARNET_WEBHOOK_URL = `http://127.0.0.1:${webhookPort}/bacarnet-status`;

        const app = express();
        app.use(express.json());
        app.use((req, _res, next) => {
            const channel = {
                emit(event, payload) {
                    socketEmits.push({ event, payload });
                    return channel;
                },
                to() {
                    return channel;
                },
            };
            req.io = {
                to() {
                    return channel;
                },
            };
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

        apiServer = http.createServer(app);
        await new Promise((resolve) => apiServer.listen(0, '127.0.0.1', resolve));
        apiPort = apiServer.address().port;
    });

    after(async () => {
        await new Promise((resolve, reject) => apiServer.close((err) => (err ? reject(err) : resolve())));
        await new Promise((resolve, reject) => webhookServer.close((err) => (err ? reject(err) : resolve())));
    });

    beforeEach(() => {
        const fresh = initialState();
        state.companies = fresh.companies;
        state.departments = fresh.departments;
        state.users = fresh.users;
        state.permissions = fresh.permissions;
        state.tickets = fresh.tickets;
        state.notifications = fresh.notifications;
        state.nextNotificationId = fresh.nextNotificationId;
        resetObservations();
    });

    async function assertRefused(userId, ticketId, status, fromStatus) {
        if (fromStatus) ticketRow(ticketId).status = fromStatus;
        const { response, before } = await putStatus(userId, ticketId, conflictingBody(status));
        assert.equal(
            response.status,
            403,
            `expected 403 for status ${status}, got ${response.status} ${JSON.stringify(response.body)}`
        );
        await waitForQuiet();
        assertUnchanged(before);
        assert.equal(ticketRow(DECOY).status, 'open');
    }

    it('rejects a caller with no token and does not change the ticket', async () => {
        const { response, before } = await putStatus(undefined, VICTIM, { status: 'closed' }, { token: null });
        assert.equal(response.status, 401);
        await waitForQuiet();
        assertUnchanged(before);
    });

    it('rejects a role that is not allowed to call the status route', async () => {
        const { response, before } = await putStatus(SUPPLIER, VICTIM, conflictingBody('closed'));
        assert.equal(response.status, 403);
        await waitForQuiet();
        assertUnchanged(before);
    });

    it('rejects a missing status before writing', async () => {
        const { response, before } = await putStatus(EDIT_AGENT, VICTIM, { id: DECOY });
        assert.equal(response.status, 400);
        await waitForQuiet();
        assertUnchanged(before);
    });

    it('rejects an unknown ticket for an agent who has tickets.edit', async () => {
        const { response, before } = await putStatus(EDIT_AGENT, 999, { status: 'closed', id: DECOY });
        assert.equal(response.status, 404);
        await waitForQuiet();
        assertUnchanged(before);
    });

    it('blocks ticket field edits for an agent who only has tickets.view', async () => {
        const before = snapshot();
        resetObservations();
        const response = await requestJson('PUT', `/api/tickets/${VICTIM}`, {
            userId: VIEW_AGENT,
            body: { title: 'cambiado sin permiso', id: DECOY },
        });
        assert.equal(response.status, 403);
        assert.equal(response.body.code, 'FORBIDDEN');
        assert.match(response.body.message, /esta acción/);
        await waitForQuiet();
        assertUnchanged(before);
    });

    it('lets an agent with tickets.edit set each known status on the URL ticket only', async () => {
        for (const status of STAFF_STATUSES) {
            ticketRow(VICTIM).status = status === 'open' ? 'in-progress' : 'open';
            ticketRow(VICTIM).closed_at = null;
            const previous = ticketRow(VICTIM).status;
            const { response } = await putStatus(EDIT_AGENT, VICTIM, conflictingBody(status));
            assert.equal(response.status, 200, JSON.stringify(response.body));
            assert.equal(response.body.success, true);
            assert.equal(ticketRow(VICTIM).status, status);
            assert.equal(ticketRow(DECOY).status, 'open');
            if (status === 'resolved' || status === 'closed') {
                assert.equal(ticketRow(VICTIM).closed_at, 'now');
            } else {
                assert.equal(ticketRow(VICTIM).closed_at, null);
            }

            const note = state.notifications.find((row) => row.type === 'ticket_status_changed');
            assert.ok(note, `notification missing for ${status}`);
            assert.equal(Number(note.user_id), CLIENT);
            assert.equal(String(note.related_id), String(VICTIM));
            assert.match(note.message, new RegExp(String(VICTIM)));

            const posted = await waitForWebhook(VICTIM);
            assert.ok(posted, `webhook missing for ${status}`);
            assert.equal(posted.status, status);
            assert.equal(posted.previousStatus, previous);
            assert.equal(posted.stTicketId, VICTIM);
            assert.equal(posted.source, 'agent');
            assert.equal(posted.requesterEmail, 'requester@example.com');
            assert.equal(posted.title, 'Impresora de otro cliente');
            assert.equal(posted.assignedToUserId, EDIT_AGENT);
            assert.ok(socketEmits.some((event) => event.event === 'dashboard_update'));
            assert.ok(socketEmits.some((event) => event.event === 'new_notification'));

            state.notifications.length = 0;
            ticketRow(DECOY).status = 'open';
        }
    });

    it('lets a super admin and an agent with no stored permission rows set a known status', async () => {
        for (const userId of [SUPER_ADMIN, DEFAULT_AGENT]) {
            ticketRow(VICTIM).status = 'open';
            ticketRow(VICTIM).closed_at = null;
            state.notifications.length = 0;
            const { response } = await putStatus(userId, VICTIM, conflictingBody('in-progress'));
            assert.equal(response.status, 200, `${userId} ${JSON.stringify(response.body)}`);
            assert.equal(ticketRow(VICTIM).status, 'in-progress');
            assert.equal(ticketRow(DECOY).status, 'open');
            const posted = await waitForWebhook(VICTIM);
            assert.ok(posted);
            assert.equal(posted.source, 'agent');
            assert.equal(posted.stTicketId, VICTIM);
        }
    });

    it('still requires real hours before an editor resolves or closes a Desarrollo ticket', async () => {
        for (const status of ['resolved', 'closed']) {
            ticketRow(DEV_TICKET).status = 'in-progress';
            ticketRow(DEV_TICKET).horas_reales = null;
            ticketRow(DEV_TICKET).closed_at = null;
            const { response, before } = await putStatus(EDIT_AGENT, DEV_TICKET, conflictingBody(status));
            assert.equal(response.status, 400, JSON.stringify(response.body));
            await waitForQuiet();
            assertUnchanged(before);
        }

        ticketRow(DEV_TICKET).horas_reales = 1.5;
        const { response } = await putStatus(EDIT_AGENT, DEV_TICKET, conflictingBody('closed'));
        assert.equal(response.status, 200, JSON.stringify(response.body));
        assert.equal(ticketRow(DEV_TICKET).status, 'closed');
        assert.equal(ticketRow(DECOY).status, 'open');
        const posted = await waitForWebhook(DEV_TICKET);
        assert.ok(posted);
        assert.equal(posted.stTicketId, DEV_TICKET);
        assert.equal(posted.status, 'closed');
    });

    it('refuses a status outside the known set for an agent who has tickets.edit', async () => {
        for (const status of ['not-a-status', 'reopened', 'assigned']) {
            ticketRow(VICTIM).status = 'open';
            const { response, before } = await putStatus(EDIT_AGENT, VICTIM, conflictingBody(status));
            assert.ok(
                response.status === 400 || response.status === 403,
                `expected refusal for ${status}, got ${response.status} ${JSON.stringify(response.body)}`
            );
            await waitForQuiet();
            assertUnchanged(before);
            assert.equal(ticketRow(DECOY).status, 'open');
        }
    });

    it('refuses every status change from an agent granted only tickets.view', async () => {
        await assertRefused(VIEW_AGENT, VICTIM, 'closed', 'open');
        await assertRefused(VIEW_AGENT, VICTIM, 'open', 'closed');
        await assertRefused(VIEW_AGENT, VICTIM, 'in-progress', 'open');
        await assertRefused(VIEW_AGENT, VICTIM, 'resolved', 'open');
        await assertRefused(VIEW_AGENT, VICTIM, 'not-a-status', 'open');
    });

    it('refuses status changes from an agent who can assign tickets but cannot edit them', async () => {
        await assertRefused(ASSIGN_ONLY_AGENT, VICTIM, 'closed', 'open');
        await assertRefused(ASSIGN_ONLY_AGENT, VICTIM, 'in-progress', 'open');
    });

    it('refuses status changes from an admin who was not granted tickets.edit', async () => {
        await assertRefused(VIEW_ADMIN, VICTIM, 'closed', 'open');
        await assertRefused(VIEW_ADMIN, VICTIM, 'open', 'resolved');
        await assertRefused(VIEW_ADMIN, VICTIM, 'not-a-status', 'open');
    });

    it('refuses a view-only agent from moving a Desarrollo ticket that the hours rule would allow', async () => {
        ticketRow(DEV_TICKET).status = 'open';
        const { response, before } = await putStatus(VIEW_AGENT, DEV_TICKET, conflictingBody('in-progress'));
        assert.equal(response.status, 403, JSON.stringify(response.body));
        await waitForQuiet();
        assertUnchanged(before);
    });

    it('keeps resolved→open and resolved→closed for client, boss, and purchasing, and refuses other transitions', async () => {
        const cases = [
            [CLIENT, CLIENT_TICKET],
            [BOSS, BOSS_TICKET],
            [PURCHASING, PURCHASING_TICKET],
        ];
        for (const [userId, ticketId] of cases) {
            ticketRow(ticketId).status = 'resolved';
            ticketRow(ticketId).closed_at = null;
            const reopen = await putStatus(userId, ticketId, { status: 'open', id: DECOY, ticketId: DECOY });
            assert.equal(reopen.response.status, 200, JSON.stringify(reopen.response.body));
            assert.equal(ticketRow(ticketId).status, 'open');
            assert.equal(ticketRow(DECOY).status, 'open');
            const reopenHook = await waitForWebhook(ticketId);
            assert.ok(reopenHook);
            assert.equal(reopenHook.status, 'open');
            assert.equal(reopenHook.previousStatus, 'resolved');
            assert.equal(reopenHook.source, 'client');
            assert.equal(reopenHook.stTicketId, ticketId);

            ticketRow(ticketId).status = 'resolved';
            state.notifications.length = 0;
            const close = await putStatus(userId, ticketId, { status: 'closed', id: DECOY, ticketId: DECOY });
            assert.equal(close.response.status, 200, JSON.stringify(close.response.body));
            assert.equal(ticketRow(ticketId).status, 'closed');
            assert.equal(ticketRow(ticketId).closed_at, 'now');
            assert.equal(ticketRow(DECOY).status, 'open');
            const closeHook = await waitForWebhook(ticketId);
            assert.ok(closeHook);
            assert.equal(closeHook.status, 'closed');
            assert.equal(closeHook.source, 'client');

            for (const status of ['in-progress', 'resolved', 'not-a-status']) {
                ticketRow(ticketId).status = 'open';
                ticketRow(ticketId).closed_at = null;
                const { response, before } = await putStatus(userId, ticketId, { status, id: DECOY, ticketId: DECOY });
                assert.equal(response.status, 403, `${userId} ${status} ${JSON.stringify(response.body)}`);
                await waitForQuiet();
                assertUnchanged(before);
            }

            ticketRow(ticketId).status = 'closed';
            const closedToOpen = await putStatus(userId, ticketId, { status: 'open', id: DECOY });
            assert.equal(closedToOpen.response.status, 403);
            await waitForQuiet();
            assertUnchanged(closedToOpen.before);
        }
    });
});
