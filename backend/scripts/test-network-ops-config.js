/**
 * Tests de Usuarios, Configuración y tipos VPN (etapa 6).
 * Panel falso. Uso: npm run test:network-ops-config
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

function stubModule(rel, exportsObj) {
    const file = path.resolve(__dirname, rel);
    require.cache[file] = { id: file, filename: file, loaded: true, exports: exportsObj };
}

async function main() {
    /** @type {{ status: number, body: object|string, lastReq?: object, lastGet?: object, gets: number, posts: number }} */
    let panel = { status: 200, body: { ok: true }, gets: 0, posts: 0 };

    const server = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => {
            raw += chunk;
        });
        req.on('end', () => {
            if (req.method === 'GET') {
                panel.gets += 1;
                panel.lastGet = {
                    url: req.url || '',
                    headers: {
                        'x-rol': req.headers['x-rol'],
                        'x-usuario': req.headers['x-usuario'],
                    },
                };
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(panel.getBody || panel.body));
                return;
            }
            let parsed = {};
            try {
                parsed = raw ? JSON.parse(raw) : {};
            } catch {
                parsed = { _raw: raw };
            }
            panel.posts += 1;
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

    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-config';
    process.env.N8N_NETWORK_OPS_BASE_URL = `http://127.0.0.1:${port}/webhook/api/v1`;
    process.env.N8N_NETWORK_OPS_ACCION_URL = `http://127.0.0.1:${port}/accion`;
    delete process.env.N8N_NETWORK_OPS_API_TOKEN;

    const {
        ALLOWED_PANEL_ACCIONES,
        PANEL_ACCION_RATE_LIMITS,
        isAllowedPanelAccion,
        validateUsuarioGuardar,
        validateTipoCrear,
        validateCatEquipoGuardar,
        validateCatEquipoBorrar,
        recortarCamposAdminNetworkOps,
        resetActionRateLimitForTests,
        fetchNetworkOpsResource,
        runPanelAccion,
        MSG_SOLO_ADMIN_NETWORK_OPS,
        MSG_FALTA_DUENO,
    } = require('../src/services/networkOpsService');

    const USUARIO = {
        id: null,
        nombre: 'Ana Pérez',
        email: 'Ana.Perez@bacarsa.com.ar',
        usuario: 'Ana.Perez',
        admin: false,
        rol: '',
        activo: true,
    };
    const TIPO = {
        nombre: 'Proveedor Contabilidad',
        rutas: '192.168.0.50/32, 192.168.0.51/32',
        destino: 'contasrv (192.168.0.50) por Escritorio remoto',
    };
    const CAT = {
        mac: 'aa-bb-cc-dd-ee-ff',
        ip_fija: '192.168.0.59',
        categoria: 'propio_sin_wazuh',
        tipo: 'Impresora',
        nombre: 'Tablet deposito',
        dueno: '',
        nota: 'nota privada',
        revisar_el: '2026-12-31',
    };

    try {
        section('Whitelist y límites');
        for (const acc of ['usuario_guardar', 'tipo_crear', 'cat_equipo_guardar', 'cat_equipo_borrar']) {
            assert(ALLOWED_PANEL_ACCIONES.includes(acc), `${acc} en lista`);
            assert(isAllowedPanelAccion(acc) === true, `${acc} permitida`);
            assert(PANEL_ACCION_RATE_LIMITS[acc] === 5, `${acc} 5/min`);
        }
        assert(isAllowedPanelAccion('cred_ver') === false, 'cred_ver no permitida');
        console.log('OK whitelist');

        section('Validación usuario_guardar');
        const uOk = validateUsuarioGuardar(USUARIO, 'otro@ejemplo.com');
        assert(uOk.ok === true, 'usuario válido');
        assert(uOk.campos.usuario === 'ana.perez', 'usuario en minúsculas');
        assert(uOk.campos.id === null, 'id null');
        assert(validateUsuarioGuardar({ ...USUARIO, id: 7 }, '').campos.id === 7, 'id entero');
        for (const id of [0, -1, 1.5, 'x', true]) {
            assert(validateUsuarioGuardar({ ...USUARIO, id }, '').ok === false, `id inválido ${id}`);
        }
        assert(validateUsuarioGuardar({ ...USUARIO, nombre: 'A' }, '').ok === true, 'nombre 1');
        assert(validateUsuarioGuardar({ ...USUARIO, nombre: "D'Angelo Pérez-López." }, '').ok === true, 'nombre tildes');
        assert(validateUsuarioGuardar({ ...USUARIO, nombre: '' }, '').ok === false, 'nombre vacío');
        assert(validateUsuarioGuardar({ ...USUARIO, nombre: 'a'.repeat(81) }, '').ok === false, 'nombre 81');
        assert(validateUsuarioGuardar({ ...USUARIO, nombre: 'Ana 2' }, '').ok === false, 'nombre con número');
        assert(validateUsuarioGuardar({ ...USUARIO, email: 'ana@ejemplo.com' }, '').ok === false, 'email otro dominio');
        assert(validateUsuarioGuardar({ ...USUARIO, email: `${'a'.repeat(110)}@bacarsa.com.ar` }, '').ok === false, 'email largo');
        assert(validateUsuarioGuardar({ ...USUARIO, usuario: 'A' }, '').ok === false, 'usuario 1');
        assert(validateUsuarioGuardar({ ...USUARIO, usuario: 'ab' }, '').ok === true, 'usuario 2');
        assert(validateUsuarioGuardar({ ...USUARIO, usuario: 'a'.repeat(30) }, '').ok === true, 'usuario 30');
        assert(validateUsuarioGuardar({ ...USUARIO, usuario: 'a'.repeat(31) }, '').ok === false, 'usuario 31');
        assert(validateUsuarioGuardar({ ...USUARIO, usuario: 'ana paz' }, '').ok === false, 'usuario espacio');
        assert(validateUsuarioGuardar({ ...USUARIO, admin: 'true' }, '').ok === false, 'admin no bool');
        assert(validateUsuarioGuardar({ ...USUARIO, rol: 'admin' }, '').ok === false, 'rol inválido');
        assert(validateUsuarioGuardar({ ...USUARIO, rol: 'supervisor' }, '').ok === true, 'rol supervisor');
        assert(validateUsuarioGuardar({ ...USUARIO, activo: 1 }, '').ok === false, 'activo no bool');

        const selfOff = validateUsuarioGuardar({ ...USUARIO, usuario: 'cristian', activo: false }, 'cristian');
        assert(selfOff.ok === false, 'no se quita el acceso a sí mismo');
        const selfAdm = validateUsuarioGuardar(
            { ...USUARIO, usuario: 'cristian', admin: false },
            'Cristian'
        );
        assert(selfAdm.ok === false, 'no se quita el admin a sí mismo');
        assert(
            validateUsuarioGuardar({ ...USUARIO, usuario: 'cristian', admin: true }, 'cristian').ok === true,
            'puede editarse si sigue admin y activo'
        );
        assert(
            validateUsuarioGuardar({ ...USUARIO, usuario: 'cristian', activo: false }, 'otro').ok === true,
            'si no coincide el x-usuario, se omite'
        );
        console.log('OK validación usuario_guardar');

        section('Validación tipo_crear');
        assert(validateTipoCrear(TIPO).ok === true, 'tipo válido');
        assert(validateTipoCrear({ ...TIPO, nombre: 'Ab' }).ok === false, 'nombre 2');
        assert(validateTipoCrear({ ...TIPO, nombre: 'Abc' }).ok === true, 'nombre 3');
        assert(validateTipoCrear({ ...TIPO, nombre: 'a'.repeat(40) }).ok === true, 'nombre 40');
        assert(validateTipoCrear({ ...TIPO, nombre: 'a'.repeat(41) }).ok === false, 'nombre 41');
        assert(validateTipoCrear({ ...TIPO, nombre: 'Tipo_1' }).ok === false, 'nombre con _');
        assert(validateTipoCrear({ ...TIPO, rutas: '192.168.0.50/32' }).ok === true, 'una ruta');
        assert(validateTipoCrear({ ...TIPO, rutas: '192.168.0.50/7' }).ok === false, 'cidr /7');
        assert(validateTipoCrear({ ...TIPO, rutas: '192.168.0.50/33' }).ok === false, 'cidr /33');
        assert(validateTipoCrear({ ...TIPO, rutas: '192.168.0.50' }).ok === false, 'sin prefijo');
        const diez = Array.from({ length: 10 }, (_, i) => `10.0.0.${i}/32`).join(',');
        assert(validateTipoCrear({ ...TIPO, rutas: diez }).ok === true, '10 rutas');
        assert(validateTipoCrear({ ...TIPO, rutas: `${diez},10.0.0.10/32` }).ok === false, '11 rutas');
        assert(validateTipoCrear({ ...TIPO, destino: '' }).ok === false, 'destino vacío');
        assert(validateTipoCrear({ ...TIPO, destino: 'a'.repeat(200) }).ok === true, 'destino 200');
        assert(validateTipoCrear({ ...TIPO, destino: 'a'.repeat(201) }).ok === false, 'destino 201');
        assert(validateTipoCrear({ ...TIPO, destino: 'x\u0001y' }).ok === false, 'destino control');
        console.log('OK validación tipo_crear');

        section('Validación cat_equipo');
        const catOk = validateCatEquipoGuardar(CAT);
        assert(catOk.ok === true, 'cat válida');
        assert(catOk.campos.mac === 'AA:BB:CC:DD:EE:FF', 'mac normalizada');
        assert(validateCatEquipoGuardar({ ...CAT, mac: 'zz' }).ok === false, 'mac inválida');
        assert(validateCatEquipoGuardar({ ...CAT, categoria: 'otro' }).ok === false, 'categoria inválida');
        assert(validateCatEquipoGuardar({ ...CAT, tipo: '' }).ok === true, 'tipo vacío');
        assert(validateCatEquipoGuardar({ ...CAT, tipo: 'Camara' }).ok === true, 'tipo Camara');
        assert(validateCatEquipoGuardar({ ...CAT, tipo: 'Cámara' }).ok === false, 'tipo con tilde');
        assert(validateCatEquipoGuardar({ ...CAT, nombre: 'a'.repeat(60) }).ok === true, 'nombre 60');
        assert(validateCatEquipoGuardar({ ...CAT, nombre: 'a'.repeat(61) }).ok === false, 'nombre 61');
        const tercero = validateCatEquipoGuardar({ ...CAT, categoria: 'tercero', dueno: '' });
        assert(tercero.ok === false && tercero.message === MSG_FALTA_DUENO, 'falta dueño');
        assert(
            validateCatEquipoGuardar({ ...CAT, categoria: 'tercero', dueno: 'Depositario' }).ok === true,
            'tercero con dueño'
        );
        assert(validateCatEquipoGuardar({ ...CAT, dueno: 'a'.repeat(61) }).ok === false, 'dueño 61');
        assert(validateCatEquipoGuardar({ ...CAT, ip_fija: '' }).ok === true, 'ip vacía');
        assert(validateCatEquipoGuardar({ ...CAT, ip_fija: '999.0.0.1' }).ok === false, 'ip inválida');
        assert(validateCatEquipoGuardar({ ...CAT, nota: 'a'.repeat(200) }).ok === true, 'nota 200');
        assert(validateCatEquipoGuardar({ ...CAT, nota: 'a'.repeat(201) }).ok === false, 'nota 201');
        assert(validateCatEquipoGuardar({ ...CAT, revisar_el: '' }).ok === true, 'fecha vacía');
        assert(validateCatEquipoGuardar({ ...CAT, revisar_el: '2026-02-30' }).ok === false, 'fecha irreal');
        assert(validateCatEquipoBorrar({ mac: 'aabbccddeeff' }).campos.mac === 'AA:BB:CC:DD:EE:FF', 'borrar mac');
        assert(validateCatEquipoBorrar({ mac: 'no' }).ok === false, 'borrar mac mala');
        console.log('OK validación cat_equipo');

        section('Cuerpos exactos al panel');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, msg: 'Guardado' }, gets: 0, posts: 0 };
        await runPanelAccion('usuario_guardar', { ...USUARIO, extra: 1 }, 'admin', 'administrador');
        assertEqual(
            panel.lastReq.body,
            {
                accion: 'usuario_guardar',
                id: null,
                nombre: 'Ana Pérez',
                email: 'Ana.Perez@bacarsa.com.ar',
                usuario: 'ana.perez',
                admin: false,
                rol: '',
                activo: true,
            },
            'cuerpo usuario_guardar'
        );
        assert(panel.lastReq.headers['x-rol'] === 'administrador', 'x-rol admin');

        panel.body = { ok: true, mensaje: 'Tipo creado en el panel.' };
        const tipoRes = await runPanelAccion('tipo_crear', { ...TIPO, extra: true }, 'admin', 'administrador');
        assertEqual(
            panel.lastReq.body,
            {
                accion: 'tipo_crear',
                nombre: TIPO.nombre,
                rutas: '192.168.0.50/32, 192.168.0.51/32',
                destino: TIPO.destino,
            },
            'cuerpo tipo_crear'
        );
        assert(tipoRes.msg === 'Tipo creado en el panel.', 'tipo_crear usa mensaje');

        panel.body = { ok: true, msg: 'Solo msg' };
        const tipoMsg = await runPanelAccion('tipo_crear', TIPO, 'admin', 'administrador');
        assert(tipoMsg.msg === 'Solo msg', 'tipo_crear usa msg si no hay mensaje');

        panel.body = { ok: true };
        await runPanelAccion('cat_equipo_guardar', CAT, 'admin', 'administrador');
        assertEqual(
            panel.lastReq.body,
            {
                accion: 'cat_equipo_guardar',
                mac: 'AA:BB:CC:DD:EE:FF',
                ip_fija: '192.168.0.59',
                categoria: 'propio_sin_wazuh',
                tipo: 'Impresora',
                nombre: 'Tablet deposito',
                dueno: '',
                nota: 'nota privada',
                revisar_el: '2026-12-31',
            },
            'cuerpo cat_equipo_guardar'
        );
        await runPanelAccion('cat_equipo_borrar', { mac: 'aa:bb:cc:dd:ee:ff' }, 'admin', 'administrador');
        assertEqual(
            panel.lastReq.body,
            { accion: 'cat_equipo_borrar', mac: 'AA:BB:CC:DD:EE:FF' },
            'cuerpo cat_equipo_borrar'
        );
        console.log('OK cuerpos');

        section('Límite 5/min');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true }, gets: 0, posts: 0 };
        for (let i = 0; i < 5; i += 1) {
            await runPanelAccion('cat_equipo_borrar', { mac: 'AA:BB:CC:DD:EE:FF' }, 'rate-cfg');
        }
        const lastBefore = panel.lastReq;
        const lim = await expectError(
            runPanelAccion('cat_equipo_borrar', { mac: 'AA:BB:CC:DD:EE:FF' }, 'rate-cfg'),
            429,
            '6º borrar'
        );
        assert(lim.code === 'RATE_LIMIT', 'RATE_LIMIT');
        assert(panel.lastReq === lastBefore, 'rate limit no llama');
        console.log('OK límite');

        section('Recorte de lectura para no administradores');
        const crudo = {
            ok: true,
            usuarios_full: [{ id: 1, usuario: 'ana', nombre: 'Ana', email: 'ana@bacarsa.com.ar' }],
            chat: { conectado: true, aviso: true, estado: 'ok' },
            categorias_equipos: [{ mac: 'AA:BB:CC:DD:EE:FF', nombre: 'Tablet', dueno: 'X', nota: 'n' }],
            barrido_red: { resumen: { total: 1 }, filas: [{ ip: '192.0.2.10', nombre: 'eq' }] },
            inventario: [],
        };
        const recorte = recortarCamposAdminNetworkOps(crudo, null);
        assert(recorte.usuarios_full === null, 'usuarios_full null');
        assert(!('chat' in recorte), 'sin chat');
        assert(!('categorias_equipos' in recorte), 'sin categorias');
        assert(recorte.barrido_red && recorte.barrido_red.filas.length === 1, 'barrido se queda');
        const adminKeep = recortarCamposAdminNetworkOps(crudo, 'administrador');
        assert(Array.isArray(adminKeep.usuarios_full), 'admin conserva usuarios_full');
        const sup = recortarCamposAdminNetworkOps(crudo, 'supervisor');
        assert(sup.usuarios_full === null && !('chat' in sup), 'supervisor también se recorta');

        panel = { status: 200, body: { ok: true }, getBody: crudo, gets: 0, posts: 0 };
        const sinRol = await fetchNetworkOpsResource('resumen', 'operador', null);
        assert(sinRol.data.usuarios_full === null, 'fetch sin rol recorta usuarios_full');
        assert(!('chat' in sinRol.data), 'fetch sin rol sin chat');
        assert(!('categorias_equipos' in sinRol.data), 'fetch sin rol sin categorias');
        assert(sinRol.data.barrido_red, 'fetch sin rol conserva barrido');
        const conAdmin = await fetchNetworkOpsResource('resumen', 'admin', 'administrador');
        assert(Array.isArray(conAdmin.data.usuarios_full), 'fetch admin conserva');
        assert(conAdmin.data.chat && conAdmin.data.chat.conectado === true, 'fetch admin chat');
        const redSin = await fetchNetworkOpsResource('red', 'operador', 'supervisor');
        assert(redSin.data.usuarios_full === null, 'red supervisor recorta');
        console.log('OK recorte');

        section('Controlador, 403, auditoría');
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
        const {
            postUsuarioGuardar,
            postTipoCrear,
            postCatEquipoGuardar,
            postCatEquipoBorrar,
            getNetworkOpsResource,
        } = require('../src/controllers/networkOpsController');

        const userBase = {
            id: 1,
            email: 'operador@ejemplo.com',
            username: 'operador',
            role: 'admin',
            permissions: [],
        };
        const userAdmin = {
            ...userBase,
            permissions: [PERMISSION_KEYS.MONITORING_NETWORK_OPS_ADMIN],
        };
        const userSup = {
            ...userBase,
            permissions: [PERMISSION_KEYS.MONITORING_NETWORK_OPS_SUPERVISOR],
        };

        const llamar = async (handler, body, u = userAdmin, params) => {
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
            await handler({ body, user: u, params: params || {} }, res, (err) => {
                throw err || new Error('next inesperado');
            });
            return out;
        };

        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, msg: 'ok' }, getBody: crudo, gets: 0, posts: 0 };

        let r = await llamar(postUsuarioGuardar, USUARIO, userBase);
        assert(r.status === 403 && r.body.message === MSG_SOLO_ADMIN_NETWORK_OPS, '403 sin rol');
        r = await llamar(postUsuarioGuardar, USUARIO, userSup);
        assert(r.status === 403, '403 supervisor');
        r = await llamar(postTipoCrear, TIPO, userBase);
        assert(r.status === 403, '403 tipo');
        r = await llamar(postCatEquipoGuardar, CAT, userSup);
        assert(r.status === 403, '403 cat guardar');
        r = await llamar(postCatEquipoBorrar, { mac: CAT.mac }, userBase);
        assert(r.status === 403, '403 cat borrar');
        assert(panel.posts === 0, '403 no llama al panel');
        assert(auditoria.length === 0, '403 no audita');

        r = await llamar(postUsuarioGuardar, { ...USUARIO, nombre: '' });
        assert(r.status === 400, 'admin con cuerpo inválido 400');
        assert(panel.posts === 0, 'inválido no llama');

        r = await llamar(postUsuarioGuardar, { ...USUARIO, 'x-rol': 'supervisor' });
        assert(r.status === 200 && r.body.ok === true, `guardar 200: ${JSON.stringify(r.body)}`);
        assert(panel.lastReq.headers['x-rol'] === 'administrador', 'rol de la sesión');
        assert(auditoria[0].accion === 'network_ops_usuario_guardar', 'audit usuario');
        assertEqual(
            auditoria[0].detalle,
            { id: 'nuevo', usuario: 'ana.perez', admin: false, rol: '', activo: true, resultado: 'ok' },
            'detalle usuario'
        );

        panel.body = { ok: true, mensaje: 'Tipo listo' };
        r = await llamar(postTipoCrear, TIPO);
        assertEqual(r.body, { ok: true, msg: 'Tipo listo' }, 'tipo respuesta');
        assertEqual(
            auditoria[1].detalle,
            { nombre: TIPO.nombre, rutas: 2, resultado: 'ok' },
            'audit tipo'
        );

        panel.body = { ok: true };
        r = await llamar(postCatEquipoGuardar, { ...CAT, categoria: 'tercero', dueno: 'Depositario secreto' });
        assert(r.status === 200, 'cat guardar 200');
        assertEqual(
            auditoria[2].detalle,
            { mac: 'AA:BB:CC:DD:EE:FF', categoria: 'tercero', tipo: 'Impresora', resultado: 'ok' },
            'audit cat'
        );

        r = await llamar(postCatEquipoBorrar, { mac: CAT.mac });
        assertEqual(auditoria[3].detalle, { mac: 'AA:BB:CC:DD:EE:FF', resultado: 'ok' }, 'audit borrar');

        panel.body = { ok: false, msg: 'falló' };
        panel.status = 400;
        r = await llamar(postCatEquipoBorrar, { mac: CAT.mac });
        assert(r.status === 400, 'borrar fallido');
        assertEqual(
            auditoria[4].detalle,
            { mac: 'AA:BB:CC:DD:EE:FF', resultado: '400' },
            'audit borrar fallido'
        );

        const todo = auditoria.map((a) => a.todo).join('\n');
        for (const privado of [
            USUARIO.nombre,
            USUARIO.email,
            'Tablet deposito',
            'Depositario secreto',
            'nota privada',
            TIPO.destino,
            'test-token-config',
        ]) {
            assert(!todo.includes(privado), `auditoría sin ${privado}`);
        }

        panel.status = 200;
        panel.getBody = crudo;
        const outGet = { status: 0, body: null };
        await getNetworkOpsResource(
            { params: { recurso: 'resumen' }, user: userBase },
            {
                status(code) {
                    outGet.status = code;
                    return this;
                },
                json(payload) {
                    outGet.body = payload;
                    return this;
                },
            },
            (err) => {
                throw err || new Error('next');
            }
        );
        assert(outGet.status === 200, 'get resumen 200');
        assert(outGet.body.data.usuarios_full === null, 'get no admin recorta');
        assert(!('chat' in outGet.body.data), 'get no admin sin chat');

        const outGetAdm = { status: 0, body: null };
        await getNetworkOpsResource(
            { params: { recurso: 'resumen' }, user: userAdmin },
            {
                status(code) {
                    outGetAdm.status = code;
                    return this;
                },
                json(payload) {
                    outGetAdm.body = payload;
                    return this;
                },
            },
            (err) => {
                throw err || new Error('next');
            }
        );
        assert(Array.isArray(outGetAdm.body.data.usuarios_full), 'get admin conserva');
        console.log('OK controlador');

        console.log('\nTodos los tests de network-ops-config pasaron.');
    } finally {
        resetActionRateLimitForTests();
        await new Promise((resolve) => server.close(resolve));
    }
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exitCode = 1;
});
