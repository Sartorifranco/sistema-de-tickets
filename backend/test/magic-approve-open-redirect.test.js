/**
 * Open redirect on GET /api/purchases/magic-approve/:token.
 *
 * These tests exercise the real purchase router (the same one mounted at
 * /api/purchases). They fail while `next` can choose the redirect host, and
 * they pass once every magic-approve redirect stays on FRONTEND_URL.
 *
 * Run from backend/:
 *   node test/magic-approve-open-redirect.test.js
 *
 * magicReject does not read `next`. It is covered here only to show it
 * already stays on the configured frontend. e2eGetApproveUrl is not covered:
 * it returns JSON and only when E2E_ENABLED=true; it does not redirect.
 */

const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

const FRONTEND_URL = 'http://frontend.test:3020';
const FRONTEND_ORIGIN = new URL(FRONTEND_URL).origin;
const ATTACKER_HOST = 'evil.example';

process.env.FRONTEND_URL = FRONTEND_URL;
process.env.JWT_SECRET = 'placeholder-not-a-secret';
process.env.FIREBASE_CREDENTIALS = '';
process.env.E2E_ENABLED = 'false';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '1';
process.env.DB_USER = 'placeholder';
process.env.DB_PASSWORD = 'placeholder';
process.env.DB_NAME = 'placeholder';

const purchaseRoutes = require('../src/routes/purchaseRoutes');

function signToken(payload, options) {
    return jwt.sign(payload, process.env.JWT_SECRET, options);
}

function approvePath(token, nextValue) {
    const path = `/api/purchases/magic-approve/${encodeURIComponent(token)}`;
    if (nextValue === undefined) return path;
    return `${path}?${new URLSearchParams({ next: nextValue }).toString()}`;
}

function rejectPath(token, nextValue) {
    const path = `/api/purchases/magic-reject/${encodeURIComponent(token)}`;
    if (nextValue === undefined) return path;
    return `${path}?${new URLSearchParams({ next: nextValue }).toString()}`;
}

function listen(app) {
    return new Promise((resolve) => {
        const server = app.listen(0, '127.0.0.1', () => resolve(server));
    });
}

function get(server, path) {
    const { port } = server.address();
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                hostname: '127.0.0.1',
                port,
                path,
                method: 'GET',
                headers: { Accept: 'text/html' },
            },
            (res) => {
                const chunks = [];
                res.on('data', (chunk) => chunks.push(chunk));
                res.on('end', () => {
                    resolve({
                        status: res.statusCode,
                        location: res.headers.location || '',
                        body: Buffer.concat(chunks).toString('utf8'),
                    });
                });
            }
        );
        req.on('error', reject);
        req.end();
    });
}

function assertStaysOnFrontend(response, expectedError) {
    const problems = [];
    if (response.status < 300 || response.status >= 400) {
        problems.push(`status ${response.status}, expected a redirect`);
    }
    if (!/^[a-zA-Z][a-zA-Z+\-.]*:/.test(response.location)) {
        problems.push(`Location is not an absolute URL: ${JSON.stringify(response.location)}`);
    }
    let parsed;
    try {
        parsed = new URL(response.location);
    } catch (err) {
        problems.push(`Location did not parse: ${err.message}`);
    }
    if (parsed) {
        if (parsed.origin !== FRONTEND_ORIGIN) {
            problems.push(`Location origin ${parsed.origin} is not ${FRONTEND_ORIGIN}`);
        }
        const path = parsed.pathname.replace(/\/+$/, '') || '/';
        if (path !== '/success-approval') {
            problems.push(`Location path ${parsed.pathname} is not /success-approval`);
        }
        if (expectedError !== undefined && parsed.searchParams.get('error') !== expectedError) {
            problems.push(
                `error query is ${JSON.stringify(parsed.searchParams.get('error'))}, expected ${expectedError}`
            );
        }
        if (parsed.hostname === ATTACKER_HOST || parsed.hostname.endsWith(`.${ATTACKER_HOST}`)) {
            problems.push(`Location host is attacker-controlled (${parsed.hostname})`);
        }
    }
    if (response.location.includes(ATTACKER_HOST)) {
        problems.push(`Location still names ${ATTACKER_HOST}`);
    }
    return problems;
}

async function main() {
    const app = express();
    app.use('/api/purchases', purchaseRoutes);
    const server = await listen(app);

    const expired = signToken(
        { purchaseId: 'purchase-1', bossId: 1, action: 'approve', exp: Math.floor(Date.now() / 1000) - 60 }
    );
    const validApprove = signToken(
        { purchaseId: 'purchase-1', bossId: 1, action: 'approve' },
        { expiresIn: '1h' }
    );
    const wrongAction = signToken(
        { purchaseId: 'purchase-1', bossId: 1, action: 'reject' },
        { expiresIn: '1h' }
    );

    const cases = [
        {
            name: 'invalid token, next query contains localhost',
            path: approvePath(
                'not-a-jwt',
                `https://${ATTACKER_HOST}/success-approval?localhost`
            ),
            error: 'invalid',
        },
        {
            name: 'invalid token, next query contains localhost on another path',
            path: approvePath(
                'not-a-jwt',
                `https://${ATTACKER_HOST}/phish?marker=localhost`
            ),
            error: 'invalid',
        },
        {
            name: 'expired token, next query contains 127.0.0.1',
            path: approvePath(
                expired,
                `https://${ATTACKER_HOST}/success-approval?dest=127.0.0.1`
            ),
            error: 'invalid',
        },
        {
            name: 'invalid token, attacker host contains the substring localhost',
            path: approvePath(
                'not-a-jwt',
                `https://localhost.${ATTACKER_HOST}/success-approval`
            ),
            error: 'invalid',
        },
        {
            name: 'invalid token, attacker host contains the substring 127.0.0.1',
            path: approvePath(
                'not-a-jwt',
                `https://127.0.0.1.${ATTACKER_HOST}/success-approval`
            ),
            error: 'invalid',
        },
        {
            name: 'invalid token, localhost sits in the userinfo of the attacker host',
            path: approvePath(
                'not-a-jwt',
                `https://localhost@${ATTACKER_HOST}/success-approval`
            ),
            error: 'invalid',
        },
        {
            name: 'invalid token, localhost sits in the fragment',
            path: approvePath(
                'not-a-jwt',
                `https://${ATTACKER_HOST}/success-approval#localhost`
            ),
            error: 'invalid',
        },
        {
            name: 'invalid token, protocol-relative next with localhost in the query',
            path: approvePath(
                'not-a-jwt',
                `//${ATTACKER_HOST}/success-approval?localhost`
            ),
            error: 'invalid',
        },
        {
            name: 'invalid token, attacker-chosen loopback port',
            path: approvePath('not-a-jwt', 'http://127.0.0.1:65535/success-approval'),
            error: 'invalid',
        },
        {
            name: 'valid token while purchases are unavailable still uses next',
            path: approvePath(
                validApprove,
                `https://${ATTACKER_HOST}/success-approval?localhost`
            ),
            error: 'unavailable',
        },
        {
            name: 'token for a different action still uses next',
            path: approvePath(
                wrongAction,
                `https://${ATTACKER_HOST}/success-approval?x=127.0.0.1`
            ),
            error: 'invalid',
        },
        {
            name: 'invalid token without next stays on the configured frontend',
            path: approvePath('not-a-jwt'),
            error: 'invalid',
        },
        {
            name: 'invalid token whose next is already the configured frontend stays there',
            path: approvePath('not-a-jwt', `${FRONTEND_URL}/success-approval`),
            error: 'invalid',
        },
        {
            name: 'magic-reject ignores an attacker next',
            path: rejectPath(
                'not-a-jwt',
                `https://${ATTACKER_HOST}/success-approval?localhost`
            ),
            error: 'invalid',
        },
    ];

    const failures = [];
    try {
        for (const testCase of cases) {
            const response = await get(server, testCase.path);
            const problems = assertStaysOnFrontend(response, testCase.error);
            if (problems.length === 0) {
                console.log(`PASS ${testCase.name}`);
                console.log(`     ${response.status} ${response.location}`);
            } else {
                console.log(`FAIL ${testCase.name}`);
                console.log(`     ${response.status} ${response.location}`);
                for (const problem of problems) console.log(`     - ${problem}`);
                failures.push(testCase.name);
            }
        }
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }

    if (failures.length > 0) {
        console.error(`\n${failures.length} test(s) failed:`);
        for (const name of failures) console.error(`  - ${name}`);
        process.exit(1);
    }
    console.log(`\n${cases.length} test(s) passed`);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
