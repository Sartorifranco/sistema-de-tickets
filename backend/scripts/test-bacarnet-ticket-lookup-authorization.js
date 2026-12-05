/**
 * Autorización del lookup Bacarnet y de las operaciones que comparten el hueco.
 *
 * Estas pruebas fallan mientras GET /api/integrations/bacarnet/tickets/:id
 * devuelva un ticket sin el email del titular, o devuelva el cuerpo o el email
 * de un ticket que no creó Bacarnet. También fallan si, con el email del
 * titular, un ticket ajeno a la integración acepta comentario, listado de
 * comentarios, adjunto, reapertura o cierre, o si esa acción toca un ticket
 * distinto del que la URL autorizó.
 *
 * El arreglo tiene que usar el mismo criterio que el resto de la integración:
 * requesterEmail obligatorio (400 si falta o no es un email), el ticket
 * pertenece a ese usuario (403 si no), y isBacarnetOriginTicket (403 si no es
 * de Bacarnet, incluido el lote viejo con título "Bacarnet - " en un área
 * Bacar). Si el chequeo falla, la respuesta no lleva título, descripción ni
 * email, y no queda comentario, adjunto, archivo ni cambio de estado.
 *
 * En GET el email viaja en la query requesterEmail, igual que
 * GET /tickets/:id/comentarios. En POST y PUT viaja en el cuerpo, igual que
 * los comentarios y el cambio de estado.
 *
 * No cubre PUT /asignar, POST /horas ni PUT /cerrar-completo: esas rutas ya
 * rechazan un ticket que no es de Bacarnet antes de escribir. Sí cubre
 * PUT /estado con accion resolver, que ya hace ese rechazo, para que siga así.
 *
 * Uso, desde backend/, contra una base vacía o de prueba (el script crea las
 * tablas que faltan). No usa una clave real: fija un placeholder solo en este
 * proceso.
 *
 *   DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=... DB_NAME=... \
 *     node scripts/test-bacarnet-ticket-lookup-authorization.js
 */
const fs = require('fs');
const path = require('path');
const express = require('express');

const backendRoot = path.join(__dirname, '..');
process.chdir(backendRoot);

const API_KEY_PLACEHOLDER = 'placeholder-bacarnet-api-key';
process.env.BACARNET_INTEGRATION_API_KEY = API_KEY_PLACEHOLDER;
process.env.BACARNET_WEBHOOK_URL = '';
process.env.DB_HOST = process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.DB_PORT || '3306';
if (!process.env.DB_USER) process.env.DB_USER = 'root';
if (!process.env.DB_NAME) {
    console.error('Falta DB_NAME. Apuntá el script a una base de prueba.');
    process.exit(1);
}

const pool = require('../src/config/db');
const {
    BACARNET_INTEGRATION_SOURCE,
    BACARNET_LEGACY_TITLE_PREFIX,
    BACAR_TICKET_DEPARTMENT_IDS,
} = require('../src/constants/bacarnetIntegration');

const RUN = `${Date.now()}`;
const CALLER_EMAIL = `authz-${RUN}-caller@example.test`;
const VICTIM_EMAIL = `authz-${RUN}-victim@example.test`;
const LEGACY_EMAIL = `authz-${RUN}-legacy@example.test`;
const AGENT_EMAIL = `authz-${RUN}-agent@example.test`;

const CALLER_BODY = `CALLER-BODY-${RUN}`;
const CALLER_TITLE = `CALLER-TITLE-${RUN}`;
const VICTIM_BODY = `VICTIM-BODY-${RUN}`;
const VICTIM_TITLE = `VICTIM-TITLE-${RUN}`;
const VICTIM_COMMENT = `VICTIM-COMMENT-${RUN}`;
const OTHER_BACARNET_BODY = `OTHER-BACARNET-BODY-${RUN}`;
const OTHER_BACARNET_TITLE = `OTHER-BACARNET-TITLE-${RUN}`;
const BACAR_DEPT_BODY = `BACAR-DEPT-WEB-BODY-${RUN}`;
const BACAR_DEPT_TITLE = `BACAR-DEPT-WEB-TITLE-${RUN}`;
const LEGACY_BODY = `LEGACY-BODY-${RUN}`;
const LEGACY_TITLE = `${BACARNET_LEGACY_TITLE_PREFIX}caso ${RUN}`;
const INJECTED_COMMENT = `INJECTED-COMMENT-${RUN}`;
const OWN_COMMENT = `OWN-COMMENT-${RUN}`;

const PNG_1X1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
);

const BACAR_DEPT_ID = BACAR_TICKET_DEPARTMENT_IDS.SOPORTE_IT;
const FOREIGN_DEPT_ID = 990016;
const CATEGORY_ID = 25;

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function uploadDir() {
    return path.join(process.cwd(), 'uploads');
}

function listUploads() {
    const dir = uploadDir();
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).sort();
}

function unlinkQuiet(filePath) {
    if (!filePath) return;
    const abs = path.isAbsolute(filePath) ? filePath : path.resolve(process.cwd(), filePath);
    try {
        if (fs.existsSync(abs)) fs.unlinkSync(abs);
    } catch {
        // el cleanup no tapa el error de la prueba
    }
}

async function readRaw(res) {
    return res.text();
}

function leaksIn(raw, markers) {
    return markers.filter((marker) => marker && raw.includes(marker));
}

async function ticketState(ticketId) {
    const [[row]] = await pool.execute(
        'SELECT status, closed_at FROM tickets WHERE id = ?',
        [ticketId]
    );
    const [comments] = await pool.execute(
        'SELECT comment_text FROM comments WHERE ticket_id = ? ORDER BY id ASC',
        [ticketId]
    );
    const [attachments] = await pool.execute(
        'SELECT file_path, file_name FROM ticket_attachments WHERE ticket_id = ? ORDER BY id ASC',
        [ticketId]
    );
    return {
        status: row ? row.status : null,
        closedAt: row && row.closed_at ? new Date(row.closed_at).toISOString() : null,
        comments: comments.map((item) => item.comment_text),
        attachments: attachments.map((item) => item.file_name),
    };
}

function statesEqual(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
}

async function ensureSchema() {
    await pool.execute(
        `CREATE TABLE IF NOT EXISTS users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(255),
            email VARCHAR(255),
            password VARCHAR(255) NULL,
            role VARCHAR(50),
            department_id INT NULL,
            company_id INT NULL,
            first_name VARCHAR(255) NULL,
            last_name VARCHAR(255) NULL,
            is_active TINYINT NULL
        )`
    );
    await pool.execute(
        `CREATE TABLE IF NOT EXISTS departments (
            id INT PRIMARY KEY,
            name VARCHAR(255),
            company_id INT NULL
        )`
    );
    await pool.execute(
        `CREATE TABLE IF NOT EXISTS ticket_categories (
            id INT PRIMARY KEY,
            name VARCHAR(255),
            company_id INT NULL
        )`
    );
    await pool.execute(
        `CREATE TABLE IF NOT EXISTS tickets (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NULL,
            title VARCHAR(500),
            description TEXT,
            priority VARCHAR(50),
            category_id INT NULL,
            department_id INT NULL,
            status VARCHAR(50),
            integration_source VARCHAR(32) NULL,
            assigned_to_user_id INT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            resolved_at DATETIME NULL,
            closed_at DATETIME NULL,
            closure_reason VARCHAR(255) NULL,
            horas_reales DECIMAL(10,2) NULL,
            es_tarea_interna TINYINT NULL
        )`
    );
    const [sourceCol] = await pool.execute(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tickets' AND COLUMN_NAME = 'integration_source'`
    );
    if (sourceCol.length === 0) {
        await pool.execute(
            'ALTER TABLE tickets ADD COLUMN integration_source VARCHAR(32) NULL DEFAULT NULL'
        );
    }
    await pool.execute(
        `CREATE TABLE IF NOT EXISTS comments (
            id INT AUTO_INCREMENT PRIMARY KEY,
            ticket_id INT,
            user_id INT NULL,
            comment_text TEXT,
            is_internal TINYINT DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`
    );
    await pool.execute(
        `CREATE TABLE IF NOT EXISTS ticket_attachments (
            id INT AUTO_INCREMENT PRIMARY KEY,
            ticket_id INT,
            file_path VARCHAR(500),
            file_name VARCHAR(255),
            file_type VARCHAR(255)
        )`
    );

    await pool.execute(
        `INSERT INTO departments (id, name, company_id) VALUES (?, 'SOPORTE - IT', 1)
         ON DUPLICATE KEY UPDATE name = name`,
        [BACAR_DEPT_ID]
    );
    await pool.execute(
        `INSERT INTO departments (id, name, company_id) VALUES (?, 'Otra area', 2)
         ON DUPLICATE KEY UPDATE name = name`,
        [FOREIGN_DEPT_ID]
    );
    await pool.execute(
        `INSERT INTO ticket_categories (id, name, company_id) VALUES (?, 'General', 1)
         ON DUPLICATE KEY UPDATE name = name`,
        [CATEGORY_ID]
    );
}

async function insertUser({ email, firstName, lastName, role, companyId, departmentId }) {
    const [result] = await pool.execute(
        `INSERT INTO users (username, email, password, role, department_id, company_id, first_name, last_name, is_active)
         VALUES (?, ?, 'placeholder-password-hash', ?, ?, ?, ?, ?, 1)`,
        [
            `authz${RUN}${Math.floor(Math.random() * 100000)}`,
            email,
            role,
            departmentId,
            companyId,
            firstName,
            lastName,
        ]
    );
    return result.insertId;
}

async function insertTicket({ userId, title, description, departmentId, status, integrationSource }) {
    const [result] = await pool.execute(
        `INSERT INTO tickets (
            user_id, title, description, priority, category_id, department_id, status, integration_source
         ) VALUES (?, ?, ?, 'medium', ?, ?, ?, ?)`,
        [userId, title, description, CATEGORY_ID, departmentId, status, integrationSource]
    );
    return result.insertId;
}

function startApi() {
    const app = express();
    app.use(express.json());
    app.use('/api/integrations/bacarnet', require('../src/routes/bacarnetIntegrationRoutes'));
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        const message = err.message || 'Error interno del servidor.';
        if (req.path.startsWith('/api')) {
            return res.status(statusCode).json({ success: false, message });
        }
        return res.status(statusCode).send(message);
    });
    return new Promise((resolve) => {
        const server = app.listen(0, '127.0.0.1', () => resolve(server));
    });
}

async function api(base, urlPath, { method = 'GET', key = API_KEY_PLACEHOLDER, json, form, omitKey = false } = {}) {
    const headers = {};
    if (!omitKey && key !== undefined) headers['X-Api-Key'] = key;
    let body;
    if (form) {
        body = form;
    } else if (json !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(json);
    }
    const res = await fetch(`${base}${urlPath}`, { method, headers, body });
    const raw = await readRaw(res);
    return { res, raw };
}

function ticketUrl(id) {
    return `/api/integrations/bacarnet/tickets/${id}`;
}

async function main() {
    const createdTicketIds = [];
    const createdUserIds = [];
    const uploadsAtStart = listUploads();
    const uploadsExisted = fs.existsSync(uploadDir());
    let server;

    const failures = [];
    async function test(name, fn) {
        try {
            await fn();
            console.log(`PASS ${name}`);
        } catch (err) {
            failures.push(name);
            console.error(`FAIL ${name}: ${err.message}`);
        }
    }

    await ensureSchema();

    const callerId = await insertUser({
        email: CALLER_EMAIL,
        firstName: 'Caller',
        lastName: 'Authz',
        role: 'client',
        companyId: 1,
        departmentId: BACAR_DEPT_ID,
    });
    const victimId = await insertUser({
        email: VICTIM_EMAIL,
        firstName: 'Victim',
        lastName: 'Authz',
        role: 'client',
        companyId: 2,
        departmentId: FOREIGN_DEPT_ID,
    });
    const legacyId = await insertUser({
        email: LEGACY_EMAIL,
        firstName: 'Legacy',
        lastName: 'Authz',
        role: 'client',
        companyId: 1,
        departmentId: BACAR_DEPT_ID,
    });
    const agentId = await insertUser({
        email: AGENT_EMAIL,
        firstName: 'Agent',
        lastName: 'Authz',
        role: 'agent',
        companyId: 1,
        departmentId: BACAR_DEPT_ID,
    });
    createdUserIds.push(callerId, victimId, legacyId, agentId);

    const callerTicket = await insertTicket({
        userId: callerId,
        title: CALLER_TITLE,
        description: CALLER_BODY,
        departmentId: BACAR_DEPT_ID,
        status: 'open',
        integrationSource: BACARNET_INTEGRATION_SOURCE,
    });
    const callerWeb = await insertTicket({
        userId: callerId,
        title: `CALLER-WEB-TITLE-${RUN}`,
        description: `CALLER-WEB-BODY-${RUN}`,
        departmentId: FOREIGN_DEPT_ID,
        status: 'resolved',
        integrationSource: null,
    });
    const callerResolved = await insertTicket({
        userId: callerId,
        title: `CALLER-RESOLVED-TITLE-${RUN}`,
        description: `CALLER-RESOLVED-BODY-${RUN}`,
        departmentId: BACAR_DEPT_ID,
        status: 'resolved',
        integrationSource: BACARNET_INTEGRATION_SOURCE,
    });
    const callerToClose = await insertTicket({
        userId: callerId,
        title: `CALLER-CLOSE-TITLE-${RUN}`,
        description: `CALLER-CLOSE-BODY-${RUN}`,
        departmentId: BACAR_DEPT_ID,
        status: 'resolved',
        integrationSource: BACARNET_INTEGRATION_SOURCE,
    });
    const victimWeb = await insertTicket({
        userId: victimId,
        title: VICTIM_TITLE,
        description: VICTIM_BODY,
        departmentId: FOREIGN_DEPT_ID,
        status: 'resolved',
        integrationSource: null,
    });
    const victimWebClose = await insertTicket({
        userId: victimId,
        title: `VICTIM-CLOSE-TITLE-${RUN}`,
        description: `VICTIM-CLOSE-BODY-${RUN}`,
        departmentId: FOREIGN_DEPT_ID,
        status: 'resolved',
        integrationSource: null,
    });
    const victimBacarnet = await insertTicket({
        userId: victimId,
        title: OTHER_BACARNET_TITLE,
        description: OTHER_BACARNET_BODY,
        departmentId: BACAR_DEPT_ID,
        status: 'open',
        integrationSource: BACARNET_INTEGRATION_SOURCE,
    });
    const victimBacarDeptWeb = await insertTicket({
        userId: victimId,
        title: BACAR_DEPT_TITLE,
        description: BACAR_DEPT_BODY,
        departmentId: BACAR_DEPT_ID,
        status: 'open',
        integrationSource: null,
    });
    const legacyTicket = await insertTicket({
        userId: legacyId,
        title: LEGACY_TITLE,
        description: LEGACY_BODY,
        departmentId: BACAR_DEPT_ID,
        status: 'open',
        integrationSource: null,
    });
    createdTicketIds.push(
        callerTicket,
        callerWeb,
        callerResolved,
        callerToClose,
        victimWeb,
        victimWebClose,
        victimBacarnet,
        victimBacarDeptWeb,
        legacyTicket
    );

    await pool.execute(
        'INSERT INTO comments (ticket_id, user_id, comment_text, is_internal) VALUES (?, ?, ?, 0)',
        [victimWeb, victimId, VICTIM_COMMENT]
    );
    await pool.execute(
        'INSERT INTO comments (ticket_id, user_id, comment_text, is_internal) VALUES (?, ?, ?, 0)',
        [callerTicket, callerId, OWN_COMMENT]
    );

    const secretMarkers = [
        VICTIM_BODY,
        VICTIM_TITLE,
        VICTIM_COMMENT,
        VICTIM_EMAIL,
        OTHER_BACARNET_BODY,
        OTHER_BACARNET_TITLE,
        BACAR_DEPT_BODY,
        BACAR_DEPT_TITLE,
        LEGACY_BODY,
        LEGACY_TITLE,
        CALLER_BODY,
        CALLER_TITLE,
        `CALLER-WEB-BODY-${RUN}`,
        `CALLER-WEB-TITLE-${RUN}`,
        `VICTIM-CLOSE-BODY-${RUN}`,
        `VICTIM-CLOSE-TITLE-${RUN}`,
    ];

    server = await startApi();
    const base = `http://127.0.0.1:${server.address().port}`;

    async function assertBlocked(name, { urlPath, method, json, form, key, omitKey, expected, leaks, ticketIds }) {
        const filesBefore = listUploads();
        const before = {};
        for (const id of ticketIds || []) before[id] = await ticketState(id);
        const { res, raw } = await api(base, urlPath, { method, json, form, key, omitKey });
        const problems = [];
        if (!expected.includes(res.status)) {
            problems.push(`status ${res.status}, se esperaba ${expected.join(' o ')}`);
        }
        const leaked = leaksIn(raw, leaks);
        if (leaked.length > 0) problems.push(`la respuesta incluye ${leaked.join(', ')}`);
        for (const id of ticketIds || []) {
            const after = await ticketState(id);
            if (!statesEqual(before[id], after)) {
                problems.push(
                    `el ticket ${id} cambió de ${JSON.stringify(before[id])} a ${JSON.stringify(after)}`
                );
            }
        }
        const filesAfter = listUploads();
        const newFiles = filesAfter.filter((name) => !filesBefore.includes(name));
        if (newFiles.length > 0) problems.push(`quedaron archivos ${newFiles.join(', ')}`);
        if (problems.length > 0) {
            throw new Error(problems.join('; '));
        }
        return { res, raw };
    }

    try {
        await test('lookup_sin_clave', () =>
            assertBlocked('lookup_sin_clave', {
                urlPath: ticketUrl(victimWeb),
                omitKey: true,
                expected: [401],
                leaks: [VICTIM_BODY, VICTIM_TITLE, VICTIM_EMAIL, VICTIM_COMMENT],
                ticketIds: [victimWeb],
            })
        );

        await test('lookup_clave_incorrecta', () =>
            assertBlocked('lookup_clave_incorrecta', {
                urlPath: ticketUrl(victimWeb),
                key: 'placeholder-wrong-api-key',
                expected: [401],
                leaks: [VICTIM_BODY, VICTIM_TITLE, VICTIM_EMAIL],
                ticketIds: [victimWeb],
            })
        );

        await test('lookup_integracion_sin_configurar', async () => {
            process.env.BACARNET_INTEGRATION_API_KEY = '   ';
            try {
                await assertBlocked('lookup_integracion_sin_configurar', {
                    urlPath: ticketUrl(victimWeb),
                    expected: [503],
                    leaks: [VICTIM_BODY, VICTIM_TITLE, VICTIM_EMAIL],
                    ticketIds: [victimWeb],
                });
            } finally {
                process.env.BACARNET_INTEGRATION_API_KEY = API_KEY_PLACEHOLDER;
            }
        });

        await test('lookup_id_invalido', () =>
            assertBlocked('lookup_id_invalido', {
                urlPath: ticketUrl('abc'),
                expected: [400],
                leaks: secretMarkers,
                ticketIds: createdTicketIds,
            })
        );

        await test('lookup_ticket_inexistente', () =>
            assertBlocked('lookup_ticket_inexistente', {
                urlPath: `${ticketUrl(999999991)}?requesterEmail=${encodeURIComponent(CALLER_EMAIL)}`,
                expected: [404],
                leaks: secretMarkers,
                ticketIds: createdTicketIds,
            })
        );

        await test('enumeracion_por_id_sin_email', async () => {
            for (const id of [victimWeb, victimBacarnet, victimBacarDeptWeb, legacyTicket, callerTicket]) {
                await assertBlocked('enumeracion_por_id_sin_email', {
                    urlPath: ticketUrl(id),
                    expected: [400],
                    leaks: secretMarkers,
                    ticketIds: [id],
                });
            }
        });

        await test('lookup_ticket_web_sin_email', () =>
            assertBlocked('lookup_ticket_web_sin_email', {
                urlPath: ticketUrl(victimWeb),
                expected: [400],
                leaks: [VICTIM_BODY, VICTIM_TITLE, VICTIM_EMAIL, VICTIM_COMMENT],
                ticketIds: [victimWeb],
            })
        );

        await test('lookup_ticket_web_con_email_del_titular', () =>
            assertBlocked('lookup_ticket_web_con_email_del_titular', {
                urlPath: `${ticketUrl(victimWeb)}?requesterEmail=${encodeURIComponent(VICTIM_EMAIL)}`,
                expected: [403],
                leaks: [VICTIM_BODY, VICTIM_TITLE, VICTIM_COMMENT],
                ticketIds: [victimWeb, victimBacarnet],
            })
        );

        await test('lookup_web_en_area_bacar_con_email_del_titular', () =>
            assertBlocked('lookup_web_en_area_bacar_con_email_del_titular', {
                urlPath: `${ticketUrl(victimBacarDeptWeb)}?requesterEmail=${encodeURIComponent(VICTIM_EMAIL)}`,
                expected: [403],
                leaks: [BACAR_DEPT_BODY, BACAR_DEPT_TITLE, VICTIM_EMAIL],
                ticketIds: [victimBacarDeptWeb],
            })
        );

        await test('lookup_otro_bacarnet_sin_email', () =>
            assertBlocked('lookup_otro_bacarnet_sin_email', {
                urlPath: ticketUrl(victimBacarnet),
                expected: [400],
                leaks: [OTHER_BACARNET_BODY, OTHER_BACARNET_TITLE, VICTIM_EMAIL],
                ticketIds: [victimBacarnet],
            })
        );

        await test('lookup_id_ajeno_con_email_de_otro_titular', () =>
            assertBlocked('lookup_id_ajeno_con_email_de_otro_titular', {
                urlPath: `${ticketUrl(victimWeb)}?requesterEmail=${encodeURIComponent(CALLER_EMAIL)}`,
                expected: [403],
                leaks: [VICTIM_BODY, VICTIM_TITLE, VICTIM_COMMENT, CALLER_BODY, CALLER_TITLE],
                ticketIds: [victimWeb, callerTicket],
            })
        );

        await test('lookup_propio_sin_email', () =>
            assertBlocked('lookup_propio_sin_email', {
                urlPath: ticketUrl(callerTicket),
                expected: [400],
                leaks: [CALLER_BODY, CALLER_TITLE, CALLER_EMAIL],
                ticketIds: [callerTicket],
            })
        );

        await test('lookup_propio_con_email_invalido', () =>
            assertBlocked('lookup_propio_con_email_invalido', {
                urlPath: `${ticketUrl(callerTicket)}?requesterEmail=${encodeURIComponent('no-es-email')}`,
                expected: [400],
                leaks: [CALLER_BODY, CALLER_TITLE, CALLER_EMAIL],
                ticketIds: [callerTicket],
            })
        );

        await test('lookup_legado_sin_email', () =>
            assertBlocked('lookup_legado_sin_email', {
                urlPath: ticketUrl(legacyTicket),
                expected: [400],
                leaks: [LEGACY_BODY, LEGACY_TITLE, LEGACY_EMAIL],
                ticketIds: [legacyTicket],
            })
        );

        await test('lookup_propio_con_email_del_titular', async () => {
            const { res, raw } = await api(
                base,
                `${ticketUrl(callerTicket)}?requesterEmail=${encodeURIComponent(CALLER_EMAIL)}`
            );
            assert(res.status === 200, `status ${res.status}: ${raw}`);
            const json = JSON.parse(raw);
            assert(json.data && json.data.stTicketId === callerTicket, 'devolvió otro id');
            assert(json.data.requesterEmail === CALLER_EMAIL, 'email del titular propio');
            assert(json.data.title === CALLER_TITLE, 'título propio');
            assert(json.data.description === CALLER_BODY, 'descripción propia');
            const leaked = leaksIn(raw, [
                VICTIM_BODY,
                VICTIM_TITLE,
                VICTIM_EMAIL,
                OTHER_BACARNET_BODY,
                BACAR_DEPT_BODY,
                LEGACY_BODY,
            ]);
            assert(leaked.length === 0, `mezcló datos ajenos: ${leaked.join(', ')}`);
        });

        await test('lookup_legado_con_email_del_titular', async () => {
            const { res, raw } = await api(
                base,
                `${ticketUrl(legacyTicket)}?requesterEmail=${encodeURIComponent(LEGACY_EMAIL)}`
            );
            assert(res.status === 200, `status ${res.status}: ${raw}`);
            const json = JSON.parse(raw);
            assert(json.data && json.data.stTicketId === legacyTicket, 'el legado devolvió otro id');
            assert(json.data.title === LEGACY_TITLE, 'título legado');
            assert(json.data.requesterEmail === LEGACY_EMAIL, 'email del legado');
            const leaked = leaksIn(raw, [VICTIM_BODY, VICTIM_EMAIL, CALLER_BODY]);
            assert(leaked.length === 0, `el legado mezcló datos: ${leaked.join(', ')}`);
        });

        await test('comentario_en_ticket_web_con_email_del_titular', () =>
            assertBlocked('comentario_en_ticket_web_con_email_del_titular', {
                urlPath: `${ticketUrl(victimWeb)}/comentarios`,
                method: 'POST',
                json: { requesterEmail: VICTIM_EMAIL, texto: INJECTED_COMMENT },
                expected: [403],
                leaks: [VICTIM_BODY, VICTIM_TITLE, INJECTED_COMMENT],
                ticketIds: [victimWeb, victimBacarnet, callerTicket],
            })
        );

        await test('comentario_en_id_ajeno_no_toca_el_ticket_propio', () =>
            assertBlocked('comentario_en_id_ajeno_no_toca_el_ticket_propio', {
                urlPath: `${ticketUrl(victimWeb)}/comentarios`,
                method: 'POST',
                json: { requesterEmail: CALLER_EMAIL, texto: INJECTED_COMMENT },
                expected: [403],
                leaks: [VICTIM_BODY, INJECTED_COMMENT],
                ticketIds: [victimWeb, callerTicket],
            })
        );

        await test('comentario_en_ticket_bacarnet_del_titular', async () => {
            const beforeVictim = await ticketState(victimWeb);
            const { res, raw } = await api(base, `${ticketUrl(callerTicket)}/comentarios`, {
                method: 'POST',
                json: { requesterEmail: CALLER_EMAIL, texto: OWN_COMMENT },
            });
            assert(res.status === 201, `status ${res.status}: ${raw}`);
            const json = JSON.parse(raw);
            assert(json.data && json.data.ticket_id === callerTicket, 'el comentario se guardó en otro ticket');
            const after = await ticketState(callerTicket);
            assert(after.comments.includes(OWN_COMMENT), 'no guardó el comentario en el ticket autorizado');
            assert(statesEqual(beforeVictim, await ticketState(victimWeb)), 'también escribió en el ticket web');
        });

        await test('listar_comentarios_de_ticket_web_con_email_del_titular', () =>
            assertBlocked('listar_comentarios_de_ticket_web_con_email_del_titular', {
                urlPath: `${ticketUrl(victimWeb)}/comentarios?requesterEmail=${encodeURIComponent(VICTIM_EMAIL)}`,
                expected: [403],
                leaks: [VICTIM_COMMENT, VICTIM_BODY],
                ticketIds: [victimWeb],
            })
        );

        await test('listar_comentarios_del_ticket_propio', async () => {
            const { res, raw } = await api(
                base,
                `${ticketUrl(callerTicket)}/comentarios?requesterEmail=${encodeURIComponent(CALLER_EMAIL)}`
            );
            assert(res.status === 200, `status ${res.status}: ${raw}`);
            assert(raw.includes(OWN_COMMENT), 'no devolvió el comentario propio');
            const leaked = leaksIn(raw, [VICTIM_COMMENT, VICTIM_BODY, VICTIM_EMAIL]);
            assert(leaked.length === 0, `listó datos ajenos: ${leaked.join(', ')}`);
        });

        await test('adjunto_en_ticket_web_con_email_del_titular', () => {
            const form = new FormData();
            form.append('requesterEmail', VICTIM_EMAIL);
            form.append('attachments', new Blob([PNG_1X1], { type: 'image/png' }), `authz-web-${RUN}.png`);
            return assertBlocked('adjunto_en_ticket_web_con_email_del_titular', {
                urlPath: `${ticketUrl(victimWeb)}/adjuntos`,
                method: 'POST',
                form,
                expected: [403],
                leaks: [VICTIM_BODY, VICTIM_TITLE],
                ticketIds: [victimWeb, callerTicket],
            });
        });

        await test('adjunto_en_ticket_bacarnet_del_titular', async () => {
            const filesBefore = listUploads();
            const form = new FormData();
            form.append('requesterEmail', CALLER_EMAIL);
            form.append('attachments', new Blob([PNG_1X1], { type: 'image/png' }), `authz-own-${RUN}.png`);
            const { res, raw } = await api(base, `${ticketUrl(callerTicket)}/adjuntos`, {
                method: 'POST',
                form,
            });
            assert(res.status === 201, `status ${res.status}: ${raw}`);
            const after = await ticketState(callerTicket);
            assert(after.attachments.includes(`authz-own-${RUN}.png`), 'no asoció el adjunto al ticket autorizado');
            const victimAfter = await ticketState(victimWeb);
            assert(!victimAfter.attachments.includes(`authz-own-${RUN}.png`), 'asoció el adjunto al ticket web');
            const newFiles = listUploads().filter((name) => !filesBefore.includes(name));
            assert(newFiles.length === 1, `archivos nuevos: ${newFiles.join(', ')}`);
        });

        await test('reabrir_ticket_web_con_email_del_titular', () =>
            assertBlocked('reabrir_ticket_web_con_email_del_titular', {
                urlPath: `${ticketUrl(victimWeb)}/estado`,
                method: 'PUT',
                json: { requesterEmail: VICTIM_EMAIL, accion: 'reabrir' },
                expected: [403],
                leaks: [VICTIM_BODY, VICTIM_TITLE],
                ticketIds: [victimWeb, victimBacarnet],
            })
        );

        await test('reabrir_ticket_web_del_mismo_usuario_no_toca_el_bacarnet', () =>
            assertBlocked('reabrir_ticket_web_del_mismo_usuario_no_toca_el_bacarnet', {
                urlPath: `${ticketUrl(callerWeb)}/estado`,
                method: 'PUT',
                json: { requesterEmail: CALLER_EMAIL, accion: 'reabrir' },
                expected: [403],
                leaks: [`CALLER-WEB-BODY-${RUN}`, CALLER_BODY],
                ticketIds: [callerWeb, callerResolved, callerTicket],
            })
        );

        await test('cerrar_ticket_web_con_email_del_titular', () =>
            assertBlocked('cerrar_ticket_web_con_email_del_titular', {
                urlPath: `${ticketUrl(victimWebClose)}/estado`,
                method: 'PUT',
                json: { requesterEmail: VICTIM_EMAIL, accion: 'cerrar' },
                expected: [403],
                leaks: [`VICTIM-CLOSE-BODY-${RUN}`, `VICTIM-CLOSE-TITLE-${RUN}`],
                ticketIds: [victimWebClose, victimWeb],
            })
        );

        await test('reabrir_ticket_bacarnet_resuelto_del_titular', async () => {
            const webBefore = await ticketState(callerWeb);
            const { res, raw } = await api(base, `${ticketUrl(callerResolved)}/estado`, {
                method: 'PUT',
                json: { requesterEmail: CALLER_EMAIL, accion: 'reabrir' },
            });
            assert(res.status === 200, `status ${res.status}: ${raw}`);
            const json = JSON.parse(raw);
            assert(json.data && json.data.stTicketId === callerResolved, 'reabrió otro id');
            assert(json.data.status === 'open', 'no pasó a open');
            const after = await ticketState(callerResolved);
            assert(after.status === 'open', 'la fila autorizada no quedó open');
            assert(statesEqual(webBefore, await ticketState(callerWeb)), 'también reabrió el ticket web');
        });

        await test('cerrar_ticket_bacarnet_resuelto_del_titular', async () => {
            const webBefore = await ticketState(victimWebClose);
            const { res, raw } = await api(base, `${ticketUrl(callerToClose)}/estado`, {
                method: 'PUT',
                json: { requesterEmail: CALLER_EMAIL, accion: 'cerrar' },
            });
            assert(res.status === 200, `status ${res.status}: ${raw}`);
            const json = JSON.parse(raw);
            assert(json.data && json.data.stTicketId === callerToClose, 'cerró otro id');
            assert(json.data.status === 'closed', 'no pasó a closed');
            const after = await ticketState(callerToClose);
            assert(after.status === 'closed', 'la fila autorizada no quedó closed');
            assert(after.closedAt, 'no guardó closed_at en el ticket autorizado');
            assert(statesEqual(webBefore, await ticketState(victimWebClose)), 'también cerró el ticket web');
        });

        await test('resolver_ticket_web_sigue_rechazado', () =>
            assertBlocked('resolver_ticket_web_sigue_rechazado', {
                urlPath: `${ticketUrl(victimBacarDeptWeb)}/estado`,
                method: 'PUT',
                json: { requesterEmail: VICTIM_EMAIL, accion: 'resolver' },
                expected: [403],
                leaks: [BACAR_DEPT_BODY, BACAR_DEPT_TITLE],
                ticketIds: [victimBacarDeptWeb, victimBacarnet],
            })
        );

        await test('asignar_ticket_web_sigue_rechazado', () =>
            assertBlocked('asignar_ticket_web_sigue_rechazado', {
                urlPath: `${ticketUrl(victimWeb)}/asignar`,
                method: 'PUT',
                json: { agentEmail: AGENT_EMAIL },
                expected: [403],
                leaks: [VICTIM_BODY, VICTIM_EMAIL],
                ticketIds: [victimWeb],
            })
        );

        await test('horas_en_ticket_web_siguen_rechazadas', () =>
            assertBlocked('horas_en_ticket_web_siguen_rechazadas', {
                urlPath: `${ticketUrl(victimWeb)}/horas`,
                method: 'POST',
                json: { agentEmail: AGENT_EMAIL, minutos: 60 },
                expected: [403],
                leaks: [VICTIM_BODY],
                ticketIds: [victimWeb],
            })
        );

        await test('cierre_completo_de_ticket_web_sigue_rechazado', () =>
            assertBlocked('cierre_completo_de_ticket_web_sigue_rechazado', {
                urlPath: `${ticketUrl(victimBacarDeptWeb)}/cerrar-completo`,
                method: 'PUT',
                json: { agentEmail: AGENT_EMAIL, minutos: 60 },
                expected: [403],
                leaks: [BACAR_DEPT_BODY, BACAR_DEPT_TITLE, VICTIM_EMAIL],
                ticketIds: [victimBacarDeptWeb, victimBacarnet],
            })
        );
    } finally {
        const phTickets = createdTicketIds.map(() => '?').join(',');
        if (createdTicketIds.length > 0) {
            const [atts] = await pool.execute(
                `SELECT file_path FROM ticket_attachments WHERE ticket_id IN (${phTickets})`,
                createdTicketIds
            );
            for (const row of atts) unlinkQuiet(row.file_path);
            await pool.execute(`DELETE FROM ticket_attachments WHERE ticket_id IN (${phTickets})`, createdTicketIds);
            await pool.execute(`DELETE FROM comments WHERE ticket_id IN (${phTickets})`, createdTicketIds);
            await pool.execute(`DELETE FROM tickets WHERE id IN (${phTickets})`, createdTicketIds);
        }
        if (createdUserIds.length > 0) {
            const phUsers = createdUserIds.map(() => '?').join(',');
            await pool.execute(`DELETE FROM users WHERE id IN (${phUsers})`, createdUserIds);
        }
        for (const name of listUploads()) {
            if (!uploadsAtStart.includes(name)) unlinkQuiet(path.join(uploadDir(), name));
        }
        if (!uploadsExisted && fs.existsSync(uploadDir()) && listUploads().length === 0) {
            try {
                fs.rmdirSync(uploadDir());
            } catch {
                // si el directorio no está vacío, se deja
            }
        }
        if (server) await new Promise((resolve) => server.close(resolve));
        await pool.end();
    }

    if (failures.length > 0) {
        console.error(`\n${failures.length} prueba(s) fallaron: ${failures.join(', ')}`);
        process.exitCode = 1;
        return;
    }
    console.log('\nTodas las verificaciones de autorización pasaron.');
}

main().catch(async (err) => {
    console.error('TEST FALLÓ:', err && err.stack ? err.stack : err);
    process.exitCode = 1;
    try {
        await pool.end();
    } catch {
        // el pool puede no haberse abierto
    }
});
