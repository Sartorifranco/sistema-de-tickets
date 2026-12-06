/**
 * Shared technician route sheets must not treat tickets.view as authorization.
 *
 * These tests exercise the real Express routes, authorizeAccess, and
 * depositarioController against MySQL. They fail while a ticket-only agent
 * (the built-in limited agent preset) can replace or delete the company-wide
 * sheet, and they pass once that agent is refused and the stored sheet is
 * left untouched.
 *
 * An agent who holds depositarios.view is still allowed to edit the shared
 * board: that is the permission the route screen requires. The limited preset
 * does not grant it.
 *
 * The ticket form may still list depositary id and alias. It must not receive
 * owner or commercial_action.
 *
 * Not covered here, and why:
 * - GET/PUT /api/depositarios/route-plans and /route-day-sheets filter by the
 *   caller's own user id, so they do not replace the sheet every technician follows.
 * - POST /api/depositarios/route and POST /route/finalize already require
 *   depositarios.manage, which the limited preset does not grant.
 * - GET /api/depositarios/reports, GET /api/depositarios/route and
 *   GET /api/depositarios/:id/maintenance use the same tickets.view read
 *   allowance, but they do not return owner or commercial_action and they are
 *   not the shared day sheet.
 *
 * Run (MariaDB on 127.0.0.1:3306, user route_sheet_test, database
 * route_sheet_authz_test, password the obvious placeholder):
 *   node --test test/sharedRouteSheetAuthorization.test.js
 */

const assert = require('node:assert/strict');
const { before, after, beforeEach, describe, it } = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'placeholder-not-a-secret';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '3306';
process.env.DB_USER = 'route_sheet_test';
process.env.DB_PASSWORD = 'placeholder-not-a-secret';
process.env.DB_NAME = 'route_sheet_authz_test';

const pool = require('../src/config/db');
const depositarioRoutes = require('../src/routes/depositarioRoutes');
const { LIMITED_AGENT_PRESET, LIMITED_ADMIN_PRESET, PERMISSION_KEYS } = require('../src/constants/permissions');
const { loadUserAuthExtras } = require('../src/services/userPermissionsService');

const OWNER_SENTINEL = 'DuenoRutaSecreto';
const COMMERCIAL_SENTINEL = 'ALQUILADO';
const TARGET_DATE = '2026-12-20';
const OTHER_DATE = '2026-12-21';
const TEMPLATE_NAME = 'Hoja compartida';
const SITE_NORTH = 10;
const SITE_SOUTH = 11;

const IDS = {
    plannerAdmin: 1,
    ticketAgent: 2,
    routeAgent: 3,
    limitedAdmin: 4,
};

let server;
let baseUrl;
let tokens;
let sharedTemplateId;

function buildApp() {
    const app = express();
    app.use(express.json());
    app.use('/api/depositarios', depositarioRoutes);
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        res.status(statusCode).json({ success: false, message: err.message || 'Error interno del servidor.' });
    });
    return app;
}

function signToken(userId) {
    return jwt.sign({ id: userId }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

async function request(method, path, { token, body } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (token) headers.authorization = `Bearer ${token}`;
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = null;
    if (text) {
        try {
            parsed = JSON.parse(text);
        } catch (err) {
            parsed = { raw: text };
        }
    }
    return { status: response.status, body: parsed };
}

function parseIds(value) {
    if (value == null) return null;
    const raw = typeof value === 'string' ? JSON.parse(value) : value;
    return raw.map(Number);
}

async function readTemplate(id) {
    const [rows] = await pool.execute(
        'SELECT id, user_id, name, depositario_ids FROM technician_route_templates WHERE id = ?',
        [id]
    );
    if (!rows[0]) return null;
    return {
        id: Number(rows[0].id),
        user_id: Number(rows[0].user_id),
        name: rows[0].name,
        depositario_ids: parseIds(rows[0].depositario_ids),
    };
}

async function readAssignment(date) {
    const [rows] = await pool.execute(
        `SELECT id, user_id, template_id, depositario_ids,
                DATE_FORMAT(route_date, '%Y-%m-%d') AS route_date
         FROM technician_route_assignments
         WHERE route_date = ?
         ORDER BY id`,
        [date]
    );
    return rows.map((row) => ({
        id: Number(row.id),
        user_id: Number(row.user_id),
        template_id: row.template_id == null ? null : Number(row.template_id),
        depositario_ids: parseIds(row.depositario_ids),
        route_date: row.route_date,
    }));
}

async function assertSharedSheetsUntouched() {
    const template = await readTemplate(sharedTemplateId);
    assert.deepEqual(template, {
        id: sharedTemplateId,
        user_id: IDS.routeAgent,
        name: TEMPLATE_NAME,
        depositario_ids: [SITE_NORTH],
    });
    const target = await readAssignment(TARGET_DATE);
    assert.equal(target.length, 1);
    assert.equal(target[0].user_id, IDS.routeAgent);
    assert.equal(target[0].template_id, sharedTemplateId);
    assert.deepEqual(target[0].depositario_ids, [SITE_NORTH]);
    const other = await readAssignment(OTHER_DATE);
    assert.equal(other.length, 1);
    assert.equal(other[0].user_id, IDS.routeAgent);
    assert.deepEqual(other[0].depositario_ids, [SITE_SOUTH]);
    const [countRows] = await pool.execute('SELECT COUNT(*) AS c FROM technician_route_templates');
    assert.equal(Number(countRows[0].c), 1);
}

describe('shared route sheet authorization', () => {
    before(async () => {
        await pool.query('DROP TABLE IF EXISTS technician_route_assignments');
        await pool.query('DROP TABLE IF EXISTS technician_route_templates');
        await pool.query('DROP TABLE IF EXISTS mantenimientos');
        await pool.query('DROP TABLE IF EXISTS tickets');
        await pool.query('DROP TABLE IF EXISTS depositarios');
        await pool.query('DROP TABLE IF EXISTS user_permissions');
        await pool.query('DROP TABLE IF EXISTS users');
        await pool.query('DROP TABLE IF EXISTS companies');

        await pool.query(`
            CREATE TABLE companies (
                id INT NOT NULL AUTO_INCREMENT,
                name VARCHAR(255) NOT NULL,
                PRIMARY KEY (id)
            ) ENGINE=InnoDB
        `);
        await pool.query(`
            CREATE TABLE users (
                id INT NOT NULL AUTO_INCREMENT,
                username VARCHAR(100) NOT NULL,
                email VARCHAR(255) NOT NULL,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(32) NOT NULL,
                department_id INT NULL,
                company_id INT NULL,
                first_name VARCHAR(100) NULL,
                last_name VARCHAR(100) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
                PRIMARY KEY (id)
            ) ENGINE=InnoDB
        `);
        await pool.query(`
            CREATE TABLE user_permissions (
                user_id INT NOT NULL,
                permission_key VARCHAR(64) NOT NULL,
                PRIMARY KEY (user_id, permission_key),
                CONSTRAINT fk_user_permissions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB
        `);
        await pool.query(`
            CREATE TABLE depositarios (
                id INT NOT NULL AUTO_INCREMENT,
                alias VARCHAR(255) NOT NULL,
                company_id INT NOT NULL,
                serial_number VARCHAR(100) NULL,
                owner VARCHAR(100) NULL,
                commercial_action VARCHAR(20) NULL,
                installed_on DATE NULL,
                install_date_source VARCHAR(32) NULL,
                location_description VARCHAR(255) NULL,
                address VARCHAR(255) NULL,
                km_from_base DECIMAL(10,2) NULL,
                duration_trip INT NULL,
                lat DECIMAL(10,6) NULL,
                lng DECIMAL(10,6) NULL,
                maintenance_freq INT NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                PRIMARY KEY (id)
            ) ENGINE=InnoDB
        `);
        await pool.query(`
            CREATE TABLE mantenimientos (
                id INT NOT NULL AUTO_INCREMENT,
                depositario_id INT NOT NULL,
                maintenance_date DATETIME NULL,
                PRIMARY KEY (id)
            ) ENGINE=InnoDB
        `);
        await pool.query(`
            CREATE TABLE tickets (
                id INT NOT NULL AUTO_INCREMENT,
                user_id INT NULL,
                depositario_id INT NULL,
                title VARCHAR(255) NULL,
                description TEXT NULL,
                status VARCHAR(32) NULL,
                created_at DATETIME NULL,
                PRIMARY KEY (id)
            ) ENGINE=InnoDB
        `);
        await pool.query(`
            CREATE TABLE technician_route_templates (
                id INT NOT NULL AUTO_INCREMENT,
                user_id INT NOT NULL,
                name VARCHAR(80) NOT NULL,
                sort_order INT NOT NULL DEFAULT 0,
                depositario_ids JSON NOT NULL,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                CONSTRAINT fk_tech_route_template_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            ) ENGINE=InnoDB
        `);
        await pool.query(`
            CREATE TABLE technician_route_assignments (
                id INT NOT NULL AUTO_INCREMENT,
                user_id INT NOT NULL,
                route_date DATE NOT NULL,
                template_id INT NULL,
                depositario_ids JSON NULL,
                updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uniq_tech_route_date (route_date),
                CONSTRAINT fk_tech_route_assignment_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                CONSTRAINT fk_tech_route_assignment_template FOREIGN KEY (template_id) REFERENCES technician_route_templates(id) ON DELETE SET NULL
            ) ENGINE=InnoDB
        `);

        await pool.execute('INSERT INTO companies (id, name) VALUES (?, ?)', [1, 'Cliente Norte']);
        const people = [
            [IDS.plannerAdmin, 'planner', 'planner@example.test', 'admin', 'Plan', 'Ner'],
            [IDS.ticketAgent, 'ticketagent', 'ticket.agent@example.test', 'agent', 'Ticket', 'Only'],
            [IDS.routeAgent, 'routeagent', 'route.agent@example.test', 'agent', 'Ruta', 'Agente'],
            [IDS.limitedAdmin, 'limitedadmin', 'limited.admin@example.test', 'admin', 'Admin', 'Limitado'],
        ];
        for (const person of people) {
            await pool.execute(
                `INSERT INTO users
                    (id, username, email, password, role, company_id, first_name, last_name, is_active, is_super_admin)
                 VALUES (?, ?, ?, 'placeholder-not-a-secret', ?, 1, ?, ?, 1, 0)`,
                person
            );
        }
        for (const key of LIMITED_AGENT_PRESET) {
            await pool.execute(
                'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
                [IDS.ticketAgent, key]
            );
        }
        await pool.execute(
            'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
            [IDS.routeAgent, PERMISSION_KEYS.DEPOSITARIOS_VIEW]
        );
        for (const key of [PERMISSION_KEYS.DEPOSITARIOS_VIEW, PERMISSION_KEYS.DEPOSITARIOS_MANAGE]) {
            await pool.execute(
                'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
                [IDS.plannerAdmin, key]
            );
        }
        for (const key of LIMITED_ADMIN_PRESET) {
            await pool.execute(
                'INSERT INTO user_permissions (user_id, permission_key) VALUES (?, ?)',
                [IDS.limitedAdmin, key]
            );
        }
        await pool.execute(
            `INSERT INTO depositarios
                (id, alias, company_id, serial_number, owner, commercial_action, address, is_active)
             VALUES (?, 'Sitio Norte', 1, 'SN-10', ?, ?, 'Calle Norte 10', 1),
                    (?, 'Sitio Sur', 1, 'SN-11', 'Otro Dueno', 'VENDIDO', 'Calle Sur 11', 1)`,
            [SITE_NORTH, OWNER_SENTINEL, COMMERCIAL_SENTINEL, SITE_SOUTH]
        );

        const ticketExtras = await loadUserAuthExtras(IDS.ticketAgent);
        assert.deepEqual([...ticketExtras.permissions].sort(), [...LIMITED_AGENT_PRESET].sort());
        assert.equal(ticketExtras.permissions.includes(PERMISSION_KEYS.DEPOSITARIOS_VIEW), false);
        assert.equal(ticketExtras.permissions.includes(PERMISSION_KEYS.DEPOSITARIOS_MANAGE), false);

        const app = buildApp();
        server = app.listen(0, '127.0.0.1');
        await new Promise((resolve) => server.once('listening', resolve));
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
        tokens = {
            ticketAgent: signToken(IDS.ticketAgent),
            routeAgent: signToken(IDS.routeAgent),
            plannerAdmin: signToken(IDS.plannerAdmin),
            limitedAdmin: signToken(IDS.limitedAdmin),
        };
    });

    after(async () => {
        if (server) {
            await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
        }
        await pool.end();
    });

    beforeEach(async () => {
        await pool.execute('DELETE FROM technician_route_assignments');
        await pool.execute('DELETE FROM technician_route_templates');
        const [created] = await pool.execute(
            `INSERT INTO technician_route_templates (user_id, name, sort_order, depositario_ids)
             VALUES (?, ?, 1, ?)`,
            [IDS.routeAgent, TEMPLATE_NAME, JSON.stringify([SITE_NORTH])]
        );
        sharedTemplateId = Number(created.insertId);
        await pool.execute(
            `INSERT INTO technician_route_assignments (user_id, route_date, template_id, depositario_ids)
             VALUES (?, ?, ?, ?)`,
            [IDS.routeAgent, TARGET_DATE, sharedTemplateId, JSON.stringify([SITE_NORTH])]
        );
        await pool.execute(
            `INSERT INTO technician_route_assignments (user_id, route_date, template_id, depositario_ids)
             VALUES (?, ?, ?, ?)`,
            [IDS.routeAgent, OTHER_DATE, sharedTemplateId, JSON.stringify([SITE_SOUTH])]
        );
    });

    it('refuses a ticket-only agent who replaces the company-wide assignment', async () => {
        const response = await request('PUT', '/api/depositarios/route-assignments', {
            token: tokens.ticketAgent,
            body: {
                route_date: TARGET_DATE,
                template_id: sharedTemplateId,
                depositario_ids: [SITE_SOUTH],
            },
        });
        await assertSharedSheetsUntouched();
        assert.equal(response.status, 403);
    });

    it('refuses a ticket-only agent who clears every assignment for that date', async () => {
        const response = await request('PUT', '/api/depositarios/route-assignments', {
            token: tokens.ticketAgent,
            body: {
                route_date: TARGET_DATE,
                template_id: null,
                depositario_ids: [],
            },
        });
        await assertSharedSheetsUntouched();
        assert.equal(response.status, 403);
    });

    it('refuses a ticket-only agent who deletes a template created by someone else', async () => {
        const response = await request('DELETE', `/api/depositarios/route-templates/${sharedTemplateId}`, {
            token: tokens.ticketAgent,
            body: { id: sharedTemplateId },
        });
        await assertSharedSheetsUntouched();
        assert.equal(response.status, 403);
    });

    it('refuses a ticket-only agent who rewrites a template created by someone else', async () => {
        const response = await request('PUT', `/api/depositarios/route-templates/${sharedTemplateId}`, {
            token: tokens.ticketAgent,
            body: {
                id: SITE_SOUTH,
                name: 'Hoja reemplazada',
                depositario_ids: [SITE_SOUTH],
            },
        });
        await assertSharedSheetsUntouched();
        assert.equal(response.status, 403);
    });

    it('refuses a ticket-only agent who creates a shared template', async () => {
        const response = await request('POST', '/api/depositarios/route-templates', {
            token: tokens.ticketAgent,
            body: { name: 'Hoja del atacante', depositario_ids: [SITE_SOUTH] },
        });
        await assertSharedSheetsUntouched();
        assert.equal(response.status, 403);
        const [rows] = await pool.execute(
            'SELECT id FROM technician_route_templates WHERE name = ?',
            ['Hoja del atacante']
        );
        assert.equal(rows.length, 0);
    });

    it('does not list shared templates or day assignments to a ticket-only agent', async () => {
        const templates = await request('GET', '/api/depositarios/route-templates', {
            token: tokens.ticketAgent,
        });
        const assignments = await request('GET', '/api/depositarios/route-assignments', {
            token: tokens.ticketAgent,
        });
        assert.equal(templates.status, 403);
        assert.equal(assignments.status, 403);
        assert.equal(JSON.stringify(templates.body).includes(TEMPLATE_NAME), false);
        assert.equal(JSON.stringify(assignments.body).includes(TARGET_DATE), false);
    });

    it('keeps owner and commercial terms off the depositary list a ticket-only agent can read', async () => {
        const response = await request('GET', '/api/depositarios', { token: tokens.ticketAgent });
        assert.equal(response.status, 200);
        const listed = response.body && response.body.data;
        assert.ok(Array.isArray(listed));
        const north = listed.find((row) => Number(row.id) === SITE_NORTH);
        assert.ok(north);
        assert.equal(north.alias, 'Sitio Norte');
        for (const row of listed) {
            assert.ok(row.owner == null || row.owner === '');
            assert.ok(row.commercial_action == null || row.commercial_action === '');
        }
        const serialized = JSON.stringify(response.body);
        assert.equal(serialized.includes(OWNER_SENTINEL), false);
        assert.equal(serialized.includes(COMMERCIAL_SENTINEL), false);
        assert.equal(serialized.includes('VENDIDO'), false);
    });

    it('does not return owner or commercial terms from depositary analysis to a ticket-only agent', async () => {
        const response = await request('GET', `/api/depositarios/${SITE_NORTH}/analysis`, {
            token: tokens.ticketAgent,
        });
        assert.ok(response.status === 200 || response.status === 403);
        assert.equal(JSON.stringify(response.body).includes(OWNER_SENTINEL), false);
        assert.equal(JSON.stringify(response.body).includes(COMMERCIAL_SENTINEL), false);
    });

    it('still lets an agent with depositarios.view replace only the requested date', async () => {
        const response = await request('PUT', '/api/depositarios/route-assignments', {
            token: tokens.routeAgent,
            body: {
                route_date: TARGET_DATE,
                template_id: sharedTemplateId,
                depositario_ids: [SITE_NORTH, SITE_SOUTH],
            },
        });
        assert.equal(response.status, 200);
        const target = await readAssignment(TARGET_DATE);
        assert.deepEqual(target[0].depositario_ids, [SITE_NORTH, SITE_SOUTH]);
        const other = await readAssignment(OTHER_DATE);
        assert.equal(other.length, 1);
        assert.deepEqual(other[0].depositario_ids, [SITE_SOUTH]);
        assert.equal(other[0].user_id, IDS.routeAgent);
    });

    it('still lets an agent with depositarios.view update the shared template', async () => {
        const response = await request('PUT', `/api/depositarios/route-templates/${sharedTemplateId}`, {
            token: tokens.routeAgent,
            body: { name: 'Hoja ajustada', depositario_ids: [SITE_NORTH, SITE_SOUTH] },
        });
        assert.equal(response.status, 200);
        const template = await readTemplate(sharedTemplateId);
        assert.equal(template.name, 'Hoja ajustada');
        assert.deepEqual(template.depositario_ids, [SITE_NORTH, SITE_SOUTH]);
        assert.equal(template.user_id, IDS.routeAgent);
    });

    it('refuses a limited admin, who is already outside the agent ticket allowance', async () => {
        const response = await request('PUT', '/api/depositarios/route-assignments', {
            token: tokens.limitedAdmin,
            body: {
                route_date: TARGET_DATE,
                template_id: null,
                depositario_ids: [SITE_SOUTH],
            },
        });
        await assertSharedSheetsUntouched();
        assert.equal(response.status, 403);
    });

    it('rejects a missing token before any route change', async () => {
        const response = await request('PUT', '/api/depositarios/route-assignments', {
            body: { route_date: TARGET_DATE, depositario_ids: [SITE_SOUTH] },
        });
        await assertSharedSheetsUntouched();
        assert.equal(response.status, 401);
    });
});
