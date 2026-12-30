/**
 * Tests del webhook saliente a n8n (Victor Bravo) sin base de datos.
 * Uso: npm run test:victor-bravo-webhook
 */
const http = require('http');

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
    const received = [];
    /** @type {(req: http.IncomingMessage, body: object) => { status: number, body?: string }} */
    let responder = () => ({ status: 200, body: '{"ok":true}' });

    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            let body = {};
            const raw = Buffer.concat(chunks).toString('utf8');
            try {
                body = raw ? JSON.parse(raw) : {};
            } catch {
                body = { _raw: raw };
            }
            const entry = {
                method: req.method,
                url: req.url,
                headers: { ...req.headers },
                body,
                at: Date.now(),
            };
            received.push(entry);
            const reply = responder(req, body) || { status: 200 };
            res.writeHead(reply.status, { 'Content-Type': 'application/json' });
            res.end(reply.body == null ? '{"ok":true}' : reply.body);
        });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    // Env ANTES de requerir el servicio (URL local, token falso, delays cortos)
    process.env.VICTOR_BRAVO_STATUS_WEBHOOK_URL = `http://127.0.0.1:${port}/webhook/api/v1/ticket-estado`;
    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-fake';
    process.env.VICTOR_BRAVO_STATUS_RETRY_DELAYS_MS = '50,50,50';
    delete process.env.N8N_NETWORK_OPS_API_TOKEN;

    const {
        notifyVictorBravoTicketStatusChange,
        _setIsVictorBravoTicketForTests,
        _cancelAllPendingForTests,
        resetLastVictorBravoWebhookAttempt,
        peekLastVictorBravoWebhookAttempt,
    } = require('../src/services/victorBravoWebhookService');

    const stubYes = async () => true;
    const stubNo = async () => false;

    function resetCase() {
        received.length = 0;
        _cancelAllPendingForTests();
        resetLastVictorBravoWebhookAttempt();
        _setIsVictorBravoTicketForTests(stubYes);
        responder = () => ({ status: 200, body: '{"ok":true}' });
    }

    // --- (a) 200 al primer intento: headers y cuerpo ---
    resetCase();
    const payloadA = {
        stTicketId: 101,
        status: 'in-progress',
        previousStatus: 'open',
        title: 'Alerta test A',
        changedAt: '2026-12-14T15:00:00.000Z',
        source: 'agent',
    };
    const resultA = await notifyVictorBravoTicketStatusChange(payloadA);
    assert(resultA && resultA.ok === true, '(a) esperaba ok');
    assert(resultA.status === 200, '(a) esperaba HTTP 200');
    assert(received.length === 1, `(a) esperaba 1 request, hubo ${received.length}`);
    const reqA = received[0];
    assert(reqA.headers['x-api-token'] === 'test-token-fake', '(a) falta x-api-token');
    assert(!reqA.headers['x-forwarded-for'], '(a) no debe enviar x-forwarded-for');
    assert(!reqA.headers['x-real-ip'], '(a) no debe enviar x-real-ip');
    assert(!reqA.headers.via, '(a) no debe enviar via');
    assert(reqA.body.stTicketId === 101, '(a) stTicketId');
    assert(reqA.body.status === 'in-progress', '(a) status');
    assert(reqA.body.previousStatus === 'open', '(a) previousStatus');
    assert(reqA.body.changedAt === '2026-12-14T15:00:00.000Z', '(a) changedAt');
    assert(reqA.body.title === 'Alerta test A', '(a) title');
    assert(reqA.body.source === 'agent', '(a) source');
    assert(reqA.body.requesterEmail === undefined, '(a) no debe enviar requesterEmail');
    assert(reqA.body.assignedToUserId === undefined, '(a) no debe enviar assignedToUserId');
    console.log('OK (a) 200 primer intento + headers/cuerpo');

    // --- (b) 503 dos veces y después 200 → 3 intentos ---
    resetCase();
    let hitsB = 0;
    responder = () => {
        hitsB += 1;
        if (hitsB <= 2) return { status: 503, body: '{"error":"unavailable"}' };
        return { status: 200, body: '{"ok":true}' };
    };
    const startB = Date.now();
    await notifyVictorBravoTicketStatusChange({
        stTicketId: 102,
        status: 'resolved',
        previousStatus: 'in-progress',
        title: 'Alerta test B',
        source: 'agent',
    });
    // Esperar reintentos (50+50 ms + margen)
    for (let i = 0; i < 40 && received.length < 3; i += 1) {
        await sleep(25);
    }
    assert(received.length === 3, `(b) esperaba 3 intentos, hubo ${received.length}`);
    assert(received.every((r) => r.body.stTicketId === 102), '(b) mismo ticket');
    const lastB = peekLastVictorBravoWebhookAttempt();
    assert(lastB && lastB.ok === true && lastB.status === 200, '(b) último intento ok 200');
    assert(lastB.attempt === 3, `(b) attempt=3, fue ${lastB.attempt}`);
    assert(Date.now() - startB >= 80, '(b) debió esperar entre reintentos');
    console.log('OK (b) 503,503,200 → 3 intentos');

    // --- (c) 401 → 1 solo intento ---
    resetCase();
    responder = () => ({ status: 401, body: '{"error":"unauthorized"}' });
    await notifyVictorBravoTicketStatusChange({
        stTicketId: 103,
        status: 'closed',
        previousStatus: 'resolved',
        title: 'Alerta test C',
        source: 'agent',
    });
    await sleep(200);
    assert(received.length === 1, `(c) esperaba 1 intento, hubo ${received.length}`);
    const lastC = peekLastVictorBravoWebhookAttempt();
    assert(lastC && lastC.ok === false && lastC.status === 401, '(c) lastAttempt 401');
    console.log('OK (c) 401 sin reintento');

    // --- (d) ticket que no es de n8n → no envía ---
    resetCase();
    _setIsVictorBravoTicketForTests(stubNo);
    const resultD = await notifyVictorBravoTicketStatusChange({
        stTicketId: 104,
        status: 'in-progress',
        previousStatus: 'open',
        title: 'Ticket normal',
        source: 'agent',
    });
    await sleep(100);
    assert(resultD && resultD.skipped === true && resultD.reason === 'not_victor_bravo', '(d) skipped');
    assert(received.length === 0, `(d) no debía enviar, hubo ${received.length}`);
    console.log('OK (d) no es Victor Bravo → skip');

    // --- (e) estado nuevo cancela reintento pendiente del anterior ---
    resetCase();
    let hitsE = 0;
    responder = () => {
        hitsE += 1;
        // Primer POST (estado viejo) falla; el resto OK
        if (hitsE === 1) return { status: 503, body: '{"error":"unavailable"}' };
        return { status: 200, body: '{"ok":true}' };
    };
    await notifyVictorBravoTicketStatusChange({
        stTicketId: 105,
        status: 'in-progress',
        previousStatus: 'open',
        title: 'Viejo',
        source: 'agent',
    });
    assert(received.length === 1, '(e) primer intento in-progress');
    assert(received[0].body.status === 'in-progress', '(e) primer body in-progress');

    // Antes de que dispare el reintento (delay 50ms), llega estado nuevo
    await notifyVictorBravoTicketStatusChange({
        stTicketId: 105,
        status: 'resolved',
        previousStatus: 'in-progress',
        title: 'Nuevo',
        source: 'agent',
    });
    // Esperar más que varios delays por si el reintento viejo no se canceló
    await sleep(350);

    const statuses = received.map((r) => r.body.status);
    assert(
        statuses.filter((s) => s === 'in-progress').length === 1,
        `(e) in-progress no debió reintentarse; statuses=${statuses.join(',')}`
    );
    assert(
        statuses.includes('resolved'),
        `(e) debió enviarse resolved; statuses=${statuses.join(',')}`
    );
    assert(
        !statuses.slice(1).includes('in-progress'),
        `(e) in-progress viejo no debe llegar después; statuses=${statuses.join(',')}`
    );
    console.log('OK (e) estado nuevo cancela reintento pendiente');

    _cancelAllPendingForTests();
    _setIsVictorBravoTicketForTests(null);
    await new Promise((resolve) => server.close(resolve));
    console.log('\nTodos los tests de Victor Bravo webhook pasaron.');
    process.exit(0);
}

main().catch((err) => {
    console.error('\nFAIL:', err.message || err);
    process.exit(1);
});
