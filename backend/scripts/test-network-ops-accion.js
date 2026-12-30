/**
 * Tests de acciones Network Ops (código Wi-Fi) sin red real.
 * Uso: npm run test:network-ops-accion
 */
function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function section(name) {
    console.log(`\n--- ${name} ---`);
}

async function main() {
    process.env.VICTOR_BRAVO_API_TOKEN = 'test-token-fake';
    process.env.N8N_NETWORK_OPS_BASE_URL = 'http://127.0.0.1:9/webhook/api/v1';
    delete process.env.N8N_NETWORK_OPS_ACCION_URL;
    delete process.env.N8N_NETWORK_OPS_API_TOKEN;

    const svc = require('../src/services/networkOpsService');
    const {
        sanitizeUsuario,
        validateSsid,
        isAllowedOp,
        ALLOWED_OPS,
        mapAccionError,
        getAccionUrl,
        checkAndRecordActionRate,
        resetActionRateLimitForTests,
        runNetworkOpsAction,
    } = svc;

    // --- Saneo x-usuario ---
    section('Saneo x-usuario');
    assert(sanitizeUsuario('admin@bacarsa.com') === 'admin@bacarsa.com', 'email válido');
    assert(sanitizeUsuario('user.name_1') === 'user.name_1', 'username con . _');
    assert(sanitizeUsuario('a b/c!') === 'abc', 'quita caracteres inválidos');
    assert(sanitizeUsuario('').length === 0, 'vacío permanece vacío');
    assert(sanitizeUsuario('x'.repeat(80)).length === 60, 'corta a 60');
    assert(sanitizeUsuario('José <admin>') === 'Josadmin', 'quita acentos/símbolos fuera de set');
    console.log('OK saneo x-usuario');

    // --- Validación SSID ---
    // --- Rol del panel desde permisos ---
    section('resolveNetworkOpsRol');
    {
        const rol = svc.resolveNetworkOpsRol;
        const OPS = 'monitoring.network_ops';
        const SUP = 'monitoring.network_ops_supervisor';
        const ADM = 'monitoring.network_ops_admin';
        assert(rol(null) === null, 'sin usuario');
        assert(rol({ role: 'agent', permissions: [OPS] }) === null, 'solo Operaciones de Red');
        assert(rol({ role: 'agent', permissions: [OPS, SUP] }) === 'supervisor', 'supervisor');
        assert(rol({ role: 'admin', permissions: [OPS, ADM] }) === 'administrador', 'administrador');
        assert(rol({ role: 'agent', permissions: [OPS, SUP, ADM] }) === 'administrador', 'ambos → administrador');
        assert(rol({ role: 'admin', is_super_admin: true, permissions: [] }) === 'administrador', 'super admin');
        assert(rol({ role: 'client', permissions: [ADM] }) === null, 'cliente nunca');
        assert(rol({ role: 'agent' }) === null, 'sin lista de permisos');
        console.log('OK resolveNetworkOpsRol');
    }

    section('Validación SSID');
    assert(validateSsid('Prueba_IT').ok === true, 'Prueba_IT ok');
    assert(validateSsid('Bacar sa').ok === true, 'Bacar sa ok');
    assert(validateSsid('').ok === false, 'vacío inválido');
    assert(validateSsid('a'.repeat(65)).ok === false, '65 chars inválido');
    assert(validateSsid('a'.repeat(64)).ok === true, '64 chars ok');
    assert(validateSsid('bad\nssid').ok === false, 'control newline');
    assert(validateSsid('bad\tssid').ok === false, 'control tab');
    assert(validateSsid(null).ok === false, 'null inválido');
    assert(validateSsid(12).ok === false, 'número inválido');
    console.log('OK validación SSID');

    // --- Whitelist de op ---
    section('Whitelist de op');
    assert(ALLOWED_OPS.includes('codigo_nuevo'), 'codigo_nuevo en lista');
    assert(isAllowedOp('codigo_nuevo') === true, 'codigo_nuevo permitida');
    assert(isAllowedOp('otra') === false, 'otra no permitida');
    assert(isAllowedOp('') === false, 'vacía no permitida');
    console.log('OK whitelist');

    // --- URL de acción ---
    section('URL de acción');
    assert(
        getAccionUrl() === 'http://127.0.0.1:9/webhook/api/v1/accion',
        `URL por defecto: ${getAccionUrl()}`
    );
    process.env.N8N_NETWORK_OPS_ACCION_URL = 'http://override.local/accion';
    assert(getAccionUrl() === 'http://override.local/accion', 'override env');
    delete process.env.N8N_NETWORK_OPS_ACCION_URL;
    console.log('OK getAccionUrl');

    // --- Mapeo de errores ---
    section('Mapeo de errores n8n');
    {
        const m401 = mapAccionError(401, { ok: false, code: 1, msg: 'clave' });
        assert(m401.statusCode === 502, '401 → 502');
        assert(m401.message === 'El panel rechazó la acción (configuración).', '401 msg');
        assert(m401.code === 1, '401 conserva code');
    }
    {
        const m403 = mapAccionError(403, { ok: false, code: 2, msg: 'ip' });
        assert(m403.statusCode === 403, '403 → 403');
        assert(m403.message === 'ip', '403 muestra el msg del panel');
    }
    {
        const m503 = mapAccionError(503, { ok: false, code: 3, msg: 'off' });
        assert(m503.statusCode === 503, '503 → 503');
        assert(m503.message === 'Las acciones están deshabilitadas en el panel.', '503 msg');
    }
    {
        const m429 = mapAccionError(429, { ok: false, code: 4, msg: 'rate' });
        assert(m429.statusCode === 429, '429 → 429');
        assert(
            m429.message === 'Ya se generaron 3 códigos en este minuto. Esperá un momento.',
            '429 msg'
        );
    }
    {
        const m400 = mapAccionError(400, {
            ok: false,
            code: 5,
            msg: 'Esa red no usa códigos',
        });
        assert(m400.statusCode === 400, '400 → 400');
        assert(m400.message === 'Esa red no usa códigos', '400 usa msg n8n');
    }
    console.log('OK mapeo de errores');

    // --- Límite por minuto (sin red) ---
    section('Límite por minuto');
    resetActionRateLimitForTests();
    checkAndRecordActionRate('user-a');
    checkAndRecordActionRate('user-a');
    checkAndRecordActionRate('user-a');
    let hitLimit = false;
    try {
        checkAndRecordActionRate('user-a');
    } catch (err) {
        hitLimit = true;
        assert(err.statusCode === 429, 'rate limit status 429');
        assert(err.code === 'RATE_LIMIT', 'rate limit code');
        assert(
            err.message === 'Ya se generaron 3 códigos en este minuto. Esperá un momento.',
            'rate limit msg'
        );
    }
    assert(hitLimit, '4º intento debe fallar');
    // Otro usuario no compartió el cupo
    checkAndRecordActionRate('user-b');
    console.log('OK límite por minuto');

    // --- runNetworkOpsAction con fetch mock ---
    section('runNetworkOpsAction (fetch mock)');
    resetActionRateLimitForTests();
    const originalFetch = global.fetch;
    /** @type {Array<{url:string, init:RequestInit}>} */
    const fetchCalls = [];
    /** @type {(url:string, init:RequestInit) => Promise<Response>} */
    let fetchImpl = async () => {
        throw new Error('fetchImpl no configurado');
    };

    global.fetch = async (url, init) => {
        fetchCalls.push({ url: String(url), init: init || {} });
        return fetchImpl(String(url), init || {});
    };

    function jsonResponse(status, body) {
        return {
            ok: status >= 200 && status < 300,
            status,
            headers: { get: (h) => (String(h).toLowerCase() === 'content-type' ? 'application/json' : null) },
            json: async () => body,
            text: async () => JSON.stringify(body),
        };
    }

    // Op no permitida (sin fetch)
    fetchCalls.length = 0;
    let badOp = false;
    try {
        await runNetworkOpsAction('borrar_todo', { ssid: 'Prueba_IT' }, 'admin');
    } catch (err) {
        badOp = true;
        assert(err.code === 'INVALID_OP', 'INVALID_OP');
        assert(err.statusCode === 400, 'INVALID_OP 400');
    }
    assert(badOp, 'op inválida debe fallar');
    assert(fetchCalls.length === 0, 'op inválida no llama fetch');

    // SSID inválido
    let badSsid = false;
    try {
        await runNetworkOpsAction('codigo_nuevo', { ssid: '' }, 'admin');
    } catch (err) {
        badSsid = true;
        assert(err.code === 'INVALID_SSID', 'INVALID_SSID');
    }
    assert(badSsid, 'ssid vacío debe fallar');

    // Usuario vacío tras saneo
    let badUser = false;
    try {
        await runNetworkOpsAction('codigo_nuevo', { ssid: 'Prueba_IT' }, '!!!');
    } catch (err) {
        badUser = true;
        assert(err.code === 'USUARIO_MISSING', 'USUARIO_MISSING');
    }
    assert(badUser, 'usuario inválido debe fallar');

    // Éxito 200
    resetActionRateLimitForTests();
    fetchCalls.length = 0;
    fetchImpl = async () =>
        jsonResponse(200, {
            ok: true,
            msg: 'Código listo',
            codigo_mostrar: {
                codigo: 'ABC123',
                ssid: 'Prueba_IT',
                vence: '2026-12-14T20:00:00.000Z',
            },
            redes: [{ ssid: 'secreto' }],
        });

    const okResult = await runNetworkOpsAction(
        'codigo_nuevo',
        { ssid: 'Prueba_IT' },
        'admin@bacarsa.com'
    );
    assert(okResult.ok === true, 'ok true');
    assert(okResult.codigo === 'ABC123', 'codigo');
    assert(okResult.ssid === 'Prueba_IT', 'ssid');
    assert(okResult.vence === '2026-12-14T20:00:00.000Z', 'vence');
    assert(okResult.msg === 'Código listo', 'msg');
    assert(!('redes' in okResult), 'no debe filtrar vista wifi al caller');
    assert(fetchCalls.length === 1, '1 fetch');
    assert(fetchCalls[0].url.endsWith('/accion'), `url accion: ${fetchCalls[0].url}`);
    assert(fetchCalls[0].init.method === 'POST', 'POST');
    const headers = fetchCalls[0].init.headers || {};
    assert(headers['x-api-token'] === 'test-token-fake', 'token header');
    assert(headers['x-usuario'] === 'admin@bacarsa.com', 'usuario header');
    assert(headers['Content-Type'] === 'application/json', 'content-type');
    const sent = JSON.parse(String(fetchCalls[0].init.body));
    assert(sent.op === 'codigo_nuevo', 'body.op');
    assert(sent.ssid === 'Prueba_IT', 'body.ssid');
    console.log('OK éxito 200 + headers/cuerpo');

    // Error 400 de n8n
    resetActionRateLimitForTests();
    fetchImpl = async () =>
        jsonResponse(400, { ok: false, code: 10, msg: 'Esa red no usa códigos' });
    let got400 = false;
    try {
        await runNetworkOpsAction('codigo_nuevo', { ssid: 'Otra' }, 'admin');
    } catch (err) {
        got400 = true;
        assert(err.statusCode === 400, '400 status');
        assert(err.message === 'Esa red no usa códigos', '400 msg n8n');
        assert(err.code === 10, '400 code n8n');
    }
    assert(got400, 'debe propagar 400');
    console.log('OK error 400 n8n');

    // Error 401 → 502
    resetActionRateLimitForTests();
    fetchImpl = async () => jsonResponse(401, { ok: false, code: 11, msg: 'clave' });
    let got401 = false;
    try {
        await runNetworkOpsAction('codigo_nuevo', { ssid: 'Prueba_IT' }, 'admin');
    } catch (err) {
        got401 = true;
        assert(err.statusCode === 502, '401→502');
        assert(err.message === 'El panel rechazó la acción (configuración).', '401 msg mapeado');
    }
    assert(got401, 'debe mapear 401');
    console.log('OK error 401→502');

    // Rate limit vía runNetworkOpsAction (4º call)
    resetActionRateLimitForTests();
    fetchImpl = async () =>
        jsonResponse(200, {
            ok: true,
            msg: 'ok',
            codigo_mostrar: { codigo: 'X', ssid: 'Prueba_IT', vence: '2026-12-14T20:00:00.000Z' },
        });
    await runNetworkOpsAction('codigo_nuevo', { ssid: 'Prueba_IT' }, 'rate-user');
    await runNetworkOpsAction('codigo_nuevo', { ssid: 'Prueba_IT' }, 'rate-user');
    await runNetworkOpsAction('codigo_nuevo', { ssid: 'Prueba_IT' }, 'rate-user');
    const fetchesBeforeLimit = fetchCalls.length;
    let rateViaAction = false;
    try {
        await runNetworkOpsAction('codigo_nuevo', { ssid: 'Prueba_IT' }, 'rate-user');
    } catch (err) {
        rateViaAction = true;
        assert(err.statusCode === 429, 'rate vía action 429');
        assert(err.code === 'RATE_LIMIT', 'RATE_LIMIT');
    }
    assert(rateViaAction, '4º runNetworkOpsAction debe rate-limitar');
    assert(fetchCalls.length === fetchesBeforeLimit, 'rate limit no llama a n8n');
    console.log('OK rate limit antes de n8n');

    global.fetch = originalFetch;
    resetActionRateLimitForTests();

    console.log('\nTodos los tests de network-ops-accion pasaron.');
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exitCode = 1;
});
