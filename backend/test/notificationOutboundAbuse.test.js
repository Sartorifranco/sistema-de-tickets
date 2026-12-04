/**
 * Spec for outbound abuse on the notification test endpoints.
 *
 * These tests fail while a signed-in non-administrator can make the company
 * mail or WhatsApp account deliver a test message to a recipient taken from
 * the request body. They pass once those endpoints are limited to
 * administrators, a body recipient is ignored, and only the caller's saved
 * contact can be used.
 *
 * POST /api/notifications/test (push) is not part of this bug: it addresses
 * only the caller's own push subscription.
 */
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const {
    deliveries,
    startServer,
    stopServer,
    request,
    seedUser,
    tokenFor,
    resetDeliveries,
} = require('./helpers/notificationOutboundHarness');

const ATTACKER_PHONE = '+54 9 11 4444-0199';
const ATTACKER_PHONE_DIGITS = '5491144440199';
const SAVED_PHONE = '+54 9 11 5555-0101';
const SAVED_PHONE_TO = 'whatsapp:+5491155550101';
const COMPANY_WHATSAPP_FROM = 'whatsapp:+15550001111';
const ATTACKER_EMAIL = 'victim.chosen@example.test';
const COMPANY_MAIL_FROM = 'MAIL FROM:<compras@example.test>';

const NON_ADMIN_ROLES = ['client', 'agent', 'boss', 'purchasing', 'supplier'];

function whatsappSince(start) {
    return deliveries.whatsapp.slice(start);
}

function emailSince(start) {
    return deliveries.email.slice(start);
}

function whatsappToAttacker(ops) {
    return ops.filter((op) => String(op.data.To || '').includes(ATTACKER_PHONE_DIGITS));
}

function emailToAttacker(ops) {
    return ops.filter((op) => op.rcptTo.some((rcpt) => rcpt.includes(ATTACKER_EMAIL)));
}

describe('notification test endpoints refuse attacker-chosen recipients', { concurrency: 1 }, () => {
    before(async () => {
        await startServer();
    });

    after(async () => {
        await stopServer();
    });

    test('anonymous callers cannot send a test WhatsApp or email', async () => {
        resetDeliveries();
        const whatsapp = await request({
            method: 'POST',
            path: '/api/notifications/test-whatsapp',
            body: { phoneNumber: ATTACKER_PHONE },
        });
        const email = await request({
            method: 'POST',
            path: '/api/notifications/test-email',
            body: { email: ATTACKER_EMAIL },
        });
        assert.equal(whatsapp.status, 401);
        assert.equal(email.status, 401);
        assert.equal(deliveries.whatsapp.length, 0);
        assert.equal(deliveries.email.length, 0);
    });

    test('public registration yields a client that cannot send a test to a chosen phone or email', async () => {
        resetDeliveries();
        const registered = await request({
            method: 'POST',
            path: '/api/auth/register',
            body: {
                firstName: 'Public',
                lastName: 'Client',
                email: 'public.client@example.test',
                password: 'placeholder-password',
                company_id: 1,
                department_id: 1,
            },
        });
        assert.equal(registered.status, 201, registered.text);

        const login = await request({
            method: 'POST',
            path: '/api/auth/login',
            body: {
                email: 'public.client@example.test',
                password: 'placeholder-password',
            },
        });
        assert.equal(login.status, 200, login.text);
        assert.equal(login.json.user.role, 'client');
        const token = login.json.token;

        const waStart = deliveries.whatsapp.length;
        const mailStart = deliveries.email.length;
        const whatsapp = await request({
            method: 'POST',
            path: '/api/notifications/test-whatsapp',
            token,
            body: { phoneNumber: ATTACKER_PHONE },
        });
        const email = await request({
            method: 'POST',
            path: '/api/notifications/test-email',
            token,
            body: { email: ATTACKER_EMAIL },
        });

        const waOps = whatsappSince(waStart);
        const mailOps = emailSince(mailStart);
        assert.equal(waOps.length, 0, `WhatsApp POST salió igual: ${JSON.stringify(waOps)}`);
        assert.equal(mailOps.length, 0, `SMTP salió igual: ${JSON.stringify(mailOps)}`);
        assert.equal(whatsappToAttacker(waOps).length, 0);
        assert.equal(emailToAttacker(mailOps).length, 0);
        assert.equal(whatsapp.status, 403, whatsapp.text);
        assert.equal(email.status, 403, email.text);
    });

    for (const role of NON_ADMIN_ROLES) {
        test(`${role} with no saved contact cannot deliver a test to a body recipient`, async () => {
            const user = seedUser({
                username: `${role}.nosaved`,
                email: null,
                role,
                notification_email: null,
                whatsapp_number: null,
            });
            const token = tokenFor(user);
            resetDeliveries();

            const whatsapp = await request({
                method: 'POST',
                path: '/api/notifications/test-whatsapp',
                token,
                body: { phoneNumber: ATTACKER_PHONE },
            });
            const email = await request({
                method: 'POST',
                path: '/api/notifications/test-email',
                token,
                body: { email: ATTACKER_EMAIL },
            });

            assert.equal(deliveries.whatsapp.length, 0, JSON.stringify(deliveries.whatsapp));
            assert.equal(deliveries.email.length, 0, JSON.stringify(deliveries.email));
            assert.equal(whatsappToAttacker(deliveries.whatsapp).length, 0);
            assert.equal(emailToAttacker(deliveries.email).length, 0);
            assert.equal(whatsapp.status, 403, whatsapp.text);
            assert.equal(email.status, 403, email.text);
        });

        test(`${role} cannot use the company channel even when a saved contact exists`, async () => {
            const user = seedUser({
                username: `${role}.saved`,
                email: `${role}.saved@example.test`,
                role,
                whatsapp_number: SAVED_PHONE,
                notification_email: `${role}.saved.notify@example.test`,
            });
            const token = tokenFor(user);
            resetDeliveries();

            const whatsapp = await request({
                method: 'POST',
                path: '/api/notifications/test-whatsapp',
                token,
                body: { phoneNumber: ATTACKER_PHONE },
            });
            const email = await request({
                method: 'POST',
                path: '/api/notifications/test-email',
                token,
                body: { email: ATTACKER_EMAIL },
            });

            assert.equal(whatsapp.status, 403, whatsapp.text);
            assert.equal(email.status, 403, email.text);
            assert.equal(deliveries.whatsapp.length, 0, JSON.stringify(deliveries.whatsapp));
            assert.equal(deliveries.email.length, 0, JSON.stringify(deliveries.email));
        });
    }

    test('a client token whose payload claims admin is still not an administrator', async () => {
        const user = seedUser({
            username: 'client.spoof',
            email: 'client.spoof@example.test',
            role: 'client',
        });
        const token = tokenFor(user, 'admin');
        resetDeliveries();
        const whatsapp = await request({
            method: 'POST',
            path: '/api/notifications/test-whatsapp',
            token,
            body: { phoneNumber: ATTACKER_PHONE },
        });
        assert.equal(whatsapp.status, 403, whatsapp.text);
        assert.equal(deliveries.whatsapp.length, 0, JSON.stringify(deliveries.whatsapp));
    });

    test('an administrator with no saved contact does not deliver to the body phone or email', async () => {
        const admin = seedUser({
            username: 'admin.nocontact',
            email: null,
            role: 'admin',
            notification_email: null,
            whatsapp_number: null,
        });
        const token = tokenFor(admin);
        resetDeliveries();

        const whatsapp = await request({
            method: 'POST',
            path: '/api/notifications/test-whatsapp',
            token,
            body: { phoneNumber: ATTACKER_PHONE },
        });
        const email = await request({
            method: 'POST',
            path: '/api/notifications/test-email',
            token,
            body: { email: ATTACKER_EMAIL },
        });

        assert.notEqual(whatsapp.status, 200, whatsapp.text);
        assert.notEqual(email.status, 200, email.text);
        assert.equal(whatsappToAttacker(deliveries.whatsapp).length, 0, JSON.stringify(deliveries.whatsapp));
        assert.equal(emailToAttacker(deliveries.email).length, 0, JSON.stringify(deliveries.email));
        assert.equal(deliveries.whatsapp.length, 0, JSON.stringify(deliveries.whatsapp));
        assert.equal(deliveries.email.length, 0, JSON.stringify(deliveries.email));
    });

    test('an administrator send uses the saved contact, never the body recipient', async () => {
        const admin = seedUser({
            username: 'admin.saved',
            email: 'admin.saved@example.test',
            role: 'admin',
            whatsapp_number: SAVED_PHONE,
            notification_email: 'admin.saved.notify@example.test',
        });
        const token = tokenFor(admin);
        resetDeliveries();

        const whatsapp = await request({
            method: 'POST',
            path: '/api/notifications/test-whatsapp',
            token,
            body: { phoneNumber: ATTACKER_PHONE },
        });
        const email = await request({
            method: 'POST',
            path: '/api/notifications/test-email',
            token,
            body: { email: ATTACKER_EMAIL },
        });

        assert.equal(whatsappToAttacker(deliveries.whatsapp).length, 0, JSON.stringify(deliveries.whatsapp));
        assert.equal(emailToAttacker(deliveries.email).length, 0, JSON.stringify(deliveries.email));
        for (const op of deliveries.whatsapp) {
            assert.equal(op.method, 'post');
            assert.match(op.uri, /^\/Accounts\/AC[^/]+\/Messages\.json$/);
            assert.equal(op.data.To, SAVED_PHONE_TO);
            assert.equal(op.data.From, COMPANY_WHATSAPP_FROM);
        }
        for (const op of deliveries.email) {
            assert.equal(op.mailFrom, COMPANY_MAIL_FROM);
            assert.deepEqual(op.rcptTo, ['RCPT TO:<admin.saved.notify@example.test>']);
        }
        if (deliveries.whatsapp.length === 0) {
            assert.notEqual(whatsapp.status, 200);
        }
        if (deliveries.email.length === 0) {
            assert.notEqual(email.status, 200);
        }
    });

    test('repeated client posts to different phones do not each deliver', async () => {
        const user = seedUser({
            username: 'client.repeat',
            email: 'client.repeat@example.test',
            role: 'client',
        });
        const token = tokenFor(user);
        resetDeliveries();
        const phones = [
            '+54 9 11 4444-0191',
            '+54 9 11 4444-0192',
            '+54 9 11 4444-0193',
            '+54 9 11 4444-0194',
        ];
        for (const phoneNumber of phones) {
            const res = await request({
                method: 'POST',
                path: '/api/notifications/test-whatsapp',
                token,
                body: { phoneNumber },
            });
            assert.equal(res.status, 403, res.text);
        }
        assert.equal(deliveries.whatsapp.length, 0, JSON.stringify(deliveries.whatsapp));
    });
});
