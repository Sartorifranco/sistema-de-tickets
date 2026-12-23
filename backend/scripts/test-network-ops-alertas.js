/**
 * Tests de acciones de alertas Network Ops (alerta / detalle / alerta_reavisar).
 * Usa un servidor HTTP falso (como test-network-ops-lectura.js).
 * Uso: npm run test:network-ops-alertas
 */
const http = require('http');

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function section(name) {
    console.log(`\n--- ${name} ---`);
}

async function main() {
    /** @type {{ status: number, body: object, lastReq?: { method:string, url:string, headers:object, body:object } }} */
    let panel = {
        status: 200,
        body: { ok: true, msg: 'ok' },
    };

    const server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
        });
        req.on('end', () => {
            let parsed = {};
            try {
                parsed = raw ? JSON.parse(raw) : {};
            } catch {
                parsed = { _raw: raw };
            }
            panel.lastReq = {
                method: req.method || '',
                url: req.url || '',
                headers: {
                    'x-api-token': req.headers['x-api-token'],
                    'x-usuario': req.headers['x-usuario'],
                    'content-type': req.headers['content-type'],
                },
                body: parsed,
            };
            res.writeHead(panel.status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(panel.body));
        });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-alertas';
    process.env.N8N_NETWORK_OPS_BASE_URL = `http://127.0.0.1:${port}/webhook/api/v1`;
    process.env.N8N_NETWORK_OPS_ACCION_URL = `http://127.0.0.1:${port}/accion`;
    delete process.env.N8N_NETWORK_OPS_API_TOKEN;

    // Cargar el servicio DESPUÉS de setear env (getAccionUrl lee env en cada call).
    const svc = require('../src/services/networkOpsService');
    const {
        ALLOWED_PANEL_ACCIONES,
        ALERTA_ESTADOS,
        PANEL_ACCION_RATE_LIMITS,
        isAllowedPanelAccion,
        validateAlertaId,
        validateAlertaEstado,
        validateAlertaNotas,
        mapAccionError,
        checkAndRecordPanelAccionRate,
        resetActionRateLimitForTests,
        runPanelAccion,
    } = svc;

    try {
        // --- Whitelist ---
        section('Whitelist de accion');
        assert(ALLOWED_PANEL_ACCIONES.includes('alerta'), 'alerta en lista');
        assert(ALLOWED_PANEL_ACCIONES.includes('detalle'), 'detalle en lista');
        assert(ALLOWED_PANEL_ACCIONES.includes('alerta_reavisar'), 'alerta_reavisar en lista');
        assert(isAllowedPanelAccion('alerta') === true, 'alerta permitida');
        assert(isAllowedPanelAccion('silenciar') === false, 'silenciar no permitida');
        assert(isAllowedPanelAccion('codigo_nuevo') === false, 'codigo_nuevo no es accion');
        console.log('OK whitelist');

        // --- Validación id ---
        section('Validación id');
        assert(validateAlertaId(1).ok === true && validateAlertaId(1).id === 1, 'id 1');
        assert(validateAlertaId('42').ok === true && validateAlertaId('42').id === 42, 'string numérica');
        assert(validateAlertaId(' 7 ').ok === true && validateAlertaId(' 7 ').id === 7, 'con espacios');
        assert(validateAlertaId(0).ok === false, '0 inválido');
        assert(validateAlertaId(-3).ok === false, 'negativo inválido');
        assert(validateAlertaId(1.5).ok === false, 'decimal inválido');
        assert(validateAlertaId('abc').ok === false, 'texto inválido');
        assert(validateAlertaId(null).ok === false, 'null inválido');
        console.log('OK validación id');

        // --- Validación estado ---
        section('Validación estado');
        for (const e of ALERTA_ESTADOS) {
            assert(validateAlertaEstado(e).ok === true, `estado ${e}`);
        }
        assert(validateAlertaEstado('nueva').ok === false, 'minúsculas no');
        assert(validateAlertaEstado('En revision').ok === false, 'sin tilde no');
        assert(validateAlertaEstado('').ok === false, 'vacío no');
        console.log('OK validación estado');

        // --- Validación notas ---
        section('Validación notas');
        assert(validateAlertaNotas(undefined).ok === true && validateAlertaNotas(undefined).notas == null, 'undefined ok');
        assert(validateAlertaNotas(null).ok === true && validateAlertaNotas(null).notas == null, 'null ok');
        assert(validateAlertaNotas('').ok === true && validateAlertaNotas('').notas == null, 'vacía no se manda');
        assert(validateAlertaNotas('   ').ok === true && validateAlertaNotas('   ').notas == null, 'solo espacios no se manda');
        assert(validateAlertaNotas('hola').ok === true && validateAlertaNotas('hola').notas === 'hola', 'texto ok');
        assert(validateAlertaNotas('linea1\nlinea2').ok === true, 'salto de línea ok');
        assert(validateAlertaNotas('bad\tnote').ok === false, 'tab no');
        assert(validateAlertaNotas('a'.repeat(501)).ok === false, '501 chars no');
        assert(validateAlertaNotas('a'.repeat(500)).ok === true, '500 chars ok');
        assert(validateAlertaNotas(12).ok === false, 'número no');
        console.log('OK validación notas');

        // --- mapAccionError: Wi-Fi default vs parametrizado ---
        section('Mapeo de errores (429 parametrizado)');
        {
            const wifi = mapAccionError(429, { ok: false, code: 4, msg: 'rate' });
            assert(
                wifi.message === 'Ya se generaron 3 códigos en este minuto. Esperá un momento.',
                '429 default Wi-Fi'
            );
        }
        {
            const custom = mapAccionError(
                429,
                { ok: false, code: 4 },
                'Llegaste al límite de 20 por minuto para esta acción. Esperá un momento.'
            );
            assert(
                custom.message ===
                    'Llegaste al límite de 20 por minuto para esta acción. Esperá un momento.',
                '429 custom'
            );
        }
        {
            const m403 = mapAccionError(403, { ok: false, code: 2, msg: 'ip' });
            assert(m403.statusCode === 502, '403 → 502');
            assert(m403.message === 'El panel rechazó la acción (configuración).', '403 msg');
        }
        {
            const m400 = mapAccionError(400, { ok: false, code: 5, msg: 'estado inválido' });
            assert(m400.statusCode === 400, '400');
            assert(m400.message === 'estado inválido', '400 usa msg');
        }
        {
            const m503 = mapAccionError(503, { ok: false, code: 3 });
            assert(m503.statusCode === 503, '503');
        }
        {
            const m404 = mapAccionError(404, { ok: false, code: 9, msg: 'alerta inexistente' });
            assert(m404.statusCode === 404, '404');
            assert(m404.message === 'alerta inexistente', '404 msg');
        }
        console.log('OK mapeo de errores');

        // --- Límites por acción ---
        section('Límites por acción');
        resetActionRateLimitForTests();
        assert(PANEL_ACCION_RATE_LIMITS.alerta === 20, 'alerta 20');
        assert(PANEL_ACCION_RATE_LIMITS.detalle === 30, 'detalle 30');
        assert(PANEL_ACCION_RATE_LIMITS.alerta_reavisar === 3, 'reavisar 3');

        for (let i = 0; i < 3; i += 1) {
            checkAndRecordPanelAccionRate('u1', 'alerta_reavisar');
        }
        let hitReavisar = false;
        try {
            checkAndRecordPanelAccionRate('u1', 'alerta_reavisar');
        } catch (err) {
            hitReavisar = true;
            assert(err.statusCode === 429, 'reavisar 429');
            assert(
                err.message ===
                    'Llegaste al límite de 3 por minuto para esta acción. Esperá un momento.',
                'reavisar msg'
            );
        }
        assert(hitReavisar, '4º reavisar debe fallar');
        // Otra acción del mismo usuario no comparte cupo
        checkAndRecordPanelAccionRate('u1', 'detalle');
        // Otro usuario no comparte cupo
        checkAndRecordPanelAccionRate('u2', 'alerta_reavisar');
        console.log('OK límites por acción');

        // --- runPanelAccion: cuerpo y headers ---
        section('runPanelAccion cuerpo/headers (sin op)');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, msg: 'Estado actualizado' } };
        const okEstado = await runPanelAccion(
            'alerta',
            { id: 15, estado: 'En revisión', notas: 'revisando' },
            'admin@bacarsa.com'
        );
        assert(okEstado.ok === true, 'alerta ok');
        assert(okEstado.msg === 'Estado actualizado', 'alerta msg');
        assert(panel.lastReq.method === 'POST', 'POST');
        assert(panel.lastReq.headers['x-api-token'] === 'test-token-alertas', 'token');
        assert(panel.lastReq.headers['x-usuario'] === 'admin@bacarsa.com', 'usuario');
        assert(
            String(panel.lastReq.headers['content-type'] || '').includes('application/json'),
            'content-type'
        );
        assert(panel.lastReq.body.accion === 'alerta', 'campo accion');
        assert(panel.lastReq.body.op === undefined, 'sin op');
        assert(panel.lastReq.body.id === 15, 'id número');
        assert(panel.lastReq.body.estado === 'En revisión', 'estado con tilde');
        assert(panel.lastReq.body.notas === 'revisando', 'notas');
        console.log('OK alerta cuerpo/headers');

        // Notas vacías no se mandan
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, msg: 'ok' } };
        await runPanelAccion('alerta', { id: '9', estado: 'Nueva', notas: '   ' }, 'admin');
        assert(panel.lastReq.body.id === 9, 'id desde string');
        assert(panel.lastReq.body.notas === undefined, 'notas vacías omitidas');
        console.log('OK notas vacías omitidas');

        // detalle: cuerpo sin ok/code
        section('detalle devuelve cuerpo sin ok/code');
        resetActionRateLimitForTests();
        panel = {
            status: 200,
            body: {
                ok: true,
                code: 0,
                evento: 'login raro',
                score: 7,
                flags: { vpn: false },
            },
        };
        const det = await runPanelAccion('detalle', { id: 3 }, 'admin');
        assert(det.ok === true, 'detalle ok');
        assert(det.detalle.ok === undefined, 'sin ok en detalle');
        assert(det.detalle.code === undefined, 'sin code en detalle');
        assert(det.detalle.evento === 'login raro', 'campo evento');
        assert(det.detalle.score === 7, 'campo score');
        assert(det.detalle.flags && det.detalle.flags.vpn === false, 'objeto anidado');
        assert(panel.lastReq.body.accion === 'detalle', 'accion detalle');
        assert(panel.lastReq.body.op === undefined, 'detalle sin op');
        assert(Object.keys(panel.lastReq.body).sort().join(',') === 'accion,id', 'solo accion+id');
        console.log('OK detalle');

        // Formato real del panel: { ok, detalle: {...} } → se desenvuelve
        section('detalle desenvuelve { ok, detalle }');
        resetActionRateLimitForTests();
        panel = {
            status: 200,
            body: { ok: true, detalle: { regla: { id: '92213', nivel: 15 }, ubicacion: 'EventChannel' } },
        };
        const det2 = await runPanelAccion('detalle', { id: 4 }, 'admin');
        assert(det2.detalle.detalle === undefined, 'sin envoltorio detalle');
        assert(det2.detalle.ubicacion === 'EventChannel', 'campo de primer nivel');
        assert(det2.detalle.regla && det2.detalle.regla.nivel === 15, 'objeto anidado regla');
        console.log('OK detalle desenvuelto');

        // alerta_reavisar
        section('alerta_reavisar');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, msg: 'Reavisado' } };
        const rev = await runPanelAccion('alerta_reavisar', { id: 8 }, 'admin');
        assert(rev.ok === true && rev.msg === 'Reavisado', 'reavisar msg');
        assert(panel.lastReq.body.accion === 'alerta_reavisar', 'accion reavisar');
        assert(panel.lastReq.body.op === undefined, 'reavisar sin op');
        console.log('OK alerta_reavisar');

        // Acción no permitida
        section('Validaciones sin llamar al panel');
        resetActionRateLimitForTests();
        panel.lastReq = undefined;
        let badAccion = false;
        try {
            await runPanelAccion('silenciar', { id: 1 }, 'admin');
        } catch (err) {
            badAccion = true;
            assert(err.code === 'INVALID_ACCION', 'INVALID_ACCION');
            assert(err.statusCode === 400, 'INVALID_ACCION 400');
        }
        assert(badAccion, 'silenciar debe fallar');
        assert(panel.lastReq === undefined, 'silenciar no llama al panel');

        let badId = false;
        try {
            await runPanelAccion('detalle', { id: 0 }, 'admin');
        } catch (err) {
            badId = true;
            assert(err.code === 'INVALID_ID', 'INVALID_ID');
        }
        assert(badId, 'id 0 debe fallar');

        let badEstado = false;
        try {
            await runPanelAccion('alerta', { id: 1, estado: 'nueva' }, 'admin');
        } catch (err) {
            badEstado = true;
            assert(err.code === 'INVALID_ESTADO', 'INVALID_ESTADO');
        }
        assert(badEstado, 'estado inválido debe fallar');
        console.log('OK validaciones locales');

        // Errores del panel
        section('Errores del panel 400/403/429/503');
        resetActionRateLimitForTests();
        panel = { status: 400, body: { ok: false, code: 10, msg: 'id desconocido' } };
        let got400 = false;
        try {
            await runPanelAccion('alerta', { id: 1, estado: 'Nueva' }, 'admin');
        } catch (err) {
            got400 = true;
            assert(err.statusCode === 400, '400 status');
            assert(err.message === 'id desconocido', '400 msg');
        }
        assert(got400, 'propaga 400');

        resetActionRateLimitForTests();
        panel = { status: 403, body: { ok: false, code: 11, msg: 'ip' } };
        let got403 = false;
        try {
            await runPanelAccion('detalle', { id: 1 }, 'admin');
        } catch (err) {
            got403 = true;
            assert(err.statusCode === 502, '403→502');
            assert(err.message === 'El panel rechazó la acción (configuración).', '403 msg');
        }
        assert(got403, 'mapea 403');

        resetActionRateLimitForTests();
        panel = { status: 429, body: { ok: false, code: 12, msg: 'rate' } };
        let got429 = false;
        try {
            await runPanelAccion('alerta', { id: 1, estado: 'Nueva' }, 'admin');
        } catch (err) {
            got429 = true;
            assert(err.statusCode === 429, '429 status');
            assert(
                err.message ===
                    'Llegaste al límite de 20 por minuto para esta acción. Esperá un momento.',
                '429 msg de alerta'
            );
        }
        assert(got429, 'mapea 429 con texto de acción');

        resetActionRateLimitForTests();
        panel = { status: 503, body: { ok: false, code: 13, msg: 'off' } };
        let got503 = false;
        try {
            await runPanelAccion('alerta_reavisar', { id: 1 }, 'admin');
        } catch (err) {
            got503 = true;
            assert(err.statusCode === 503, '503');
            assert(err.message === 'Las acciones están deshabilitadas en el panel.', '503 msg');
        }
        assert(got503, 'mapea 503');
        console.log('OK errores del panel');

        // Rate limit propio antes de llamar
        section('Rate limit propio antes del panel');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, msg: 'ok' } };
        await runPanelAccion('alerta_reavisar', { id: 1 }, 'rate-user');
        await runPanelAccion('alerta_reavisar', { id: 1 }, 'rate-user');
        await runPanelAccion('alerta_reavisar', { id: 1 }, 'rate-user');
        const lastBefore = panel.lastReq;
        let rateLocal = false;
        try {
            await runPanelAccion('alerta_reavisar', { id: 1 }, 'rate-user');
        } catch (err) {
            rateLocal = true;
            assert(err.statusCode === 429, 'rate local 429');
            assert(err.code === 'RATE_LIMIT', 'RATE_LIMIT');
        }
        assert(rateLocal, '4º reavisar local debe fallar');
        assert(panel.lastReq === lastBefore, 'rate limit no llama al panel');
        console.log('OK rate limit local');

        console.log('\nTodos los tests de network-ops-alertas pasaron.');
    } finally {
        resetActionRateLimitForTests();
        await new Promise((resolve) => server.close(resolve));
    }
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exitCode = 1;
});
