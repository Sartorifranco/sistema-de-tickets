/**
 * Tests de acciones Wi-Fi y bloqueos Network Ops
 * (wifi ops, desbloquear, bloqueo).
 * Usa un servidor HTTP falso (como test-network-ops-acciones-gestion.js).
 * Uso: npm run test:network-ops-wifi-bloqueos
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
        body: { ok: true, msg: 'Listo' },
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

    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-wifi-bloqueos';
    process.env.N8N_NETWORK_OPS_BASE_URL = `http://127.0.0.1:${port}/webhook/api/v1`;
    process.env.N8N_NETWORK_OPS_ACCION_URL = `http://127.0.0.1:${port}/accion`;
    delete process.env.N8N_NETWORK_OPS_API_TOKEN;

    const svc = require('../src/services/networkOpsService');
    const {
        ALLOWED_PANEL_ACCIONES,
        PANEL_ACCION_RATE_LIMITS,
        isAllowedPanelAccion,
        validateWifiAccion,
        validateDesbloquear,
        validateBloqueo,
        validateIpv4,
        resetActionRateLimitForTests,
        runPanelAccion,
        runNetworkOpsAction,
        MSG_OPERACION_INVALIDA,
        WIFI_OPS,
    } = svc;

    const MAC = '00:00:5E:00:53:00';
    const MAC_GUION = '00-00-5E-00-53-00';
    const SSID = 'Bacar sa';
    const IP = '192.0.2.10';

    try {
        section('Whitelist de accion');
        for (const acc of ['wifi', 'bloqueo', 'desbloquear']) {
            assert(ALLOWED_PANEL_ACCIONES.includes(acc), `${acc} en lista`);
            assert(isAllowedPanelAccion(acc) === true, `${acc} permitida`);
        }
        assert(isAllowedPanelAccion('prog_bloq_agregar') === false, 'prog_bloq_agregar no permitida');
        assert(isAllowedPanelAccion('nombre_pc_renombrar') === false, 'nombre_pc_renombrar no permitida');
        assert(isAllowedPanelAccion('tipo_crear') === false, 'tipo_crear no permitida');
        assert(WIFI_OPS.includes('bloquear') && WIFI_OPS.includes('rechazar'), 'ops wifi');
        assert(!WIFI_OPS.includes('codigo_nuevo'), 'codigo_nuevo no está en ops de esta ruta');
        console.log('OK whitelist');

        section('Validación wifi por op');
        {
            const opMala = validateWifiAccion({ op: 'volar', ssid: SSID, mac: MAC });
            assert(opMala.ok === false && opMala.message === MSG_OPERACION_INVALIDA, 'op inválida');
            const codigo = validateWifiAccion({ op: 'codigo_nuevo', ssid: SSID });
            assert(codigo.ok === false && codigo.message === MSG_OPERACION_INVALIDA, 'codigo_nuevo rechazado');
            const ver = validateWifiAccion({ op: 'ver' });
            assert(ver.ok === false && ver.message === MSG_OPERACION_INVALIDA, 'ver rechazado');

            assert(validateWifiAccion({ op: 'bloquear', mac: MAC, nombre: 'PC' }).ok === false, 'bloquear sin ssid');
            assert(validateWifiAccion({ op: 'bloquear', ssid: SSID, nombre: 'PC' }).ok === false, 'bloquear sin mac');
            assert(
                validateWifiAccion({ op: 'bloquear', ssid: SSID, mac: 'no-es-mac', nombre: 'PC' }).ok === false,
                'bloquear mac mala'
            );
            assert(
                validateWifiAccion({ op: 'bloquear', ssid: 'a'.repeat(65), mac: MAC, nombre: 'PC' }).ok === false,
                'ssid 65'
            );
            assert(
                validateWifiAccion({ op: 'bloquear', ssid: SSID, mac: MAC, nombre: 'a'.repeat(81) }).ok === false,
                'nombre 81'
            );
            assert(
                validateWifiAccion({ op: 'bloquear', ssid: SSID, mac: MAC, nombre: 'PC\u0001' }).ok === false,
                'nombre control'
            );

            const bloq = validateWifiAccion({
                op: 'bloquear',
                ssid: SSID,
                mac: MAC,
                nombre: '  CAM 1  ',
                extra: 'no',
            });
            assert(bloq.ok === true && bloq.op === 'bloquear', 'bloquear ok');
            assert(bloq.campos.ssid === SSID && bloq.campos.mac === MAC, 'bloquear campos');
            assert(bloq.campos.nombre === 'CAM 1', 'nombre recortado');
            assert(bloq.campos.extra === undefined, 'no reenvía extra');

            const desbloq = validateWifiAccion({ op: 'desbloquear', mac: MAC_GUION, nombre: 'PC' });
            assert(desbloq.ok === true && desbloq.campos.mac === MAC_GUION, 'desbloquear mac guion');
            assert(desbloq.campos.ssid === undefined, 'desbloquear no pide ssid');

            assert(validateWifiAccion({ op: 'autorizar', ssid: SSID, mac: MAC }).ok === true, 'autorizar ok');
            assert(validateWifiAccion({ op: 'quitar', ssid: SSID, mac: MAC, nombre: 'CAM' }).ok === true, 'quitar ok');
            assert(
                validateWifiAccion({ op: 'desconectar', ssid: SSID, mac: MAC, nombre: 'CAM' }).ok === true,
                'desconectar ok'
            );

            assert(
                validateWifiAccion({ op: 'limite', ssid: SSID, tipo: 'wifi', bajada: 10, subida: 5 }).ok === false,
                'tipo inválido'
            );
            assert(
                validateWifiAccion({ op: 'limite', ssid: SSID, tipo: 'cliente', bajada: -1, subida: 0 }).ok === false,
                'bajada negativa'
            );
            assert(
                validateWifiAccion({ op: 'limite', ssid: SSID, tipo: 'red', bajada: 0, subida: 10001 }).ok === false,
                'subida 10001'
            );
            assert(
                validateWifiAccion({ op: 'limite', ssid: SSID, tipo: 'cliente', bajada: 1.5, subida: 0 }).ok === false,
                'bajada decimal'
            );
            const lim = validateWifiAccion({
                op: 'limite',
                ssid: SSID,
                tipo: 'cliente',
                bajada: 10,
                subida: 0,
            });
            assert(lim.ok === true && lim.campos.tipo === 'cliente', 'limite cliente');
            assert(lim.campos.bajada === 10 && lim.campos.subida === 0, 'limite valores');
            const limRed = validateWifiAccion({
                op: 'limite',
                ssid: SSID,
                tipo: 'red',
                bajada: '20',
                subida: '5',
            });
            assert(limRed.ok === true && limRed.campos.bajada === 20, 'limite texto numérico');

            assert(validateWifiAccion({ op: 'filtro', ssid: SSID }).ok === false, 'filtro sin on');
            assert(validateWifiAccion({ op: 'filtro', ssid: SSID, on: 'true' }).ok === false, 'on no booleano');
            const filtroOn = validateWifiAccion({ op: 'filtro', ssid: SSID, on: true });
            assert(filtroOn.ok === true && filtroOn.campos.on === true, 'filtro on');
            const filtroOff = validateWifiAccion({ op: 'filtro', ssid: SSID, on: false });
            assert(filtroOff.ok === true && filtroOff.campos.on === false, 'filtro off');

            assert(
                validateWifiAccion({ op: 'aprobar', mac: MAC, ssid: SSID, nombre: 'Ana' }).ok === false,
                'aprobar sin id'
            );
            assert(
                validateWifiAccion({ op: 'rechazar', id: 0, mac: MAC, ssid: SSID, nombre: 'Ana' }).ok === false,
                'rechazar id 0'
            );
            const apr = validateWifiAccion({
                op: 'aprobar',
                id: '12',
                mac: MAC,
                ssid: SSID,
                nombre: 'Ana',
            });
            assert(apr.ok === true && apr.campos.id === 12, 'aprobar id string');
            const rec = validateWifiAccion({
                op: 'rechazar',
                id: 12,
                mac: MAC,
                ssid: SSID,
                nombre: 'Ana',
            });
            assert(rec.ok === true && rec.op === 'rechazar', 'rechazar ok');
        }
        console.log('OK validación wifi');

        section('Validación desbloquear y bloqueo');
        {
            assert(validateIpv4('192.0.2.10').ok === true, 'ipv4 ok');
            assert(validateIpv4('192.0.2.256').ok === false, 'ipv4 256');
            assert(validateIpv4('192.0.2').ok === false, 'ipv4 corta');
            assert(validateIpv4('no-es-ip').ok === false, 'ipv4 texto');
            assert(validateIpv4('2001:db8::1').ok === false, 'ipv6 no');

            assert(validateDesbloquear({ ip: IP, agente: 'SIS3', agente_id: '001' }).ok === false, 'sin id');
            assert(
                validateDesbloquear({ id: 1, ip: '999.1.1.1', agente: 'SIS3', agente_id: '001' }).ok === false,
                'ip inválida desbloquear'
            );
            assert(
                validateDesbloquear({ id: 1, ip: IP, agente: 'a'.repeat(81), agente_id: '001' }).ok === false,
                'agente 81'
            );
            assert(
                validateDesbloquear({ id: 1, ip: IP, agente: 'SIS3', agente_id: 'id con espacio' }).ok === false,
                'agente_id inválido'
            );
            assert(
                validateDesbloquear({ id: 1, ip: IP, agente: 'SIS3', agente_id: 'a'.repeat(21) }).ok === false,
                'agente_id 21'
            );
            const desOk = validateDesbloquear({
                id: '7',
                ip: `  ${IP}  `,
                agente: '  SIS3  ',
                agente_id: '  001  ',
            });
            assert(desOk.ok === true && desOk.id === 7 && desOk.ip === IP, 'desbloquear recorta');
            assert(desOk.agente === 'SIS3' && desOk.agente_id === '001', 'agente recortado');

            assert(validateBloqueo({ id: 1, ip: '1.2.3', agente: 'SIS3' }).ok === false, 'ip inválida bloqueo');
            assert(
                validateBloqueo({ id: 1, ip: IP, agente: 'SIS3', notas: 'a'.repeat(301) }).ok === false,
                'notas 301'
            );
            const bloqOk = validateBloqueo({
                id: 7,
                ip: IP,
                agente: 'SIS3',
                notas: '  desbloqueado a mano  ',
            });
            assert(bloqOk.ok === true && bloqOk.notas === 'desbloqueado a mano', 'notas recortadas');
            const bloqSinNotas = validateBloqueo({ id: 7, ip: IP, agente: 'SIS3' });
            assert(bloqSinNotas.ok === true && bloqSinNotas.notas === '', 'notas opcionales');
        }
        console.log('OK validación bloqueos');

        section('Límites declarados');
        assert(PANEL_ACCION_RATE_LIMITS.wifi === 15, 'wifi 15');
        assert(PANEL_ACCION_RATE_LIMITS.bloqueo === 15, 'bloqueo 15');
        assert(PANEL_ACCION_RATE_LIMITS.desbloquear === 15, 'desbloquear 15');
        console.log('OK límites declarados');

        section('wifi cuerpos al panel y data');
        resetActionRateLimitForTests();
        panel = {
            status: 200,
            body: { ok: true, code: 0, msg: 'Bloqueado', redes: [{ ssid: SSID }] },
        };
        const wifiRes = await runPanelAccion(
            'wifi',
            { op: 'bloquear', ssid: SSID, mac: MAC, nombre: 'CAM 1', extra: 'no' },
            'admin'
        );
        assert(wifiRes.ok === true && wifiRes.msg === 'Bloqueado', 'wifi msg');
        assert(wifiRes.data.ok === undefined, 'sin ok en data wifi');
        assert(wifiRes.data.code === undefined, 'sin code en data wifi');
        assert(wifiRes.data.msg === 'Bloqueado', 'data incluye msg');
        assert(Array.isArray(wifiRes.data.redes), 'data trae redes');
        assert(panel.lastReq.body.accion === 'wifi', 'accion wifi');
        assert(panel.lastReq.body.op === 'bloquear', 'op bloquear');
        assert(panel.lastReq.body.ssid === SSID, 'ssid');
        assert(panel.lastReq.body.mac === MAC, 'mac');
        assert(panel.lastReq.body.nombre === 'CAM 1', 'nombre');
        assert(panel.lastReq.body.extra === undefined, 'sin extra');

        panel = { status: 200, body: { ok: true, msg: 'Desbloqueado' } };
        await runPanelAccion('wifi', { op: 'desbloquear', mac: MAC, nombre: 'CAM 1' }, 'admin');
        assert(panel.lastReq.body.op === 'desbloquear', 'op desbloquear wifi');
        assert(panel.lastReq.body.ssid === undefined, 'desbloquear no manda ssid');
        assert(panel.lastReq.body.mac === MAC, 'mac desbloquear');

        await runPanelAccion(
            'wifi',
            { op: 'limite', ssid: SSID, tipo: 'red', bajada: 20, subida: 5 },
            'admin'
        );
        assert(panel.lastReq.body.op === 'limite', 'op limite');
        assert(panel.lastReq.body.tipo === 'red', 'tipo red');
        assert(panel.lastReq.body.bajada === 20 && panel.lastReq.body.subida === 5, 'limite nums');
        assert(panel.lastReq.body.mac === undefined, 'limite sin mac');

        await runPanelAccion('wifi', { op: 'filtro', ssid: SSID, on: false }, 'admin');
        assert(panel.lastReq.body.op === 'filtro' && panel.lastReq.body.on === false, 'filtro off');

        await runPanelAccion(
            'wifi',
            { op: 'aprobar', id: 12, mac: MAC, ssid: SSID, nombre: 'Ana' },
            'admin'
        );
        assert(panel.lastReq.body.op === 'aprobar' && panel.lastReq.body.id === 12, 'aprobar');
        console.log('OK wifi cuerpos');

        section('desbloquear y bloqueo cuerpos');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, msg: 'Orden enviada' } };
        const des = await runPanelAccion(
            'desbloquear',
            { id: 7, ip: IP, agente: 'SIS3', agente_id: '001' },
            'admin'
        );
        assert(des.ok === true, 'desbloquear ok');
        assert(panel.lastReq.body.accion === 'desbloquear', 'accion desbloquear');
        assert(panel.lastReq.body.id === 7, 'id desbloquear');
        assert(panel.lastReq.body.ip === IP, 'ip');
        assert(panel.lastReq.body.agente === 'SIS3', 'agente');
        assert(panel.lastReq.body.agente_id === '001', 'agente_id');
        assert(panel.lastReq.body.notas === undefined, 'desbloquear sin notas');

        panel = { status: 200, body: { ok: true } };
        await runPanelAccion(
            'bloqueo',
            { id: 7, ip: IP, agente: 'SIS3', notas: 'desbloqueado a mano' },
            'admin'
        );
        assert(panel.lastReq.body.accion === 'bloqueo', 'accion bloqueo');
        assert(panel.lastReq.body.notas === 'desbloqueado a mano', 'notas bloqueo');
        assert(panel.lastReq.body.agente_id === undefined, 'bloqueo sin agente_id');
        console.log('OK cuerpos bloqueos');

        section('Validaciones locales no llaman al panel');
        resetActionRateLimitForTests();
        panel.lastReq = undefined;
        let codigoNuevo = false;
        try {
            await runPanelAccion('wifi', { op: 'codigo_nuevo', ssid: SSID }, 'admin');
        } catch (err) {
            codigoNuevo = true;
            assert(err.statusCode === 400, 'codigo_nuevo 400');
            assert(err.message === MSG_OPERACION_INVALIDA, 'Operación inválida');
        }
        assert(codigoNuevo, 'codigo_nuevo en ruta wifi debe fallar');
        assert(panel.lastReq === undefined, 'codigo_nuevo no llama');

        let ipMal = false;
        try {
            await runPanelAccion(
                'desbloquear',
                { id: 1, ip: 'no-ip', agente: 'SIS3', agente_id: '001' },
                'admin'
            );
        } catch (err) {
            ipMal = true;
            assert(err.statusCode === 400, 'ip 400');
            assert(err.message === 'IP inválida.', 'IP inválida');
        }
        assert(ipMal, 'IP inválida debe fallar');
        assert(panel.lastReq === undefined, 'IP inválida no llama');

        let macMal = false;
        try {
            await runPanelAccion('wifi', { op: 'bloquear', ssid: SSID, mac: 'xx', nombre: 'PC' }, 'admin');
        } catch (err) {
            macMal = true;
            assert(err.statusCode === 400, 'mac 400');
        }
        assert(macMal, 'mac mala debe fallar');
        console.log('OK validaciones locales');

        section('codigo_nuevo sigue por su ruta');
        resetActionRateLimitForTests();
        panel = {
            status: 200,
            body: {
                ok: true,
                msg: 'Código generado.',
                codigo_mostrar: { codigo: '123456', ssid: SSID, vence: '2026-12-28T20:00:00Z' },
            },
        };
        const codigo = await runNetworkOpsAction('codigo_nuevo', { ssid: SSID }, 'admin');
        assert(codigo.ok === true && codigo.codigo === '123456', 'codigo_nuevo ok');
        assert(panel.lastReq.body.op === 'codigo_nuevo', 'codigo_nuevo manda op');
        assert(panel.lastReq.body.accion === undefined, 'codigo_nuevo no manda accion');
        console.log('OK codigo_nuevo aparte');

        section('x-rol');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, msg: 'Listo' } };
        await runPanelAccion(
            'wifi',
            { op: 'filtro', ssid: SSID, on: true },
            'admin',
            'supervisor'
        );
        assert(panel.lastReq.headers['x-rol'] === 'supervisor', 'x-rol supervisor');
        await runPanelAccion('bloqueo', { id: 7, ip: IP, agente: 'SIS3', notas: '' }, 'admin', null);
        assert(panel.lastReq.headers['x-rol'] === undefined, 'sin rol');
        console.log('OK x-rol');

        section('Límite por minuto');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, msg: 'Listo' } };
        for (let i = 0; i < 15; i += 1) {
            await runPanelAccion('wifi', { op: 'filtro', ssid: SSID, on: true }, 'rate-wifi');
        }
        const lastBefore = panel.lastReq;
        let rateWifi = false;
        try {
            await runPanelAccion('wifi', { op: 'filtro', ssid: SSID, on: false }, 'rate-wifi');
        } catch (err) {
            rateWifi = true;
            assert(err.statusCode === 429, 'wifi 429');
            assert(err.code === 'RATE_LIMIT', 'RATE_LIMIT');
            assert(
                err.message === 'Llegaste al límite de 15 por minuto para esta acción. Esperá un momento.',
                'wifi msg 15'
            );
        }
        assert(rateWifi, '16º wifi debe fallar');
        assert(panel.lastReq === lastBefore, 'rate limit no llama al panel');

        for (let i = 0; i < 15; i += 1) {
            await runPanelAccion(
                'desbloquear',
                { id: 7, ip: IP, agente: 'SIS3', agente_id: '001' },
                'rate-des'
            );
        }
        let rateDes = false;
        try {
            await runPanelAccion(
                'desbloquear',
                { id: 7, ip: IP, agente: 'SIS3', agente_id: '001' },
                'rate-des'
            );
        } catch (err) {
            rateDes = true;
            assert(err.statusCode === 429, 'desbloquear 429');
        }
        assert(rateDes, '16º desbloquear debe fallar');

        for (let i = 0; i < 15; i += 1) {
            await runPanelAccion(
                'bloqueo',
                { id: 7, ip: IP, agente: 'SIS3', notas: 'x' },
                'rate-bloq'
            );
        }
        let rateBloq = false;
        try {
            await runPanelAccion(
                'bloqueo',
                { id: 7, ip: IP, agente: 'SIS3', notas: 'x' },
                'rate-bloq'
            );
        } catch (err) {
            rateBloq = true;
            assert(err.statusCode === 429, 'bloqueo 429');
        }
        assert(rateBloq, '16º bloqueo debe fallar');
        console.log('OK límite por minuto');

        section('Error del panel se muestra tal cual');
        resetActionRateLimitForTests();
        panel = { status: 400, body: { ok: false, msg: 'Operación inválida' } };
        let panelErr = false;
        try {
            await runPanelAccion('wifi', { op: 'bloquear', ssid: SSID, mac: MAC, nombre: 'PC' }, 'admin');
        } catch (err) {
            panelErr = true;
            assert(err.statusCode === 400, 'panel 400');
            assert(err.message === 'Operación inválida', 'msg del panel');
        }
        assert(panelErr, 'error del panel debe fallar');

        panel = { status: 400, body: { ok: false, msg: 'Datos de desbloqueo inválidos' } };
        let desErr = false;
        try {
            await runPanelAccion(
                'desbloquear',
                { id: 7, ip: IP, agente: 'SIS3', agente_id: '001' },
                'admin'
            );
        } catch (err) {
            desErr = true;
            assert(err.message === 'Datos de desbloqueo inválidos', 'msg desbloqueo panel');
        }
        assert(desErr, 'error desbloqueo panel');
        console.log('OK error del panel');

        console.log('\nTodos los tests de network-ops-wifi-bloqueos pasaron.');
    } finally {
        resetActionRateLimitForTests();
        await new Promise((resolve) => server.close(resolve));
    }
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exitCode = 1;
});
