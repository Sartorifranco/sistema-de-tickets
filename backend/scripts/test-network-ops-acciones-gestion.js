/**
 * Tests de acciones de gestión Network Ops
 * (telefono_guardar, incidente_abrir, incidente_guardar, nombrar, conocimiento_quitar).
 * Usa un servidor HTTP falso (como test-network-ops-red-acciones.js).
 * Uso: npm run test:network-ops-acciones-gestion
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

    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-acciones-gestion';
    process.env.N8N_NETWORK_OPS_BASE_URL = `http://127.0.0.1:${port}/webhook/api/v1`;
    process.env.N8N_NETWORK_OPS_ACCION_URL = `http://127.0.0.1:${port}/accion`;
    delete process.env.N8N_NETWORK_OPS_API_TOKEN;

    const svc = require('../src/services/networkOpsService');
    const {
        ALLOWED_PANEL_ACCIONES,
        PANEL_ACCION_RATE_LIMITS,
        isAllowedPanelAccion,
        validateTelefonoGuardar,
        validateIncidenteAbrir,
        validateIncidenteGuardar,
        validateNombrar,
        validateConocimientoQuitar,
        resetActionRateLimitForTests,
        runPanelAccion,
        MSG_INTERNO_INVALIDO,
        MSG_TIPO_INCIDENTE,
        MSG_CODIGO_INCIDENTE,
    } = svc;

    const MAC = '00:00:5E:00:53:00';
    const MAC_GUION = '00-00-5E-00-53-00';

    try {
        section('Whitelist de accion');
        for (const acc of [
            'telefono_guardar',
            'incidente_abrir',
            'incidente_guardar',
            'nombrar',
            'conocimiento_quitar',
        ]) {
            assert(ALLOWED_PANEL_ACCIONES.includes(acc), `${acc} en lista`);
            assert(isAllowedPanelAccion(acc) === true, `${acc} permitida`);
        }
        assert(isAllowedPanelAccion('wifi') === true, 'wifi permitida');
        assert(isAllowedPanelAccion('autorizacion_resolver') === false, 'autorizacion_resolver no permitida');
        assert(isAllowedPanelAccion('nombre_pc_renombrar') === false, 'nombre_pc_renombrar no permitida');
        assert(isAllowedPanelAccion('bloqueo') === true, 'bloqueo permitida');
        console.log('OK whitelist');

        section('Validación telefono_guardar');
        {
            const internoMal = validateTelefonoGuardar({ interno: '12a', nombre: 'Ana' });
            assert(internoMal.ok === false && internoMal.message === MSG_INTERNO_INVALIDO, 'interno letras');
            assert(validateTelefonoGuardar({ interno: '', nombre: 'Ana' }).message === MSG_INTERNO_INVALIDO, 'interno vacío');
            assert(validateTelefonoGuardar({ interno: '123456789', nombre: 'Ana' }).ok === false, 'interno 9');
            assert(validateTelefonoGuardar({ interno: '101', nombre: '' }).ok === false, 'nombre vacío');
            assert(validateTelefonoGuardar({ interno: '101', nombre: 'a'.repeat(81) }).ok === false, 'nombre 81');
            assert(validateTelefonoGuardar({ interno: '101', nombre: 'Ana', sector: 'a'.repeat(81) }).ok === false, 'sector 81');
            assert(validateTelefonoGuardar({ interno: '101', nombre: 'Ana', ubicacion: 'a'.repeat(81) }).ok === false, 'ubicacion 81');
            assert(validateTelefonoGuardar({ interno: '101', nombre: 'Ana', tip: 'a'.repeat(81) }).ok === false, 'tip 81');
            assert(validateTelefonoGuardar({ interno: '101', nombre: 'Ana', notas: 'a'.repeat(301) }).ok === false, 'notas 301');
            assert(validateTelefonoGuardar({ interno: '101', nombre: 'Ana', mac: 'no-es-mac' }).ok === false, 'mac mala');
            assert(validateTelefonoGuardar({ interno: '101', nombre: 'Ana\u0001' }).ok === false, 'nombre control');
            assert(validateTelefonoGuardar({ interno: '101', nombre: 'Ana', notas: 'a\tb' }).ok === false, 'notas tab');
            const okMin = validateTelefonoGuardar({ interno: '  101  ', nombre: '  Ana  ' });
            assert(okMin.ok === true && okMin.interno === '101' && okMin.nombre === 'Ana', 'recorta interno y nombre');
            assert(okMin.mac === '' && okMin.sector === '', 'opcionales vacíos');
            const okMac = validateTelefonoGuardar({
                interno: '101',
                nombre: 'Ana',
                mac: MAC,
                notas: 'linea1\nlinea2',
                sector: 'IT',
                ubicacion: 'PB',
                tip: 'TIP-01',
            });
            assert(okMac.ok === true && okMac.mac === MAC, 'mac ok');
            assert(okMac.notas === 'linea1\nlinea2', 'notas con salto');
            const macGuion = validateTelefonoGuardar({ interno: '1', nombre: 'A', mac: MAC_GUION });
            assert(macGuion.ok === true, 'mac con guiones');
            const internoNum = validateTelefonoGuardar({ interno: 101, nombre: 'Ana' });
            assert(internoNum.ok === true && internoNum.interno === '101', 'interno numérico');
        }
        console.log('OK validación telefono_guardar');

        section('Validación incidente_abrir');
        {
            const tipoMal = validateIncidenteAbrir({ tipo: 'puerto_expuesto', gravedad: 'ALTA' });
            assert(tipoMal.ok === false && tipoMal.message === MSG_TIPO_INCIDENTE, 'tipo inválido');
            assert(validateIncidenteAbrir({ tipo: 'ransomware', gravedad: 'CRITICA' }).ok === false, 'gravedad inválida');
            assert(validateIncidenteAbrir({ tipo: 'otro', gravedad: 'BAJA', equipo: 'a'.repeat(121) }).ok === false, 'equipo 121');
            assert(validateIncidenteAbrir({ tipo: 'otro', gravedad: 'BAJA', nota: 'a'.repeat(1001) }).ok === false, 'nota 1001');
            assert(validateIncidenteAbrir({ tipo: 'otro', gravedad: 'BAJA', equipo: 'pc\t1' }).ok === false, 'equipo control');
            const ok = validateIncidenteAbrir({
                tipo: 'malware',
                gravedad: 'MEDIA',
                equipo: '  PC-01  ',
                nota: '  se vio un exe  ',
            });
            assert(ok.ok === true && ok.equipo === 'PC-01' && ok.nota === 'se vio un exe', 'abrir recorta');
            const notaSalto = validateIncidenteAbrir({
                tipo: 'otro',
                gravedad: 'BAJA',
                nota: 'linea1\nlinea2',
            });
            assert(notaSalto.ok === true, 'nota con salto');
        }
        console.log('OK validación incidente_abrir');

        section('Validación incidente_guardar');
        {
            const codigoMal = validateIncidenteGuardar({
                codigo: 'inc 1',
                estado: 'Abierto',
                pasos: '{}',
                notas: '[]',
            });
            assert(codigoMal.ok === false && codigoMal.message === MSG_CODIGO_INCIDENTE, 'codigo con espacio');
            assert(
                validateIncidenteGuardar({
                    codigo: 'a'.repeat(41),
                    estado: 'Abierto',
                    pasos: '{}',
                    notas: '[]',
                }).ok === false,
                'codigo 41'
            );
            assert(
                validateIncidenteGuardar({
                    codigo: 'INC-1',
                    estado: 'Cerrado ya',
                    pasos: '{}',
                    notas: '[]',
                }).ok === false,
                'estado inválido'
            );
            assert(
                validateIncidenteGuardar({
                    codigo: 'INC-1',
                    estado: 'Abierto',
                    pasos: '[]',
                    notas: '[]',
                }).ok === false,
                'pasos no es objeto'
            );
            assert(
                validateIncidenteGuardar({
                    codigo: 'INC-1',
                    estado: 'Abierto',
                    pasos: '{}',
                    notas: '{}',
                }).ok === false,
                'notas no es array'
            );
            assert(
                validateIncidenteGuardar({
                    codigo: 'INC-1',
                    estado: 'Abierto',
                    pasos: '{',
                    notas: '[]',
                }).ok === false,
                'pasos json roto'
            );
            assert(
                validateIncidenteGuardar({
                    codigo: 'INC-1',
                    estado: 'Abierto',
                    pasos: '{}',
                    notas: '[]',
                    evento: 'a'.repeat(61),
                }).ok === false,
                'evento 61'
            );
            assert(
                validateIncidenteGuardar({
                    codigo: 'INC-1',
                    estado: 'Abierto',
                    pasos: '{}',
                    notas: '[]',
                    detalle: 'a'.repeat(301),
                }).ok === false,
                'detalle 301'
            );
            const pasosLargos = `{"x":"${'a'.repeat(20000)}"}`;
            assert(
                validateIncidenteGuardar({
                    codigo: 'INC-1',
                    estado: 'Abierto',
                    pasos: pasosLargos,
                    notas: '[]',
                }).ok === false,
                'pasos > 20000'
            );
            const ok = validateIncidenteGuardar({
                codigo: '  INC_1  ',
                estado: 'Contenido',
                pasos: '{"c1":{"u":"a","f":"t"}}',
                notas: '[{"t":"hola"}]',
                evento: '  paso hecho  ',
                detalle: '  Confirmar  ',
            });
            assert(ok.ok === true && ok.codigo === 'INC_1', 'codigo recortado');
            assert(ok.evento === 'paso hecho' && ok.detalle === 'Confirmar', 'evento y detalle recortados');
        }
        console.log('OK validación incidente_guardar');

        section('Validación nombrar');
        {
            assert(validateNombrar({}).ok === false, 'sin nombres');
            assert(validateNombrar({ nombres: [] }).ok === false, 'lista vacía');
            const muchos = [];
            for (let i = 0; i < 201; i += 1) {
                muchos.push({ mac: MAC, nombre: 'PC' });
            }
            assert(validateNombrar({ nombres: muchos }).ok === false, '201 nombres');
            assert(validateNombrar({ nombres: [{ mac: 'xx', nombre: 'PC' }] }).ok === false, 'mac mala');
            assert(validateNombrar({ nombres: [{ mac: MAC, nombre: '' }] }).ok === false, 'nombre vacío');
            assert(validateNombrar({ nombres: [{ mac: MAC, nombre: 'a'.repeat(61) }] }).ok === false, 'nombre 61');
            assert(validateNombrar({ nombres: [{ mac: MAC, nombre: 'PC', sitio: 'a'.repeat(61) }] }).ok === false, 'sitio 61');
            const def = validateNombrar({ nombres: [{ mac: MAC, nombre: '  PC-01  ' }] });
            assert(def.ok === true && def.nombres[0].sitio === 'Bacar', 'sitio por defecto');
            assert(def.nombres[0].nombre === 'PC-01', 'nombre recortado');
            const conSitio = validateNombrar({
                nombres: [{ mac: MAC_GUION, nombre: 'PC', sitio: '  Oficina  ' }],
            });
            assert(conSitio.ok === true && conSitio.nombres[0].sitio === 'Oficina', 'sitio recortado');
        }
        console.log('OK validación nombrar');

        section('Validación conocimiento_quitar');
        {
            assert(validateConocimientoQuitar({ id: 0, texto: 'x' }).ok === false, 'id 0');
            assert(validateConocimientoQuitar({ texto: 'x' }).ok === false, 'sin id');
            assert(validateConocimientoQuitar({ id: 22, texto: 'a'.repeat(301) }).ok === false, 'texto 301');
            assert(validateConocimientoQuitar({ id: 22, texto: 'a\tb' }).ok === false, 'texto control');
            const ok = validateConocimientoQuitar({ id: '22', texto: '  caso · todos los equipos  ' });
            assert(ok.ok === true && ok.id === 22 && ok.texto === 'caso · todos los equipos', 'id y texto recortados');
            const vacio = validateConocimientoQuitar({ id: 1 });
            assert(vacio.ok === true && vacio.texto === '', 'texto opcional');
        }
        console.log('OK validación conocimiento_quitar');

        section('Límites por acción');
        resetActionRateLimitForTests();
        assert(PANEL_ACCION_RATE_LIMITS.telefono_guardar === 15, 'telefono_guardar 15');
        assert(PANEL_ACCION_RATE_LIMITS.incidente_abrir === 15, 'incidente_abrir 15');
        assert(PANEL_ACCION_RATE_LIMITS.incidente_guardar === 15, 'incidente_guardar 15');
        assert(PANEL_ACCION_RATE_LIMITS.nombrar === 15, 'nombrar 15');
        assert(PANEL_ACCION_RATE_LIMITS.conocimiento_quitar === 15, 'conocimiento_quitar 15');
        console.log('OK límites declarados');

        section('telefono_guardar cuerpo');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        const tel = await runPanelAccion(
            'telefono_guardar',
            {
                interno: '101',
                nombre: 'Ana',
                sector: 'IT',
                ubicacion: 'PB',
                notas: 'nota',
                mac: MAC,
                tip: 'TIP-01',
            },
            'admin'
        );
        assert(tel.ok === true, 'telefono ok');
        assert(panel.lastReq.body.accion === 'telefono_guardar', 'accion telefono');
        assert(panel.lastReq.body.interno === '101', 'interno');
        assert(panel.lastReq.body.nombre === 'Ana', 'nombre');
        assert(panel.lastReq.body.mac === MAC, 'mac');
        assert(panel.lastReq.body.tip === 'TIP-01', 'tip');
        assert(panel.lastReq.body.id === undefined, 'telefono no manda id');
        console.log('OK telefono_guardar');

        section('incidente_abrir cuerpo y desenvuelto');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, code: 0, codigo: 'INC-9' } };
        const abierto = await runPanelAccion(
            'incidente_abrir',
            { tipo: 'ransomware', gravedad: 'ALTA', equipo: 'PC-01', nota: 'cifrado' },
            'admin'
        );
        assert(abierto.ok === true, 'abrir ok');
        assert(abierto.data.ok === undefined, 'sin ok en data abrir');
        assert(abierto.data.code === undefined, 'sin code en data abrir');
        assert(abierto.data.codigo === 'INC-9', 'codigo del panel');
        assert(panel.lastReq.body.accion === 'incidente_abrir', 'accion abrir');
        assert(panel.lastReq.body.tipo === 'ransomware', 'tipo');
        assert(panel.lastReq.body.gravedad === 'ALTA', 'gravedad');
        assert(panel.lastReq.body.equipo === 'PC-01', 'equipo');
        assert(panel.lastReq.body.nota === 'cifrado', 'nota');
        console.log('OK incidente_abrir');

        section('incidente_guardar cuerpo');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        await runPanelAccion(
            'incidente_guardar',
            {
                codigo: 'INC-9',
                estado: 'Contenido',
                pasos: '{}',
                notas: '[]',
                evento: 'contenido',
                detalle: '',
            },
            'admin'
        );
        assert(panel.lastReq.body.accion === 'incidente_guardar', 'accion guardar');
        assert(panel.lastReq.body.codigo === 'INC-9', 'codigo');
        assert(panel.lastReq.body.estado === 'Contenido', 'estado');
        assert(panel.lastReq.body.pasos === '{}', 'pasos');
        assert(panel.lastReq.body.notas === '[]', 'notas');
        assert(panel.lastReq.body.evento === 'contenido', 'evento');
        console.log('OK incidente_guardar');

        section('nombrar cuerpo y desenvuelto');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true, code: 0, cambiados: 2 } };
        const nom = await runPanelAccion(
            'nombrar',
            { nombres: [{ mac: MAC, nombre: 'PC-01', sitio: 'Bacar' }] },
            'admin'
        );
        assert(nom.ok === true, 'nombrar ok');
        assert(nom.data.ok === undefined, 'sin ok en data nombrar');
        assert(nom.data.cambiados === 2, 'cambiados');
        assert(panel.lastReq.body.accion === 'nombrar', 'accion nombrar');
        assert(Array.isArray(panel.lastReq.body.nombres), 'nombres array');
        assert(panel.lastReq.body.nombres[0].mac === MAC, 'mac nombrar');
        console.log('OK nombrar');

        section('conocimiento_quitar cuerpo');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        await runPanelAccion(
            'conocimiento_quitar',
            { id: 22, texto: 'caso · todos los equipos' },
            'admin'
        );
        assert(panel.lastReq.body.accion === 'conocimiento_quitar', 'accion conocimiento');
        assert(panel.lastReq.body.id === 22, 'id conocimiento');
        assert(panel.lastReq.body.texto === 'caso · todos los equipos', 'texto conocimiento');
        console.log('OK conocimiento_quitar');

        section('Validaciones locales no llaman al panel');
        resetActionRateLimitForTests();
        panel.lastReq = undefined;
        let internoMal = false;
        try {
            await runPanelAccion('telefono_guardar', { interno: 'xx', nombre: 'Ana' }, 'admin');
        } catch (err) {
            internoMal = true;
            assert(err.statusCode === 400, 'interno 400');
            assert(err.message === MSG_INTERNO_INVALIDO, 'Interno invalido');
        }
        assert(internoMal, 'interno inválido debe fallar');
        assert(panel.lastReq === undefined, 'interno inválido no llama');

        let tipoMal = false;
        try {
            await runPanelAccion('incidente_abrir', { tipo: 'otro2', gravedad: 'BAJA' }, 'admin');
        } catch (err) {
            tipoMal = true;
            assert(err.statusCode === 400, 'tipo 400');
            assert(err.message === MSG_TIPO_INCIDENTE, 'Tipo de incidente invalido');
        }
        assert(tipoMal, 'tipo inválido debe fallar');

        let nombrarVacio = false;
        try {
            await runPanelAccion('nombrar', { nombres: [] }, 'admin');
        } catch (err) {
            nombrarVacio = true;
            assert(err.statusCode === 400, 'nombrar vacío 400');
        }
        assert(nombrarVacio, 'nombrar vacío debe fallar');

        let bloqueada = false;
        try {
            await runPanelAccion('nombre_pc_renombrar', { nombre: 'x' }, 'admin');
        } catch (err) {
            bloqueada = true;
            assert(err.statusCode === 400, 'nombre_pc_renombrar 400');
            assert(err.code === 'INVALID_ACCION', 'nombre_pc_renombrar INVALID_ACCION');
        }
        assert(bloqueada, 'nombre_pc_renombrar sigue bloqueada');
        console.log('OK validaciones locales');

        section('x-rol');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        await runPanelAccion(
            'telefono_guardar',
            { interno: '101', nombre: 'Ana' },
            'admin',
            'supervisor'
        );
        assert(panel.lastReq.headers['x-rol'] === 'supervisor', 'x-rol supervisor');
        await runPanelAccion('telefono_guardar', { interno: '101', nombre: 'Ana' }, 'admin', null);
        assert(panel.lastReq.headers['x-rol'] === undefined, 'sin rol');
        console.log('OK x-rol');

        section('Límite por minuto');
        resetActionRateLimitForTests();
        panel = { status: 200, body: { ok: true } };
        for (let i = 0; i < 15; i += 1) {
            await runPanelAccion('telefono_guardar', { interno: '101', nombre: 'Ana' }, 'rate-tel');
        }
        const lastBefore = panel.lastReq;
        let rateTel = false;
        try {
            await runPanelAccion('telefono_guardar', { interno: '101', nombre: 'Ana' }, 'rate-tel');
        } catch (err) {
            rateTel = true;
            assert(err.statusCode === 429, 'telefono 429');
            assert(err.code === 'RATE_LIMIT', 'RATE_LIMIT');
            assert(
                err.message ===
                    'Llegaste al límite de 15 por minuto para esta acción. Esperá un momento.',
                'telefono msg 15'
            );
        }
        assert(rateTel, '16º telefono_guardar debe fallar');
        assert(panel.lastReq === lastBefore, 'rate limit no llama al panel');
        console.log('OK límite por minuto');

        section('Error del panel se muestra tal cual');
        resetActionRateLimitForTests();
        panel = { status: 400, body: { ok: false, msg: 'Interno invalido' } };
        let panelErr = false;
        try {
            await runPanelAccion('telefono_guardar', { interno: '101', nombre: 'Ana' }, 'admin');
        } catch (err) {
            panelErr = true;
            assert(err.statusCode === 400, 'panel 400');
            assert(err.message === 'Interno invalido', 'msg del panel');
        }
        assert(panelErr, 'error del panel debe fallar');
        console.log('OK error del panel');

        console.log('\nTodos los tests de network-ops-acciones-gestion pasaron.');
    } finally {
        resetActionRateLimitForTests();
        await new Promise((resolve) => server.close(resolve));
    }
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exitCode = 1;
});
