/**
 * Proxy hacia la API Victor Bravo (n8n).
 * Lectura: GET {N8N_NETWORK_OPS_BASE_URL}?recurso=resumen|red|wifi|seguridad
 * Acciones: POST {base}/accion  (override: N8N_NETWORK_OPS_ACCION_URL)
 * Headers: x-api-token, x-usuario
 */

const ALLOWED_RECURSOS = Object.freeze(['resumen', 'red', 'wifi', 'seguridad']);
const ALLOWED_OPS = Object.freeze(['codigo_nuevo']);

const USUARIO_MAX = 60;
const USUARIO_SAFE_RE = /[^A-Za-z0-9.@_-]/g;
const SSID_MAX = 64;
const ACTION_RATE_LIMIT = 3;
const ACTION_RATE_WINDOW_MS = 60_000;

/** @type {Map<string, number[]>} */
const actionTimestampsByUsuario = new Map();

function getBaseUrl() {
    return (
        process.env.N8N_NETWORK_OPS_BASE_URL ||
        'http://192.168.0.8:5678/webhook/api/v1'
    ).trim();
}

/** URL del endpoint de acciones. Override con N8N_NETWORK_OPS_ACCION_URL. */
function getAccionUrl() {
    const override = (process.env.N8N_NETWORK_OPS_ACCION_URL || '').trim();
    if (override) return override.replace(/\/$/, '');
    return `${getBaseUrl().replace(/\/$/, '')}/accion`;
}

/** VICTOR_BRAVO_API_TOKEN (nombre nuevo) o N8N_NETWORK_OPS_API_TOKEN (anterior). */
function getApiToken() {
    return (process.env.VICTOR_BRAVO_API_TOKEN || process.env.N8N_NETWORK_OPS_API_TOKEN || '').trim();
}

function getTimeoutMs() {
    return Number(process.env.N8N_NETWORK_OPS_TIMEOUT_MS) || 12_000;
}

function isAllowedRecurso(recurso) {
    return ALLOWED_RECURSOS.includes(String(recurso || '').toLowerCase());
}

function isAllowedOp(op) {
    return ALLOWED_OPS.includes(String(op || ''));
}

/**
 * Sanea label de usuario para header x-usuario: solo [A-Za-z0-9.@_-], máx 60.
 * @param {string} label
 * @returns {string}
 */
function sanitizeUsuario(label) {
    return String(label || '')
        .replace(USUARIO_SAFE_RE, '')
        .slice(0, USUARIO_MAX);
}

/**
 * Valida SSID: string 1–64 sin caracteres de control.
 * @param {unknown} ssid
 * @returns {{ ok: true, ssid: string } | { ok: false, message: string }}
 */
function validateSsid(ssid) {
    if (typeof ssid !== 'string') {
        return { ok: false, message: 'ssid debe ser un texto.' };
    }
    if (ssid.length < 1 || ssid.length > SSID_MAX) {
        return { ok: false, message: `ssid debe tener entre 1 y ${SSID_MAX} caracteres.` };
    }
    for (let i = 0; i < ssid.length; i += 1) {
        const code = ssid.charCodeAt(i);
        if (code < 32 || code === 127) {
            return { ok: false, message: 'ssid no puede contener caracteres de control.' };
        }
    }
    return { ok: true, ssid };
}

/**
 * Límite propio: máx 3 acciones por minuto por usuario.
 * @param {string} usuario
 */
function checkAndRecordActionRate(usuario) {
    const key = String(usuario || '');
    const now = Date.now();
    let times = actionTimestampsByUsuario.get(key) || [];
    times = times.filter((t) => now - t < ACTION_RATE_WINDOW_MS);
    if (times.length >= ACTION_RATE_LIMIT) {
        const err = new Error('Ya se generaron 3 códigos en este minuto. Esperá un momento.');
        err.code = 'RATE_LIMIT';
        err.statusCode = 429;
        throw err;
    }
    times.push(now);
    actionTimestampsByUsuario.set(key, times);
}

function resetActionRateLimitForTests() {
    actionTimestampsByUsuario.clear();
}

/**
 * Mapea respuesta de error de n8n al formato del navegador.
 * @param {number} httpStatus
 * @param {object|null} body
 * @returns {{ statusCode: number, code: string|number, message: string }}
 */
function mapAccionError(httpStatus, body) {
    const upstreamCode = body && body.code != null ? body.code : httpStatus;
    const upstreamMsg = body && typeof body.msg === 'string' ? body.msg : null;

    if (httpStatus === 401 || httpStatus === 403) {
        return {
            statusCode: 502,
            code: upstreamCode,
            message: 'El panel rechazó la acción (configuración).',
        };
    }
    if (httpStatus === 503) {
        return {
            statusCode: 503,
            code: upstreamCode,
            message: 'Las acciones están deshabilitadas en el panel.',
        };
    }
    if (httpStatus === 429) {
        return {
            statusCode: 429,
            code: upstreamCode,
            message: 'Ya se generaron 3 códigos en este minuto. Esperá un momento.',
        };
    }
    if (httpStatus === 400) {
        return {
            statusCode: 400,
            code: upstreamCode,
            message: upstreamMsg || 'Solicitud inválida.',
        };
    }
    return {
        statusCode: httpStatus >= 400 && httpStatus < 500 ? httpStatus : 502,
        code: upstreamCode,
        message: upstreamMsg || `Error del panel (HTTP ${httpStatus}).`,
    };
}

/**
 * @param {string} recurso
 * @param {string} usuarioLabel — email o username del usuario de tickets
 */
async function fetchNetworkOpsResource(recurso, usuarioLabel) {
    const key = String(recurso || '').toLowerCase();
    if (!isAllowedRecurso(key)) {
        const err = new Error(`Recurso no permitido: ${recurso}`);
        err.code = 'INVALID_RECURSO';
        err.statusCode = 400;
        throw err;
    }

    const token = getApiToken();
    if (!token) {
        const err = new Error(
            'Falta VICTOR_BRAVO_API_TOKEN en el .env del backend (token de tickets para Victor Bravo).'
        );
        err.code = 'TOKEN_MISSING';
        err.statusCode = 503;
        throw err;
    }

    const usuario = String(usuarioLabel || '').trim();
    if (!usuario) {
        const err = new Error('No se pudo determinar el usuario para x-usuario.');
        err.code = 'USUARIO_MISSING';
        err.statusCode = 400;
        throw err;
    }

    const base = getBaseUrl().replace(/\/$/, '');
    const url = `${base}?recurso=${encodeURIComponent(key)}`;
    const timeoutMs = getTimeoutMs();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: {
                Accept: 'application/json',
                'x-api-token': token,
                'x-usuario': usuario,
            },
            signal: controller.signal,
        });

        const contentType = response.headers.get('content-type') || '';
        let body;
        if (contentType.includes('application/json')) {
            body = await response.json();
        } else {
            const text = await response.text();
            try {
                body = JSON.parse(text);
            } catch {
                const err = new Error(
                    `Respuesta no JSON desde n8n (HTTP ${response.status}): ${text.slice(0, 160)}`
                );
                err.code = 'INVALID_JSON';
                err.statusCode = 502;
                throw err;
            }
        }

        if (!response.ok) {
            const detail =
                (body && (body.msg || body.message || body.error || body.detail)) || `HTTP ${response.status}`;
            const err = new Error(`n8n respondió error: ${detail}`);
            err.code = 'N8N_HTTP_ERROR';
            err.statusCode = response.status >= 400 && response.status < 500 ? response.status : 502;
            err.upstreamStatus = response.status;
            err.upstreamBody = body;
            throw err;
        }

        return {
            recurso: key,
            source: 'n8n-network-ops',
            upstreamUrl: url,
            data: body,
        };
    } catch (err) {
        if (err.code && err.statusCode) throw err;
        const code = err.cause?.code || err.code || err.name;
        const wrapped = new Error(
            `No se pudo consultar la API de red (Victor Bravo / n8n): ${code || err.message}`
        );
        wrapped.code = 'N8N_UNREACHABLE';
        wrapped.statusCode = 502;
        wrapped.cause = err;
        throw wrapped;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Ejecuta una acción en el panel (POST /accion).
 * Whitelist de ops: codigo_nuevo.
 * NUNCA loguear el código ni la respuesta completa.
 *
 * @param {string} op
 * @param {{ ssid?: string }} payload
 * @param {string} usuario — ya saneado para x-usuario
 * @returns {Promise<{ ok: true, msg: string, codigo: string, ssid: string, vence: string }>}
 */
async function runNetworkOpsAction(op, payload, usuario) {
    const opKey = String(op || '');
    if (!isAllowedOp(opKey)) {
        const err = new Error(`Operación no permitida: ${op}`);
        err.code = 'INVALID_OP';
        err.statusCode = 400;
        throw err;
    }

    const usuarioHeader = sanitizeUsuario(usuario);
    if (!usuarioHeader) {
        const err = new Error('No se pudo determinar el usuario para x-usuario.');
        err.code = 'USUARIO_MISSING';
        err.statusCode = 400;
        throw err;
    }

    const ssidCheck = validateSsid(payload && payload.ssid);
    if (!ssidCheck.ok) {
        const err = new Error(ssidCheck.message);
        err.code = 'INVALID_SSID';
        err.statusCode = 400;
        throw err;
    }

    const token = getApiToken();
    if (!token) {
        const err = new Error(
            'Falta VICTOR_BRAVO_API_TOKEN en el .env del backend (token de tickets para Victor Bravo).'
        );
        err.code = 'TOKEN_MISSING';
        err.statusCode = 503;
        throw err;
    }

    checkAndRecordActionRate(usuarioHeader);

    const url = getAccionUrl();
    const timeoutMs = getTimeoutMs();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                'x-api-token': token,
                'x-usuario': usuarioHeader,
            },
            body: JSON.stringify({ op: opKey, ssid: ssidCheck.ssid }),
            signal: controller.signal,
        });

        const contentType = response.headers.get('content-type') || '';
        let body;
        if (contentType.includes('application/json')) {
            body = await response.json();
        } else {
            const text = await response.text();
            try {
                body = JSON.parse(text);
            } catch {
                const err = new Error(
                    `Respuesta no JSON desde n8n (HTTP ${response.status}): ${text.slice(0, 160)}`
                );
                err.code = 'INVALID_JSON';
                err.statusCode = 502;
                throw err;
            }
        }

        if (!response.ok || (body && body.ok === false)) {
            const mapped = mapAccionError(response.status, body);
            const err = new Error(mapped.message);
            err.code = mapped.code;
            err.statusCode = mapped.statusCode;
            err.upstreamStatus = response.status;
            throw err;
        }

        const mostrar = (body && body.codigo_mostrar) || {};
        if (mostrar.codigo == null || String(mostrar.codigo).trim() === '') {
            const err = new Error('El panel respondió sin código. Probá de nuevo o avisá a quien administra el panel.');
            err.code = 'NO_CODIGO';
            err.statusCode = 502;
            throw err;
        }
        return {
            ok: true,
            msg: (body && body.msg) || 'Código generado.',
            codigo: mostrar.codigo != null ? String(mostrar.codigo) : '',
            ssid: mostrar.ssid != null ? String(mostrar.ssid) : ssidCheck.ssid,
            vence: mostrar.vence != null ? String(mostrar.vence) : '',
        };
    } catch (err) {
        if (err.statusCode) throw err;
        const code = err.cause?.code || err.code || err.name;
        const wrapped = new Error(
            `No se pudo ejecutar la acción en el panel (Victor Bravo / n8n): ${code || err.message}`
        );
        wrapped.code = 'N8N_UNREACHABLE';
        wrapped.statusCode = 502;
        wrapped.cause = err;
        throw wrapped;
    } finally {
        clearTimeout(timer);
    }
}

module.exports = {
    ALLOWED_RECURSOS,
    ALLOWED_OPS,
    getBaseUrl,
    getAccionUrl,
    getApiToken,
    isAllowedRecurso,
    isAllowedOp,
    sanitizeUsuario,
    validateSsid,
    mapAccionError,
    checkAndRecordActionRate,
    resetActionRateLimitForTests,
    fetchNetworkOpsResource,
    runNetworkOpsAction,
};
