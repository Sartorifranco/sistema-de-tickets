/**
 * Tests de navegación Network Ops (sitios, reglas, categoria, regla_nueva, regla_quitar, filtro_ya).
 * Usa un servidor HTTP falso (como test-network-ops-vpn.js).
 * Uso: npm run test:network-ops-navegacion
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

async function main() {
    /** @type {{ status: number, body: object|string, lastReq?: { method:string, url:string, headers:object, body:object } }} */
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

    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-nav';
    process.env.N8N_NETWORK_OPS_BASE_URL = `http://127.0.0.1:${port}/webhook/api/v1`;
    process.env.N8N_NETWORK_OPS_ACCION_URL = `http://127.0.0.1:${port}/accion`;
    delete process.env.N8N_NETWORK_OPS_API_TOKEN;

    const {
        ALLOWED_PANEL_ACCIONES,
        PANEL_ACCION_RATE_LIMITS,
        NAV_CATEGORIAS,
        NAV_CATEGORIAS_BLOQUEO,
        isAllowedPanelAccion,
        isPanelLectura,
        validateSitios,
        validateReglas,
        validateCategoria,
        validateReglaNueva,
        validateReglaQuitar,
        validateFiltroYa,
        resetActionRateLimitForTests,
        runPanelAccion,
    } = require('../src/services/networkOpsService');

    const WIN = 'usuario.privado';
    const NOTA = 'nota privada de prueba';
    const SITIOS = { ip: '192.0.2.10', nombre: 'PC Prueba 01' };
    const REGLAS = { equipo: 'PC-PRUEBA-01' };
    const CAT = { dominio: 'ejemplo.com', categoria: 'Música' };
    const NUEVA = { equipo: 'PC-PRUEBA-01', usuario: '', tipo: 'categoria', valor: 'Redes sociales', regla: 'bloquear' };
    const QUITAR = { id: 12, objeto: 'PC-PRUEBA-01', valor: 'Redes sociales' };
    const FILTRO = { agente_id: '007', agente: 'PC-PRUEBA-01' };
    const CASOS = [
        ['sitios', SITIOS, 15],
        ['reglas', REGLAS, 15],
        ['categoria', CAT, 15],
        ['regla_nueva', NUEVA, 15],
        ['regla_quitar', QUITAR, 15],
        ['filtro_ya', FILTRO, 5],
    ];
    const nueva = (cambios) => validateReglaNueva({ ...NUEVA, ...cambios });
    const quitar = (cambios) => validateReglaQuitar({ ...QUITAR, ...cambios });
    const cat = (cambios) => validateCategoria({ ...CAT, ...cambios });

    const dominio253 = `${`${'a'.repeat(63)}.`.repeat(3)}${'b'.repeat(61)}`;
    const DOMINIOS_INVALIDOS = [
        'https://ejemplo.com',
        'http://ejemplo.com',
        'ejemplo.com/',
        'ejemplo.com/ruta',
        'ejemplo.com:8080',
        'ejemplo.com?x=1',
        '*.ejemplo.com',
        'ejem plo.com',
        'ejem_plo.com',
        '.ejemplo.com',
        'ejemplo..com',
        '-ejemplo.com',
        `${'a'.repeat(64)}.com`,
        `${dominio253}b`,
        '',
        undefined,
        42,
        ['ejemplo.com'],
    ];

    try {
        section('Whitelist de accion');
        for (const [acc] of CASOS) {
            assert(ALLOWED_PANEL_ACCIONES.includes(acc), `${acc} en lista`);
            assert(isAllowedPanelAccion(acc) === true, `${acc} permitida`);
            assert(isPanelLectura(acc) === false, `${acc} no va por /acciones/lectura`);
        }
        for (const acc of ['nombre_pc_renombrar', 'prog_bloq_agregar']) {
            assert(isAllowedPanelAccion(acc) === false, `${acc} no permitida`);
        }
        console.log('OK whitelist');

        section('Validación sitios y reglas');
        assert(validateSitios(SITIOS).ok === true, 'sitios válido');
        assert(validateSitios(null).ok === false, 'sitios sin cuerpo');
        for (const ip of ['', '192.0.2', '192.0.2.256', '::1', 'ejemplo', undefined]) {
            assert(validateSitios({ ...SITIOS, ip }).ok === false, `ip inválida ${ip}`);
        }
        assert(validateSitios({ ...SITIOS, nombre: 'a' }).ok === true, 'nombre 1');
        assert(validateSitios({ ...SITIOS, nombre: 'a'.repeat(80) }).ok === true, 'nombre 80');
        for (const nombre of ['', '  ', 'a'.repeat(81), 'a\u0001b', undefined, 5]) {
            assert(validateSitios({ ...SITIOS, nombre }).ok === false, 'nombre inválido');
        }

        assert(validateReglas({ equipo: 'pc-Prueba_01.local' }).campos.equipo === 'PC-PRUEBA_01.LOCAL', 'equipo en mayúsculas');
        assert(validateReglas({ equipo: 'a'.repeat(60) }).ok === true, 'equipo 60');
        for (const equipo of ['', 'a'.repeat(61), 'PC 01', 'PC\\uno', 'PC/01', 'ı', undefined, 7]) {
            const r = validateReglas({ equipo });
            assert(r.ok === false && r.message === 'Equipo inválido', `equipo inválido ${equipo}`);
        }
        console.log('OK sitios y reglas');

        section('Validación categoria');
        assert(NAV_CATEGORIAS.length === 22, '22 categorías');
        for (const categoria of NAV_CATEGORIAS) assert(cat({ categoria }).ok === true, `categoría ${categoria}`);
        for (const categoria of ['Sin clasificar', 'musica', 'Musica', 'música', ' Música', 'Otra', '', undefined, ['Otros']]) {
            assert(cat({ categoria }).ok === false, `categoría inválida ${categoria}`);
        }
        for (const dominio of ['ejemplo.com', 'sub.ejemplo.com.ar', 'mi-sitio2.net', 'srvlocal', dominio253]) {
            assert(cat({ dominio }).ok === true, `dominio válido ${dominio}`);
        }
        for (const dominio of DOMINIOS_INVALIDOS) {
            const r = cat({ dominio });
            assert(r.ok === false && r.message === 'Dominio inválido', `dominio inválido ${dominio}`);
        }
        console.log('OK categoria');

        section('Validación regla_nueva');
        assert(nueva({ equipo: 'pc-prueba-01' }).campos.equipo === 'PC-PRUEBA-01', 'equipo en mayúsculas');
        assert(nueva({ equipo: 'PC 01' }).ok === false, 'equipo inválido');
        for (const usuario of ['', null, undefined]) {
            const r = nueva({ usuario });
            assert(r.ok === true && r.campos.usuario === '', 'usuario vacío = toda la PC');
        }
        for (const usuario of ['a', 'ana.paz_2-b', 'Ana Paz', 'a'.repeat(40)]) {
            assert(nueva({ usuario }).ok === true, `usuario válido ${usuario}`);
        }
        for (const usuario of ['a'.repeat(41), 'PC\\ana', 'ana@ejemplo.com', 'ana;x', 5]) {
            assert(nueva({ usuario }).ok === false, `usuario inválido ${usuario}`);
        }
        for (const tipo of ['dominio', 'Categoria', '', undefined]) assert(nueva({ tipo }).ok === false, 'tipo inválido');
        for (const regla of ['Bloquear', 'denegar', '', undefined]) assert(nueva({ regla }).ok === false, 'regla inválida');
        assert(nueva({ regla: 'permitir' }).ok === true, 'permitir');
        assert(NAV_CATEGORIAS_BLOQUEO.length === 15, '15 categorías bloqueables');
        for (const valor of NAV_CATEGORIAS_BLOQUEO) {
            assert(NAV_CATEGORIAS.includes(valor), `${valor} está en CATL`);
            assert(nueva({ valor }).ok === true, `bloqueable ${valor}`);
        }
        for (const valor of ['Seguridad', 'Trabajo y oficina', 'Red local', 'ejemplo.com', '', undefined]) {
            assert(nueva({ valor }).ok === false, `no bloqueable ${valor}`);
        }
        assert(nueva({ tipo: 'sitio', valor: 'linkedin.com', regla: 'permitir' }).ok === true, 'sitio válido');
        for (const valor of [...DOMINIOS_INVALIDOS, 'Redes sociales']) {
            const r = nueva({ tipo: 'sitio', valor });
            assert(r.ok === false && r.message === 'Dominio inválido', `sitio inválido ${valor}`);
        }
        assert(nueva({ nota: 'a'.repeat(200) }).ok === true, 'nota 200');
        assert(nueva({ nota: 'a'.repeat(201) }).ok === false, 'nota 201');
        console.log('OK regla_nueva');

        section('Validación regla_quitar');
        for (const id of [0, -1, 1.5, 'abc', '', null, undefined]) assert(quitar({ id }).ok === false, `id inválido ${id}`);
        assert(quitar({ id: '12' }).campos.id === 12, 'id texto numérico');
        assert(quitar({ objeto: 'pc-prueba-01' }).campos.objeto === 'PC-PRUEBA-01', 'objeto en mayúsculas');
        const conUsuario = quitar({ objeto: 'pc-prueba-01\\Ana Paz' });
        assert(conUsuario.ok && conUsuario.campos.objeto === 'PC-PRUEBA-01\\Ana Paz', 'objeto con usuario');
        assert(conUsuario.equipo === 'PC-PRUEBA-01', 'equipo del objeto');
        for (const objeto of ['', '\\ana', 'PC01\\', 'PC01\\  ', 'PC 01\\ana', 'PC01\\a\\b', 'PC01\\ana@x', `PC01\\${'a'.repeat(41)}`, undefined, 3]) {
            assert(quitar({ objeto }).ok === false, `objeto inválido ${objeto}`);
        }
        assert(quitar({ valor: 'a'.repeat(253) }).ok === true, 'valor 253');
        assert(quitar({ valor: 'a'.repeat(254) }).ok === false, 'valor 254');
        console.log('OK regla_quitar');

        section('Validación filtro_ya');
        assert(validateFiltroYa({ ...FILTRO, agente_id: 'a'.repeat(20) }).ok === true, 'agente_id 20');
        for (const agente_id of ['', 'a'.repeat(21), '00 7', '007;', undefined, 7]) {
            assert(validateFiltroYa({ ...FILTRO, agente_id }).ok === false, `agente_id inválido ${agente_id}`);
        }
        assert(validateFiltroYa({ ...FILTRO, agente: 'a'.repeat(60) }).ok === true, 'agente 60');
        for (const agente of ['', 'a'.repeat(61), undefined]) {
            assert(validateFiltroYa({ ...FILTRO, agente }).ok === false, 'agente inválido');
        }
        console.log('OK filtro_ya');

        section('Cuerpos al panel y respuestas');
        resetActionRateLimitForTests();
        const datosSitios = { agente: 'pc-prueba-01', total: 3, sitios: [{ sitio: 'ejemplo.com', veces: 3 }] };
        panel = { status: 200, body: { ok: true, code: 0, ...datosSitios } };
        const sitiosRes = await runPanelAccion('sitios', { ...SITIOS, accion: 'nombre_pc_renombrar', extra: 1 }, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'sitios', ...SITIOS }, 'cuerpo sitios');
        assert(panel.lastReq.method === 'POST' && panel.lastReq.url === '/accion', 'POST /accion');
        assert(panel.lastReq.headers['x-usuario'] === 'admin', 'x-usuario');
        assertEqual(sitiosRes, { ok: true, data: datosSitios }, 'respuesta sitios');

        const datosReglas = { reglas: [], usuarios_pc: [WIN], ultima_consulta: null };
        panel = { status: 200, body: { ok: true, ...datosReglas } };
        const reglasRes = await runPanelAccion('reglas', { equipo: 'pc-prueba-01', extra: 1 }, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'reglas', equipo: 'PC-PRUEBA-01' }, 'cuerpo reglas');
        assertEqual(reglasRes, { ok: true, data: datosReglas }, 'respuesta reglas');

        panel = { status: 200, body: { ok: true } };
        const catRes = await runPanelAccion('categoria', { ...CAT, extra: 1 }, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'categoria', ...CAT }, 'cuerpo categoria');
        assertEqual(catRes, { ok: true, msg: 'Listo' }, 'respuesta categoria');

        await runPanelAccion('regla_nueva', { ...NUEVA, equipo: 'pc-prueba-01', usuario: undefined, extra: 1 }, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'regla_nueva', ...NUEVA }, 'cuerpo regla_nueva');
        const completa = { ...NUEVA, usuario: WIN, tipo: 'sitio', valor: 'ejemplo.com', regla: 'permitir', nota: NOTA };
        await runPanelAccion('regla_nueva', completa, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'regla_nueva', ...completa }, 'cuerpo regla_nueva completa');

        await runPanelAccion('regla_quitar', { ...QUITAR, objeto: `pc-prueba-01\\${WIN}`, extra: 1 }, 'admin');
        assertEqual(
            panel.lastReq.body,
            { accion: 'regla_quitar', ...QUITAR, objeto: `PC-PRUEBA-01\\${WIN}` },
            'cuerpo regla_quitar'
        );

        await runPanelAccion('filtro_ya', { ...FILTRO, modo: 'nombre_pc_renombrar' }, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'filtro_ya', ...FILTRO }, 'cuerpo filtro_ya');
        console.log('OK cuerpos');

        section('Validaciones locales no llaman al panel');
        resetActionRateLimitForTests();
        panel.lastReq = undefined;
        for (const [acc] of CASOS) {
            const err = await expectError(runPanelAccion(acc, {}, 'admin'), 400, acc);
            assert(err.code === `INVALID_${acc.toUpperCase()}`, `código ${acc}`);
        }
        const domErr = await expectError(
            runPanelAccion('categoria', { ...CAT, dominio: 'https://ejemplo.com' }, 'admin'),
            400,
            'dominio'
        );
        assert(domErr.message === 'Dominio inválido', 'mensaje dominio');
        await expectError(runPanelAccion('nombre_pc_renombrar', FILTRO, 'admin'), 400, 'nombre_pc_renombrar');
        assert(panel.lastReq === undefined, 'no llama al panel');
        console.log('OK validaciones locales');

        section('Límite por minuto');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        for (const [acc, body, limite] of CASOS) {
            assert(PANEL_ACCION_RATE_LIMITS[acc] === limite, `${acc} ${limite}`);
            for (let i = 0; i < limite; i += 1) {
                await runPanelAccion(acc, body, 'rate-nav');
            }
            const lastBefore = panel.lastReq;
            const err = await expectError(runPanelAccion(acc, body, 'rate-nav'), 429, `${acc} excedido`);
            assert(err.code === 'RATE_LIMIT', 'RATE_LIMIT');
            assert(
                err.message === `Llegaste al límite de ${limite} por minuto para esta acción. Esperá un momento.`,
                `${acc} msg ${limite}`
            );
            assert(panel.lastReq === lastBefore, 'rate limit no llama al panel');
            await runPanelAccion(acc, body, 'otro-usuario');
        }
        console.log('OK límite por minuto');

        section('Error del panel');
        resetActionRateLimitForTests();
        panel = { status: 400, body: { ok: false, msg: 'Esta PC no tiene agente de Wazuh' } };
        const panelErr = await expectError(runPanelAccion('filtro_ya', FILTRO, 'admin'), 400, 'panel');
        assert(panelErr.message === 'Esta PC no tiene agente de Wazuh', 'msg del panel tal cual');
        panel = { status: 200, body: 'texto crudo privado' };
        const rawErr = await expectError(runPanelAccion('sitios', SITIOS, 'admin'), 502, 'no JSON');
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
        const ctrl = require('../src/controllers/networkOpsController');

        const user = { id: 1, email: 'operador@ejemplo.com', username: 'operador', role: 'admin', permissions: [] };
        const supervisor = { ...user, permissions: [PERMISSION_KEYS.MONITORING_NETWORK_OPS_SUPERVISOR] };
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

        const lecturas = [
            [ctrl.postSitios, SITIOS],
            [ctrl.postReglas, REGLAS],
        ];
        const escrituras = [
            ['categoria', ctrl.postCategoria, CAT, { dominio: 'ejemplo.com', categoria: 'Música' }],
            [
                'regla_nueva',
                ctrl.postReglaNueva,
                completa,
                { equipo: 'PC-PRUEBA-01', tipo: 'sitio', regla: 'permitir', valor: 'ejemplo.com', con_usuario: 'sí' },
            ],
            [
                'regla_quitar',
                ctrl.postReglaQuitar,
                { ...QUITAR, objeto: `pc-prueba-01\\${WIN}` },
                { id: 12, equipo: 'PC-PRUEBA-01' },
            ],
            ['filtro_ya', ctrl.postFiltroYa, FILTRO, { agente: 'PC-PRUEBA-01' }],
        ];
        const todas = [...lecturas, ...escrituras.map(([, h, b]) => [h, b])];

        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        for (const [h] of todas) {
            const r = await llamar(h, {});
            assert(r.status === 400 && r.body.ok === false, 'controlador 400');
        }
        assert(panel.lastReq === undefined && auditoria.length === 0, 'inválido no llama');

        for (const [h, b] of todas) {
            await llamar(h, { ...b, rol: 'administrador' });
            assert(panel.lastReq.headers['x-rol'] === undefined, 'el navegador no elige rol');
            await llamar(h, b, supervisor);
            assert(panel.lastReq.headers['x-rol'] === 'supervisor', 'rol de la sesión');
        }
        auditoria.length = 0;
        resetActionRateLimitForTests();

        panel = { status: 200, body: { ok: true, ...datosReglas } };
        for (const [h, b] of lecturas) {
            const r = await llamar(h, b);
            assert(r.status === 200, 'lectura 200');
            assertEqual(r.body, { ok: true, data: datosReglas }, 'lectura body');
        }
        panel = { status: 400, body: { ok: false, msg: 'Equipo inválido' } };
        for (const [h, b] of lecturas) {
            const r = await llamar(h, b);
            assert(r.status === 400 && r.body.message === 'Equipo inválido', 'error de lectura');
        }
        assert(auditoria.length === 0, 'lecturas sin auditoría');

        for (const [acc, h, b, detalle] of escrituras) {
            panel = { status: 200, body: { ok: true } };
            let r = await llamar(h, b);
            assertEqual(r.body, { ok: true, msg: 'Listo' }, `${acc} body`);
            let a = auditoria[auditoria.length - 1];
            assert(a.accion === `network_ops_${acc}`, `acción auditoría ${acc}`);
            assertEqual(a.detalle, { ...detalle, resultado: 'ok' }, `auditoría ${acc}`);

            panel = { status: 400, body: { ok: false, msg: `Regla inválida para ${WIN}` } };
            r = await llamar(h, b);
            assert(r.status === 400 && r.body.message === `Regla inválida para ${WIN}`, `${acc} error al navegador`);
            a = auditoria[auditoria.length - 1];
            assertEqual(a.detalle, { ...detalle, resultado: '400' }, `auditoría ${acc} fallida`);
        }

        panel = { status: 200, body: { ok: true } };
        await llamar(ctrl.postReglaNueva, NUEVA);
        assert(auditoria[auditoria.length - 1].detalle.con_usuario === 'no', 'sin usuario');

        const todo = auditoria.map((a) => a.todo).join('\n');
        for (const privado of [WIN, NOTA, 'test-token-nav']) {
            assert(!todo.includes(privado), 'auditoría sin datos personales ni secretos');
        }
        console.log('OK controlador y auditoría');

        console.log('\nTodos los tests de network-ops-navegacion pasaron.');
    } finally {
        resetActionRateLimitForTests();
        await new Promise((resolve) => server.close(resolve));
    }
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exitCode = 1;
});
