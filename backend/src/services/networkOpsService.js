/**
 * Proxy de solo lectura hacia la API Victor Bravo (n8n etapa 1).
 * Base: GET {N8N_NETWORK_OPS_BASE_URL}?recurso=resumen|red|wifi|seguridad
 * Headers: x-api-token, x-usuario
 */

const ALLOWED_RECURSOS = Object.freeze(['resumen', 'red', 'wifi', 'seguridad']);

function getBaseUrl() {
    return (
        process.env.N8N_NETWORK_OPS_BASE_URL ||
        'http://192.168.0.8:5678/webhook/api/v1'
    ).trim();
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
                (body && (body.message || body.error || body.detail)) || `HTTP ${response.status}`;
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

module.exports = {
    ALLOWED_RECURSOS,
    getBaseUrl,
    getApiToken,
    isAllowedRecurso,
    fetchNetworkOpsResource,
};
