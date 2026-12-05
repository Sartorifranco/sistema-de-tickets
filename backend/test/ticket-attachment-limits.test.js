/**
 * Spec for disk exhaustion via unlimited ticket attachments.
 *
 * These tests fail while ticket creation (and the Bacarnet routes that share
 * the same uploader) accept any number of files. They pass once each request
 * is capped at the same 5 files as comment images, the rejection happens
 * before a ticket row or a file is kept, and a role that is not allowed to
 * create tickets cannot leave files on disk either.
 *
 * Run from backend/:
 *   node --test --test-force-exit test/ticket-attachment-limits.test.js
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const { after, before, describe, test } = require('node:test');

process.env.JWT_SECRET = 'placeholder-jwt-secret';
process.env.BACARNET_INTEGRATION_API_KEY = 'placeholder-bacarnet-api-key';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '1';
process.env.DB_USER = 'placeholder';
process.env.DB_PASSWORD = 'placeholder';
process.env.DB_NAME = 'placeholder';

const MAX_ATTACHMENTS = 5;
const API_KEY_HEADER = 'placeholder-bacarnet-api-key';

const state = {
    role: 'client',
    ticketInserts: 0,
};

const pool = {
    async execute(sql) {
        const q = String(sql).replace(/\s+/g, ' ').trim();

        if (q.includes('FROM user_permissions') || q.includes('permission_key FROM user_permissions')) {
            return [[]];
        }
        if (q.includes('SELECT role, is_super_admin FROM users')) {
            return [[{ role: state.role, is_super_admin: 0 }]];
        }
        if (q.includes('FROM users u')) {
            return [[userRow()]];
        }
        if (q.includes('FROM users WHERE email')) {
            return [[userRow()]];
        }
        if (q.includes('FROM users WHERE username')) {
            return [[]];
        }
        if (q.includes('FROM users WHERE id IN')) {
            return [[]];
        }
        if (q.includes("role IN ('admin', 'agent')")) {
            return [[]];
        }
        if (q.includes('FROM users WHERE id')) {
            return [[userRow()]];
        }
        if (q.includes('FROM departments')) {
            return [[{ id: 16, name: 'Soporte', company_id: 1 }]];
        }
        if (q.includes('FROM ticket_categories')) {
            return [[{ id: 1, c: 0 }]];
        }
        if (q.includes('INSERT INTO tickets')) {
            state.ticketInserts += 1;
            return [{ insertId: 1001 }];
        }
        if (q.includes('INSERT INTO ticket_attachments')) {
            return [{ insertId: 1 }];
        }
        if (q.includes('FROM tickets')) {
            return [[{
                id: 1001,
                user_id: 42,
                title: 'Impresora',
                description: 'No imprime',
                status: 'open',
                priority: 'low',
                assigned_to_user_id: null,
                department_id: 16,
                integration_source: 'bacarnet',
                requester_email: 'client@example.com',
                horas_reales: null,
                es_tarea_interna: 0,
                department_name: 'Soporte',
            }]];
        }
        if (q.includes('ticket_assignees')) {
            return [[]];
        }
        if (q.includes('INSERT INTO comments')) {
            return [{ insertId: 3 }];
        }
        if (q.includes('INSERT INTO notifications')) {
            return [{ insertId: 9 }];
        }
        if (q.includes('FROM notifications')) {
            return [[]];
        }
        if (q.includes('FROM companies')) {
            return [[{ id: 1, name: 'Bacar' }]];
        }
        if (q.includes('FROM predefined_problems')) {
            return [[]];
        }

        throw new Error(`Consulta no prevista en el test: ${q}`);
    },
    async getConnection() {
        const err = new Error('MySQL no se usa en este test');
        err.code = 'ECONNREFUSED';
        throw err;
    },
    async query() {
        throw new Error('query no se usa en este test');
    },
};

require.cache[require.resolve('mysql2/promise')] = {
    id: require.resolve('mysql2/promise'),
    filename: require.resolve('mysql2/promise'),
    loaded: true,
    exports: { createPool: () => pool },
};

const jwt = require('jsonwebtoken');
const express = require('express');

function userRow() {
    return {
        id: 42,
        username: 'clientuser',
        email: 'client@example.com',
        role: state.role,
        department_id: 1,
        company_id: 1,
        is_super_admin: 0,
        company_name: 'Bacar',
        first_name: 'Cliente',
        last_name: 'Prueba',
        is_active: 1,
    };
}

function tokenForRole(role) {
    state.role = role;
    return jwt.sign(
        { id: 42, role, company_id: 1, department_id: 1 },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
    );
}

function uploadsDir() {
    return path.resolve(process.cwd(), 'uploads');
}

function listUploadFiles() {
    const dir = uploadsDir();
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).map((name) => path.join(dir, name));
}

function png(name) {
    return {
        field: 'attachments',
        filename: name,
        contentType: 'image/png',
        content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]),
    };
}

function multipart(fields, files) {
    const boundary = '----TicketAttachmentLimit';
    const chunks = [];
    for (const [name, value] of Object.entries(fields)) {
        chunks.push(Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
        ));
    }
    for (const file of files) {
        chunks.push(Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`
        ));
        chunks.push(file.content);
        chunks.push(Buffer.from('\r\n'));
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`));
    const buffer = Buffer.concat(chunks);
    return { buffer, contentType: `multipart/form-data; boundary=${boundary}` };
}

function ticketFields() {
    return {
        title: 'La impresora no imprime',
        description: 'La impresora del pasillo no responde.',
        priority: 'low',
        category_id: '1',
        department_id: '1',
    };
}

function bacarnetFields() {
    return {
        requesterEmail: 'client@example.com',
        requesterNombre: 'Cliente Prueba',
        title: 'La impresora no imprime',
        description: 'La impresora del pasillo no responde.',
        priority: 'low',
        category_id: '1',
        department_id: '16',
    };
}

function httpRequest(server, { method, urlPath, token, apiKey, body, json }) {
    const address = server.address();
    const payload = json ? Buffer.from(JSON.stringify(json)) : (body && body.buffer);
    const headers = {};
    if (json) {
        headers['content-type'] = 'application/json';
        headers['content-length'] = String(payload.length);
    } else if (body) {
        headers['content-type'] = body.contentType;
        headers['content-length'] = String(payload.length);
    }
    if (token) headers.authorization = `Bearer ${token}`;
    if (apiKey) headers['x-api-key'] = apiKey;

    return new Promise((resolve, reject) => {
        const req = http.request({
            host: '127.0.0.1',
            port: address.port,
            method,
            path: urlPath,
            headers,
        }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                const raw = Buffer.concat(chunks).toString('utf8');
                let parsed = {};
                if (raw) {
                    try {
                        parsed = JSON.parse(raw);
                    } catch {
                        parsed = { raw };
                    }
                }
                resolve({ status: res.statusCode, body: parsed });
            });
        });
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

function buildApp() {
    const app = express();
    const channel = { emit() {}, to() { return channel; } };
    app.use((req, _res, next) => {
        req.io = { to: () => channel };
        next();
    });
    app.use(express.json());
    app.use('/api/auth', require('../src/routes/authRoutes'));
    app.use('/api/public', require('../src/routes/publicDataRoutes'));
    app.use('/api/tickets', require('../src/routes/ticketRoutes'));
    app.use('/api/integrations/bacarnet', require('../src/routes/bacarnetIntegrationRoutes'));
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        res.status(statusCode).json({
            success: false,
            message: err.message || 'Error interno del servidor.',
        });
    });
    return app;
}

function listen(app) {
    const server = http.createServer(app);
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

async function withSnapshot(fn) {
    const beforeFiles = new Set(listUploadFiles());
    const insertsBefore = state.ticketInserts;
    try {
        return await fn({
            createdFiles() {
                return listUploadFiles().filter((file) => !beforeFiles.has(file));
            },
            newTicketInserts() {
                return state.ticketInserts - insertsBefore;
            },
        });
    } finally {
        for (const file of listUploadFiles()) {
            if (!beforeFiles.has(file)) fs.unlinkSync(file);
        }
    }
}

function assertRejectedForCount(response, createdFiles, newTicketInserts) {
    assert.equal(response.status, 400, JSON.stringify(response.body));
    assert.match(response.body.message || '', /archivos/i);
    assert.equal(createdFiles.length, 0, `quedaron archivos: ${createdFiles.join(', ')}`);
    assert.equal(newTicketInserts, 0);
}

describe('tope de adjuntos al crear tickets', () => {
    let server;

    before(async () => {
        server = await listen(buildApp());
    });

    after(async () => {
        if (server) {
            await new Promise((resolve, reject) => {
                server.close((err) => (err ? reject(err) : resolve()));
            });
        }
    });

    test('el registro público no exige token', async () => {
        const response = await httpRequest(server, {
            method: 'POST',
            urlPath: '/api/auth/register',
            json: {},
        });
        assert.equal(response.status, 400);
        assert.notEqual(response.status, 401);
    });

    test('empresas y departamentos de registro son públicos', async () => {
        const companies = await httpRequest(server, { method: 'GET', urlPath: '/api/public/companies' });
        const departments = await httpRequest(server, { method: 'GET', urlPath: '/api/public/departments' });
        assert.equal(companies.status, 200);
        assert.equal(departments.status, 200);
        assert.equal(companies.body.success, true);
        assert.ok(Array.isArray(companies.body.data));
    });

    test('un cliente puede crear un ticket sin adjuntos', async () => {
        await withSnapshot(async ({ createdFiles, newTicketInserts }) => {
            const response = await httpRequest(server, {
                method: 'POST',
                urlPath: '/api/tickets',
                token: tokenForRole('client'),
                body: multipart(ticketFields(), []),
            });
            assert.equal(response.status, 201, JSON.stringify(response.body));
            assert.equal(createdFiles().length, 0);
            assert.equal(newTicketInserts(), 1);
        });
    });

    test('un cliente puede adjuntar exactamente 5 archivos', async () => {
        await withSnapshot(async ({ createdFiles, newTicketInserts }) => {
            const files = Array.from({ length: MAX_ATTACHMENTS }, (_, i) => png(`ok-${i}.png`));
            const response = await httpRequest(server, {
                method: 'POST',
                urlPath: '/api/tickets',
                token: tokenForRole('client'),
                body: multipart(ticketFields(), files),
            });
            assert.equal(response.status, 201, JSON.stringify(response.body));
            assert.equal(createdFiles().length, MAX_ATTACHMENTS);
            assert.equal(newTicketInserts(), 1);
        });
    });

    for (const role of ['client', 'agent', 'boss', 'purchasing', 'admin']) {
        test(`crear ticket con ${role} rechaza 6 adjuntos y no guarda archivos`, async () => {
            await withSnapshot(async ({ createdFiles, newTicketInserts }) => {
                const files = Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, i) => png(`extra-${role}-${i}.png`));
                const response = await httpRequest(server, {
                    method: 'POST',
                    urlPath: '/api/tickets',
                    token: tokenForRole(role),
                    body: multipart(ticketFields(), files),
                });
                assertRejectedForCount(response, createdFiles(), newTicketInserts());
            });
        });
    }

    test('sin token no se escribe ningún adjunto', async () => {
        await withSnapshot(async ({ createdFiles, newTicketInserts }) => {
            const response = await httpRequest(server, {
                method: 'POST',
                urlPath: '/api/tickets',
                body: multipart(ticketFields(), [png('anon.png')]),
            });
            assert.equal(response.status, 401);
            assert.equal(createdFiles().length, 0);
            assert.equal(newTicketInserts(), 0);
        });
    });

    test('un rol sin permiso de crear tickets no deja archivos en disco', async () => {
        await withSnapshot(async ({ createdFiles, newTicketInserts }) => {
            const response = await httpRequest(server, {
                method: 'POST',
                urlPath: '/api/tickets',
                token: tokenForRole('supplier'),
                body: multipart(ticketFields(), [png('supplier.png')]),
            });
            assert.equal(response.status, 403, JSON.stringify(response.body));
            assert.equal(createdFiles().length, 0, `quedaron archivos: ${createdFiles().join(', ')}`);
            assert.equal(newTicketInserts(), 0);
        });
    });

    test('un comentario acepta 5 imágenes y rechaza la sexta sin dejar archivos', async () => {
        await withSnapshot(async ({ createdFiles }) => {
            const accepted = Array.from({ length: MAX_ATTACHMENTS }, (_, i) => ({
                ...png(`comment-${i}.png`),
                field: 'images',
            }));
            const ok = await httpRequest(server, {
                method: 'POST',
                urlPath: '/api/tickets/1001/comments',
                token: tokenForRole('client'),
                body: multipart({ comment_text: 'Sigue sin imprimir' }, accepted),
            });
            assert.equal(ok.status, 201, JSON.stringify(ok.body));
            assert.equal(createdFiles().length, MAX_ATTACHMENTS);
        });

        await withSnapshot(async ({ createdFiles }) => {
            const rejected = Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, i) => ({
                ...png(`comment-extra-${i}.png`),
                field: 'images',
            }));
            const response = await httpRequest(server, {
                method: 'POST',
                urlPath: '/api/tickets/1001/comments',
                token: tokenForRole('client'),
                body: multipart({ comment_text: 'Sigue sin imprimir' }, rejected),
            });
            assert.equal(response.status, 400, JSON.stringify(response.body));
            assert.match(response.body.message || '', /archivos/i);
            assert.equal(createdFiles().length, 0, `quedaron archivos: ${createdFiles().join(', ')}`);
        });
    });

    test('Bacarnet rechaza más de 5 adjuntos al crear un ticket y no los guarda', async () => {
        await withSnapshot(async ({ createdFiles, newTicketInserts }) => {
            const files = Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, i) => png(`bacarnet-${i}.png`));
            const response = await httpRequest(server, {
                method: 'POST',
                urlPath: '/api/integrations/bacarnet/tickets',
                apiKey: API_KEY_HEADER,
                body: multipart(bacarnetFields(), files),
            });
            assertRejectedForCount(response, createdFiles(), newTicketInserts());
        });
    });

    test('Bacarnet acepta 5 adjuntos al crear un ticket', async () => {
        await withSnapshot(async ({ createdFiles, newTicketInserts }) => {
            const files = Array.from({ length: MAX_ATTACHMENTS }, (_, i) => png(`bacarnet-ok-${i}.png`));
            const response = await httpRequest(server, {
                method: 'POST',
                urlPath: '/api/integrations/bacarnet/tickets',
                apiKey: API_KEY_HEADER,
                body: multipart(bacarnetFields(), files),
            });
            assert.equal(response.status, 201, JSON.stringify(response.body));
            assert.equal(createdFiles().length, MAX_ATTACHMENTS);
            assert.equal(newTicketInserts(), 1);
        });
    });

    test('Bacarnet rechaza más de 5 adjuntos al sumarlos a un ticket y no los guarda', async () => {
        await withSnapshot(async ({ createdFiles, newTicketInserts }) => {
            const files = Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, i) => png(`adjunto-${i}.png`));
            const response = await httpRequest(server, {
                method: 'POST',
                urlPath: '/api/integrations/bacarnet/tickets/1001/adjuntos',
                apiKey: API_KEY_HEADER,
                body: multipart({ requesterEmail: 'client@example.com' }, files),
            });
            assert.equal(response.status, 400, JSON.stringify(response.body));
            assert.match(response.body.message || '', /archivos/i);
            assert.equal(createdFiles().length, 0, `quedaron archivos: ${createdFiles().join(', ')}`);
            assert.equal(newTicketInserts(), 0);
        });
    });

    test('Bacarnet acepta 5 adjuntos al sumarlos a un ticket', async () => {
        await withSnapshot(async ({ createdFiles }) => {
            const files = Array.from({ length: MAX_ATTACHMENTS }, (_, i) => png(`adjunto-ok-${i}.png`));
            const response = await httpRequest(server, {
                method: 'POST',
                urlPath: '/api/integrations/bacarnet/tickets/1001/adjuntos',
                apiKey: API_KEY_HEADER,
                body: multipart({ requesterEmail: 'client@example.com' }, files),
            });
            assert.equal(response.status, 201, JSON.stringify(response.body));
            assert.equal(createdFiles().length, MAX_ATTACHMENTS);
        });
    });
});
