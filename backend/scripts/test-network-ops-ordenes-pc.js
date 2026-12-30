/**
 * Tests de órdenes a PCs de Network Ops (tandas A, B y C).
 * Usa un servidor HTTP falso (como test-network-ops-navegacion.js).
 * Uso: npm run test:network-ops-ordenes-pc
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

const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');

async function main() {
    /** @type {{ status: number, body: object|string, lastReq?: { method:string, url:string, headers:object, body:object } }} */
    let panel = { status: 200, body: { ok: true } };

    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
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

    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-pc';
    process.env.N8N_NETWORK_OPS_BASE_URL = `http://127.0.0.1:${port}/webhook/api/v1`;
    process.env.N8N_NETWORK_OPS_ACCION_URL = `http://127.0.0.1:${port}/accion`;
    delete process.env.N8N_NETWORK_OPS_API_TOKEN;

    const {
        ALLOWED_PANEL_ACCIONES,
        PANEL_ACCION_RATE_LIMITS,
        ORDENES_PC,
        ORDENES_PC_CON_DATA,
        isAllowedPanelAccion,
        isPanelLectura,
        validateOrdenPc,
        resetActionRateLimitForTests,
        runPanelAccion,
    } = require('../src/services/networkOpsService');

    const TEXTO = 'Mensaje privado: guardá tu trabajo.';
    const MOTIVO = 'motivo privado de prueba';
    const CUENTA = 'cuenta.privada';
    const RUTA = 'C:\\Users\\privado\\Descargas\\año raro.exe';
    const RUTA_B64 = b64(RUTA);
    const RESTAURAR = 'privado_20261229.bacarit';
    const RID = '1798567680000';
    const PC = { agente_id: '007', pc: 'PC-PRUEBA-01' };
    const AISLAR = { modo: 'aislar', agente_id: '007', agente: 'PC-PRUEBA-01', motivo: MOTIVO };
    const PROG = '7-Zip 24.08';
    const PROG_B64 = b64(PROG);
    const SECTOR = 'SectorPrivado';
    const APELLIDO = 'ApellidoPrivado';
    const VISTO = '2026-12-30T14:05:00.000Z';
    const RUTA_PROG = 'C:/Users/u/AppData/app.exe';
    const LISTA_ANALIZAR = [{ n: 'chrome', f: 'Google', r: RUTA_PROG, k: 'chrome.exe' }];
    const NOTA_BLOQ = 'nota privada de bloqueo';
    const RESULTADO_AUT = 'resultado privado de autorizacion';
    const MOTIVO_MAPA = 'Desde el mapa de equipos';
    const PROG_BLOQ = { programa: 'brave.exe', nota: NOTA_BLOQ };
    const AUT_RESOLVER = { codigo: 'AUTH-01', estado: 'Ejecutada', resultado: RESULTADO_AUT };
    const AUT_NUEVO = {
        nuevo: true,
        estado: 'Ejecutada',
        accion_pedida: 'aislar',
        agente_id: '007',
        equipo: 'PC-PRUEBA-01',
        motivo: MOTIVO_MAPA,
        resultado: 'Orden enviada',
        incidente: 'INC-01',
    };

    /** [accion, cuerpo exacto al panel, límite, auditoría extra] */
    const CASOS = [
        ['aislar', AISLAR, 5, { modo: 'aislar' }],
        ['reiniciar_pc', { ...PC, minutos: 10 }, 5, { minutos: 10 }],
        ['cancelar_reinicio_pc', { ...PC }, 5, {}],
        ['apagar_pc', { ...PC, minutos: 5 }, 5, { minutos: 5 }],
        ['cerrar_sesion_pc', { ...PC, minutos: 30 }, 5, { minutos: 30 }],
        ['cancelar_cierre_pc', { ...PC }, 5, {}],
        ['windows_update_pc', { ...PC, modo: 'instalar' }, 5, { modo: 'instalar' }],
        [
            'programas_pc',
            { ...PC, modo: 'actualizar', valor: 'Notepad++.Notepad++' },
            5,
            { modo: 'actualizar', valor: 'Notepad++.Notepad++' },
        ],
        ['usuario_local_pc', { ...PC, modo: 'deshabilitar', valor: CUENTA }, 5, { modo: 'deshabilitar' }],
        [
            'terminar_proceso_pc',
            { ...PC, modo: 'terminar', valor: 'mi proceso' },
            5,
            { modo: 'terminar', valor: 'mi proceso' },
        ],
        ['cuarentena_pc', { ...PC, modo: 'mover', valor: RUTA_B64 }, 5, { modo: 'mover' }],
        ['cuarentena_restaurar_pc', { ...PC, modo: 'restaurar', valor: RESTAURAR }, 5, { modo: 'restaurar' }],
        ['info_pc', { ...PC, rid: RID }, 10, {}],
        ['procesos_pc', { ...PC, rid: RID }, 10, {}],
        ['archivos_pc', { ...PC, rid: RID }, 10, {}],
        ['lista_leer', { rid: RID }, 40, null],
        ['mensaje_pc_enviar', { ...PC, texto: TEXTO }, 15, {}],
        ['mensajes_pc_leer', { agente_id: '007' }, 20, null],
        ['mensajes_cerrar', { ...PC }, 5, {}],
        ['mensajes_visto', { pc: PC.pc, visto: VISTO }, 20, null],
        ['instalados_pc', { agente_id: '007' }, 10, null],
        ['analizar_programas', { lista: LISTA_ANALIZAR }, 20, null],
        [
            'explicar_programa',
            { n: 'chrome', f: 'Google', v: '120.0', r: RUTA_PROG, k: 'chrome.exe', tipo: 'abierto' },
            15,
            null,
        ],
        ['desinstalar_pc', { ...PC, valor: PROG_B64 }, 5, { valor: PROG }],
        [
            'reiniciar_proceso_pc',
            { ...PC, modo: 'terminar', valor: 'mi proceso' },
            5,
            { modo: 'terminar', valor: 'mi proceso' },
        ],
        [
            'nombre_pc_guardar',
            {
                agente_id: '007',
                nombre_actual: 'PC-PRUEBA-01',
                tipo: 'PC',
                sector: SECTOR,
                apellido: APELLIDO,
                estado: 'listo',
            },
            15,
            { agente_id: '007', nombre_actual: 'PC-PRUEBA-01', tipo: 'PC', estado: 'listo' },
        ],
        [
            'nombre_pc_renombrar',
            {
                agente_id: '007',
                nombre_actual: 'PC-PRUEBA-01',
                tipo: 'PC',
                sector: SECTOR,
                apellido: APELLIDO,
            },
            5,
            { agente_id: '007', nombre_actual: 'PC-PRUEBA-01', tipo: 'PC' },
        ],
        ['prog_bloq_agregar', PROG_BLOQ, 5, { programa: 'brave.exe' }],
        ['prog_bloq_quitar', { programa: 'brave.exe' }, 5, { programa: 'brave.exe' }],
        ['autorizacion_resolver', AUT_RESOLVER, 15, { codigo: 'AUTH-01', estado: 'Ejecutada' }],
    ];
    const cuerpo = (acc) => CASOS.find(([a]) => a === acc)[1];
    const valido = (acc, cambios) => validateOrdenPc(acc, { ...cuerpo(acc), ...cambios }).ok === true;
    const CON_AGENTE_PC = [
        'aislar',
        'reiniciar_pc',
        'cancelar_reinicio_pc',
        'apagar_pc',
        'cerrar_sesion_pc',
        'cancelar_cierre_pc',
        'windows_update_pc',
        'programas_pc',
        'usuario_local_pc',
        'terminar_proceso_pc',
        'cuarentena_pc',
        'cuarentena_restaurar_pc',
        'info_pc',
        'procesos_pc',
        'archivos_pc',
        'mensaje_pc_enviar',
        'mensajes_cerrar',
        'desinstalar_pc',
        'reiniciar_proceso_pc',
    ];

    try {
        section('Whitelist de accion');
        assertEqual([...ORDENES_PC].sort(), CASOS.map(([a]) => a).sort(), 'lista fija');
        for (const [acc] of CASOS) {
            assert(ALLOWED_PANEL_ACCIONES.includes(acc), `${acc} en lista`);
            assert(isAllowedPanelAccion(acc) === true, `${acc} permitida`);
            assert(isPanelLectura(acc) === false, `${acc} no va por /acciones/lectura`);
        }
        for (const acc of ['usuario_guardar', 'cred_ver']) {
            assert(isAllowedPanelAccion(acc) === false, `${acc} no permitida`);
        }
        for (const acc of ORDENES_PC_CON_DATA) {
            assert(ORDENES_PC.includes(acc), `${acc} con data`);
        }
        console.log('OK whitelist');

        section('Validaciones');
        assert(validateOrdenPc('reiniciar_pc', null).ok === false, 'sin cuerpo');
        assert(validateOrdenPc('constructor', PC).ok === false, 'acción desconocida');
        for (const acc of CON_AGENTE_PC) {
            for (const agente_id of ['000', '0', '', '1234567', 'abc', '07a', ' 007', undefined, 7, ['007']]) {
                assert(!valido(acc, { agente_id }), `${acc} agente_id inválido ${agente_id}`);
            }
            assert(valido(acc, { agente_id: '1' }) && valido(acc, { agente_id: '123456' }), `${acc} agente_id`);
            const campo = acc === 'aislar' ? 'agente' : 'pc';
            assert(valido(acc, { [campo]: 'PC Prueba_01.local' }), `${acc} nombre`);
            assert(valido(acc, { [campo]: 'a'.repeat(60) }), `${acc} nombre 60`);
            for (const n of ['', '   ', 'a'.repeat(61), 'PC;calc', 'PC\\uno', 'PC/1', 'Peña', undefined, 5]) {
                assert(!valido(acc, { [campo]: n }), `${acc} nombre inválido ${n}`);
            }
        }
        for (const acc of ['mensajes_pc_leer', 'instalados_pc', 'nombre_pc_guardar', 'nombre_pc_renombrar']) {
            for (const agente_id of ['000', '0', '', '1234567', 'abc', undefined, 7]) {
                assert(!valido(acc, { agente_id }), `${acc} agente_id inválido ${agente_id}`);
            }
            assert(valido(acc, { agente_id: '1' }) && valido(acc, { agente_id: '123456' }), `${acc} agente_id`);
        }

        for (const acc of ['reiniciar_pc', 'apagar_pc', 'cerrar_sesion_pc']) {
            for (const minutos of [1, 5, 10, 15, 30, 60]) assert(valido(acc, { minutos }), `${acc} ${minutos}`);
            for (const minutos of [0, -5, 61, 2.5, '10', 'diez', null, undefined, true, [10]]) {
                assert(!valido(acc, { minutos }), `${acc} minutos inválidos ${minutos}`);
            }
        }

        const MODOS = {
            aislar: ['aislar', 'desaislar'],
            windows_update_pc: ['buscar', 'instalar'],
            programas_pc: ['listar', 'actualizar'],
            usuario_local_pc: ['deshabilitar', 'habilitar'],
            terminar_proceso_pc: ['terminar'],
            reiniciar_proceso_pc: ['terminar'],
            cuarentena_pc: ['mover'],
            cuarentena_restaurar_pc: ['restaurar'],
        };
        for (const [acc, modos] of Object.entries(MODOS)) {
            for (const modo of modos) assert(valido(acc, { modo }), `${acc} modo ${modo}`);
            for (const modo of ['borrar', modos[0].toUpperCase(), ` ${modos[0]}`, '', undefined, [modos[0]]]) {
                assert(!valido(acc, { modo }), `${acc} modo inválido ${modo}`);
            }
        }
        assert(!valido('cuarentena_pc', { modo: 'restaurar' }), 'restaurar va por su acción');

        const VALORES = [
            ['programas_pc', 100, ['Google Chrome', 'a;b', 'a&b', 'a|b', '$(x)']],
            ['usuario_local_pc', 40, ['ana paz', 'PC\\ana', 'ana@x', 'ana;x', 'a+b']],
            ['terminar_proceso_pc', 80, ['chrome;calc', '*', 'C:\\x.exe', 'a|b', '   ']],
            ['reiniciar_proceso_pc', 80, ['chrome;calc', '*', 'C:\\x.exe', 'a|b', '   ']],
            ['cuarentena_restaurar_pc', 120, ['..\\x.bacarit', 'a b.bacarit', 'C:/x', 'x;y']],
        ];
        for (const [acc, max, raros] of VALORES) {
            assert(valido(acc, { valor: 'a'.repeat(max) }), `${acc} valor ${max}`);
            for (const valor of [...raros, 'a'.repeat(max + 1), '', undefined, 12, ['abc']]) {
                assert(!valido(acc, { valor }), `${acc} valor inválido ${valor}`);
            }
        }
        for (const valor of ['', null, undefined]) {
            assertEqual(
                validateOrdenPc('programas_pc', { ...PC, modo: 'listar', valor }).campos,
                { ...PC, modo: 'listar' },
                'listar sin valor'
            );
        }
        assert(!valido('programas_pc', { modo: 'listar', valor: 'a;b' }), 'listar con valor raro');

        for (const acc of ['cuarentena_pc', 'desinstalar_pc']) {
            assert(valido(acc, { valor: 'QUFB'.repeat(175) }), `${acc} base64 700`);
            for (const valor of ['QUFB'.repeat(176), RUTA, 'QUFB!', 'QUF', 'QR==', '====', 'QUFB\n', '', undefined, 4]) {
                assert(!valido(acc, { valor }), `${acc} base64 inválido ${valor}`);
            }
        }

        for (const acc of ['info_pc', 'procesos_pc', 'archivos_pc', 'lista_leer']) {
            assert(valido(acc, { rid: '1'.repeat(10) }) && valido(acc, { rid: '1'.repeat(16) }), `${acc} rid`);
            for (const rid of ['1'.repeat(9), '1'.repeat(17), 'abcdefghij', '', undefined, 1798567680000]) {
                assert(!valido(acc, { rid }), `${acc} rid inválido ${rid}`);
            }
        }

        assert(valido('aislar', { motivo: 'a'.repeat(200) }), 'motivo 200');
        assert(!valido('aislar', { motivo: 'a'.repeat(201) }), 'motivo 201');
        assert(!valido('aislar', { motivo: 5 }), 'motivo no texto');
        assert(validateOrdenPc('aislar', { ...AISLAR, motivo: undefined }).campos.motivo === '', 'motivo vacío');

        assert(valido('mensaje_pc_enviar', { texto: 'a' }), 'texto 1');
        assert(valido('mensaje_pc_enviar', { texto: 'a'.repeat(500) }), 'texto 500');
        for (const texto of ['', '  ', 'a'.repeat(501), 'a\u0001b', undefined, 3]) {
            assert(!valido('mensaje_pc_enviar', { texto }), 'texto inválido');
        }

        assert(valido('mensajes_visto', { visto: '2026-12-30T14:05:00+00:00' }), 'visto ISO');
        assert(valido('mensajes_visto', { visto: 'a'.replace('a', '1').repeat(40) }), 'visto 40');
        for (const visto of ['', 'a'.repeat(41), 'visto!', 'con/barra', undefined, 5]) {
            assert(!valido('mensajes_visto', { visto }), `visto inválido ${visto}`);
        }
        assert(valido('mensajes_visto', { pc: 'PC Prueba_01.local' }), 'visto pc');
        assert(!valido('mensajes_visto', { pc: 'PC;x' }), 'visto pc inválida');

        assertEqual(
            validateOrdenPc('mensajes_pc_leer', { agente_id: '007', pc: PC.pc, extra: 1 }).campos,
            { agente_id: '007' },
            'leer solo agente_id'
        );
        assertEqual(
            validateOrdenPc('instalados_pc', { agente_id: '007', pc: PC.pc }).campos,
            { agente_id: '007' },
            'instalados solo agente_id'
        );

        assert(validateOrdenPc('analizar_programas', { lista: [{ n: 'a', f: '', r: '', k: '', extra: 9 }] }).ok, 'analizar 1');
        assertEqual(
            validateOrdenPc('analizar_programas', {
                lista: [{ n: 'chrome', f: 'Google', r: RUTA_PROG, k: 'x', extra: 1, tipo: 'abierto' }],
            }).campos.lista,
            [{ n: 'chrome', f: 'Google', r: RUTA_PROG, k: 'x' }],
            'analizar descarta extras'
        );
        assert(!validateOrdenPc('analizar_programas', { lista: [] }).ok, 'lista vacía');
        assert(
            !validateOrdenPc('analizar_programas', { lista: Array.from({ length: 151 }, () => ({ n: 'a' })) }).ok,
            'lista 151'
        );
        assert(!validateOrdenPc('analizar_programas', { lista: [{ n: '' }] }).ok, 'n vacío');
        assert(!validateOrdenPc('analizar_programas', { lista: [{ n: 'a'.repeat(201) }] }).ok, 'n 201');
        assert(!validateOrdenPc('analizar_programas', { lista: 'no' }).ok, 'lista no array');

        assert(valido('explicar_programa', { n: 'a', tipo: 'instalado' }), 'explicar instalado');
        assert(!valido('explicar_programa', { n: '', tipo: 'abierto' }), 'explicar n vacío');
        assert(!valido('explicar_programa', { tipo: 'otro' }), 'explicar tipo');
        assert(!valido('explicar_programa', { r: 'a'.repeat(401) }), 'explicar r 401');

        assert(valido('nombre_pc_guardar', { nombre_actual: '', tipo: '', sector: '', apellido: '' }), 'guardar vacío');
        assert(valido('nombre_pc_guardar', { tipo: 'SRV', sector: 'Sistemas', apellido: 'Núñez' }), 'guardar SRV');
        assert(!valido('nombre_pc_guardar', { tipo: 'LAP' }), 'tipo inválido');
        assert(!valido('nombre_pc_guardar', { sector: 'a'.repeat(31) }), 'sector 31');
        assert(!valido('nombre_pc_guardar', { apellido: 'Perez!' }), 'apellido raro');
        assert(!valido('nombre_pc_guardar', { nombre_actual: 'PC;x' }), 'nombre_actual raro');
        assert(!valido('nombre_pc_guardar', { estado: 'reemplazado' }), 'estado inválido');
        assert(valido('nombre_pc_guardar', { estado: 'ordenado' }), 'estado ordenado');
        assert(!valido('nombre_pc_renombrar', { tipo: 'SRV' }), 'renombrar SRV');
        assert(!valido('nombre_pc_renombrar', { tipo: '' }), 'renombrar sin tipo');
        assert(!valido('nombre_pc_renombrar', { sector: '' }), 'renombrar sin sector');
        assert(!valido('nombre_pc_renombrar', { apellido: '  ' }), 'renombrar sin apellido');
        assert(valido('nombre_pc_renombrar', { tipo: 'NTB' }), 'renombrar NTB');

        assert(valido('prog_bloq_agregar', { programa: 'BRAVE.EXE' }), 'programa mayúsculas');
        assert(valido('prog_bloq_agregar', { programa: 'a'.repeat(76) + '.exe' }), 'programa 80');
        assert(valido('prog_bloq_agregar', { nota: '' }), 'nota vacía');
        assert(valido('prog_bloq_agregar', { nota: 'a'.repeat(200) }), 'nota 200');
        assert(!valido('prog_bloq_agregar', { nota: 'a'.repeat(201) }), 'nota 201');
        assert(!valido('prog_bloq_agregar', { nota: 'a\u0001b' }), 'nota control');
        const sinExe = validateOrdenPc('prog_bloq_agregar', { programa: 'brave' });
        assert(sinExe.ok === false && sinExe.message === 'Escribí el nombre del programa con .exe (ej: brave.exe).', 'falta .exe');
        for (const programa of ['', 'brave.exe.exe.exe' + 'x'.repeat(80), 'brave;.exe', 'C:\\x.exe', undefined, 5]) {
            assert(!valido('prog_bloq_agregar', { programa }), `programa inválido ${programa}`);
        }
        assert(valido('prog_bloq_quitar', { programa: 'brave.exe' }), 'quitar');
        assert(!valido('prog_bloq_quitar', { programa: 'brave' }), 'quitar sin exe');

        assert(valido('autorizacion_resolver', { estado: 'Fallida' }), 'fallida');
        assert(valido('autorizacion_resolver', { estado: 'Rechazada' }), 'rechazada');
        for (const codigo of ['', 'a'.repeat(41), 'AUTH 01', 'AUTH/01', undefined, 5]) {
            assert(!valido('autorizacion_resolver', { codigo }), `codigo inválido ${codigo}`);
        }
        for (const estado of ['Pendiente', 'ejecutada', '', undefined]) {
            assert(!valido('autorizacion_resolver', { estado }), `estado inválido ${estado}`);
        }
        assert(valido('autorizacion_resolver', { resultado: 'a'.repeat(300) }), 'resultado 300');
        assert(!valido('autorizacion_resolver', { resultado: 'a'.repeat(301) }), 'resultado 301');
        assert(validateOrdenPc('autorizacion_resolver', AUT_NUEVO).ok === true, 'nuevo válido');
        assert(validateOrdenPc('autorizacion_resolver', { ...AUT_NUEVO, agente_id: '' }).ok === true, 'nuevo sin agente');
        assert(validateOrdenPc('autorizacion_resolver', { ...AUT_NUEVO, incidente: '' }).ok === true, 'nuevo sin incidente');
        assert(validateOrdenPc('autorizacion_resolver', { ...AUT_NUEVO, estado: 'Fallida' }).ok === true, 'nuevo fallida');
        assert(validateOrdenPc('autorizacion_resolver', { ...AUT_NUEVO, estado: 'Rechazada' }).ok === false, 'nuevo no rechaza');
        assert(validateOrdenPc('autorizacion_resolver', { ...AUT_NUEVO, accion_pedida: 'reiniciar' }).ok === false, 'accion rara');
        assert(validateOrdenPc('autorizacion_resolver', { ...AUT_NUEVO, agente_id: '000' }).ok === false, 'agente 000');
        assert(validateOrdenPc('autorizacion_resolver', { ...AUT_NUEVO, equipo: 'PC;x' }).ok === false, 'equipo raro');
        assert(validateOrdenPc('autorizacion_resolver', { ...AUT_NUEVO, motivo: 'a'.repeat(201) }).ok === false, 'motivo 201');
        assert(validateOrdenPc('autorizacion_resolver', { ...AUT_NUEVO, incidente: 'INC 01' }).ok === false, 'incidente raro');
        assertEqual(
            validateOrdenPc('autorizacion_resolver', { ...AUT_NUEVO, extra: 1, codigo: 'X' }).campos,
            AUT_NUEVO,
            'nuevo descarta extras'
        );
        assertEqual(
            validateOrdenPc('prog_bloq_agregar', { ...PROG_BLOQ, extra: 1, agente_id: '007' }).campos,
            PROG_BLOQ,
            'agregar descarta extras'
        );
        console.log('OK validaciones');

        section('Cuerpos al panel y respuestas');
        const EXTRA = { extra: 1, rol: 'administrador', otro: 'x' };
        for (const [acc, body] of CASOS) {
            resetActionRateLimitForTests();
            panel = { status: 200, body: { ok: true, code: 0 } };
            const r = await runPanelAccion(acc, { ...body, ...EXTRA, accion: 'usuario_guardar' }, 'admin');
            assertEqual(panel.lastReq.body, { accion: acc, ...body }, `cuerpo ${acc}`);
            assert(panel.lastReq.method === 'POST' && panel.lastReq.url === '/accion', 'POST /accion');
            assert(panel.lastReq.headers['x-usuario'] === 'admin', 'x-usuario');
            if (!ORDENES_PC_CON_DATA.includes(acc)) {
                assertEqual(r, { ok: true, msg: 'Listo' }, `respuesta ${acc}`);
            }
        }
        await runPanelAccion(
            'analizar_programas',
            { lista: [{ n: 'chrome', f: 'Google', r: RUTA_PROG, k: 'chrome.exe', extra: 1 }] },
            'admin'
        );
        assertEqual(
            panel.lastReq.body,
            { accion: 'analizar_programas', lista: LISTA_ANALIZAR },
            'analizar reenvía solo n f r k'
        );
        await runPanelAccion('cancelar_reinicio_pc', { ...PC, minutos: 10, valor: 'x', modo: 'y' }, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'cancelar_reinicio_pc', ...PC }, 'campos ajenos no viajan');
        await runPanelAccion('aislar', { ...AISLAR, modo: 'desaislar', motivo: '' }, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'aislar', ...AISLAR, modo: 'desaislar', motivo: '' }, 'desaislar');
        await runPanelAccion('autorizacion_resolver', { ...AUT_NUEVO, extra: 1, codigo: 'NO' }, 'admin');
        assertEqual(panel.lastReq.body, { accion: 'autorizacion_resolver', ...AUT_NUEVO }, 'nuevo al panel');

        const datosLista = { listo: true, lista: [{ n: 'chrome', c: 3, mb: 512, p: false }] };
        for (const datos of [datosLista, { listo: false, lista: null }]) {
            panel = { status: 200, body: { ok: true, code: 0, ...datos } };
            assertEqual(await runPanelAccion('lista_leer', { rid: RID }, 'admin'), { ok: true, data: datos }, 'lista tal cual');
        }
        const datosLeer = { mensajes: [{ texto: TEXTO, de: 'IT', estado: 'enviado' }] };
        panel = { status: 200, body: { ok: true, code: 0, ...datosLeer } };
        assertEqual(
            await runPanelAccion('mensajes_pc_leer', { agente_id: '007' }, 'admin'),
            { ok: true, data: datosLeer },
            'leer tal cual'
        );
        const datosGuardar = { nombre_nuevo: 'PC-IT-PRUEBA', estado: 'listo' };
        panel = { status: 200, body: { ok: true, code: 0, ...datosGuardar } };
        assertEqual(
            await runPanelAccion('nombre_pc_guardar', cuerpo('nombre_pc_guardar'), 'admin'),
            { ok: true, data: datosGuardar },
            'guardar tal cual'
        );
        console.log('OK cuerpos');

        section('Validaciones locales no llaman al panel');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        for (const [acc] of CASOS) {
            const err = await expectError(runPanelAccion(acc, {}, 'admin'), 400, acc);
            assert(err.code === `INVALID_${acc.toUpperCase()}`, `código ${acc}`);
        }
        assert(panel.lastReq === undefined, 'no llama al panel');
        console.log('OK validaciones locales');

        section('Límite por minuto');
        resetActionRateLimitForTests();
        for (const [acc, body, limite] of CASOS) {
            assert(PANEL_ACCION_RATE_LIMITS[acc] === limite, `${acc} ${limite}`);
            for (let i = 0; i < limite; i += 1) {
                await runPanelAccion(acc, body, 'rate-pc');
            }
            const lastBefore = panel.lastReq;
            const err = await expectError(runPanelAccion(acc, body, 'rate-pc'), 429, `${acc} excedido`);
            assert(err.code === 'RATE_LIMIT', 'RATE_LIMIT');
            assert(panel.lastReq === lastBefore, 'rate limit no llama al panel');
            await runPanelAccion(acc, body, 'otro-usuario');
        }
        console.log('OK límite por minuto');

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
        const { postOrdenPc } = require('../src/controllers/networkOpsController');

        const user = { id: 1, email: 'operador@ejemplo.com', username: 'operador', role: 'admin', permissions: [] };
        const supervisor = { ...user, permissions: [PERMISSION_KEYS.MONITORING_NETWORK_OPS_SUPERVISOR] };
        const administrador = { ...user, permissions: [PERMISSION_KEYS.MONITORING_NETWORK_OPS_ADMIN] };
        const llamar = async (body, u = user) => {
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
            await postOrdenPc({ body, user: u }, res, (err) => {
                throw err || new Error('next inesperado');
            });
            return out;
        };

        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        for (const accion of ['usuario_guardar', 'filtro_ya', 'equipos', 'toString', ['aislar'], undefined]) {
            const r = await llamar({ ...PC, agente: PC.pc, accion });
            assert(r.status === 400 && r.body.error === 'INVALID_ACCION', `ruta rechaza ${accion}`);
        }
        assert((await llamar(undefined)).status === 400, 'ruta sin cuerpo');
        const invalido = await llamar({ accion: 'reiniciar_pc', ...PC, agente_id: '000', minutos: 10 });
        assert(invalido.status === 400 && invalido.body.error === 'INVALID_REINICIAR_PC', 'controlador 400');
        assert(panel.lastReq === undefined && auditoria.length === 0, 'inválido no llama');

        for (const [acc, body] of CASOS) {
            const req = { accion: acc, ...body };
            await llamar({ ...req, rol: 'administrador', 'x-rol': 'administrador' });
            assert(panel.lastReq.headers['x-rol'] === undefined, `${acc}: el navegador no elige rol`);
            await llamar(req, supervisor);
            assert(panel.lastReq.headers['x-rol'] === 'supervisor', `${acc}: supervisor`);
            await llamar(req, administrador);
            assert(panel.lastReq.headers['x-rol'] === 'administrador', `${acc}: administrador`);
            assertEqual(panel.lastReq.body, req, `${acc}: cuerpo desde el controlador`);
        }
        const todoRol = auditoria.map((a) => a.todo).join('\n');
        auditoria.length = 0;
        resetActionRateLimitForTests();

        panel = { status: 200, body: { ok: true, ...datosLista } };
        let r = await llamar({ accion: 'lista_leer', rid: RID });
        assert(r.status === 200, 'lista 200');
        assertEqual(r.body, { ok: true, data: datosLista }, 'lista body');
        panel = { status: 400, body: { ok: false, msg: 'Pedido invalido' } };
        r = await llamar({ accion: 'lista_leer', rid: RID });
        assert(r.status === 400 && r.body.message === 'Pedido invalido', 'error de lista');
        assert(auditoria.length === 0, 'lista_leer sin auditoría');

        const datosInst = { lista: [{ n: PROG, v: '24', e: 'Igor Pavlov' }] };
        panel = { status: 200, body: { ok: true, ...datosInst } };
        r = await llamar({ accion: 'instalados_pc', agente_id: '007' });
        assertEqual(r.body, { ok: true, data: datosInst }, 'instalados body');
        assert(auditoria.length === 0, 'instalados sin auditoría');

        panel = { status: 200, body: { ok: true, ...datosLeer } };
        r = await llamar({ accion: 'mensajes_pc_leer', agente_id: '007' });
        assertEqual(r.body, { ok: true, data: datosLeer }, 'leer body');
        r = await llamar({ accion: 'mensajes_visto', pc: PC.pc, visto: VISTO });
        assertEqual(r.body, { ok: true, msg: 'Listo' }, 'visto body');
        assert(auditoria.length === 0, 'lecturas de mensajes sin auditoría');

        panel = { status: 200, body: { ok: true, res: [{ v: 'Normal' }] } };
        r = await llamar({ accion: 'analizar_programas', lista: LISTA_ANALIZAR });
        assertEqual(r.body, { ok: true, data: { res: [{ v: 'Normal' }] } }, 'analizar body');
        panel = { status: 200, body: { ok: true, que_es: 'Navegador' } };
        r = await llamar({
            accion: 'explicar_programa',
            n: 'chrome',
            f: 'Google',
            v: '120.0',
            r: RUTA_PROG,
            k: 'chrome.exe',
            tipo: 'abierto',
        });
        assertEqual(r.body, { ok: true, data: { que_es: 'Navegador' } }, 'explicar body');
        assert(auditoria.length === 0, 'análisis sin auditoría');

        const SIN_ROL = 'Esta acción requiere rol supervisor';
        for (const [acc, body, , extra] of CASOS) {
            if (extra === null) continue;
            const req = { accion: acc, ...body };
            const sinPc =
                acc === 'nombre_pc_guardar' ||
                acc === 'nombre_pc_renombrar' ||
                acc === 'prog_bloq_agregar' ||
                acc === 'prog_bloq_quitar' ||
                acc === 'autorizacion_resolver';
            const detalleOk = sinPc ? { ...extra, resultado: 'ok' } : { ...PC, ...extra, resultado: 'ok' };
            const detalleFail = sinPc ? { ...extra, resultado: '403' } : { ...PC, ...extra, resultado: '403' };
            panel = {
                status: 200,
                body: acc === 'nombre_pc_guardar' ? { ok: true, nombre_nuevo: 'PC-IT-X', estado: 'listo' } : { ok: true },
            };
            r = await llamar(req, supervisor);
            if (acc === 'nombre_pc_guardar') {
                assertEqual(r.body, { ok: true, data: { nombre_nuevo: 'PC-IT-X', estado: 'listo' } }, `${acc} body`);
            } else {
                assertEqual(r.body, { ok: true, msg: 'Listo' }, `${acc} body`);
            }
            let a = auditoria[auditoria.length - 1];
            assert(a.accion === `network_ops_${acc}`, `acción auditoría ${acc}`);
            assertEqual(a.detalle, detalleOk, `auditoría ${acc}`);

            panel = { status: 403, body: { ok: false, code: 403, msg: SIN_ROL } };
            r = await llamar(req);
            assert(r.status === 403 && r.body.ok === false && r.body.message === SIN_ROL, `${acc} 403 tal cual`);
            a = auditoria[auditoria.length - 1];
            assertEqual(a.detalle, detalleFail, `auditoría ${acc} fallida`);
        }

        resetActionRateLimitForTests();
        panel = { status: 400, body: { ok: false, msg: `No existe ${CUENTA}` } };
        r = await llamar({ accion: 'usuario_local_pc', ...cuerpo('usuario_local_pc') }, supervisor);
        assert(r.status === 400 && r.body.message === `No existe ${CUENTA}`, '400 del panel');
        panel = { status: 200, body: 'texto crudo privado' };
        r = await llamar({ accion: 'lista_leer', rid: RID });
        assert(r.status === 502 && !r.body.message.includes('privado'), 'no reenvía cuerpo crudo');

        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        await llamar({ accion: 'autorizacion_resolver', ...AUT_NUEVO }, supervisor);
        const aNuevo = auditoria[auditoria.length - 1];
        assertEqual(
            aNuevo.detalle,
            {
                nuevo: true,
                estado: 'Ejecutada',
                accion_pedida: 'aislar',
                equipo: 'PC-PRUEBA-01',
                resultado: 'ok',
            },
            'auditoría nuevo'
        );

        const todo = todoRol + auditoria.map((a) => a.todo).join('\n');
        for (const privado of [
            TEXTO,
            MOTIVO,
            CUENTA,
            'privado',
            RUTA_B64,
            RESTAURAR,
            'test-token-pc',
            SECTOR,
            APELLIDO,
            RUTA_PROG,
            PROG_B64,
            NOTA_BLOQ,
            RESULTADO_AUT,
            MOTIVO_MAPA,
            'Orden enviada',
        ]) {
            assert(!todo.includes(privado), 'auditoría sin datos personales ni secretos');
        }
        assert(todo.includes(PROG), 'desinstalar audita el nombre decodificado');
        console.log('OK controlador y auditoría');

        console.log('\nTodos los tests de network-ops-ordenes-pc pasaron.');
    } finally {
        resetActionRateLimitForTests();
        await new Promise((resolve) => server.close(resolve));
    }
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exitCode = 1;
});
