import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../config/axiosConfig';
import type { NetworkOpsTab, ResumenData, SeguridadData, WifiData } from './types';
import { extractErrorMessage } from './utils';

const POLL_MS = 30_000;

interface ApiEnvelope<T> {
    success?: boolean;
    recurso?: string;
    data?: T;
}

function needsWifi(tab: NetworkOpsTab): boolean {
    return tab === 'resumen' || tab === 'red';
}

function needsSeguridad(tab: NetworkOpsTab): boolean {
    return tab === 'equipos';
}

function extractErrorCode(err: unknown): string | undefined {
    if (err && typeof err === 'object' && 'response' in err) {
        return (err as { response?: { data?: { code?: string }; status?: number } }).response?.data?.code;
    }
    return undefined;
}

export function useNetworkOpsData(
    tab: NetworkOpsTab,
    opts?: {
        enabled?: boolean;
        onMfaBlock?: (code: 'MFA_REQUIRED' | 'MFA_SETUP_REQUIRED') => void;
    }
) {
    const enabled = opts?.enabled !== false;
    const onMfaBlock = opts?.onMfaBlock;

    const [resumen, setResumen] = useState<ResumenData | null>(null);
    const [wifi, setWifi] = useState<WifiData | null>(null);
    const [seguridad, setSeguridad] = useState<SeguridadData | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [actualizadoA, setActualizadoA] = useState<Date | null>(null);

    const tabRef = useRef(tab);
    tabRef.current = tab;
    const enabledRef = useRef(enabled);
    enabledRef.current = enabled;
    const onMfaBlockRef = useRef(onMfaBlock);
    onMfaBlockRef.current = onMfaBlock;
    const refreshingRef = useRef(false);
    const hasDataRef = useRef(false);

    const handleMaybeMfa = useCallback((err: unknown): boolean => {
        const code = extractErrorCode(err);
        if (code === 'MFA_REQUIRED' || code === 'MFA_SETUP_REQUIRED') {
            onMfaBlockRef.current?.(code);
            return true;
        }
        return false;
    }, []);

    const fetchAll = useCallback(async (fetchOpts?: { silent?: boolean; force?: boolean }) => {
        if (!enabledRef.current) return;
        const force = fetchOpts?.force === true;
        if (!force) {
            if (refreshingRef.current) return;
            if (typeof document !== 'undefined' && document.hidden) return;
        } else {
            let n = 0;
            while (refreshingRef.current && n < 80) {
                await new Promise((resolve) => setTimeout(resolve, 50));
                n += 1;
            }
        }

        refreshingRef.current = true;
        const silent = fetchOpts?.silent ?? false;
        if (!silent) setIsLoading(true);

        const currentTab = tabRef.current;
        const errors: string[] = [];
        let gotSomething = false;
        let mfaBlocked = false;

        try {
            const resumenRes = await api.get<ApiEnvelope<ResumenData>>('/api/network-ops/resumen');
            const resumenData = resumenRes.data?.data ?? (resumenRes.data as unknown as ResumenData);
            if (resumenData) {
                setResumen(resumenData);
                gotSomething = true;
            }
        } catch (err) {
            if (handleMaybeMfa(err)) mfaBlocked = true;
            else errors.push(extractErrorMessage(err));
        }

        if (!mfaBlocked && needsWifi(currentTab)) {
            try {
                const wifiRes = await api.get<ApiEnvelope<WifiData>>('/api/network-ops/wifi');
                const wifiData = wifiRes.data?.data ?? (wifiRes.data as unknown as WifiData);
                if (wifiData) {
                    setWifi(wifiData);
                    gotSomething = true;
                }
            } catch (err) {
                if (handleMaybeMfa(err)) mfaBlocked = true;
                else errors.push(`Wi-Fi: ${extractErrorMessage(err)}`);
            }
        }

        if (!mfaBlocked && needsSeguridad(currentTab)) {
            try {
                const segRes = await api.get<ApiEnvelope<SeguridadData>>('/api/network-ops/seguridad');
                const segData = segRes.data?.data ?? (segRes.data as unknown as SeguridadData);
                if (segData) {
                    setSeguridad(segData);
                    gotSomething = true;
                }
            } catch (err) {
                if (handleMaybeMfa(err)) mfaBlocked = true;
                else errors.push(`Seguridad: ${extractErrorMessage(err)}`);
            }
        }

        if (gotSomething) {
            hasDataRef.current = true;
            setActualizadoA(new Date());
        }

        if (mfaBlocked) {
            setError(null);
        } else if (errors.length === 0) {
            setError(null);
        } else {
            setError(errors.join(' · '));
        }

        setIsLoading(false);
        refreshingRef.current = false;
    }, [handleMaybeMfa]);

    const actualizar = useCallback(() => fetchAll({ silent: false, force: true }), [fetchAll]);

    // Carga al montar / cambiar pestaña (wifi y seguridad bajo demanda)
    useEffect(() => {
        if (!enabled) {
            setIsLoading(false);
            return;
        }
        fetchAll({ silent: hasDataRef.current });
    }, [tab, fetchAll, enabled]);

    // Polling 30s + al volver a la pestaña del navegador
    useEffect(() => {
        if (!enabled) return;
        const tick = () => {
            if (!document.hidden) fetchAll({ silent: true });
        };
        const id = window.setInterval(tick, POLL_MS);
        const onVis = () => {
            if (!document.hidden) fetchAll({ silent: true });
        };
        document.addEventListener('visibilitychange', onVis);
        return () => {
            window.clearInterval(id);
            document.removeEventListener('visibilitychange', onVis);
        };
    }, [fetchAll, enabled]);

    return {
        resumen,
        wifi,
        seguridad,
        isLoading,
        error,
        actualizadoA,
        actualizar,
    };
}
