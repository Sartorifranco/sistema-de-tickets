/**
 * Spec for the cleartext production login finding.
 *
 * These tests fail while the API accepts credential-bearing requests on a
 * cleartext TCP socket and publishes HTTP origins for the public host.
 * They pass once that host is HTTPS-only: the listener no longer completes
 * login, refresh, bearer replay, registration, password setup, or account
 * activation on cleartext HTTP (TLS, or an HTTPS redirect / 426), and the
 * client and published production origins use https.
 *
 * Run:
 *   node --experimental-strip-types --test backend/test/cleartext-login.test.js
 */
const assert = require('node:assert/strict');
const { describe, it, before, after } = require('node:test');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const backendDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(backendDir, '..');
const PLACEHOLDER_PASSWORD = 'placeholder-password';
const PLACEHOLDER_JWT_SECRET = 'placeholder-jwt-secret';
const PLACEHOLDER_DB_PASSWORD = 'placeholder-db-password';
const DB_NAME = 'ticket_system_cleartext_test';
const DB_USER = 'cleartext_test';
const LOGIN_EMAIL = 'cleartext-login@example.com';
const REGISTER_EMAIL = 'cleartext-register@example.com';
const SUPPLIER_EMAIL = 'cleartext-supplier@example.com';
const ACTIVATE_EMAIL = 'cleartext-activate@example.com';
const PLACEHOLDER_INVITATION = 'placeholder-invitation';
const PLACEHOLDER_ACTIVATION = 'placeholder-activation';
const PRODUCTION_ORIGIN = 'http://bacarsa.dyndns.org:8001';

let server;
let port;
let userId;
let serverLog = '';

function mysql(sql) {
    execFileSync('sudo', ['mysql', '-e', sql], { encoding: 'utf8' });
}

function readText(relativeToRepo) {
    return fs.readFileSync(path.join(repoDir, relativeToRepo), 'utf8');
}

function headerValue(headers, name) {
    const match = headers.match(new RegExp(`^${name}:\\s*(.+)$`, 'im'));
    return match ? match[1].trim() : '';
}

function rawHttp(request) {
    const payload = request.body === undefined ? null : JSON.stringify(request.body);
    return new Promise((resolve) => {
        let settled = false;
        let encrypted = false;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            resolve(result);
        };
        const req = http.request(
            {
                host: '127.0.0.1',
                port,
                method: request.method,
                path: request.path,
                headers: {
                    Host: 'bacarsa.dyndns.org',
                    Origin: PRODUCTION_ORIGIN,
                    Connection: 'close',
                    ...(payload
                        ? {
                            'Content-Type': 'application/json',
                            'Content-Length': String(Buffer.byteLength(payload)),
                        }
                        : {}),
                    ...request.headers,
                },
            },
            (res) => {
                const chunks = [];
                encrypted = Boolean(res.socket && res.socket.encrypted);
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    const body = Buffer.concat(chunks).toString('utf8');
                    let json = null;
                    try {
                        json = JSON.parse(body);
                    } catch {
                        json = null;
                    }
                    const headers = Object.entries(res.headers)
                        .map(([key, value]) => `${key}: ${value}`)
                        .join('\r\n');
                    finish({
                        status: res.statusCode || 0,
                        json,
                        headers,
                        body,
                        transportError: false,
                        errorCode: null,
                        encrypted,
                    });
                });
            }
        );
        req.on('socket', (socket) => {
            encrypted = Boolean(socket.encrypted);
        });
        req.on('error', (err) => {
            finish({
                status: 0,
                json: null,
                headers: '',
                body: '',
                transportError: true,
                errorCode: err.code || err.message,
                encrypted,
            });
        });
        req.setTimeout(8000, () => {
            req.destroy(Object.assign(new Error('timeout'), { code: 'TIMEOUT' }));
        });
        req.end(payload || undefined);
    });
}

function isTransportClosed(exchange) {
    if (exchange.encrypted) return true;
    if (exchange.status === 0) {
        return exchange.errorCode !== 'ECONNREFUSED'
            && exchange.errorCode !== 'ENOTFOUND'
            && exchange.errorCode !== 'TIMEOUT';
    }
    if ([301, 302, 307, 308].includes(exchange.status)) {
        return headerValue(exchange.headers, 'location').startsWith('https://');
    }
    if (exchange.status === 426) return true;
    const message = String(exchange.json?.message || '');
    return exchange.status === 403 && /https|tls|ssl/i.test(message);
}

function assertCleartextClosed(exchange, label) {
    const issuedToken = Boolean(exchange.json && (exchange.json.token || exchange.json.refreshToken));
    assert.equal(issuedToken, false, `${label}: cleartext response issued a bearer token`);
    assert.equal(
        exchange.status === 200 || exchange.status === 201,
        false,
        `${label}: cleartext request was accepted with status ${exchange.status}`
    );
    assert.equal(
        isTransportClosed(exchange),
        true,
        `${label}: cleartext auth request was processed (status ${exchange.status}) instead of requiring HTTPS`
    );
}

describe('cleartext production login', { concurrency: false }, () => {
    before(async () => {
        const bcrypt = require('bcryptjs');
        const passwordHash = bcrypt.hashSync(PLACEHOLDER_PASSWORD, 4);

        mysql(`
            CREATE DATABASE IF NOT EXISTS ${DB_NAME};
            CREATE USER IF NOT EXISTS '${DB_USER}'@'127.0.0.1' IDENTIFIED BY '${PLACEHOLDER_DB_PASSWORD}';
            CREATE USER IF NOT EXISTS '${DB_USER}'@'localhost' IDENTIFIED BY '${PLACEHOLDER_DB_PASSWORD}';
            GRANT ALL PRIVILEGES ON ${DB_NAME}.* TO '${DB_USER}'@'127.0.0.1';
            GRANT ALL PRIVILEGES ON ${DB_NAME}.* TO '${DB_USER}'@'localhost';
            FLUSH PRIVILEGES;
            USE ${DB_NAME};
            CREATE TABLE IF NOT EXISTS companies (
                id INT NOT NULL AUTO_INCREMENT,
                name VARCHAR(255) NULL,
                PRIMARY KEY (id)
            ) ENGINE=InnoDB;
            CREATE TABLE IF NOT EXISTS users (
                id INT NOT NULL AUTO_INCREMENT,
                username VARCHAR(255) NULL,
                email VARCHAR(255) NULL,
                password VARCHAR(255) NULL,
                role VARCHAR(50) NULL,
                company_id INT NULL,
                department_id INT NULL,
                first_name VARCHAR(255) NULL,
                last_name VARCHAR(255) NULL,
                is_active TINYINT(1) NOT NULL DEFAULT 1,
                is_super_admin TINYINT(1) NOT NULL DEFAULT 0,
                activation_token VARCHAR(255) NULL,
                activation_token_expires DATETIME NULL,
                supplier_invitation_token VARCHAR(255) NULL,
                supplier_invitation_expires DATETIME NULL,
                fcm_token TEXT NULL,
                PRIMARY KEY (id)
            ) ENGINE=InnoDB;
            CREATE TABLE IF NOT EXISTS user_permissions (
                user_id INT NOT NULL,
                permission_key VARCHAR(64) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, permission_key)
            ) ENGINE=InnoDB;
        `);
        mysql(`
            USE ${DB_NAME};
            DELETE FROM user_permissions;
            DELETE FROM users;
            INSERT INTO users (username, email, password, role, is_active, is_super_admin)
            VALUES ('cleartextlogin', '${LOGIN_EMAIL}', '${passwordHash}', 'client', 1, 0);
            INSERT INTO users (
                username, email, password, role, is_active,
                supplier_invitation_token, supplier_invitation_expires
            ) VALUES (
                'cleartextsupplier', '${SUPPLIER_EMAIL}', '${passwordHash}', 'supplier', 0,
                '${PLACEHOLDER_INVITATION}', DATE_ADD(NOW(), INTERVAL 1 DAY)
            );
            INSERT INTO users (
                username, email, password, role, is_active,
                activation_token, activation_token_expires
            ) VALUES (
                'cleartextactivate', '${ACTIVATE_EMAIL}', '${passwordHash}', 'client', 0,
                '${PLACEHOLDER_ACTIVATION}', DATE_ADD(NOW(), INTERVAL 1 DAY)
            );
        `);
        const idText = execFileSync(
            'sudo',
            ['mysql', '-N', '-e', `SELECT id FROM ${DB_NAME}.users WHERE email='${LOGIN_EMAIL}'`],
            { encoding: 'utf8' }
        );
        userId = Number(idText.trim());
        assert.ok(userId > 0, 'fixture user was not inserted');

        port = await new Promise((resolve, reject) => {
            const probe = net.createServer();
            probe.listen(0, '127.0.0.1', () => {
                const chosen = probe.address().port;
                probe.close(() => resolve(chosen));
            });
            probe.on('error', reject);
        });

        server = spawn(process.execPath, ['src/app.js'], {
            cwd: backendDir,
            env: {
                ...process.env,
                PORT: String(port),
                NODE_ENV: 'production',
                DB_HOST: '127.0.0.1',
                DB_USER,
                DB_PASSWORD: PLACEHOLDER_DB_PASSWORD,
                DB_NAME,
                DB_PORT: '3306',
                JWT_SECRET: PLACEHOLDER_JWT_SECRET,
                JWT_EXPIRES_IN: '1d',
                FRONTEND_URL: PRODUCTION_ORIGIN,
                FIREBASE_CREDENTIALS: '',
                EMAIL_HOST: '',
                EMAIL_USER: '',
                EMAIL_PASS: '',
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        server.stdout.on('data', (chunk) => {
            serverLog += chunk.toString();
        });
        server.stderr.on('data', (chunk) => {
            serverLog += chunk.toString();
        });

        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                reject(new Error(`server did not listen\n${serverLog.slice(-2000)}`));
            }, 45000);
            const onData = (chunk) => {
                if (chunk.toString().includes('Conectado a la base de datos')) {
                    clearTimeout(timer);
                    resolve();
                }
            };
            server.stdout.on('data', onData);
            server.stderr.on('data', onData);
            server.on('exit', (code) => {
                clearTimeout(timer);
                reject(new Error(`server exited ${code}\n${serverLog.slice(-2000)}`));
            });
        });
    });

    after(() => {
        if (server && !server.killed) {
            server.kill('SIGTERM');
        }
    });

    it('does not publish the public production host over HTTP', () => {
        const files = [
            'backend/src/app.js',
            'backend/src/services/emailService.js',
            'backend/src/services/ticketAuthorizationService.js',
            'backend/.env.example',
            'docs/CONFIGURACION_COMPLETA.md',
        ];
        for (const file of files) {
            assert.equal(
                readText(file).includes('http://bacarsa.dyndns.org'),
                false,
                `${file} still publishes the public host as HTTP`
            );
        }

        const deploy = readText('docs/DEPLOY.md');
        const marker = ':8001 {';
        const start = deploy.indexOf(marker);
        if (start !== -1) {
            const block = deploy.slice(start, deploy.indexOf('\n```', start));
            assert.match(block, /\btls\b/, 'the current Caddy site on port 8001 has no TLS');
        }
    });

    it('sends production login and sockets to an HTTPS origin', async () => {
        const axiosDir = path.join(repoDir, 'frontend/node_modules/axios');
        if (!fs.existsSync(axiosDir)) {
            fs.mkdirSync(path.dirname(axiosDir), { recursive: true });
            fs.symlinkSync(path.join(backendDir, 'node_modules/axios'), axiosDir);
        }

        const previousWindow = globalThis.window;
        const previousBackendUrl = process.env.REACT_APP_BACKEND_URL;
        globalThis.window = {
            location: {
                hostname: 'bacarsa.dyndns.org',
                origin: PRODUCTION_ORIGIN,
                protocol: 'http:',
            },
        };
        process.env.REACT_APP_BACKEND_URL = PRODUCTION_ORIGIN;
        const source = fs.readFileSync(
            path.join(repoDir, 'frontend/src/config/axiosConfig.ts'),
            'utf8'
        ).replace(
            "import axios, { InternalAxiosRequestConfig, AxiosError } from 'axios';",
            "import axios from 'axios';"
        );
        const tempFile = path.join(repoDir, 'frontend/src/config/axiosConfig.cleartext-test.ts');
        fs.writeFileSync(tempFile, source);
        try {
            const mod = await import(pathToFileURL(tempFile).href);
            const pageOrigin = globalThis.window.location.origin;
            const effectiveApi = mod.API_BASE_URL || pageOrigin;
            assert.equal(
                new URL(effectiveApi).protocol,
                'https:',
                'production login is posted to a cleartext origin'
            );
            assert.equal(
                new URL(mod.getSocketUrl()).protocol,
                'https:',
                'production socket.io is opened on a cleartext origin'
            );
        } finally {
            fs.rmSync(tempFile, { force: true });
            globalThis.window = previousWindow;
            if (previousBackendUrl === undefined) delete process.env.REACT_APP_BACKEND_URL;
            else process.env.REACT_APP_BACKEND_URL = previousBackendUrl;
        }
    });

    it('does not email a cleartext production login link when FRONTEND_URL is unset', async () => {
        const nodemailer = require('nodemailer');
        let captured = null;
        nodemailer.createTransport = () => ({
            sendMail: async (options) => {
                captured = options;
                return {};
            },
        });
        const previous = {
            FRONTEND_URL: process.env.FRONTEND_URL,
            EMAIL_HOST: process.env.EMAIL_HOST,
            EMAIL_USER: process.env.EMAIL_USER,
            EMAIL_PASS: process.env.EMAIL_PASS,
        };
        delete process.env.FRONTEND_URL;
        process.env.EMAIL_HOST = '127.0.0.1';
        process.env.EMAIL_USER = 'placeholder@example.com';
        process.env.EMAIL_PASS = 'placeholder-smtp-password';
        try {
            const { sendWelcomeEmail } = require('../src/services/emailService');
            const result = await sendWelcomeEmail('recipient@example.com', 'cleartextlogin');
            assert.equal(result.ok, true);
            const href = String(captured?.html || '').match(/href="([^"]*\/login)"/);
            assert.ok(href, 'welcome email did not include a login link');
            assert.equal(new URL(href[1]).protocol, 'https:');
        } finally {
            for (const [key, value] of Object.entries(previous)) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
        }
    });

    it('does not complete login on a cleartext socket', async () => {
        const exchange = await rawHttp({
            method: 'POST',
            path: '/api/auth/login',
            body: { email: LOGIN_EMAIL, password: PLACEHOLDER_PASSWORD },
        });
        assertCleartextClosed(exchange, 'login');
    });

    it('does not renew a session on a cleartext socket', async () => {
        const jwt = require('jsonwebtoken');
        const refreshToken = jwt.sign(
            { id: userId, type: 'refresh' },
            PLACEHOLDER_JWT_SECRET,
            { expiresIn: '30d' }
        );
        const exchange = await rawHttp({
            method: 'POST',
            path: '/api/auth/refresh',
            body: { refreshToken },
        });
        assertCleartextClosed(exchange, 'refresh');
    });

    it('does not accept a bearer token replayed on a cleartext socket', async () => {
        const jwt = require('jsonwebtoken');
        const token = jwt.sign(
            { id: userId, role: 'client', company_id: null, department_id: null },
            PLACEHOLDER_JWT_SECRET,
            { expiresIn: '7d' }
        );
        const exchange = await rawHttp({
            method: 'GET',
            path: '/api/auth/me',
            headers: { Authorization: `Bearer ${token}` },
        });
        assertCleartextClosed(exchange, 'bearer replay');
        assert.notEqual(exchange.json?.success, true, 'bearer replay returned the signed-in user');
    });

    it('does not register a password on a cleartext socket', async () => {
        const registered = await rawHttp({
            method: 'POST',
            path: '/api/auth/register',
            body: {
                firstName: 'Clear',
                lastName: 'Text',
                email: REGISTER_EMAIL,
                password: PLACEHOLDER_PASSWORD,
                company_id: 1,
                department_id: 1,
            },
        });
        assertCleartextClosed(registered, 'register');
    });

    it('does not set a password from an invitation on a cleartext socket', async () => {
        const invitation = await rawHttp({
            method: 'POST',
            path: '/api/auth/supplier-set-password',
            body: { token: PLACEHOLDER_INVITATION, password: PLACEHOLDER_PASSWORD },
        });
        assertCleartextClosed(invitation, 'supplier set-password');
    });

    it('does not activate an account on a cleartext socket', async () => {
        const activation = await rawHttp({
            method: 'POST',
            path: '/api/auth/activate',
            body: { token: PLACEHOLDER_ACTIVATION },
        });
        assertCleartextClosed(activation, 'activate account');
    });

    it('does not complete a socket.io handshake on a cleartext socket', async () => {
        const exchange = await rawHttp({
            method: 'GET',
            path: '/socket.io/?EIO=4&transport=polling',
        });
        assertCleartextClosed(exchange, 'socket.io');
    });
});
