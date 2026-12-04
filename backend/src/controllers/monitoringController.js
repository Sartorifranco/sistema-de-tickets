const asyncHandler = require('express-async-handler');
const {
    getRealtimeMonitoringData,
    getWebhookUrls,
    getWebhookToken,
    webhookLabel,
    requestWebhook,
    parsePingTargets,
} = require('../services/monitoringService');

/**
 * @desc    Proxy / fallback de monitoreo en tiempo real (n8n o ping local)
 * @route   GET /api/monitoring/realtime
 * @access  Admin/Agent con permiso monitoring.realtime
 */
const getRealtimeMonitoring = asyncHandler(async (req, res) => {
    const result = await getRealtimeMonitoringData();
    res.status(200).json({
        success: true,
        source: result.source,
        fallbackFrom: result.fallbackFrom || null,
        data: result.data,
    });
});

/**
 * @desc    Diagnóstico de conectividad (solo super admin o permiso monitoring.realtime)
 * @route   GET /api/monitoring/diagnostics
 */
const getMonitoringDiagnostics = asyncHandler(async (req, res) => {
    const urls = getWebhookUrls();
    const token = getWebhookToken();
    const pingTargets = parsePingTargets();
    const timeoutMs = Number(process.env.N8N_MONITORING_TIMEOUT_MS) || 12_000;
    const attempts = [];

    if (token) {
        for (const [index, url] of urls.entries()) {
            const started = Date.now();
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 8000));
            try {
                const response = await requestWebhook(url, token, controller.signal);
                attempts.push({
                    webhook: webhookLabel(index),
                    ok: response.ok,
                    status: response.status,
                    ms: Date.now() - started,
                });
            } catch (err) {
                attempts.push({
                    webhook: webhookLabel(index),
                    ok: false,
                    error: err.cause?.code || err.code || err.name || 'error',
                    ms: Date.now() - started,
                });
            } finally {
                clearTimeout(timer);
            }
        }
    }

    res.json({
        success: true,
        mode: process.env.MONITORING_MODE || 'auto',
        webhooksConfigured: urls.length,
        credentialConfigured: Boolean(token),
        pingTargetsCount: pingTargets.length,
        attempts,
    });
});

module.exports = { getRealtimeMonitoring, getMonitoringDiagnostics };
