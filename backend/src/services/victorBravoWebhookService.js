const { CIBERSEGURIDAD_INTEGRATION_SOURCE } = require('../constants/bacarnetIntegration');
const { getApiToken } = require('./networkOpsService');

function getPool() {
    return require('../config/db');
}

const DEFAULT_WEBHOOK_URL = 'http://192.168.0.8:5678/webhook/api/v1/ticket-estado';
const DEFAULT_REQUESTER_EMAILS = 'aut.bacar@bacarsa.com.ar,avisos-n8n@bacarsa.com.ar';
const DEFAULT_RETRY_DELAYS_MS = Object.freeze([30000, 120000, 600000, 1800000]);
const ATTEMPT_TIMEOUT_MS = 8000;

const RETRYABLE_STATUS = new Set([404, 408, 429]);
const CONFIG_ERROR_STATUS = new Set([400, 401, 403]);

/** @type {Map<number, { timer: NodeJS.Timeout, cancelled: boolean }>} */
const pendingRetries = new Map();

/** Último aviso por ticket: un aviso viejo no reintenta si ya llegó un estado más nuevo. */
const latestSeqByTicket = new Map();
let seqCounter = 0;

let lastAttempt = null;

/** Chequeo inyectable (tests). */
let isVictorBravoTicketImpl = defaultIsVictorBravoTicket;

function getRequesterEmails() {
    const raw = process.env.VICTOR_BRAVO_REQUESTER_EMAILS;
    const list = (raw == null || !String(raw).trim() ? DEFAULT_REQUESTER_EMAILS : String(raw))
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
    return new Set(list);
}

/**
 * Si la env existe y está vacía → desactivado (null).
 * Si no está definida → URL por defecto.
 */
function getWebhookUrl() {
    if (Object.prototype.hasOwnProperty.call(process.env, 'VICTOR_BRAVO_STATUS_WEBHOOK_URL')) {
        const trimmed = String(process.env.VICTOR_BRAVO_STATUS_WEBHOOK_URL).trim();
        return trimmed || null;
    }
    return DEFAULT_WEBHOOK_URL;
}

function getRetryDelaysMs() {
    const raw = process.env.VICTOR_BRAVO_STATUS_RETRY_DELAYS_MS;
    if (raw == null || !String(raw).trim()) {
        return [...DEFAULT_RETRY_DELAYS_MS];
    }
    const parts = String(raw)
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n >= 0);
    return parts.length > 0 ? parts : [...DEFAULT_RETRY_DELAYS_MS];
}

function buildStatusPayload({ stTicketId, status, previousStatus, title, changedAt, source }) {
    return {
        stTicketId: Number(stTicketId),
        status,
        previousStatus,
        changedAt: changedAt || new Date().toISOString(),
        title: title || '',
        source,
    };
}

function isRetryableHttpStatus(status) {
    return RETRYABLE_STATUS.has(status) || status >= 500;
}

function cancelPendingRetry(stTicketId) {
    const id = Number(stTicketId);
    const pending = pendingRetries.get(id);
    if (!pending) return;
    pending.cancelled = true;
    clearTimeout(pending.timer);
    pendingRetries.delete(id);
}

function _cancelAllPendingForTests() {
    for (const id of [...pendingRetries.keys()]) {
        cancelPendingRetry(id);
    }
}

async function defaultIsVictorBravoTicket(stTicketId) {
    const id = parseInt(stTicketId, 10);
    if (Number.isNaN(id)) return false;
    try {
        const [[row]] = await getPool().execute(
            `SELECT t.integration_source, u.email AS requester_email
             FROM tickets t
             LEFT JOIN users u ON u.id = t.user_id
             WHERE t.id = ?`,
            [id]
        );
        if (!row) return false;
        if (row.integration_source === CIBERSEGURIDAD_INTEGRATION_SOURCE) {
            return true;
        }
        const email = (row.requester_email || '').trim().toLowerCase();
        if (!email) return false;
        return getRequesterEmails().has(email);
    } catch (err) {
        console.error(
            '[Victor Bravo webhook] No se pudo verificar si el ticket es de n8n:',
            err.message || err
        );
        return false;
    }
}

async function isVictorBravoTicket(stTicketId) {
    return isVictorBravoTicketImpl(stTicketId);
}

function _setIsVictorBravoTicketForTests(fn) {
    isVictorBravoTicketImpl = typeof fn === 'function' ? fn : defaultIsVictorBravoTicket;
}

function peekLastVictorBravoWebhookAttempt() {
    return lastAttempt;
}

function resetLastVictorBravoWebhookAttempt() {
    lastAttempt = null;
}

/**
 * Un intento HTTP. No reintenta acá: eso lo hace schedule/runAttempt.
 */
async function postOnce(url, token, payload, attempt) {
    const headers = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'x-api-token': token,
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: controller.signal,
        });
        const bodyText = (await res.text().catch(() => '')).slice(0, 200);
        return { status: res.status, bodyText, ok: res.ok };
    } finally {
        clearTimeout(timeout);
    }
}

function scheduleRetry(ctx, nextAttempt) {
    const { payload, delays, url, token } = ctx;
    const delayIndex = nextAttempt - 2;
    const delayMs = delays[delayIndex];
    if (delayMs == null) return;
    if (latestSeqByTicket.get(payload.stTicketId) !== ctx.seq) return;

    cancelPendingRetry(payload.stTicketId);

    const entry = { cancelled: false, timer: null };
    entry.timer = setTimeout(() => {
        pendingRetries.delete(payload.stTicketId);
        if (entry.cancelled) return;
        runAttempt(ctx, nextAttempt).catch((err) => {
            console.error(
                `[Victor Bravo webhook] Error no controlado en reintento ticket #${payload.stTicketId}:`,
                err.message || err
            );
        });
    }, delayMs);
    if (typeof entry.timer.unref === 'function') {
        entry.timer.unref();
    }
    pendingRetries.set(payload.stTicketId, entry);
}

async function runAttempt(ctx, attempt) {
    const { payload, url, token, delays } = ctx;
    const maxAttempts = 1 + delays.length;

    try {
        const result = await postOnce(url, token, payload, attempt);
        lastAttempt = {
            ok: result.ok,
            status: result.status,
            attempt,
            payload,
            bodyText: result.bodyText,
        };

        console.log(
            `[Victor Bravo webhook] ticket #${payload.stTicketId} intento ${attempt}/${maxAttempts} → HTTP ${result.status}`
        );

        if (result.ok) {
            if (latestSeqByTicket.get(payload.stTicketId) === ctx.seq) {
                latestSeqByTicket.delete(payload.stTicketId);
            }
            return lastAttempt;
        }

        if (CONFIG_ERROR_STATUS.has(result.status)) {
            console.error(
                `[Victor Bravo webhook] Error de configuración HTTP ${result.status} para ticket #${payload.stTicketId} (sin reintento): ${result.bodyText}`
            );
            return lastAttempt;
        }

        if (isRetryableHttpStatus(result.status) && attempt < maxAttempts) {
            console.warn(
                `[Victor Bravo webhook] ticket #${payload.stTicketId} reintentará (intento ${attempt} falló con ${result.status})`
            );
            scheduleRetry(ctx, attempt + 1);
            return lastAttempt;
        }

        console.error(
            `[Victor Bravo webhook] POST falló sin más reintentos para ticket #${payload.stTicketId}: HTTP ${result.status} ${result.bodyText}`
        );
        return lastAttempt;
    } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        lastAttempt = {
            ok: false,
            reason,
            attempt,
            payload,
        };
        console.warn(
            `[Victor Bravo webhook] ticket #${payload.stTicketId} intento ${attempt}/${maxAttempts} error de red/timeout: ${reason}`
        );

        if (attempt < maxAttempts) {
            scheduleRetry(ctx, attempt + 1);
            return lastAttempt;
        }

        console.error(
            `[Victor Bravo webhook] Falló el POST para ticket #${payload.stTicketId} tras ${attempt} intentos:`,
            reason
        );
        return lastAttempt;
    }
}

/**
 * Aviso saliente a n8n (Victor Bravo) ante cambio de estado de tickets creados por n8n.
 */
async function notifyVictorBravoTicketStatusChange(input) {
    const payload = buildStatusPayload(input);

    // Un estado nuevo del mismo ticket cancela reintentos del anterior
    // (también si el cambio vino del panel: no hay que mandarle a n8n un estado viejo).
    cancelPendingRetry(payload.stTicketId);
    const seq = ++seqCounter;
    latestSeqByTicket.set(payload.stTicketId, seq);

    // Evitar bucle: el cambio ya viene de n8n (endpoint entrante).
    if (input && input.source === 'victor-bravo') {
        latestSeqByTicket.delete(payload.stTicketId);
        lastAttempt = { skipped: true, reason: 'from_victor_bravo', payload };
        return lastAttempt;
    }

    if (!(await isVictorBravoTicket(payload.stTicketId))) {
        lastAttempt = { skipped: true, reason: 'not_victor_bravo', payload };
        return lastAttempt;
    }

    const url = getWebhookUrl();
    if (!url) {
        lastAttempt = { skipped: true, reason: 'empty_url', payload };
        console.warn(
            '[Victor Bravo webhook] VICTOR_BRAVO_STATUS_WEBHOOK_URL vacía; se omite el POST.',
            { stTicketId: payload.stTicketId, status: payload.status }
        );
        return lastAttempt;
    }

    const token = getApiToken();
    if (!token) {
        lastAttempt = { skipped: true, reason: 'missing_token', payload };
        console.warn(
            '[Victor Bravo webhook] Falta token de API; se omite el POST.',
            { stTicketId: payload.stTicketId, status: payload.status }
        );
        return lastAttempt;
    }

    const delays = getRetryDelaysMs();
    const ctx = { payload, url, token, delays, seq };
    return runAttempt(ctx, 1);
}

function notifyVictorBravoTicketStatusChangeSafe(input) {
    notifyVictorBravoTicketStatusChange(input).catch((err) => {
        console.error('[Victor Bravo webhook] Error no controlado:', err.message || err);
    });
}

module.exports = {
    isVictorBravoTicket,
    buildStatusPayload,
    notifyVictorBravoTicketStatusChange,
    notifyVictorBravoTicketStatusChangeSafe,
    peekLastVictorBravoWebhookAttempt,
    resetLastVictorBravoWebhookAttempt,
    _setIsVictorBravoTicketForTests,
    _cancelAllPendingForTests,
};
