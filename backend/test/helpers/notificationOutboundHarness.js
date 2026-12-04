/**
 * Harness for the notification test-send routes.
 *
 * The database pool is an in-memory stand-in of the queries these routes
 * actually run. Nodemailer and Twilio are stood in at the point the product
 * calls them, and the stand-ins keep the transformations those libraries
 * apply before a message would leave the process:
 * - twilio 5.12.2 MessageListInstance.create copies to/from/body into a
 *   POST /Accounts/{AccountSid}/Messages.json body (lib/rest/api/v2010/account/message.js).
 * - nodemailer 7.0.13 MailComposer + MimeNode.getEnvelope turn `from`/`to`
 *   into the SMTP envelope that SMTPConnection sends as MAIL FROM / RCPT TO.
 */
const http = require('http');
const Module = require('module');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'placeholder-jwt-secret';
process.env.TWILIO_ACCOUNT_SID = 'ACplaceholder0000000000000000000000';
process.env.TWILIO_AUTH_TOKEN = 'placeholder-twilio-token';
process.env.TWILIO_WHATSAPP_FROM = 'whatsapp:+15550001111';
process.env.EMAIL_HOST = 'smtp.example.test';
process.env.EMAIL_PORT = '587';
process.env.EMAIL_USER = 'compras@example.test';
process.env.EMAIL_PASS = 'placeholder-email-pass';
process.env.FIREBASE_CREDENTIALS = '';
process.env.FRONTEND_URL = 'http://localhost:3020';

const deliveries = {
    whatsapp: [],
    email: [],
};

const users = [];
let nextId = 1;

function normalizeSql(sql) {
    return String(sql).replace(/\s+/g, ' ').trim();
}

const pool = {
    async execute(sql, params = []) {
        const q = normalizeSql(sql);

        if (q.startsWith('SELECT id FROM users WHERE username = ?')) {
            return [users.filter((u) => u.username === params[0]).map((u) => ({ id: u.id }))];
        }
        if (q.startsWith('SELECT id, is_active FROM users WHERE email = ?')) {
            return [users.filter((u) => u.email === params[0]).map((u) => ({ id: u.id, is_active: u.is_active }))];
        }
        if (q.startsWith('INSERT INTO users')) {
            const user = {
                id: nextId++,
                username: params[0],
                email: params[1],
                password: params[2],
                role: params[3],
                company_id: params[4],
                department_id: params[5],
                first_name: params[6],
                last_name: params[7],
                is_active: params[8] ? 1 : 0,
                notification_email: null,
                whatsapp_number: null,
                is_super_admin: 0,
            };
            users.push(user);
            return [{ insertId: user.id }];
        }
        if (q.startsWith('SELECT * FROM users WHERE email = ?')) {
            return [users.filter((u) => u.email === params[0])];
        }
        if (q.startsWith('SELECT name FROM companies WHERE id = ?')) {
            return [[{ name: 'Empresa Publica' }]];
        }
        if (q.includes('SELECT role, is_super_admin FROM users WHERE id = ?')) {
            const user = users.find((u) => u.id === params[0]);
            return [user ? [{ role: user.role, is_super_admin: user.is_super_admin }] : []];
        }
        if (q.includes('FROM user_permissions')) {
            return [[]];
        }
        if (q.includes('FROM users u') && q.includes('WHERE u.id = ?')) {
            const user = users.find((u) => u.id === params[0]);
            if (!user) return [[]];
            return [[{
                id: user.id,
                username: user.username,
                email: user.email,
                role: user.role,
                department_id: user.department_id,
                company_id: user.company_id,
                is_super_admin: user.is_super_admin,
                company_name: 'Empresa Publica',
            }]];
        }
        if (q.includes('notification_email') && q.includes('FROM users WHERE id = ?')) {
            const user = users.find((u) => u.id === params[0]);
            if (!user) return [[]];
            return [[{
                email: user.email,
                notification_email: user.notification_email,
                whatsapp_number: user.whatsapp_number,
                push_enabled: 1,
            }]];
        }
        throw new Error(`SQL no contemplado en el doble de prueba: ${q}`);
    },
};

const originalLoad = Module._load;
Module._load = function loadWithStandsIns(request, parent, isMain) {
    const norm = String(request).replace(/\\/g, '/');
    if (request === 'twilio') {
        return function twilioFactory(accountSid) {
            const messagesUri = `/Accounts/${accountSid}/Messages.json`;
            return {
                messages: {
                    create(params) {
                        if (params === null || params === undefined) {
                            throw new Error('Required parameter "params" missing.');
                        }
                        if (params.to === null || params.to === undefined) {
                            throw new Error('Required parameter "params[\'to\']" missing.');
                        }
                        const data = { To: params.to };
                        if (params.from !== undefined) data.From = params.from;
                        if (params.body !== undefined) data.Body = params.body;
                        const operation = { method: 'post', uri: messagesUri, data };
                        deliveries.whatsapp.push(operation);
                        return Promise.resolve({
                            sid: 'SM_placeholder',
                            to: data.To,
                            from: data.From,
                            body: data.Body,
                        });
                    },
                },
            };
        };
    }
    if (request === 'nodemailer') {
        return {
            createTransport() {
                return {
                    verify: async () => true,
                    async sendMail(data) {
                        const MailComposer = originalLoad('nodemailer/lib/mail-composer', parent, false);
                        const message = new MailComposer(data).compile();
                        const envelope = message.getEnvelope();
                        const fromAddress = envelope.from || '';
                        const recipients = [].concat(envelope.to || []);
                        deliveries.email.push({
                            envelope,
                            mailFrom: `MAIL FROM:<${fromAddress}>`,
                            rcptTo: recipients.map((address) => `RCPT TO:<${address}>`),
                            subject: data.subject,
                        });
                        return { messageId: message.messageId(), envelope };
                    },
                };
            },
        };
    }
    if (norm === '../config/db' || norm.endsWith('/config/db') || norm.endsWith('/config/db.js')) {
        return pool;
    }
    return originalLoad.apply(this, arguments);
};

const express = require('express');
const authRoutes = require('../../src/routes/authRoutes');
const notificationRoutes = require('../../src/routes/notificationRoutes');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/notifications', notificationRoutes);
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
    res.status(statusCode).json({ success: false, message: err.message || 'Error interno del servidor.' });
});

let server;
let port;

async function startServer() {
    if (server) return port;
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    return port;
}

async function stopServer() {
    if (!server) return;
    const closing = server;
    server = null;
    await new Promise((resolve, reject) => closing.close((err) => (err ? reject(err) : resolve())));
}

function request({ method, path, token, body }) {
    const payload = body === undefined ? null : JSON.stringify(body);
    return new Promise((resolve, reject) => {
        const req = http.request({
            hostname: '127.0.0.1',
            port,
            path,
            method,
            headers: {
                ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
        }, (res) => {
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString('utf8');
                let json = null;
                try {
                    json = text ? JSON.parse(text) : null;
                } catch {
                    json = null;
                }
                resolve({ status: res.statusCode, json, text });
            });
        });
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
    });
}

function seedUser(fields) {
    const user = {
        id: nextId++,
        username: fields.username,
        email: fields.email,
        password: fields.password || null,
        role: fields.role,
        company_id: fields.company_id || 1,
        department_id: fields.department_id || 1,
        first_name: fields.first_name || 'Test',
        last_name: fields.last_name || 'User',
        is_active: 1,
        notification_email: fields.notification_email ?? null,
        whatsapp_number: fields.whatsapp_number ?? null,
        is_super_admin: 0,
    };
    users.push(user);
    return user;
}

function tokenFor(user, roleOverride) {
    return jwt.sign(
        {
            id: user.id,
            role: roleOverride || user.role,
            company_id: user.company_id,
            department_id: user.department_id,
        },
        process.env.JWT_SECRET,
        { expiresIn: '7d' }
    );
}

function resetDeliveries() {
    deliveries.whatsapp.length = 0;
    deliveries.email.length = 0;
}

module.exports = {
    deliveries,
    users,
    startServer,
    stopServer,
    request,
    seedUser,
    tokenFor,
    resetDeliveries,
};
