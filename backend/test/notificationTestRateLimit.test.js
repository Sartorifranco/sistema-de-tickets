/**
 * A tight limit on the test-send endpoints.
 *
 * An administrator may send a test to their own saved contact, but a burst
 * of five requests must not produce more than three provider deliveries.
 * The fourth and fifth responses are 429 and do not call the provider.
 * The recipient in the body is not used.
 *
 * Fails while every request delivers.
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

const SAVED_PHONE = '+54 9 11 5555-0101';
const SAVED_PHONE_TO = 'whatsapp:+5491155550101';
const BURST = 5;
const MAX_DELIVERIES = 3;

describe('notification test endpoints are rate limited', { concurrency: 1 }, () => {
    before(async () => {
        await startServer();
    });

    after(async () => {
        await stopServer();
    });

    test('WhatsApp test sends to the saved number stop after a short burst', async () => {
        const admin = seedUser({
            username: 'admin.wa.burst',
            email: 'admin.wa.burst@example.test',
            role: 'admin',
            whatsapp_number: SAVED_PHONE,
        });
        const token = tokenFor(admin);
        resetDeliveries();
        const statuses = [];
        for (let i = 0; i < BURST; i += 1) {
            const res = await request({
                method: 'POST',
                path: '/api/notifications/test-whatsapp',
                token,
                body: { phoneNumber: `+54 9 11 4444-020${i}` },
            });
            statuses.push(res.status);
        }

        assert.equal(statuses[0], 200);
        assert.ok(deliveries.whatsapp.length >= 1);
        assert.ok(
            deliveries.whatsapp.length <= MAX_DELIVERIES,
            `se entregaron ${deliveries.whatsapp.length} mensajes de WhatsApp en una ráfaga de ${BURST}`
        );
        assert.deepEqual(statuses.slice(MAX_DELIVERIES), [429, 429]);
        for (const op of deliveries.whatsapp) {
            assert.equal(op.data.To, SAVED_PHONE_TO);
            assert.equal(op.data.From, 'whatsapp:+15550001111');
            assert.equal(String(op.data.To).includes('4444'), false);
        }
    });

    test('email test sends to the saved address stop after a short burst', async () => {
        const admin = seedUser({
            username: 'admin.mail.burst',
            email: 'admin.mail.burst@example.test',
            role: 'admin',
            notification_email: 'admin.mail.burst.notify@example.test',
        });
        const token = tokenFor(admin);
        resetDeliveries();
        const statuses = [];
        for (let i = 0; i < BURST; i += 1) {
            const res = await request({
                method: 'POST',
                path: '/api/notifications/test-email',
                token,
                body: { email: `victim.burst.${i}@example.test` },
            });
            statuses.push(res.status);
        }

        assert.equal(statuses[0], 200);
        assert.ok(deliveries.email.length >= 1);
        assert.ok(
            deliveries.email.length <= MAX_DELIVERIES,
            `se entregaron ${deliveries.email.length} correos en una ráfaga de ${BURST}`
        );
        assert.deepEqual(statuses.slice(MAX_DELIVERIES), [429, 429]);
        for (const op of deliveries.email) {
            assert.equal(op.mailFrom, 'MAIL FROM:<compras@example.test>');
            assert.deepEqual(op.rcptTo, ['RCPT TO:<admin.mail.burst.notify@example.test>']);
        }
    });
});
