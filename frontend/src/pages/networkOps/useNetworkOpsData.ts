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
    return tab === 'inicio' || tab === 'red';
}

function needsSeguridad(tab: NetworkOpsTab): boolean {
    return tab === 'seguridad';
}

export function useNetworkOpsData(tab: NetworkOpsTab) {
    const [resumen, setResumen] = useState<ResumenData | null>(null);
    const [wifi, setWifi] = useState<WifiData | null>(null);
    const [seguridad, setSeguridad] = useState<SeguridadData | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [actualizadoA, setActualizadoA] = useState<Date | null>(null);

    const tabRef = useRef(tab);
    tabRef.current = tab;
    const refreshingRef = useRef(false);
    const hasDataRef = useRef(false);

    const fetchAll = useCallback(async (opts?: { silent?: boolean }) => {
        if (refreshingRef.current) return;
        if (typeof document !== 'undefined' && document.hidden) return;

        refreshingRef.current = true;
        const silent = opts?.silent ?? false;
        if (!silent) setIsLoading(true);

        const currentTab = tabRef.current;
        const errors: string[] = [];
        let gotSomething = false;

        try {
            const resumenRes = await api.get<ApiEnvelope<ResumenData>>('/api/network-ops/resumen');
            const resumenData = resumenRes.data?.data ?? (resumenRes.data as unknown as ResumenData);
            if (resumenData) {
                setResumen(resumenData);
                gotSomething = true;
            }
        } catch (err) {
            errors.push(extractErrorMessage(err));
        }

        if (needsWifi(currentTab)) {
            try {
                const wifiRes = await api.get<ApiEnvelope<WifiData>>('/api/network-ops/wifi');
                const wifiData = wifiRes.data?.data ?? (wifiRes.data as unknown as WifiData);
                if (wifiData) {
                    setWifi(wifiData);
                    gotSomething = true;
                }
            } catch (err) {
                errors.push(`Wi-Fi: ${extractErrorMessage(err)}`);
            }
        }

        if (needsSeguridad(currentTab)) {
            try {
                const segRes = await api.get<ApiEnvelope<SeguridadData>>('/api/network-ops/seguridad');
                const segData = segRes.data?.data ?? (segRes.data as unknown as SeguridadData);
                if (segData) {
                    setSeguridad(segData);
                    gotSomething = true;
                }
            } catch (err) {
                errors.push(`Seguridad: ${extractErrorMessage(err)}`);
            }
        }

        if (gotSomething) {
            hasDataRef.current = true;
            setActualizadoA(new Date());
        }

        if (errors.length === 0) {
            setError(null);
        } else {
            setError(errors.join(' · '));
        }

        setIsLoading(false);
        refreshingRef.current = false;
    }, []);

    const actualizar = useCallback(() => fetchAll({ silent: false }), [fetchAll]);

    // Carga al montar / cambiar pestaña (wifi y seguridad bajo demanda)
    useEffect(() => {
        fetchAll({ silent: hasDataRef.current });
    }, [tab, fetchAll]);

    // Polling 30s + al volver a la pestaña del navegador
    useEffect(() => {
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
    }, [fetchAll]);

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
