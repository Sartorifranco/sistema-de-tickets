/**
 * Tests de alta y baja de accesos VPN Network Ops (vpn_alta, vpn_baja).
 * Usa un servidor HTTP falso (como test-network-ops-wifi-bloqueos.js).
 * Uso: npm run test:network-ops-vpn
 */
const http = require('http');
const path = require('path');
const { isDeepStrictEqual } = require('util');

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, message) {
    assert(isDeepStrictEqual(actual, expected), `${message}: ${JSON.stringify(actual)}`);
}

function section(name) {
    console.log(`\n--- ${name} ---`);
}

async function expectError(promise, status, message) {
    try {
        await promise;
    } catch (err) {
        assert(err.statusCode === status, `${message}: esperaba ${status}, vino ${err.statusCode}`);
        return err;
    }
    throw new Error(`${message}: debía fallar`);
}

/** Reemplaza un módulo antes de cargar el controlador (sin base real). */
function stubModule(rel, exportsObj) {
    const file = path.resolve(__dirname, rel);
    require.cache[file] = { id: file, filename: file, loaded: true, exports: exportsObj };
}

function sumarDias(fecha, dias) {
    const d = new Date(`${fecha}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + dias);
    return d.toISOString().slice(0, 10);
}

async function main() {
    /** @type {{ status: number, body: object|string, lastReq?: { method:string, url:string, headers:object, body:object }, tipos?: object, tiposFalla?: boolean }} */
    let panel = { status: 200, body: { ok: true } };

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
            if (parsed && parsed.accion === 'tipos_listar') {
                panel.lastTipos = {
                    method: req.method || '',
                    headers: { 'x-rol': req.headers['x-rol'], 'x-usuario': req.headers['x-usuario'] },
                    body: parsed,
                };
                if (panel.tiposFalla) {
                    res.writeHead(502, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ ok: false, msg: 'tipos no disponibles' }));
                    return;
                }
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(panel.tipos || { ok: true, tipos: [] }));
                return;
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
            if (typeof panel.body === 'string') {
                res.writeHead(panel.status, { 'Content-Type': 'text/plain' });
                res.end(panel.body);
                return;
            }
            res.writeHead(panel.status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(panel.body));
        });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-vpn';
    process.env.N8N_NETWORK_OPS_BASE_URL = `http://127.0.0.1:${port}/webhook/api/v1`;
    process.env.N8N_NETWORK_OPS_ACCION_URL = `http://127.0.0.1:${port}/accion`;
    delete process.env.N8N_NETWORK_OPS_API_TOKEN;

    const {
        ALLOWED_PANEL_ACCIONES,
        PANEL_ACCION_RATE_LIMITS,
        isAllowedPanelAccion,
        isPanelLectura,
        validateVpnAlta,
        validateVpnBaja,
        hoyArgentina,
        resetActionRateLimitForTests,
        runPanelAccion,
    } = require('../src/services/networkOpsService');

    const HOY = hoyArgentina();
    const AYER = sumarDias(HOY, -1);
    const FUTURA = sumarDias(HOY, 30);
    const DESTINO = 'sistemas.ti@bacarsa.com.ar';
    const ALTA = {
        nombre: 'Persona Prueba',
        grupo: 'Proveedor Salario',
        email: 'persona.prueba@ejemplo.com',
        vence: FUTURA,
        enviar_a: DESTINO,
        notas: 'nota privada de prueba',
    };
    const alta = (cambios) => validateVpnAlta({ ...ALTA, ...cambios });

    try {
        section('Whitelist de accion');
        for (const acc of ['vpn_alta', 'vpn_baja']) {
            assert(ALLOWED_PANEL_ACCIONES.includes(acc), `${acc} en lista`);
            assert(isAllowedPanelAccion(acc) === true, `${acc} permitida`);
            assert(isPanelLectura(acc) === false, `${acc} no es lectura`);
        }
        assert(isAllowedPanelAccion('usuario_guardar') === true, 'usuario_guardar permitida');
        assert(isAllowedPanelAccion('tipo_crear') === true, 'tipo_crear permitida');
        assert(isAllowedPanelAccion('cred_ver') === false, 'cred_ver no permitida');
        console.log('OK whitelist');

        section('vpn_alta con tipos_listar');
        resetActionRateLimitForTests();
        panel = {
            status: 200,
            body: { ok: true, ip: '192.0.2.10', para: DESTINO },
            tipos: {
                ok: true,
                tipos: [
                    { nombre: 'IT', fijo: true },
                    { nombre: 'Proveedor Contabilidad', fijo: false, pref: 'C', desde: 80, hasta: 89, destino: 'conta' },
                ],
            },
        };
        const extra = { ...ALTA, grupo: 'Proveedor Contabilidad' };
        const extraOk = await runPanelAccion('vpn_alta', extra, 'admin', 'supervisor');
        assert(extraOk.ok === true, 'alta con tipo nuevo');
        assertEqual(panel.lastReq.body, { accion: 'vpn_alta', ...extra }, 'cuerpo con tipo nuevo');
        assert(panel.lastTipos && panel.lastTipos.body.accion === 'tipos_listar', 'consulta tipos_listar');
        assert(panel.lastTipos.headers['x-rol'] === 'supervisor', 'tipos_listar con rol');

        resetActionRateLimitForTests();
        panel.tiposFalla = true;
        panel.lastReq = undefined;
        await expectError(runPanelAccion('vpn_alta', extra, 'admin'), 400, 'tipo nuevo si tipos falla');
        assert(panel.lastReq === undefined, 'si tipos falla no manda el alta');
        panel.tiposFalla = false;
        console.log('OK tipos_listar');

        section('Validación vpn_alta');
        assert(alta({}).ok === true, 'alta válida');
        assert(validateVpnAlta(null).ok === false, 'sin cuerpo');

        assert(alta({ nombre: 'A' }).ok === false, 'nombre 1');
        assert(alta({ nombre: '  A  ' }).ok === false, 'nombre 1 recortado');
        assert(alta({ nombre: 'Al' }).ok === true, 'nombre 2');
        assert(alta({ nombre: 'a'.repeat(80) }).ok === true, 'nombre 80');
        assert(alta({ nombre: 'a'.repeat(81) }).ok === false, 'nombre 81');
        assert(alta({ nombre: 'Ana\u0001Paz' }).ok === false, 'nombre control');
        assert(alta({ nombre: 'Ana\nPaz' }).ok === false, 'nombre salto de línea');
        assert(alta({ nombre: 123 }).ok === false, 'nombre no texto');

        for (const grupo of ['IT', 'Proveedor Salario', 'Proveedor Vientri', 'Personal Bacar']) {
            assert(alta({ grupo }).ok === true, `grupo ${grupo}`);
        }
        for (const grupo of ['it', 'Otro', ' IT', '', undefined, ['IT']]) {
            assert(alta({ grupo }).ok === false, `grupo inválido ${JSON.stringify(grupo)}`);
        }

        for (const email of ['', 'sin-arroba', 'a@b', 'a b@ejemplo.com', 'a@b@ejemplo.com', 'a@ejemplo.com,b@ejemplo.com', undefined, 5]) {
            assert(alta({ email }).ok === false, `email inválido ${JSON.stringify(email)}`);
        }
        assert(alta({ email: 'nombre.apellido+vpn@sub.ejemplo.com.ar' }).ok === true, 'email válido');
        assert(alta({ email: `${'a'.repeat(108)}@ejemplo.com` }).ok === true, 'email 120');
        assert(alta({ email: `${'a'.repeat(109)}@ejemplo.com` }).ok === false, 'email 121');

        assert(hoyArgentina(new Date('2026-12-30T01:00:00Z')) === '2026-12-29', 'hoy en hora argentina');
        assert(alta({ vence: HOY }).ok === true, 'vence hoy');
        assert(alta({ vence: AYER }).ok === false, 'vence ayer');
        assert(alta({ vence: '2000-01-01' }).ok === false, 'vence pasada');
        for (const vence of ['2099-02-30', '2099-13-01', '2099-1-5', '31/12/2099', '2099-12-31T00:00:00Z', 20991231]) {
            assert(alta({ vence }).ok === false, `vence inválida ${vence}`);
        }
        for (const vence of ['', null, undefined]) {
            const r = alta({ vence });
            assert(r.ok === true && r.campos.vence === '', 'vence vacío');
        }

        for (const enviar_a of ['admin@bacarsa.com.ar', 'sistemas.ti@bacarsa.com.ar', 'hardware.ti@bacarsa.com.ar']) {
            assert(alta({ enviar_a }).ok === true, `destinatario ${enviar_a}`);
        }
        for (const enviar_a of ['otro@ejemplo.com', 'otro@bacarsa.com.ar', 'admin@bacarsa.com.ar,otro@ejemplo.com', '', undefined, [DESTINO]]) {
            const r = alta({ enviar_a });
            assert(r.ok === false && r.message === 'Destinatario no permitido', 'destinatario fuera de lista');
        }

        assert(alta({ notas: 'a'.repeat(300) }).ok === true, 'notas 300');
        assert(alta({ notas: 'a'.repeat(301) }).ok === false, 'notas 301');
        assert(alta({ notas: undefined }).campos.notas === '', 'notas opcionales');
        console.log('OK validación vpn_alta');

        section('Validación vpn_baja');
        for (const id of [0, -1, 1.5, 'abc', '', null, undefined, true]) {
            assert(validateVpnBaja({ id }).ok === false, `id inválido ${JSON.stringify(id)}`);
        }
        assert(validateVpnBaja({ id: '7' }).id === 7, 'id texto numérico');
        assert(validateVpnBaja({ id: 7, motivo: 'a'.repeat(200) }).ok === true, 'motivo 200');
        assert(validateVpnBaja({ id: 7, motivo: 'a'.repeat(201) }).ok === false, 'motivo 201');
        for (const motivo of ['', '   ', null, undefined]) {
            assert(validateVpnBaja({ id: 7, motivo }).motivo === 'baja desde el panel', 'motivo por defecto');
        }
        console.log('OK validación vpn_baja');

        section('Cuerpos al panel y respuestas');
        resetActionRateLimitForTests();
        panel = {
            status: 200,
            body: { ok: true, code: 0, msg: 'Creado', ip: '192.0.2.10', para: DESTINO, config: 'secreto' },
        };
        const altaRes = await runPanelAccion('vpn_alta', { ...ALTA, accion: 'nombre_pc_renombrar', extra: 'no' }, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'vpn_alta', ...ALTA }, 'cuerpo vpn_alta');
        assert(panel.lastReq.method === 'POST' && panel.lastReq.url === '/accion', 'POST /accion');
        assert(panel.lastReq.headers['x-usuario'] === 'admin', 'x-usuario');
        assertEqual(
            altaRes,
            { ok: true, msg: 'Creado', data: { ip: '192.0.2.10', para: DESTINO } },
            'respuesta vpn_alta'
        );

        const minimo = { nombre: 'Ana Paz', grupo: 'IT', email: 'ana@ejemplo.com', enviar_a: DESTINO };
        await runPanelAccion('vpn_alta', minimo, 'admin');
        assertEqual(
            panel.lastReq.body,
            { accion: 'vpn_alta', ...minimo, vence: '', notas: '' },
            'cuerpo vpn_alta sin opcionales'
        );

        panel = { status: 200, body: { ok: true } };
        const bajaRes = await runPanelAccion('vpn_baja', { id: 7, motivo: 'fin de contrato', extra: 1 }, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'vpn_baja', id: 7, motivo: 'fin de contrato' }, 'cuerpo vpn_baja');
        assertEqual(bajaRes, { ok: true, msg: 'Listo' }, 'respuesta vpn_baja');
        await runPanelAccion('vpn_baja', { id: 7, motivo: '' }, 'admin');
        assertEqual(
            panel.lastReq.body,
            { accion: 'vpn_baja', id: 7, motivo: 'baja desde el panel' },
            'cuerpo vpn_baja motivo por defecto'
        );
        console.log('OK cuerpos');

        section('Validaciones locales no llaman al panel');
        resetActionRateLimitForTests();
        panel.lastReq = undefined;
        const destErr = await expectError(
            runPanelAccion('vpn_alta', { ...ALTA, enviar_a: 'otro@ejemplo.com' }, 'admin'),
            400,
            'destinatario'
        );
        assert(destErr.message === 'Destinatario no permitido', 'mensaje destinatario');
        await expectError(runPanelAccion('vpn_alta', { ...ALTA, grupo: 'Otro' }, 'admin'), 400, 'grupo');
        await expectError(runPanelAccion('vpn_alta', { ...ALTA, email: 'x' }, 'admin'), 400, 'email');
        await expectError(runPanelAccion('vpn_alta', { ...ALTA, vence: AYER }, 'admin'), 400, 'fecha');
        await expectError(runPanelAccion('vpn_baja', { id: 0 }, 'admin'), 400, 'id');
        assert(panel.lastReq === undefined, 'no llama al panel');
        console.log('OK validaciones locales');

        section('Límite por minuto');
        assert(PANEL_ACCION_RATE_LIMITS.vpn_alta === 5, 'vpn_alta 5');
        assert(PANEL_ACCION_RATE_LIMITS.vpn_baja === 5, 'vpn_baja 5');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        for (const [acc, body] of [['vpn_alta', ALTA], ['vpn_baja', { id: 7 }]]) {
            for (let i = 0; i < 5; i += 1) {
                await runPanelAccion(acc, body, 'rate-vpn');
            }
            const lastBefore = panel.lastReq;
            const err = await expectError(runPanelAccion(acc, body, 'rate-vpn'), 429, `6º ${acc}`);
            assert(err.code === 'RATE_LIMIT', 'RATE_LIMIT');
            assert(
                err.message === 'Llegaste al límite de 5 por minuto para esta acción. Esperá un momento.',
                `${acc} msg 5`
            );
            assert(panel.lastReq === lastBefore, 'rate limit no llama al panel');
            await runPanelAccion(acc, body, 'otro-usuario');
        }
        console.log('OK límite por minuto');

        section('Error del panel');
        resetActionRateLimitForTests();
        panel = { status: 400, body: { ok: false, msg: 'No quedan IPs libres' } };
        const panelErr = await expectError(runPanelAccion('vpn_alta', ALTA, 'admin'), 400, 'panel');
        assert(panelErr.message === 'No quedan IPs libres', 'msg del panel tal cual');
        panel = { status: 200, body: 'texto crudo privado' };
        const rawErr = await expectError(runPanelAccion('vpn_alta', ALTA, 'admin'), 502, 'no JSON');
        assert(!rawErr.message.includes('privado'), 'no reenvía cuerpo crudo');
        console.log('OK error del panel');

        section('Controlador, rol y auditoría');
        const auditoria = [];
        stubModule('../src/services/activityLogService.js', {
            logActivity: async (...args) => {
                auditoria.push({ accion: args[3], detalle: args[8], todo: JSON.stringify(args) });
            },
        });
        stubModule('../src/services/mfaService.js', { getMfaStatusForUser: async () => ({}) });
        stubModule('../src/services/networkOpsAutoAsignar.js', {
            parseTicketId: () => null,
            autoAsignarTicketDeAlerta: async () => null,
        });
        const { PERMISSION_KEYS } = require('../src/constants/permissions');
        const { postVpnAlta, postVpnBaja } = require('../src/controllers/networkOpsController');

        const user = { id: 1, email: 'operador@ejemplo.com', username: 'operador', role: 'admin', permissions: [] };
        const llamar = async (handler, body, u = user) => {
            const out = { status: 0, body: null };
            const res = {
                status(code) {
                    out.status = code;
                    return this;
                },
                json(payload) {
                    out.body = payload;
                    return this;
                },
            };
            await handler({ body, user: u }, res, (err) => {
                throw err || new Error('next inesperado');
            });
            return out;
        };

        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, ip: '192.0.2.10', para: DESTINO } };
        let r = await llamar(postVpnAlta, { ...ALTA, enviar_a: 'otro@ejemplo.com' });
        assert(r.status === 400 && r.body.message === 'Destinatario no permitido', 'controlador 400');
        assert(panel.lastReq === undefined && auditoria.length === 0, 'inválido no llama');

        r = await llamar(postVpnAlta, { ...ALTA, rol: 'administrador' });
        assert(r.status === 200, 'controlador alta 200');
        assertEqual(r.body, { ok: true, msg: 'Listo', data: { ip: '192.0.2.10', para: DESTINO } }, 'alta body');
        assert(panel.lastReq.headers['x-rol'] === undefined, 'el navegador no elige rol');
        assert(auditoria[0].accion === 'network_ops_vpn_alta', 'acción auditoría alta');
        assertEqual(
            auditoria[0].detalle,
            { grupo: ALTA.grupo, enviar_a: DESTINO, vence: FUTURA, ip: '192.0.2.10', resultado: 'ok' },
            'auditoría alta'
        );

        panel = { status: 200, body: { ok: true } };
        await llamar(postVpnAlta, ALTA, { ...user, permissions: [PERMISSION_KEYS.MONITORING_NETWORK_OPS_SUPERVISOR] });
        assert(panel.lastReq.headers['x-rol'] === 'supervisor', 'rol de la sesión');
        assert(!('ip' in auditoria[1].detalle), 'sin ip si no vino');

        r = await llamar(postVpnBaja, { id: 7, motivo: 'motivo privado' });
        assertEqual(r.body, { ok: true, msg: 'Listo' }, 'baja body');
        assert(auditoria[2].accion === 'network_ops_vpn_baja', 'acción auditoría baja');
        assertEqual(auditoria[2].detalle, { id: 7, resultado: 'ok' }, 'auditoría baja');

        panel = { status: 400, body: { ok: false, msg: `Ya existe ${ALTA.nombre}` } };
        r = await llamar(postVpnAlta, ALTA);
        assert(r.status === 400 && r.body.message === `Ya existe ${ALTA.nombre}`, 'error al navegador');
        assertEqual(
            auditoria[3].detalle,
            { grupo: ALTA.grupo, enviar_a: DESTINO, vence: FUTURA, resultado: '400' },
            'auditoría alta fallida'
        );
        panel = { status: 404, body: { ok: false, msg: 'motivo privado' } };
        r = await llamar(postVpnBaja, { id: 7, motivo: 'motivo privado' });
        assert(r.status === 404, 'baja fallida');
        assertEqual(auditoria[4].detalle, { id: 7, resultado: '404' }, 'auditoría baja fallida');

        const todo = auditoria.map((a) => a.todo).join('\n');
        for (const privado of [ALTA.nombre, ALTA.email, ALTA.notas, 'motivo privado', 'test-token-vpn']) {
            assert(!todo.includes(privado), 'auditoría sin datos personales ni secretos');
        }
        console.log('OK controlador y auditoría');

        console.log('\nTodos los tests de network-ops-vpn pasaron.');
    } finally {
        resetActionRateLimitForTests();
        await new Promise((resolve) => server.close(resolve));
    }
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exitCode = 1;
});
