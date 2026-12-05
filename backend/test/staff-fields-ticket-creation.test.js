/**
 * Authorization spec for staff-only ticket fields.
 *
 * These tests exercise POST /api/tickets and PUT /api/tickets/:id through the
 * real router, auth middleware, and ticket controller. They fail while a
 * client, boss, purchasing user, or agent without both tickets.assign and
 * tickets.edit can persist assignees, es_tarea_interna, horas_estimadas, or
 * horas_reales. They pass once those fields are ignored for that caller and
 * the created ticket stays open and unassigned.
 *
 * Run from backend/:
 *   node --test test/staff-fields-ticket-creation.test.js
 */
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('path');
const { describe, it, before, after, beforeEach } = require('node:test');
const jwt = require('jsonwebtoken');

process.chdir(path.join(__dirname, '..'));
process.env.JWT_SECRET = 'placeholder-jwt-secret';
process.env.BACARNET_WEBHOOK_URL = '';
delete process.env.FIREBASE_CREDENTIALS;
delete process.env.VAPID_PRIVATE_KEY;

const { PERMISSION_KEYS: P } = require('../src/constants/permissions');
const memory = createMemory();
const dbPath = require.resolve('../src/config/db');
require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: memory.pool,
};

const express = require('express');
const ticketRoutes = require('../src/routes/ticketRoutes');
const authRoutes = require('../src/routes/authRoutes');
const publicDataRoutes = require('../src/routes/publicDataRoutes');

const PLACEHOLDER_PASSWORD = 'placeholder-password';

const IDS = {
    company: 1,
    department: 1,
    client: 2,
    agent: 10,
    agentEditOnly: 11,
    agentAssignOnly: 12,
    agentBoth: 13,
    admin: 20,
    adminEditor: 21,
    boss: 30,
    purchasing: 31,
    otherClient: 40,
};

function createMemory() {
    const state = {
        users: [],
        companies: [],
        departments: [],
        user_permissions: [],
        tickets: [],
        ticket_assignees: [],
        notifications: [],
        seq: { users: 1, tickets: 1, notifications: 1, companies: 1, departments: 1 },
    };

    function same(a, b) {
        if (a == null || b == null) return a == null && b == null;
        if (typeof a === 'boolean' || typeof b === 'boolean') return Number(a) === Number(b);
        if (typeof a === 'number' || typeof b === 'number') {
            const na = Number(a);
            const nb = Number(b);
            if (Number.isNaN(na) || Number.isNaN(nb)) return false;
            return na === nb;
        }
        return String(a) === String(b);
    }

    function coerce(value) {
        if (typeof value === 'boolean') return value ? 1 : 0;
        return value;
    }

    function table(name) {
        if (!state[name]) throw new Error(`Unknown table ${name}`);
        return state[name];
    }

    function predicate(whereSql, params) {
        if (!whereSql) return () => true;
        const inMatch = whereSql.match(/^(\w+)\s+IN\s*\(([^)]+)\)$/i);
        if (inMatch && inMatch[2].includes('?')) {
            const col = inMatch[1];
            const n = (inMatch[2].match(/\?/g) || []).length;
            const ids = params.slice(0, n);
            return (row) => ids.some((id) => same(row[col], id));
        }
        const parts = whereSql.split(/\s+AND\s+/i);
        const checks = [];
        let pi = 0;
        for (const part of parts) {
            let m;
            if ((m = part.match(/^(\w+)\s*=\s*\?$/))) {
                const val = params[pi++];
                const col = m[1];
                checks.push((row) => same(row[col], val));
            } else if ((m = part.match(/^(\w+)\s*=\s*'([^']*)'$/))) {
                checks.push((row) => String(row[m[1]]) === m[2]);
            } else if ((m = part.match(/^(\w+)\s*=\s*(\d+)$/))) {
                checks.push((row) => same(row[m[1]], Number(m[2])));
            } else if ((m = part.match(/^(\w+)\s*!=\s*(\d+)$/))) {
                checks.push((row) => !same(row[m[1]], Number(m[2])));
            } else if ((m = part.match(/^(\w+)\s+IS\s+NULL$/i))) {
                checks.push((row) => row[m[1]] == null);
            } else {
                throw new Error(`Cannot parse WHERE part "${part}" in "${whereSql}"`);
            }
        }
        return (row) => checks.every((fn) => fn(row));
    }

    function project(rows, colSql) {
        if (colSql.trim() === '*') return rows.map((row) => ({ ...row }));
        const cols = colSql.split(',').map((c) => c.trim());
        return rows.map((row) => {
            const out = {};
            for (const col of cols) out[col] = row[col];
            return out;
        });
    }

    function insertRow(sql, params) {
        const match = sql.match(/^INSERT INTO (\w+) \(([^)]+)\) VALUES \((.+)\)$/i);
        if (!match) throw new Error(`Cannot parse INSERT: ${sql}`);
        const [, name, colSql, valueSql] = match;
        const cols = colSql.split(',').map((c) => c.trim());
        const tokens = valueSql.split(',').map((c) => c.trim());
        const row = {};
        let pi = 0;
        tokens.forEach((token, index) => {
            const col = cols[index];
            if (token === '?') row[col] = coerce(params[pi++]);
            else if (/^null$/i.test(token)) row[col] = null;
            else if (/^now\(\)$/i.test(token)) row[col] = new Date().toISOString();
            else throw new Error(`Cannot parse INSERT token "${token}"`);
        });
        if (row.id == null && state.seq[name] != null) row.id = state.seq[name]++;
        if (name === 'tickets' && row.created_at == null) row.created_at = new Date().toISOString();
        table(name).push(row);
        return { insertId: row.id ?? 0, affectedRows: 1 };
    }

    function updateRows(sql, params) {
        const match = sql.match(/^UPDATE (\w+) SET (.+) WHERE (.+)$/i);
        if (!match) throw new Error(`Cannot parse UPDATE: ${sql}`);
        const [, name, setSql, whereSql] = match;
        const assignments = setSql.split(',').map((c) => c.trim());
        let pi = 0;
        const setters = assignments.map((assignment) => {
            let m;
            if ((m = assignment.match(/^(\w+)\s*=\s*\?$/))) {
                const val = coerce(params[pi++]);
                const col = m[1];
                return (row) => {
                    row[col] = val;
                };
            }
            if ((m = assignment.match(/^(\w+)\s*=\s*NULL$/i))) {
                const col = m[1];
                return (row) => {
                    row[col] = null;
                };
            }
            if ((m = assignment.match(/^(\w+)\s*=\s*NOW\(\)$/i))) {
                const col = m[1];
                const now = new Date().toISOString();
                return (row) => {
                    row[col] = now;
                };
            }
            throw new Error(`Cannot parse SET "${assignment}"`);
        });
        const matches = predicate(whereSql, params.slice(pi));
        let affected = 0;
        for (const row of table(name)) {
            if (!matches(row)) continue;
            setters.forEach((set) => set(row));
            affected += 1;
        }
        return { insertId: 0, affectedRows: affected };
    }

    function deleteRows(sql, params) {
        const match = sql.match(/^DELETE FROM (\w+) WHERE (.+)$/i);
        if (!match) throw new Error(`Cannot parse DELETE: ${sql}`);
        const [, name, whereSql] = match;
        const matches = predicate(whereSql, params);
        const rows = table(name);
        let affected = 0;
        for (let i = rows.length - 1; i >= 0; i -= 1) {
            if (!matches(rows[i])) continue;
            rows.splice(i, 1);
            affected += 1;
        }
        return { insertId: 0, affectedRows: affected };
    }

    function userById(id) {
        return state.users.find((user) => same(user.id, id));
    }

    function decorateList(ticket) {
        const client = userById(ticket.user_id);
        const agent = userById(ticket.assigned_to_user_id);
        const department = state.departments.find((row) => same(row.id, ticket.department_id));
        const nameOf = (user, fallback) => {
            if (!user) return fallback;
            if (user.first_name && user.last_name) return `${user.first_name} ${user.last_name}`;
            return user.username || fallback;
        };
        return {
            ...ticket,
            company_id: client ? client.company_id : null,
            client_name: nameOf(client, 'Usuario Eliminado'),
            category_name: null,
            department_name: department ? department.name : null,
            agent_name: nameOf(agent, 'No asignado'),
            authorization_status: null,
        };
    }

    function assigneeRows(ticketIds) {
        return state.ticket_assignees
            .filter((row) => ticketIds.some((id) => same(row.ticket_id, id)))
            .map((row) => {
                const user = userById(row.user_id);
                return {
                    ticket_id: row.ticket_id,
                    id: row.user_id,
                    is_primary: row.is_primary,
                    username: user ? user.username : null,
                    first_name: user ? user.first_name : null,
                    last_name: user ? user.last_name : null,
                    role: user ? user.role : null,
                };
            })
            .sort((a, b) => {
                if (Number(b.is_primary) !== Number(a.is_primary)) return Number(b.is_primary) - Number(a.is_primary);
                return String(a.first_name || '').localeCompare(String(b.first_name || ''));
            });
    }

    function select(sql, params) {
        if (sql.includes('information_schema')) return [];
        if (sql.includes('FROM comments')) return [];
        if (sql.includes('FROM ticket_attachments')) return [];
        if (sql.includes('requester_email')) {
            const ticket = state.tickets.find((row) => same(row.id, params[0]));
            if (!ticket) return [];
            const department = state.departments.find((row) => same(row.id, ticket.department_id));
            const client = userById(ticket.user_id);
            return [{
                user_id: ticket.user_id,
                assigned_to_user_id: ticket.assigned_to_user_id,
                title: ticket.title,
                status: ticket.status,
                horas_reales: ticket.horas_reales,
                es_tarea_interna: ticket.es_tarea_interna,
                department_name: department ? department.name : null,
                requester_email: client ? client.email : null,
            }];
        }
        if (sql.includes('ticket_department_name')) {
            const ticket = state.tickets.find((row) => same(row.id, params[0]));
            if (!ticket) return [];
            const department = state.departments.find((row) => same(row.id, ticket.department_id));
            const decorated = decorateList(ticket);
            return [{
                ...ticket,
                closure_reason: ticket.closure_reason ?? null,
                client_name: decorated.client_name,
                agent_name: decorated.agent_name,
                ticket_category_name: null,
                ticket_department_name: department ? department.name : null,
            }];
        }
        if (sql.includes('FROM tickets t')) {
            let list = state.tickets.map((row) => ({ ...row }));
            let pi = 0;
            if (sql.includes('t.user_id = ?') && !sql.includes('ta2.user_id = ?') && !sql.includes('ta1.user_id = ?')) {
                const userId = params[pi++];
                list = list.filter((row) => same(row.user_id, userId));
            }
            if (sql.includes('t.assigned_to_user_id IS NULL') && sql.includes('ticket_assignees ta0')) {
                list = list.filter((row) => row.assigned_to_user_id == null
                    && !state.ticket_assignees.some((a) => same(a.ticket_id, row.id)));
            }
            if (sql.includes('ticket_assignees ta1') || sql.includes('ticket_assignees ta2') || sql.includes('ticket_assignees ta4')) {
                const userId = params[pi++];
                const userIdAgain = params[pi++];
                list = list.filter((row) => same(row.assigned_to_user_id, userId)
                    || state.ticket_assignees.some((a) => same(a.ticket_id, row.id) && same(a.user_id, userIdAgain)));
            }
            if (sql.includes("t.status IN ('resolved', 'closed')")) {
                list = list.filter((row) => row.status === 'resolved' || row.status === 'closed');
            }
            list.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
            return list.map(decorateList);
        }
        if (sql.includes('FROM ticket_assignees ta')) {
            if (/ticket_id IN \(/i.test(sql)) {
                const n = (sql.match(/\?/g) || []).length;
                return assigneeRows(params.slice(0, n).map(Number));
            }
            return assigneeRows([params[0]]).map(({ ticket_id, ...rest }) => rest);
        }
        if (sql.includes('LEFT JOIN companies')) {
            const user = userById(params[0]);
            if (!user) return [];
            const company = state.companies.find((row) => same(row.id, user.company_id));
            return [{
                id: user.id,
                username: user.username,
                email: user.email,
                role: user.role,
                department_id: user.department_id,
                company_id: user.company_id,
                is_super_admin: user.is_super_admin,
                company_name: company ? company.name : null,
            }];
        }
        if (sql.includes("role IN ('admin', 'agent')") && sql.includes('is_active')) {
            return state.users
                .filter((user) => (user.role === 'admin' || user.role === 'agent') && Number(user.is_active) !== 0)
                .map((user) => ({ id: user.id }));
        }

        const simple = sql.match(/^SELECT (.+?) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY .+)?$/i);
        if (!simple) throw new Error(`Unhandled SQL: ${sql}`);
        const [, colSql, name, whereSql] = simple;
        const rows = table(name).filter(predicate(whereSql, params));
        return project(rows, colSql);
    }

    function run(sql, params = []) {
        const text = sql.replace(/\s+/g, ' ').trim();
        if (/^INSERT /i.test(text)) return insertRow(text, params);
        if (/^UPDATE /i.test(text)) return updateRows(text, params);
        if (/^DELETE /i.test(text)) return deleteRows(text, params);
        if (/^SELECT /i.test(text)) return select(text, params);
        throw new Error(`Unhandled SQL: ${text}`);
    }

    const pool = {
        async execute(sql, params) {
            // mysql2 3.14.3 promise pool resolves [rows, fields] (lib/promise/make_done_cb.js).
            return [run(sql, params || []), []];
        },
        async query(sql, params) {
            return this.execute(sql, params);
        },
    };

    return {
        pool,
        state,
        resetTickets() {
            state.tickets = [];
            state.ticket_assignees = [];
            state.notifications = [];
            state.seq.tickets = 1;
            state.notifications = [];
            state.seq.notifications = 1;
        },
    };
}

function seed() {
    memory.state.companies.push({ id: IDS.company, name: 'Acme', is_active: 1 });
    memory.state.departments.push({ id: IDS.department, name: 'Soporte' });
    const people = [
        [IDS.client, 'client', 'client@example.com', 'Client', 'User'],
        [IDS.agent, 'agent', 'agent@example.com', 'Ada', 'Agent'],
        [IDS.agentEditOnly, 'agent', 'edit-only@example.com', 'Ed', 'Itor'],
        [IDS.agentAssignOnly, 'agent', 'assign-only@example.com', 'Asa', 'Sign'],
        [IDS.agentBoth, 'agent', 'both@example.com', 'Bea', 'Both'],
        [IDS.admin, 'admin', 'admin@example.com', 'Ann', 'Admin'],
        [IDS.adminEditor, 'admin', 'editor@example.com', 'Edna', 'Admin'],
        [IDS.boss, 'boss', 'boss@example.com', 'Bea', 'Boss'],
        [IDS.purchasing, 'purchasing', 'purchasing@example.com', 'Pat', 'Buyer'],
        [IDS.otherClient, 'client', 'other-client@example.com', 'Other', 'Client'],
    ];
    for (const [id, role, email, first, last] of people) {
        memory.state.users.push({
            id,
            username: email.split('@')[0],
            email,
            password: 'not-a-login-hash',
            role,
            company_id: IDS.company,
            department_id: IDS.department,
            first_name: first,
            last_name: last,
            is_active: 1,
            is_super_admin: 0,
        });
        memory.state.seq.users = Math.max(memory.state.seq.users, id + 1);
    }
    const grant = (userId, keys) => {
        for (const permission_key of keys) {
            memory.state.user_permissions.push({ user_id: userId, permission_key });
        }
    };
    grant(IDS.agentEditOnly, [P.TICKETS_VIEW, P.TICKETS_EDIT]);
    grant(IDS.agentAssignOnly, [P.TICKETS_VIEW, P.TICKETS_ASSIGN]);
    grant(IDS.agentBoth, [P.TICKETS_VIEW, P.TICKETS_EDIT, P.TICKETS_ASSIGN]);
    grant(IDS.adminEditor, [P.TICKETS_VIEW, P.TICKETS_EDIT, P.TICKETS_ASSIGN]);
}

function tokenFor(id) {
    const user = memory.state.users.find((row) => row.id === id);
    return jwt.sign(
        { id: user.id, role: user.role, company_id: user.company_id, department_id: user.department_id },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
    );
}

function app() {
    const server = express();
    server.use(express.json());
    server.use(express.urlencoded({ extended: true }));
    server.use((req, _res, next) => {
        const room = {
            emit() { return room; },
            to() { return room; },
        };
        req.io = room;
        next();
    });
    server.use('/api/public', publicDataRoutes);
    server.use('/api/auth', authRoutes);
    server.use('/api/tickets', ticketRoutes);
    server.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        const message = err.message || 'Error interno del servidor.';
        if (req.path.startsWith('/api')) {
            return res.status(statusCode).json({ success: false, message });
        }
        return res.status(statusCode).send(message);
    });
    return server;
}

let server;
let port;

function request(method, urlPath, { token, json, raw } = {}) {
    const payload = raw ? raw.body : json !== undefined ? JSON.stringify(json) : null;
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (raw) {
        headers['Content-Type'] = `multipart/form-data; boundary=${raw.boundary}`;
    } else if (json !== undefined) {
        headers['Content-Type'] = 'application/json';
    }
    if (payload != null) headers['Content-Length'] = Buffer.byteLength(payload);
    return new Promise((resolve, reject) => {
        const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let body = text;
                try { body = text ? JSON.parse(text) : {}; } catch { body = text; }
                resolve({ status: res.statusCode, body });
            });
        });
        req.on('error', reject);
        if (payload != null) req.write(payload);
        req.end();
    });
}

function multipart(fields) {
    const boundary = '----TicketStaffFieldsBoundary';
    let body = '';
    for (const [key, value] of Object.entries(fields)) {
        body += `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`;
    }
    body += `--${boundary}--\r\n`;
    return { boundary, body };
}

function ticketBody(extra = {}) {
    return {
        title: 'Printer jammed',
        description: 'The printer on the second floor is jammed.',
        priority: 'medium',
        category_id: 5,
        department_id: IDS.department,
        ...extra,
    };
}

const forgedStaffFields = {
    assigned_to_user_ids: [IDS.agent, IDS.admin, IDS.boss, IDS.purchasing],
    es_tarea_interna: true,
    horas_estimadas: 1.5,
    horas_reales: 2.5,
};

function assertIgnored(res, userId) {
    assert.equal(res.status, 201);
    const data = res.body.data;
    assert.equal(data.status, 'open');
    assert.equal(data.assigned_to_user_id, null);
    assert.equal(Number(data.es_tarea_interna), 0);
    assert.equal(data.horas_estimadas, null);
    assert.equal(data.horas_reales, null);
    assert.deepEqual(data.assignees, []);
    assert.equal(Number(data.user_id), userId);
}

function assertApplied(res, primaryId, extraIds = []) {
    assert.equal(res.status, 201);
    const data = res.body.data;
    assert.equal(data.status, 'in-progress');
    assert.equal(Number(data.assigned_to_user_id), primaryId);
    assert.equal(Number(data.es_tarea_interna), 1);
    assert.equal(Number(data.horas_estimadas), 1.5);
    assert.equal(Number(data.horas_reales), 2.5);
    const ids = data.assignees.map((row) => Number(row.id));
    assert.ok(ids.includes(primaryId));
    for (const id of extraIds) assert.ok(ids.includes(id));
}

describe('staff-only fields on ticket creation', () => {
    before(async () => {
        seed();
        server = http.createServer(app());
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        port = server.address().port;
    });

    after(async () => {
        if (server) await new Promise((resolve) => server.close(resolve));
    });

    beforeEach(() => {
        memory.resetTickets();
    });

    it('registered client cannot assign staff, mark internal work, or set hours', async () => {
        const companies = await request('GET', '/api/public/companies');
        assert.equal(companies.status, 200);
        assert.ok(companies.body.data.some((row) => row.id === IDS.company));
        const departments = await request('GET', '/api/public/departments');
        assert.equal(departments.status, 200);
        assert.ok(departments.body.data.some((row) => row.id === IDS.department));

        const email = `new-client-${Date.now()}@example.com`;
        const registered = await request('POST', '/api/auth/register', {
            json: {
                firstName: 'New',
                lastName: 'Client',
                email,
                password: PLACEHOLDER_PASSWORD,
                company_id: IDS.company,
                department_id: IDS.department,
            },
        });
        assert.equal(registered.status, 201);

        const login = await request('POST', '/api/auth/login', {
            json: { email, password: PLACEHOLDER_PASSWORD },
        });
        assert.equal(login.status, 200);
        assert.equal(login.body.user.role, 'client');
        const token = login.body.token;
        delete login.body.token;
        delete login.body.refreshToken;

        const created = await request('POST', '/api/tickets', {
            token,
            json: ticketBody(forgedStaffFields),
        });
        const createdUser = memory.state.users.find((row) => row.email === email);
        assertIgnored(created, createdUser.id);

        const queue = await request('GET', '/api/tickets?view=unassigned', { token: tokenFor(IDS.agent) });
        assert.equal(queue.status, 200);
        assert.ok(queue.body.data.some((row) => row.id === created.body.data.id));
    });

    it('client JSON body cannot set assignees, internal flag, or hours', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            json: ticketBody(forgedStaffFields),
        });
        assertIgnored(created, IDS.client);
    });

    it('client multipart body cannot set assignees, internal flag, or hours', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            raw: multipart({
                title: 'Printer jammed',
                description: 'The printer on the second floor is jammed.',
                priority: 'medium',
                category_id: String(5),
                department_id: String(IDS.department),
                assigned_to_user_ids: JSON.stringify([IDS.boss, IDS.purchasing]),
                assigned_to_user_id: String(IDS.boss),
                es_tarea_interna: 'true',
                horas_estimadas: '1,5',
                horas_reales: '2.5',
            }),
        });
        assertIgnored(created, IDS.client);
    });

    it('client singular assigned_to_user_id cannot assign a boss', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            json: ticketBody({
                assigned_to_user_id: IDS.boss,
                es_tarea_interna: '1',
                horas_reales: '3',
            }),
        });
        assertIgnored(created, IDS.client);
    });

    it('client comma-separated assignee list cannot assign an agent', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            json: ticketBody({
                assigned_to_user_ids: `${IDS.agent},${IDS.purchasing}`,
                es_tarea_interna: 1,
                horas_estimadas: '4',
            }),
        });
        assertIgnored(created, IDS.client);
    });

    it('boss cannot set staff-only fields when creating a ticket', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.boss),
            json: ticketBody(forgedStaffFields),
        });
        assertIgnored(created, IDS.boss);
    });

    it('purchasing user cannot set staff-only fields when creating a ticket', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.purchasing),
            json: ticketBody(forgedStaffFields),
        });
        assertIgnored(created, IDS.purchasing);
    });

    it('agent without tickets.assign cannot set staff-only fields when creating a ticket', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.agentEditOnly),
            json: ticketBody(forgedStaffFields),
        });
        assertIgnored(created, IDS.agentEditOnly);
    });

    it('agent without tickets.edit cannot set staff-only fields when creating a ticket', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.agentAssignOnly),
            json: ticketBody(forgedStaffFields),
        });
        assertIgnored(created, IDS.agentAssignOnly);
    });

    it('client internal flag without hours does not block staff from resolving', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            json: ticketBody({
                assigned_to_user_ids: [IDS.agent],
                es_tarea_interna: true,
                horas_reales: 0,
            }),
        });
        assert.equal(created.status, 201);
        assert.equal(Number(created.body.data.es_tarea_interna), 0);
        assert.equal(created.body.data.assigned_to_user_id, null);

        const resolved = await request('PUT', `/api/tickets/${created.body.data.id}/status`, {
            token: tokenFor(IDS.agent),
            json: { status: 'resolved' },
        });
        assert.equal(resolved.status, 200);

        const fetched = await request('GET', `/api/tickets/${created.body.data.id}`, {
            token: tokenFor(IDS.adminEditor),
        });
        assert.equal(fetched.status, 200);
        assert.equal(fetched.body.data.status, 'resolved');
    });

    it('client-created ticket with a forged assignee stays in the unassigned queue', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            json: ticketBody({ assigned_to_user_ids: [IDS.agent, IDS.boss] }),
        });
        assert.equal(created.status, 201);
        const queue = await request('GET', '/api/tickets?view=unassigned', { token: tokenFor(IDS.agent) });
        assert.equal(queue.status, 200);
        assert.ok(queue.body.data.some((row) => row.id === created.body.data.id));
        const mine = await request('GET', '/api/tickets', { token: tokenFor(IDS.agent) });
        assert.equal(mine.status, 200);
        assert.equal(mine.body.data.some((row) => row.id === created.body.data.id), false);
    });

    it('agent with assign and edit permissions can set staff-only fields when creating a ticket', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.agentBoth),
            json: ticketBody(forgedStaffFields),
        });
        assertApplied(created, IDS.agent, [IDS.admin, IDS.boss, IDS.purchasing]);
        assert.equal(Number(created.body.data.user_id), IDS.agentBoth);
    });

    it('default agent preset can set staff-only fields when creating a ticket', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.agent),
            json: ticketBody({
                assigned_to_user_ids: [IDS.agent],
                es_tarea_interna: true,
                horas_estimadas: 1.5,
                horas_reales: 2.5,
            }),
        });
        assertApplied(created, IDS.agent);
        const queue = await request('GET', '/api/tickets?view=unassigned', { token: tokenFor(IDS.agent) });
        assert.equal(queue.status, 200);
        assert.equal(queue.body.data.some((row) => row.id === created.body.data.id), false);
        const mine = await request('GET', '/api/tickets', { token: tokenFor(IDS.agent) });
        assert.equal(mine.status, 200);
        assert.ok(mine.body.data.some((row) => row.id === created.body.data.id));
    });

    it('administrator can set staff-only fields when creating a ticket', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.admin),
            json: ticketBody({
                ...forgedStaffFields,
                user_id: IDS.client,
            }),
        });
        assertApplied(created, IDS.agent, [IDS.admin, IDS.boss, IDS.purchasing]);
        assert.equal(Number(created.body.data.user_id), IDS.client);
    });

    it('agent with edit but not assign cannot change staff-only fields on update', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            json: ticketBody(),
        });
        assert.equal(created.status, 201);
        const ticketId = created.body.data.id;

        const updated = await request('PUT', `/api/tickets/${ticketId}`, {
            token: tokenFor(IDS.agentEditOnly),
            json: {
                title: 'Retitled by editor',
                ...forgedStaffFields,
            },
        });
        assert.equal(updated.status, 200);
        assert.equal(updated.body.data.title, 'Retitled by editor');
        assert.equal(updated.body.data.assigned_to_user_id, null);
        assert.equal(Number(updated.body.data.es_tarea_interna), 0);
        assert.equal(updated.body.data.horas_estimadas, null);
        assert.equal(updated.body.data.horas_reales, null);
        assert.deepEqual(updated.body.data.assignees, []);

        const fetched = await request('GET', `/api/tickets/${ticketId}`, { token: tokenFor(IDS.adminEditor) });
        assert.equal(fetched.body.data.title, 'Retitled by editor');
        assert.equal(fetched.body.data.assigned_to_user_id, null);
        assert.equal(Number(fetched.body.data.es_tarea_interna), 0);
        assert.equal(fetched.body.data.horas_reales, null);
    });

    it('agent with assign and edit can change staff-only fields on update', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            json: ticketBody(),
        });
        const ticketId = created.body.data.id;
        const updated = await request('PUT', `/api/tickets/${ticketId}`, {
            token: tokenFor(IDS.agentBoth),
            json: {
                es_tarea_interna: true,
                horas_estimadas: 1.5,
                horas_reales: 2.5,
                assigned_to_user_ids: [IDS.boss, IDS.agent],
            },
        });
        assert.equal(updated.status, 200);
        assert.equal(Number(updated.body.data.assigned_to_user_id), IDS.boss);
        assert.equal(Number(updated.body.data.es_tarea_interna), 1);
        assert.equal(Number(updated.body.data.horas_estimadas), 1.5);
        assert.equal(Number(updated.body.data.horas_reales), 2.5);
        assert.equal(updated.body.data.status, 'open');
    });

    it('administrator with edit permission can change staff-only fields on update', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            json: ticketBody(),
        });
        const ticketId = created.body.data.id;
        const updated = await request('PUT', `/api/tickets/${ticketId}`, {
            token: tokenFor(IDS.adminEditor),
            json: {
                es_tarea_interna: true,
                horas_reales: 2.5,
                horas_estimadas: 1.5,
                assigned_to_user_id: IDS.purchasing,
            },
        });
        assert.equal(updated.status, 200);
        assert.equal(Number(updated.body.data.assigned_to_user_id), IDS.purchasing);
        assert.equal(Number(updated.body.data.es_tarea_interna), 1);
        assert.equal(Number(updated.body.data.horas_reales), 2.5);
    });

    it('client, boss, and purchasing cannot update staff-only fields through PUT', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            json: ticketBody(),
        });
        const ticketId = created.body.data.id;
        for (const id of [IDS.client, IDS.boss, IDS.purchasing]) {
            const updated = await request('PUT', `/api/tickets/${ticketId}`, {
                token: tokenFor(id),
                json: forgedStaffFields,
            });
            assert.equal(updated.status, 403);
        }
        const fetched = await request('GET', `/api/tickets/${ticketId}`, { token: tokenFor(IDS.adminEditor) });
        assert.equal(fetched.status, 200);
        assert.equal(fetched.body.data.status, 'open');
        assert.equal(fetched.body.data.assigned_to_user_id, null);
        assert.equal(Number(fetched.body.data.es_tarea_interna), 0);
        assert.equal(fetched.body.data.horas_reales, null);
    });

    it('client cannot use the staff reassign route', async () => {
        const created = await request('POST', '/api/tickets', {
            token: tokenFor(IDS.client),
            json: ticketBody(),
        });
        const ticketId = created.body.data.id;
        const reassigned = await request('PUT', `/api/tickets/${ticketId}/reassign`, {
            token: tokenFor(IDS.client),
            json: { newAgentId: IDS.agent },
        });
        assert.equal(reassigned.status, 403);
        const fetched = await request('GET', `/api/tickets/${ticketId}`, { token: tokenFor(IDS.adminEditor) });
        assert.equal(fetched.status, 200);
        assert.equal(fetched.body.data.assigned_to_user_id, null);
        assert.equal(fetched.body.data.status, 'open');
    });
});
