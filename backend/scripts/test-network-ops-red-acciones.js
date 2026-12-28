/**
 * Tests de acciones de red Network Ops (red_buscar / switch / red_equipo).
 * Usa un servidor HTTP falso (como test-network-ops-alertas.js).
 * Uso: npm run test:network-ops-red-acciones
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
        body: { ok: true },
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
                    'x-rol': req.headers['x-rol'],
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

    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-red-acciones';
    process.env.N8N_NETWORK_OPS_BASE_URL = `http://127.0.0.1:${port}/webhook/api/v1`;
    process.env.N8N_NETWORK_OPS_ACCION_URL = `http://127.0.0.1:${port}/accion`;
    delete process.env.N8N_NETWORK_OPS_API_TOKEN;

    const svc = require('../src/services/networkOpsService');
    const {
        ALLOWED_PANEL_ACCIONES,
        PANEL_ACCION_RATE_LIMITS,
        isAllowedPanelAccion,
        validateRedBuscar,
        validateSwitch,
        validateRedEquipo,
        resetActionRateLimitForTests,
        runPanelAccion,
        MSG_Q_CORTA,
        MSG_NADA_PARA_CAMBIAR,
    } = svc;

    const MAC = '00:00:5E:00:53:00';
    const MAC_GUION = '00-00-5E-00-53-00';

    try {
        section('Whitelist de accion');
        assert(ALLOWED_PANEL_ACCIONES.includes('red_buscar'), 'red_buscar en lista');
        assert(ALLOWED_PANEL_ACCIONES.includes('switch'), 'switch en lista');
        assert(ALLOWED_PANEL_ACCIONES.includes('red_equipo'), 'red_equipo en lista');
        assert(isAllowedPanelAccion('red_buscar') === true, 'red_buscar permitida');
        assert(isAllowedPanelAccion('wifi') === false, 'wifi no permitida');
        console.log('OK whitelist');

        section('Validación red_buscar');
        {
            const corta = validateRedBuscar({ q: 'a' });
            assert(corta.ok === false && corta.message === MSG_Q_CORTA, 'q corta');
            const cortaEspacios = validateRedBuscar({ q: '  x  ' });
            assert(cortaEspacios.ok === false && cortaEspacios.message === MSG_Q_CORTA, 'q recortada corta');
            const juntos = validateRedBuscar({ q: 'pc-01', mac: MAC });
            assert(juntos.ok === false, 'q+mac juntos');
            const ninguno = validateRedBuscar({});
            assert(ninguno.ok === false, 'sin q ni mac');
            const mala = validateRedBuscar({ mac: 'no-es-mac' });
            assert(mala.ok === false, 'mac mala');
            const qOk = validateRedBuscar({ q: '  pc-01  ' });
            assert(qOk.ok === true && qOk.q === 'pc-01', 'q recortada');
            const macOk = validateRedBuscar({ mac: MAC });
            assert(macOk.ok === true && macOk.mac === MAC, 'mac ok');
            const macGuion = validateRedBuscar({ mac: MAC_GUION });
            assert(macGuion.ok === true, 'mac con guiones');
            assert(validateRedBuscar({ q: 'ab' }).ok === true, 'q 2 chars');
            assert(validateRedBuscar({ q: 'a'.repeat(101) }).ok === false, 'q 101');
            assert(validateRedBuscar({ q: 'ab\u0001c' }).ok === false, 'q control');
        }
        console.log('OK validación red_buscar');

        section('Validación switch');
        {
            const def = validateSwitch({ mac: MAC });
            assert(def.ok === true && def.sitio === 'Bacar', 'sitio por defecto');
            const conSitio = validateSwitch({ mac: MAC, sitio: '  Oficina  ' });
            assert(conSitio.ok === true && conSitio.sitio === 'Oficina', 'sitio recortado');
            assert(validateSwitch({ mac: 'xx' }).ok === false, 'mac mala');
            assert(validateSwitch({ mac: MAC, sitio: '' }).ok === false, 'sitio vacío');
            assert(validateSwitch({ mac: MAC, sitio: 'a'.repeat(61) }).ok === false, 'sitio 61');
            assert(validateSwitch({ mac: MAC, sitio: 'a\tb' }).ok === false, 'sitio control');
        }
        console.log('OK validación switch');

        section('Validación red_equipo');
        {
            const nada = validateRedEquipo({});
            assert(nada.ok === false && nada.message === MSG_NADA_PARA_CAMBIAR, 'sin nada');
            const soloNombre = validateRedEquipo({ nombre: 'PC-01' });
            assert(soloNombre.ok === false && soloNombre.message === MSG_NADA_PARA_CAMBIAR, 'solo nombre');
            const notaLarga = validateRedEquipo({ nota: 'a'.repeat(301) });
            assert(notaLarga.ok === false, 'nota 301');
            const notaOk = validateRedEquipo({ nota: '  sala de servidores  ' });
            assert(notaOk.ok === true && notaOk.nota === 'sala de servidores', 'nota recortada');
            const notaVacia = validateRedEquipo({ nota: '   ' });
            assert(notaVacia.ok === true && notaVacia.nota === '', 'nota vacía para borrar');
            const vig = validateRedEquipo({ vigilado: true });
            assert(vig.ok === true && vig.vigilado === true, 'vigilado true');
            assert(validateRedEquipo({ vigilado: false }).vigilado === false, 'vigilado false');
            assert(validateRedEquipo({ vigilado: 'sí' }).ok === false, 'vigilado no booleano');
            assert(validateRedEquipo({ nota: 'linea1\nlinea2' }).ok === true, 'nota con salto');
            assert(validateRedEquipo({ nota: 'bad\tnote' }).ok === false, 'nota con tab');
            const ambos = validateRedEquipo({ vigilado: true, nota: 'rack' });
            assert(ambos.ok === true && ambos.vigilado === true && ambos.nota === 'rack', 'ambos');
        }
        console.log('OK validación red_equipo');

        section('Límites por acción');
        resetActionRateLimitForTests();
        assert(PANEL_ACCION_RATE_LIMITS.red_buscar === 30, 'red_buscar 30');
        assert(PANEL_ACCION_RATE_LIMITS.switch === 10, 'switch 10');
        assert(PANEL_ACCION_RATE_LIMITS.red_equipo === 10, 'red_equipo 10');
        console.log('OK límites declarados');

        section('red_buscar cuerpo y desenvuelto');
        resetActionRateLimitForTests();
        panel = {
            status: 200,
            body: {
                ok: true,
                code: 0,
                q: 'pc-01',
                total: 1,
                resultados: [{ mac: MAC, nombre: 'PC-01', historial: [] }],
            },
        };
        const buscarQ = await runPanelAccion('red_buscar', { q: 'pc-01' }, 'admin');
        assert(buscarQ.ok === true, 'red_buscar ok');
        assert(buscarQ.data.ok === undefined, 'sin ok en data');
        assert(buscarQ.data.code === undefined, 'sin code en data');
        assert(buscarQ.data.q === 'pc-01', 'campo q');
        assert(buscarQ.data.total === 1, 'campo total');
        assert(Array.isArray(buscarQ.data.resultados), 'resultados');
        assert(panel.lastReq.body.accion === 'red_buscar', 'accion red_buscar');
        assert(panel.lastReq.body.q === 'pc-01', 'cuerpo q');
        assert(panel.lastReq.body.mac === undefined, 'sin mac');
        assert(panel.lastReq.body.id === undefined, 'red_buscar no manda id');
        assert(panel.lastReq.body.op === undefined, 'sin op');

        panel = {
            status: 200,
            body: { ok: true, q: MAC, total: 1, resultados: [{ mac: MAC, historial: [{ fecha: 'x' }] }] },
        };
        const buscarMac = await runPanelAccion('red_buscar', { mac: MAC }, 'admin');
        assert(panel.lastReq.body.mac === MAC, 'cuerpo mac');
        assert(panel.lastReq.body.q === undefined, 'sin q');
        assert(buscarMac.data.resultados[0].historial[0].fecha === 'x', 'historial');
        console.log('OK red_buscar');

        section('switch cuerpo, sitio y desenvuelto');
        resetActionRateLimitForTests();
        panel = {
            status: 200,
            body: {
                ok: true,
                code: 0,
                sw: { nombre: 'SW-01', modelo: 'SG2428' },
                puertos: [{ puerto: 1, activo: true }],
            },
        };
        const sw = await runPanelAccion('switch', { mac: MAC }, 'admin');
        assert(sw.ok === true, 'switch ok');
        assert(sw.data.ok === undefined, 'sin ok en data switch');
        assert(sw.data.code === undefined, 'sin code en data switch');
        assert(sw.data.sw.nombre === 'SW-01', 'sw');
        assert(sw.data.puertos[0].puerto === 1, 'puertos');
        assert(panel.lastReq.body.accion === 'switch', 'accion switch');
        assert(panel.lastReq.body.mac === MAC, 'mac switch');
        assert(panel.lastReq.body.sitio === 'Bacar', 'sitio Bacar');
        assert(panel.lastReq.body.id === undefined, 'switch no manda id');

        await runPanelAccion('switch', { mac: MAC, sitio: 'Oficina' }, 'admin');
        assert(panel.lastReq.body.sitio === 'Oficina', 'sitio explícito');
        console.log('OK switch');

        section('red_equipo cuerpo y no manda nombre');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        const eq = await runPanelAccion(
            'red_equipo',
            { id: 12, vigilado: true, nombre: 'NO-MANDAR', nota: 'rack 2' },
            'admin'
        );
        assert(eq.ok === true, 'red_equipo ok');
        assert(panel.lastReq.body.accion === 'red_equipo', 'accion red_equipo');
        assert(panel.lastReq.body.id === 12, 'id');
        assert(panel.lastReq.body.vigilado === true, 'vigilado');
        assert(panel.lastReq.body.nota === 'rack 2', 'nota');
        assert(panel.lastReq.body.nombre === undefined, 'no manda nombre');
        assert(panel.lastReq.body.op === undefined, 'sin op');

        await runPanelAccion('red_equipo', { id: 13, nota: '   ' }, 'admin');
        assert(panel.lastReq.body.nota === '', 'nota vacía se manda');
        assert(panel.lastReq.body.vigilado === undefined, 'sin vigilado');

        await runPanelAccion('red_equipo', { id: 14, vigilado: false }, 'admin');
        assert(panel.lastReq.body.vigilado === false, 'vigilado false');
        assert(panel.lastReq.body.nota === undefined, 'sin nota');
        console.log('OK red_equipo');

        section('id no exigido en red_buscar/switch');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, resultados: [], total: 0 } };
        panel.lastReq = undefined;
        await runPanelAccion('red_buscar', { q: 'pc' }, 'admin');
        assert(panel.lastReq.body.id === undefined, 'red_buscar sin id llama al panel');
        panel = { status: 200, body: { ok: true, sw: {}, puertos: [] } };
        await runPanelAccion('switch', { mac: MAC, sitio: 'Bacar' }, 'admin');
        assert(panel.lastReq.body.id === undefined, 'switch sin id llama al panel');
        console.log('OK id no exigido');

        section('Validaciones locales no llaman al panel');
        resetActionRateLimitForTests();
        panel.lastReq = undefined;
        let qCorta = false;
        try {
            await runPanelAccion('red_buscar', { q: 'a' }, 'admin');
        } catch (err) {
            qCorta = true;
            assert(err.statusCode === 400, 'q corta 400');
            assert(err.message === MSG_Q_CORTA, 'mensaje q corta');
        }
        assert(qCorta, 'q corta debe fallar');
        assert(panel.lastReq === undefined, 'q corta no llama');

        let juntos = false;
        try {
            await runPanelAccion('red_buscar', { q: 'pc', mac: MAC }, 'admin');
        } catch (err) {
            juntos = true;
            assert(err.statusCode === 400, 'juntos 400');
        }
        assert(juntos, 'q+mac debe fallar');

        let macMala = false;
        try {
            await runPanelAccion('switch', { mac: 'aabb' }, 'admin');
        } catch (err) {
            macMala = true;
            assert(err.statusCode === 400, 'mac mala 400');
        }
        assert(macMala, 'mac mala debe fallar');

        let nada = false;
        try {
            await runPanelAccion('red_equipo', { id: 1 }, 'admin');
        } catch (err) {
            nada = true;
            assert(err.statusCode === 400, 'nada 400');
            assert(err.message === MSG_NADA_PARA_CAMBIAR, 'Nada para cambiar');
        }
        assert(nada, 'red_equipo sin nada debe fallar');

        let nota301 = false;
        try {
            await runPanelAccion('red_equipo', { id: 1, nota: 'a'.repeat(301) }, 'admin');
        } catch (err) {
            nota301 = true;
            assert(err.statusCode === 400, 'nota 301 400');
        }
        assert(nota301, 'nota 301 debe fallar');

        let sinId = false;
        try {
            await runPanelAccion('red_equipo', { vigilado: true }, 'admin');
        } catch (err) {
            sinId = true;
            assert(err.code === 'INVALID_ID', 'red_equipo exige id');
        }
        assert(sinId, 'red_equipo sin id debe fallar');
        console.log('OK validaciones locales');

        section('x-rol');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, resultados: [], total: 0 } };
        await runPanelAccion('red_buscar', { q: 'pc' }, 'admin', 'supervisor');
        assert(panel.lastReq.headers['x-rol'] === 'supervisor', 'x-rol supervisor');
        await runPanelAccion('red_buscar', { q: 'pc' }, 'admin', null);
        assert(panel.lastReq.headers['x-rol'] === undefined, 'sin rol');
        console.log('OK x-rol');

        section('Límite por minuto');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, sw: {}, puertos: [] } };
        for (let i = 0; i < 10; i += 1) {
            await runPanelAccion('switch', { mac: MAC }, 'rate-user');
        }
        const lastBefore = panel.lastReq;
        let rateSwitch = false;
        try {
            await runPanelAccion('switch', { mac: MAC }, 'rate-user');
        } catch (err) {
            rateSwitch = true;
            assert(err.statusCode === 429, 'switch 429');
            assert(err.code === 'RATE_LIMIT', 'RATE_LIMIT');
            assert(
                err.message ===
                    'Llegaste al límite de 10 por minuto para esta acción. Esperá un momento.',
                'switch msg 10'
            );
        }
        assert(rateSwitch, '11º switch debe fallar');
        assert(panel.lastReq === lastBefore, 'rate limit no llama al panel');

        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        for (let i = 0; i < 10; i += 1) {
            await runPanelAccion('red_equipo', { id: 1, vigilado: true }, 'rate-eq');
        }
        let rateEq = false;
        try {
            await runPanelAccion('red_equipo', { id: 1, vigilado: false }, 'rate-eq');
        } catch (err) {
            rateEq = true;
            assert(err.statusCode === 429, 'red_equipo 429');
        }
        assert(rateEq, '11º red_equipo debe fallar');

        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, resultados: [], total: 0 } };
        for (let i = 0; i < 30; i += 1) {
            await runPanelAccion('red_buscar', { q: 'pc' }, 'rate-bus');
        }
        let rateBus = false;
        try {
            await runPanelAccion('red_buscar', { q: 'pc' }, 'rate-bus');
        } catch (err) {
            rateBus = true;
            assert(err.statusCode === 429, 'red_buscar 429');
            assert(
                err.message ===
                    'Llegaste al límite de 30 por minuto para esta acción. Esperá un momento.',
                'red_buscar msg 30'
            );
        }
        assert(rateBus, '31º red_buscar debe fallar');
        console.log('OK límite por minuto');

        console.log('\nTodos los tests de network-ops-red-acciones pasaron.');
    } finally {
        resetActionRateLimitForTests();
        await new Promise((resolve) => server.close(resolve));
    }
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exitCode = 1;
});
