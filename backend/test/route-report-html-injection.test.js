'use strict';

/**
 * Spec for the route-report mailer: fields an agent can place in
 * POST /api/depositarios/route/finalize must not become live HTML in the
 * message delivered to the administrator mailboxes.
 *
 * These tests fail while that HTML is concatenated unsanitized.
 */

const assert = require('node:assert/strict');
const net = require('node:net');
const { after, before, test } = require('node:test');
const Module = require('node:module');

const EMAIL_USER = 'tickets-test@example.com';
const EMAIL_PASS = 'test-smtp-placeholder';
const JWT_SECRET = 'test-jwt-placeholder';
const ADMIN_RECIPIENTS = ['admin@bacarsa.com.ar', 'sistemas.ti@bacarsa.com.ar'];

const TECH_NAME = 'tech<img/src=https://attacker.example/t.png>';
const ALIAS_LINK = '<a href="https://attacker.example/alias">Abrir reporte de parada</a>';
const SERIAL_LINK = '<a href="https://attacker.example/serial">serie inyectada</a>';
const DISTANCE_LINK = '<a href="https://attacker.example/km">12</a>';
const MINUTES_LINK = '<a href="https://attacker.example/min">90</a>';
const OBS_LINK = '<a href="https://attacker.example/obs">nota de mantenimiento</a>';
const TASK_NAME_LINK = '<a href="https://attacker.example/task">revisar cabezal</a>';
const TASK_STRING_LINK = '<a href="https://attacker.example/task-text">limpiar sensor</a>';
const SKIPPED_TASK_LINK = '<a href="https://attacker.example/skipped">tarea no hecha</a>';
const REQUEST_OBS_LINK = '<a href="https://attacker.example/request-obs">observacion del request</a>';
const REQUEST_TASK_LINK = '<a href="https://attacker.example/request-task">tarea del request</a>';
const REQUEST_BILL_LINK = '<img src=https://attacker.example/bill.png>';

const AGENT_ID = 42;
const LIMITED_AGENT_ID = 43;
const CLIENT_ID = 44;
const MAINTENANCE_STOP_ID = 202;

const users = new Map([
    [
        AGENT_ID,
        {
            id: AGENT_ID,
            username: TECH_NAME,
            email: 'agent@example.com',
            role: 'agent',
            department_id: 1,
            company_id: 1,
            is_super_admin: 0,
            company_name: 'Bacar',
        },
    ],
    [
        LIMITED_AGENT_ID,
        {
            id: LIMITED_AGENT_ID,
            username: 'agente.limitado',
            email: 'limited@example.com',
            role: 'agent',
            department_id: 1,
            company_id: 1,
            is_super_admin: 0,
            company_name: 'Bacar',
        },
    ],
    [
        CLIENT_ID,
        {
            id: CLIENT_ID,
            username: 'cliente',
            email: 'client@example.com',
            role: 'client',
            department_id: 1,
            company_id: 1,
            is_super_admin: 0,
            company_name: 'Bacar',
        },
    ],
]);

// Agent 42 has no user_permissions rows, so auth must apply the default preset.
// Agent 43 has an explicit set that omits depositarios.manage.
const permissionRows = new Map([[LIMITED_AGENT_ID, [{ permission_key: 'tickets.view' }]]]);

// Same shape addMaintenance persists: JSON.stringify(tasks) and the observations string.
const maintenanceByDepositario = new Map([
    [
        MAINTENANCE_STOP_ID,
        {
            tasks_log: JSON.stringify([
                { done: true, name: TASK_NAME_LINK },
                TASK_STRING_LINK,
                { done: false, name: SKIPPED_TASK_LINK },
            ]),
            bill_counter: 1500,
            observations: OBS_LINK,
        },
    ],
]);

const sqlCalls = [];

const fakePool = {
    async execute(sql, params) {
        const query = String(sql).replace(/\s+/g, ' ').trim();
        sqlCalls.push(query);
        if (query.includes('FROM users u') && query.includes('WHERE u.id')) {
            const user = users.get(Number(params[0]));
            return [user ? [user] : []];
        }
        if (query.includes('SELECT role, is_super_admin FROM users')) {
            const user = users.get(Number(params[0]));
            return [user ? [{ role: user.role, is_super_admin: user.is_super_admin }] : []];
        }
        if (query.includes('FROM user_permissions')) {
            return [permissionRows.get(Number(params[0])) || []];
        }
        if (query.includes('FROM mantenimientos') && query.includes('tasks_log')) {
            const row = maintenanceByDepositario.get(Number(params[0]));
            return [row ? [row] : []];
        }
        if (query.startsWith('UPDATE route_sheets')) {
            return [{ affectedRows: 1 }];
        }
        throw new Error(`SQL inesperado en el reporte de ruta: ${query}`);
    },
    async getConnection() {
        return {
            async query() {
                return [[{ tz: '-03:00' }]];
            },
            release() {},
        };
    },
    async end() {},
};

const originalRequire = Module.prototype.require;
Module.prototype.require = function patchedRequire(id) {
    if (id === 'mysql2/promise') {
        return { createPool: () => fakePool };
    }
    return originalRequire.apply(this, arguments);
};

function startSmtpServer() {
    const messages = [];
    const recipients = [];
    const sockets = new Set();

    return new Promise((resolve) => {
        const server = net.createServer((socket) => {
            sockets.add(socket);
            socket.on('close', () => sockets.delete(socket));
            let buf = '';
            let dataMode = false;
            socket.write('220 localhost ESMTP\r\n');

            const write = (line) => socket.write(line);

            const handleCommand = (line) => {
                const upper = line.toUpperCase();
                if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
                    write('250-localhost\r\n250 AUTH PLAIN LOGIN\r\n');
                } else if (upper.startsWith('AUTH PLAIN') || upper === 'AUTH LOGIN') {
                    write(upper === 'AUTH LOGIN' ? '334 VXNlcm5hbWU6\r\n' : '235 2.7.0 Accepted\r\n');
                } else if (upper.startsWith('MAIL FROM')) {
                    write('250 OK\r\n');
                } else if (upper.startsWith('RCPT TO')) {
                    const match = line.match(/<([^>]+)>/);
                    if (match) recipients.push(match[1]);
                    write('250 OK\r\n');
                } else if (upper === 'DATA') {
                    dataMode = true;
                    write('354 End data with <CR><LF>.<CR><LF>\r\n');
                } else if (upper === 'QUIT') {
                    write('221 Bye\r\n');
                    socket.end();
                } else if (upper === 'RSET' || upper === 'NOOP' || upper.startsWith('VRFY')) {
                    write('250 OK\r\n');
                } else {
                    // AUTH LOGIN challenge responses are base64, not SMTP verbs.
                    write('235 2.7.0 Accepted\r\n');
                }
            };

            const pump = () => {
                while (true) {
                    if (!dataMode) {
                        const idx = buf.indexOf('\r\n');
                        if (idx === -1) return;
                        const line = buf.slice(0, idx);
                        buf = buf.slice(idx + 2);
                        handleCommand(line);
                    } else {
                        const end = buf.indexOf('\r\n.\r\n');
                        if (end === -1) return;
                        const raw = buf.slice(0, end).replace(/(^|\r\n)\.\./g, '$1.');
                        buf = buf.slice(end + 5);
                        messages.push(raw);
                        dataMode = false;
                        write('250 Queued\r\n');
                    }
                }
            };

            socket.on('data', (chunk) => {
                buf += chunk.toString('latin1');
                pump();
            });
        });

        server.listen(0, '127.0.0.1', () => {
            resolve({
                port: server.address().port,
                messages,
                recipients,
                close() {
                    for (const socket of sockets) socket.destroy();
                    return new Promise((done) => server.close(() => done()));
                },
            });
        });
    });
}

function decodeTransfer(body, encoding) {
    const enc = String(encoding || '7bit').toLowerCase();
    if (enc === 'base64') {
        return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
    }
    if (enc === 'quoted-printable') {
        const stripped = body.replace(/=\r?\n/g, '');
        const bytes = [];
        for (let i = 0; i < stripped.length; i += 1) {
            if (stripped[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(stripped.slice(i + 1, i + 3))) {
                bytes.push(parseInt(stripped.slice(i + 1, i + 3), 16));
                i += 2;
            } else {
                bytes.push(stripped.charCodeAt(i) & 0xff);
            }
        }
        return Buffer.from(bytes).toString('utf8');
    }
    return Buffer.from(body, 'latin1').toString('utf8');
}

function headerValue(headers, name) {
    const match = headers.match(new RegExp(`^${name}:\\s*(.*(?:\\n[ \\t].*)*)`, 'im'));
    return match ? match[1].replace(/\n[ \t]/g, '') : '';
}

function extractHtml(rawLatin1) {
    const raw = Buffer.from(rawLatin1, 'latin1').toString('latin1').replace(/\r\n/g, '\n');
    const headerEnd = raw.indexOf('\n\n');
    if (headerEnd < 0) {
        throw new Error('El mensaje SMTP no tiene separador de cabeceras');
    }
    const topHeaders = raw.slice(0, headerEnd);
    const topBody = raw.slice(headerEnd + 2);
    const boundaryMatch = topHeaders.match(/boundary="?([^";\s]+)"?/i);
    if (!boundaryMatch) {
        if (!/content-type:\s*text\/html/i.test(topHeaders)) {
            throw new Error(`El mensaje no es text/html:\n${topHeaders}`);
        }
        const encoding = (topHeaders.match(/content-transfer-encoding:\s*([^\s;]+)/i) || [])[1];
        return { headers: topHeaders, html: decodeTransfer(topBody, encoding) };
    }
    const parts = topBody.split(`--${boundaryMatch[1]}`);
    for (const part of parts) {
        const trimmed = part.replace(/^\n/, '');
        if (!trimmed.trim() || trimmed.startsWith('--')) continue;
        const sep = trimmed.indexOf('\n\n');
        if (sep < 0) continue;
        const headers = trimmed.slice(0, sep);
        if (!/content-type:\s*text\/html/i.test(headers)) continue;
        const encoding = (headers.match(/content-transfer-encoding:\s*([^\s;]+)/i) || [])[1];
        return { headers: `${topHeaders}\n${headers}`, html: decodeTransfer(trimmed.slice(sep + 2), encoding) };
    }
    throw new Error('El mensaje multipart no incluye text/html');
}

function assertNoActiveMarkup(html) {
    // Solo etiquetas crudas. Un valor escapado (&lt;a, &lt;img) no debe fallar.
    const match = html.match(
        /<\s*\/?\s*(a|img|script|iframe|object|embed|svg|math|form|style|link|meta|base|button|input|textarea)\b/i
    );
    if (match) {
        const at = html.toLowerCase().indexOf(match[0].toLowerCase());
        const snippet = html.slice(Math.max(0, at - 60), at + 180);
        assert.fail(`El HTML entregado contiene marcado activo (${match[0]}): ${snippet}`);
    }
}

let smtp;
let baseUrl;
let httpServer;
let jwt;

before(async () => {
    smtp = await startSmtpServer();
    process.env.JWT_SECRET = JWT_SECRET;
    process.env.EMAIL_HOST = '127.0.0.1';
    process.env.EMAIL_PORT = String(smtp.port);
    process.env.EMAIL_USER = EMAIL_USER;
    process.env.EMAIL_PASS = EMAIL_PASS;
    process.env.DB_HOST = '127.0.0.1';
    process.env.DB_PORT = '1';
    process.env.DB_USER = 'test';
    process.env.DB_PASSWORD = 'test-db-placeholder';
    process.env.DB_NAME = 'test';

    const express = require('express');
    jwt = require('jsonwebtoken');
    const depositarioRoutes = require('../src/routes/depositarioRoutes');

    const app = express();
    app.use(express.json());
    app.use('/api/depositarios', depositarioRoutes);
    app.use((err, req, res, next) => {
        if (res.headersSent) return next(err);
        const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
        res.status(statusCode).json({ success: false, message: err.message });
    });

    await new Promise((resolve) => {
        httpServer = app.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
    if (httpServer) {
        await new Promise((resolve) => httpServer.close(resolve));
    }
    if (smtp) await smtp.close();
    Module.prototype.require = originalRequire;
});

function tokenFor(userId) {
    return jwt.sign({ id: userId }, JWT_SECRET, { expiresIn: '1h' });
}

function routeBody() {
    return {
        routeId: 77,
        total_km: DISTANCE_LINK,
        total_minutes: MINUTES_LINK,
        stopsData: [
            {
                id: 101,
                alias: ALIAS_LINK,
                serial_number: SERIAL_LINK,
                status: 'Pendiente',
                observations: REQUEST_OBS_LINK,
                tasks_done: [REQUEST_TASK_LINK],
                bill_counter: REQUEST_BILL_LINK,
            },
            {
                id: MAINTENANCE_STOP_ID,
                alias: 'Cajero Norte',
                serial_number: 'SN-NORTE',
                status: 'Pendiente',
                observations: REQUEST_OBS_LINK,
                tasks_done: [REQUEST_TASK_LINK],
            },
            {
                alias: 'Sucursal Centro',
                serial_number: 'SN-100',
                status: '<script>alert(1)</script>',
            },
        ],
    };
}

async function postFinalize(userId, body) {
    const response = await fetch(`${baseUrl}/api/depositarios/route/finalize`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tokenFor(userId)}`,
        },
        body: JSON.stringify(body),
    });
    const payload = await response.json();
    return { status: response.status, payload };
}

test('un agente con el preset por defecto inyecta HTML en el reporte que llega a los administradores', { timeout: 20000 }, async () => {
    smtp.messages.length = 0;
    smtp.recipients.length = 0;

    const { status, payload } = await postFinalize(AGENT_ID, routeBody());
    assert.equal(status, 200, JSON.stringify(payload));
    assert.equal(payload.success, true);

    assert.equal(smtp.messages.length, 1, 'el mailer debe entregar un mensaje');
    for (const recipient of ADMIN_RECIPIENTS) {
        assert.ok(
            smtp.recipients.includes(recipient),
            `falta RCPT TO ${recipient}; recibidos: ${smtp.recipients.join(', ')}`
        );
    }

    const { headers, html } = extractHtml(smtp.messages[0]);
    const toHeader = headerValue(headers, 'To');
    const fromHeader = headerValue(headers, 'From');
    for (const recipient of ADMIN_RECIPIENTS) {
        assert.ok(toHeader.includes(recipient), toHeader);
    }
    assert.ok(fromHeader.includes(EMAIL_USER), fromHeader);
    assert.match(fromHeader, /Sistema de tickets Grupo Bacar/);
    assert.match(headerValue(headers, 'Content-Type') + headers, /text\/html/i);

    assert.match(html, /Abrir reporte de parada/);
    assert.match(html, /serie inyectada/);
    assert.match(html, /nota de mantenimiento/);
    assert.match(html, /revisar cabezal/);
    assert.match(html, /limpiar sensor/);
    assert.match(html, /Sucursal Centro/);
    assert.match(html, /SN-100/);
    assert.match(html, /Cajero Norte/);
    assert.match(html, /tech/);

    // El controlador descarta tareas, observaciones y contador del request
    // cuando no hay fila, y tambien cuando la fila de mantenimiento los pisa.
    assert.equal(html.includes('attacker.example/request-obs'), false);
    assert.equal(html.includes('attacker.example/request-task'), false);
    assert.equal(html.includes('attacker.example/bill.png'), false);
    assert.equal(html.includes('attacker.example/skipped'), false);
    // total_minutes pasa por Math.floor antes de interpolarse.
    assert.equal(html.includes('attacker.example/min'), false);

    assertNoActiveMarkup(html);
});

test('un agente sin depositarios.manage no envia el reporte', { timeout: 20000 }, async () => {
    const beforeCount = smtp.messages.length;
    const { status, payload } = await postFinalize(LIMITED_AGENT_ID, routeBody());
    assert.equal(status, 403, JSON.stringify(payload));
    assert.equal(smtp.messages.length, beforeCount);
});

test('un cliente no envia el reporte', { timeout: 20000 }, async () => {
    const beforeCount = smtp.messages.length;
    const { status, payload } = await postFinalize(CLIENT_ID, routeBody());
    assert.equal(status, 403, JSON.stringify(payload));
    assert.equal(smtp.messages.length, beforeCount);
});
