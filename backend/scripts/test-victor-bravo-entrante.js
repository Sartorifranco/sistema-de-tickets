/**
 * Tests del camino entrante Victor Bravo (n8n → tickets) sin base de datos.
 * Uso: npm run test:victor-bravo-entrante
 */
function assert(condition, message) {
    if (!condition) throw new Error(message);
}

async function main() {
    const {
        decideTransition,
        normalizeRequestedStatus,
        validateEstadoBody,
        checkVictorBravoDirectIp,
        normalizeSocketIp,
    } = require('../src/services/victorBravoEntranteService');

    // --- normalizeRequestedStatus ---
    assert(normalizeRequestedStatus('resolved') === 'resolved', 'norm resolved');
    assert(normalizeRequestedStatus('in-progress') === 'in-progress', 'norm in-progress');
    assert(normalizeRequestedStatus('in_progress') === 'in-progress', 'norm in_progress');
    assert(normalizeRequestedStatus('in progress') === 'in-progress', 'norm in progress');
    assert(normalizeRequestedStatus('IN-PROGRESS') === 'in-progress', 'norm case');
    assert(normalizeRequestedStatus('open') === null, 'norm open inválido');
    assert(normalizeRequestedStatus('') === null, 'norm vacío');
    assert(normalizeRequestedStatus(null) === null, 'norm null');
    console.log('OK normalización de estados');

    // --- decideTransition ---
    let d = decideTransition('resolved', 'in-progress');
    assert(d.change === false && d.status === 'resolved', 'resolved no reabre');
    d = decideTransition('closed', 'open');
    assert(d.change === false && d.status === 'closed', 'closed no reabre');
    d = decideTransition('open', 'open');
    assert(d.change === false && d.status === 'open', 'igual open');
    d = decideTransition('in-progress', 'in-progress');
    assert(d.change === false && d.status === 'in-progress', 'igual in-progress');
    d = decideTransition('resolved', 'resolved');
    assert(d.change === false && d.status === 'resolved', 'igual resolved');
    d = decideTransition('open', 'in-progress');
    assert(d.change === true && d.status === 'in-progress', 'open→in-progress');
    d = decideTransition('open', 'resolved');
    assert(d.change === true && d.status === 'resolved', 'open→resolved');
    d = decideTransition('reopened', 'resolved');
    assert(d.change === true && d.status === 'resolved', 'reopened→resolved');
    d = decideTransition('in-progress', 'resolved');
    assert(d.change === true && d.status === 'resolved', 'in-progress→resolved');
    d = decideTransition('in-progress', 'open');
    assert(d.allowed === false && d.error === 'transition_not_allowed', 'in-progress→open 409');
    d = decideTransition('pending', 'resolved');
    assert(d.allowed === false && d.error === 'transition_not_allowed', 'estado desconocido 409');
    d = decideTransition('waiting', 'in-progress');
    assert(d.allowed === false && d.error === 'transition_not_allowed', 'waiting 409');
    console.log('OK decideTransition (todos los casos)');

    // --- validateEstadoBody ---
    let v = validateEstadoBody({ status: 'resolved', changedBy: 'Ana' });
    assert(v.ok === true && v.status === 'resolved' && v.changedBy === 'Ana' && v.note === null, 'body ok mínimo');
    v = validateEstadoBody({ status: 'in_progress', changedBy: 'Bob', note: 'ok', source: 'panel' });
    assert(v.ok === true && v.status === 'in-progress' && v.source === 'panel' && v.note === 'ok', 'body aliases');
    v = validateEstadoBody({ status: 'open', changedBy: 'x' });
    assert(v.ok === false && typeof v.message === 'string', 'body status inválido');
    v = validateEstadoBody({ status: 'resolved' });
    assert(v.ok === false, 'body sin changedBy');
    v = validateEstadoBody({ status: 'resolved', changedBy: '   ' });
    assert(v.ok === false, 'body changedBy vacío');
    v = validateEstadoBody({ status: 'resolved', changedBy: 'x'.repeat(101) });
    assert(v.ok === false, 'body changedBy largo');
    v = validateEstadoBody({ status: 'resolved', changedBy: 'ok', note: 'n'.repeat(2001) });
    assert(v.ok === false, 'body note largo');
    console.log('OK validación del cuerpo');

    // --- IP / proxy ---
    const prevIps = process.env.VICTOR_BRAVO_ALLOWED_IPS;
    process.env.VICTOR_BRAVO_ALLOWED_IPS = '192.168.0.8,10.0.0.5';

    let ip = checkVictorBravoDirectIp({
        socket: { remoteAddress: '192.168.0.8' },
        headers: {},
    });
    assert(ip.ok === true && ip.ip === '192.168.0.8', 'IP permitida');

    ip = checkVictorBravoDirectIp({
        socket: { remoteAddress: '192.168.0.9' },
        headers: {},
    });
    assert(ip.ok === false && ip.reason === 'ip_not_allowed', 'IP no permitida');

    ip = checkVictorBravoDirectIp({
        socket: { remoteAddress: '::ffff:192.168.0.8' },
        headers: {},
    });
    assert(ip.ok === true && ip.ip === '192.168.0.8', '::ffff: normalizado');

    ip = checkVictorBravoDirectIp({
        socket: { remoteAddress: '192.168.0.8' },
        headers: { 'x-forwarded-for': '1.2.3.4' },
    });
    assert(ip.ok === false && ip.reason === 'proxy_header', 'x-forwarded-for');

    ip = checkVictorBravoDirectIp({
        socket: { remoteAddress: '192.168.0.8' },
        headers: { 'x-real-ip': '1.2.3.4' },
    });
    assert(ip.ok === false && ip.reason === 'proxy_header', 'x-real-ip');

    ip = checkVictorBravoDirectIp({
        socket: { remoteAddress: '192.168.0.8' },
        headers: { forwarded: 'for=1.2.3.4' },
    });
    assert(ip.ok === false && ip.reason === 'proxy_header', 'forwarded');

    ip = checkVictorBravoDirectIp({
        socket: { remoteAddress: '192.168.0.8' },
        headers: { via: '1.1 caddy' },
    });
    assert(ip.ok === false && ip.reason === 'proxy_header', 'via');

    assert(normalizeSocketIp('::ffff:10.0.0.5') === '10.0.0.5', 'normalizeSocketIp');

    if (prevIps === undefined) delete process.env.VICTOR_BRAVO_ALLOWED_IPS;
    else process.env.VICTOR_BRAVO_ALLOWED_IPS = prevIps;
    console.log('OK chequeo de IP');

    // --- notify omite source victor-bravo ---
    process.env.VICTOR_BRAVO_API_TOKEN = process.env.VICTOR_BRAVO_API_TOKEN || 'test-token-fake';
    const {
        notifyVictorBravoTicketStatusChange,
        _setIsVictorBravoTicketForTests,
        resetLastVictorBravoWebhookAttempt,
        peekLastVictorBravoWebhookAttempt,
    } = require('../src/services/victorBravoWebhookService');

    _setIsVictorBravoTicketForTests(async () => true);
    resetLastVictorBravoWebhookAttempt();
    const result = await notifyVictorBravoTicketStatusChange({
        stTicketId: 42,
        status: 'resolved',
        previousStatus: 'in-progress',
        title: 'test skip',
        source: 'victor-bravo',
    });
    assert(result && result.skipped === true, 'skip skipped');
    assert(result.reason === 'from_victor_bravo', 'skip reason');
    const peeked = peekLastVictorBravoWebhookAttempt();
    assert(peeked && peeked.reason === 'from_victor_bravo', 'peek reason');
    _setIsVictorBravoTicketForTests(null);
    console.log('OK notify omite source victor-bravo');

    console.log('\nTodos los tests de victor-bravo-entrante pasaron.');
}

main().catch((err) => {
    console.error('FAIL:', err.message || err);
    process.exit(1);
});
