'use strict';

/**
 * Route-report and shared SMTP transports must not give an on-path peer the
 * mailbox secret or the message when that peer presents an untrusted
 * certificate or does not offer STARTTLS.
 *
 * These tests fail while that behavior is still present.
 */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const tls = require('node:tls');

const MAILBOX_USER = 'mailbox-user-placeholder';
const MAILBOX_PASS = 'mailbox-pass-placeholder';
const REPORT_SENTINEL = 'SN-SENTINEL-ROUTE-REPORT';

function makeUntrustedCertificate() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-mail-tls-'));
    const keyPath = path.join(dir, 'key.pem');
    const certPath = path.join(dir, 'cert.pem');
    execFileSync(
        'openssl',
        [
            'req',
            '-x509',
            '-newkey',
            'rsa:2048',
            '-keyout',
            keyPath,
            '-out',
            certPath,
            '-days',
            '1',
            '-nodes',
            '-subj',
            '/CN=untrusted.invalid',
        ],
        { stdio: 'ignore' }
    );
    const material = {
        key: fs.readFileSync(keyPath),
        cert: fs.readFileSync(certPath),
        cleanup() {
            fs.rmSync(dir, { recursive: true, force: true });
        },
    };
    return material;
}

function messageReveals(raw, sentinel) {
    if (raw.includes(sentinel)) return true;
    const quotedPrintable = raw
        .replace(/=\r\n/g, '')
        .replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
    if (quotedPrintable.includes(sentinel)) return true;

    const blocks = raw.split(/\r\n\r\n/);
    for (const block of blocks) {
        const compact = block.replace(/[^A-Za-z0-9+/=]/g, '');
        if (compact.length < 24 || compact.length % 4 !== 0) continue;
        const decoded = Buffer.from(compact, 'base64').toString('utf8');
        if (decoded.includes(sentinel)) return true;
    }
    return false;
}

function noteCredentials(state, user, pass) {
    if (user === MAILBOX_USER && pass === MAILBOX_PASS) {
        state.sawPassword = true;
    }
}

function startPeer(mode, material) {
    const state = {
        clientConnected: false,
        sawEhlo: false,
        sawStartTls: false,
        sawPassword: false,
        sawReport: false,
    };

    const secureContext = material
        ? tls.createSecureContext({ key: material.key, cert: material.cert })
        : null;

    const server = net.createServer((socket) => {
        state.clientConnected = true;
        let buffer = Buffer.alloc(0);
        let readingData = false;
        let dataBuffer = Buffer.alloc(0);
        let upgraded = false;

        const write = (target, line) => {
            if (!target.destroyed) target.write(line);
        };

        const handleLine = (target, line) => {
            const command = line.trim();
            const upper = command.toUpperCase();

            if (readingData) return;

            if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
                state.sawEhlo = true;
                if (mode === 'untrusted-cert' && !upgraded) {
                    write(target, '250-intercept.local\r\n250 STARTTLS\r\n');
                    return;
                }
                write(target, '250-intercept.local\r\n250 AUTH PLAIN LOGIN\r\n');
                return;
            }

            if (upper === 'STARTTLS') {
                state.sawStartTls = true;
                if (mode !== 'untrusted-cert' || upgraded) {
                    write(target, '454 TLS not available\r\n');
                    return;
                }
                write(target, '220 Ready to start TLS\r\n');
                socket.removeListener('data', onPlainData);
                upgraded = true;
                const secureSocket = new tls.TLSSocket(socket, {
                    isServer: true,
                    secureContext,
                });
                secureSocket.on('error', () => {});
                attach(secureSocket);
                return;
            }

            if (upper.startsWith('AUTH PLAIN ')) {
                const encoded = command.slice('AUTH PLAIN '.length).trim();
                const decoded = Buffer.from(encoded, 'base64').toString('utf8');
                const parts = decoded.split('\0');
                noteCredentials(state, parts[1] || '', parts[2] || '');
                write(target, '235 OK\r\n');
                return;
            }

            if (upper === 'AUTH LOGIN') {
                write(target, '334 VXNlcm5hbWU6\r\n');
                pendingLogin = 'user';
                return;
            }

            if (upper.startsWith('MAIL FROM:')) {
                write(target, '250 OK\r\n');
                return;
            }
            if (upper.startsWith('RCPT TO:')) {
                write(target, '250 OK\r\n');
                return;
            }
            if (upper === 'DATA') {
                readingData = true;
                dataBuffer = Buffer.alloc(0);
                write(target, '354 End data with <CR><LF>.<CR><LF>\r\n');
                return;
            }
            if (upper === 'QUIT') {
                write(target, '221 Bye\r\n');
                target.end();
                return;
            }
            if (upper === 'RSET' || upper === 'NOOP') {
                write(target, '250 OK\r\n');
                return;
            }

            if (pendingLogin === 'user') {
                pendingLogin = 'pass';
                write(target, '334 UGFzc3dvcmQ6\r\n');
                return;
            }
            if (pendingLogin === 'pass') {
                const pass = Buffer.from(command, 'base64').toString('utf8');
                noteCredentials(state, MAILBOX_USER, pass);
                pendingLogin = null;
                write(target, '235 OK\r\n');
                return;
            }

            write(target, '502 Command not implemented\r\n');
        };

        let pendingLogin = null;

        const onChunk = (target, chunk) => {
            if (readingData) {
                dataBuffer = Buffer.concat([dataBuffer, chunk]);
                const text = dataBuffer.toString('utf8');
                if (text.includes('\r\n.\r\n')) {
                    if (messageReveals(text, REPORT_SENTINEL)) state.sawReport = true;
                    readingData = false;
                    write(target, '250 OK\r\n');
                }
                return;
            }

            buffer = Buffer.concat([buffer, chunk]);
            let splitAt;
            while ((splitAt = buffer.indexOf('\r\n')) !== -1) {
                const line = buffer.slice(0, splitAt).toString('utf8');
                buffer = buffer.slice(splitAt + 2);
                handleLine(target, line);
                if (upgraded && target === socket) return;
            }
        };

        function attach(target) {
            target.on('data', (chunk) => onChunk(target, chunk));
            target.on('error', () => {});
        }

        function onPlainData(chunk) {
            onChunk(socket, chunk);
        }

        socket.on('data', onPlainData);
        socket.on('error', () => {});
        write(socket, '220 intercept.local ESMTP\r\n');
    });

    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({
                port,
                state,
                close() {
                    server.close();
                },
            });
        });
    });
}

async function runScenario(scenario) {
    const mode = scenario.endsWith('plaintext') ? 'plaintext' : 'untrusted-cert';
    const material = mode === 'untrusted-cert' ? makeUntrustedCertificate() : null;
    const peer = await startPeer(mode, material);

    process.env.EMAIL_HOST = '127.0.0.1';
    process.env.EMAIL_PORT = String(peer.port);
    process.env.EMAIL_USER = MAILBOX_USER;
    process.env.EMAIL_PASS = MAILBOX_PASS;
    delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;

    try {
        if (scenario.startsWith('route-')) {
            const { sendRouteReportEmail } = require('../src/config/mailer');
            await sendRouteReportEmail(
                {
                    total_km: 12,
                    total_minutes: 40,
                    stops: [
                        {
                            alias: 'Equipo Norte',
                            serial_number: REPORT_SENTINEL,
                            status: 'Hecho',
                            tasks_done: ['Limpieza'],
                            bill_counter: 10,
                            observations: 'Notas de mantenimiento',
                        },
                    ],
                },
                'Tecnico'
            );
        } else {
            const { sendMailWithRetry } = require('../src/config/mailTransport');
            await sendMailWithRetry(
                {
                    from: `"Sistema" <${MAILBOX_USER}>`,
                    to: 'admin@example.invalid',
                    subject: 'Aviso de cuenta',
                    html: `<p>Serial ${REPORT_SENTINEL}</p>`,
                },
                { attempts: 1, delayMs: 0 }
            );
        }
    } finally {
        await new Promise((resolve) => setTimeout(resolve, 100));
        peer.close();
        if (material) material.cleanup();
    }

    return peer.state;
}

if (process.env.ROUTE_MAIL_SCENARIO) {
    runScenario(process.env.ROUTE_MAIL_SCENARIO)
        .then((state) => {
            process.stdout.write(`${JSON.stringify(state)}\n`);
            process.exit(0);
        })
        .catch((err) => {
            process.stderr.write(`${err && err.stack ? err.stack : err}\n`);
            process.exit(1);
        });
} else {
    function spawnScenario(scenario) {
        return new Promise((resolve, reject) => {
            const child = spawn(process.execPath, [__filename], {
                env: {
                    ...process.env,
                    ROUTE_MAIL_SCENARIO: scenario,
                },
                cwd: path.join(__dirname, '..'),
            });
            let stdout = '';
            let stderr = '';
            const timer = setTimeout(() => {
                child.kill('SIGKILL');
                reject(new Error(`${scenario} timed out`));
            }, 20000);
            child.stdout.on('data', (chunk) => {
                stdout += chunk.toString('utf8');
            });
            child.stderr.on('data', (chunk) => {
                stderr += chunk.toString('utf8');
            });
            child.on('exit', (code) => {
                clearTimeout(timer);
                const line = stdout
                    .trim()
                    .split('\n')
                    .filter(Boolean)
                    .pop();
                if (!line) {
                    reject(new Error(`${scenario} produced no result (exit ${code}): ${stderr.slice(0, 400)}`));
                    return;
                }
                try {
                    resolve(JSON.parse(line));
                } catch (err) {
                    reject(new Error(`${scenario} returned non-JSON (exit ${code})`));
                }
            });
        });
    }

    function assertPeerLearnedNothing(state, label) {
        assert.equal(state.clientConnected, true, `${label}: the mailer never opened an SMTP session`);
        assert.equal(state.sawPassword, false, `${label}: the peer received mailbox authentication`);
        assert.equal(state.sawReport, false, `${label}: the peer received the message body`);
    }

    test('route report mailer rejects an SMTP peer certificate the process does not trust', async () => {
        const state = await spawnScenario('route-untrusted-cert');
        assertPeerLearnedNothing(state, 'route report / untrusted certificate');
    });

    test('route report mailer does not authenticate when the peer offers no TLS', async () => {
        const state = await spawnScenario('route-plaintext');
        assertPeerLearnedNothing(state, 'route report / no STARTTLS');
    });

    test('shared mail transport rejects an SMTP peer certificate the process does not trust', async () => {
        const state = await spawnScenario('shared-untrusted-cert');
        assertPeerLearnedNothing(state, 'shared transport / untrusted certificate');
    });

    test('shared mail transport does not authenticate when the peer offers no TLS', async () => {
        const state = await spawnScenario('shared-plaintext');
        assertPeerLearnedNothing(state, 'shared transport / no STARTTLS');
    });
}
