const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

// Las direcciones del webhook y su credencial solo viven en el entorno del servidor:
// nunca se devuelven al cliente ni se incluyen en mensajes de error.
function getWebhookUrls() {
    const primary = (process.env.N8N_MONITORING_WEBHOOK_URL || '').trim();
    const extra = (process.env.N8N_MONITORING_WEBHOOK_FALLBACKS || '')
        .split(',')
        .map((u) => u.trim())
        .filter(Boolean);

    return [...new Set([primary, ...extra].filter(Boolean))];
}

function getWebhookToken() {
    return (process.env.N8N_MONITORING_WEBHOOK_TOKEN || '').trim();
}

function webhookLabel(index) {
    return index === 0 ? 'webhook principal' : `webhook alternativo ${index}`;
}

/**
 * Devuelve las URLs a consultar o lanza si falta la URL o la credencial,
 * antes de emitir cualquier request.
 */
function getConfiguredWebhooks() {
    const urls = getWebhookUrls();
    if (urls.length === 0) {
        const err = new Error('Monitoreo n8n no configurado: falta N8N_MONITORING_WEBHOOK_URL en el .env del backend.');
        err.code = 'N8N_NOT_CONFIGURED';
        throw err;
    }
    const token = getWebhookToken();
    if (!token) {
        const err = new Error(
            'Monitoreo n8n sin credencial: falta N8N_MONITORING_WEBHOOK_TOKEN en el .env del backend.'
        );
        err.code = 'N8N_MISSING_CREDENTIAL';
        throw err;
    }
    return { urls, token };
}

function parsePingTargets() {
    const raw = (process.env.MONITORING_PING_TARGETS || '').trim();
    if (!raw) return [];

    if (raw.startsWith('[')) {
        try {
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed
                .map((item) => ({
                    name: String(item.name || item.host || item.ip || '').trim(),
                    ip: String(item.ip || item.host || '').trim(),
                }))
                .filter((item) => item.name && item.ip);
        } catch {
            return [];
        }
    }

    return raw
        .split(',')
        .map((part) => {
            const [name, ip] = part.split('|').map((s) => s.trim());
            return name && ip ? { name, ip } : null;
        })
        .filter(Boolean);
}

function normalizeEquipmentPayload(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object') {
        const obj = raw;
        const arr = obj.body ?? obj.data ?? obj.payload ?? obj.items ?? obj.equipos ?? obj.results;
        if (Array.isArray(arr)) return arr;
    }
    return [];
}

async function requestWebhook(webhookUrl, token, signal) {
    if (!token) {
        const err = new Error('Falta la credencial del webhook de monitoreo');
        err.code = 'N8N_MISSING_CREDENTIAL';
        throw err;
    }
    return fetch(webhookUrl, {
        method: 'GET',
        headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
        },
        signal,
    });
}

async function fetchWebhookJson(webhookUrl, token, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await requestWebhook(webhookUrl, token, controller.signal);

        if (!response.ok) {
            const err = new Error(`HTTP ${response.status}`);
            err.code = 'HTTP_ERROR';
            throw err;
        }

        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
            const text = await response.text();
            const err = new Error(`Respuesta no JSON: ${text.slice(0, 120)}`);
            err.code = 'INVALID_JSON';
            throw err;
        }

        return response.json();
    } finally {
        clearTimeout(timer);
    }
}

async function pingHost(host, timeoutMs = 2000) {
    const args = ['-n', '1', '-w', String(timeoutMs), host];
    try {
        const { stdout } = await execFileAsync('ping', args, { timeout: timeoutMs + 1500, windowsHide: true });
        const text = stdout.toLowerCase();

        const offlineMarkers = [
            'no disponible',
            'unreachable',
            'timed out',
            '100%',
            'could not find host',
            'could not resolve',
            'host desconocido',
        ];
        if (offlineMarkers.some((marker) => text.includes(marker))) {
            return { online: false, latencyMs: 0, packetLoss: 100 };
        }

        const match =
            stdout.match(/tiempo[=<](\d+)\s*ms/i) ||
            stdout.match(/time[=<](\d+)\s*ms/i) ||
            stdout.match(/average\s*=\s*(\d+)\s*ms/i);

        const latencyMs = match ? parseInt(match[1], 10) : 1;
        return { online: true, latencyMs, packetLoss: 0 };
    } catch {
        return { online: false, latencyMs: 0, packetLoss: 100 };
    }
}

async function fetchFromN8n() {
    const timeoutMs = Number(process.env.N8N_MONITORING_TIMEOUT_MS) || 12_000;
    const { urls, token } = getConfiguredWebhooks();
    const errors = [];

    for (const [index, url] of urls.entries()) {
        const label = webhookLabel(index);
        try {
            const data = await fetchWebhookJson(url, token, timeoutMs);
            const equipos = normalizeEquipmentPayload(data);
            if (equipos.length === 0 && data && typeof data === 'object' && !Array.isArray(data)) {
                errors.push(`${label}: JSON vacío o sin equipos`);
                continue;
            }
            return { source: 'n8n', data: equipos.length ? equipos : data };
        } catch (err) {
            const code = err.cause?.code || err.code || err.name;
            errors.push(`${label}: ${code || 'error'}`);
        }
    }

    const err = new Error(
        `No se pudo conectar con n8n (${urls.length} webhook(s) probados). Detalle: ${errors.join(' | ')}`
    );
    err.code = 'N8N_UNREACHABLE';
    err.attempts = errors;
    throw err;
}

async function fetchFromPingTargets() {
    const targets = parsePingTargets();
    if (targets.length === 0) {
        const err = new Error(
            'n8n no responde y no hay respaldo configurado. Agregá MONITORING_PING_TARGETS en el .env del backend o levantá n8n.'
        );
        err.code = 'NO_FALLBACK';
        throw err;
    }

    const checkedAt = new Date().toISOString();
    const equipos = [];

    for (const target of targets) {
        const result = await pingHost(target.ip);
        equipos.push({
            name: target.name,
            ip: target.ip,
            status: result.online ? 'ONLINE' : 'OFFLINE',
            packetLoss: result.packetLoss,
            latencyMs: result.latencyMs,
            checkedAt,
        });
    }

    return { source: 'ping', data: equipos };
}

async function getRealtimeMonitoringData() {
    const mode = (process.env.MONITORING_MODE || 'auto').toLowerCase();

    if (mode === 'ping') {
        return fetchFromPingTargets();
    }

    if (mode === 'n8n') {
        return fetchFromN8n();
    }

    try {
        return await fetchFromN8n();
    } catch (n8nErr) {
        try {
            const pingResult = await fetchFromPingTargets();
            pingResult.fallbackFrom = 'n8n';
            pingResult.fallbackReason = n8nErr.message;
            return pingResult;
        } catch {
            throw n8nErr;
        }
    }
}

module.exports = {
    getWebhookUrls,
    getWebhookToken,
    webhookLabel,
    requestWebhook,
    parsePingTargets,
    getRealtimeMonitoringData,
};
