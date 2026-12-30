import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../config/axiosConfig';
import type { PanelLecturaAccion } from './types';
import { extractErrorMessage } from './utils';

const CACHE_MS = 60_000;

interface CacheEntry {
    data: unknown;
    at: number;
}

const cacheByAccion = new Map<string, CacheEntry>();

function cacheVigente(accion: string, cacheMs: number): CacheEntry | undefined {
    const hit = cacheByAccion.get(accion);
    if (!hit) return undefined;
    if (Date.now() - hit.at >= cacheMs) return undefined;
    return hit;
}

/** Pide una lectura al panel y actualiza el cache. Siempre va a la red. */
export async function leerPanelForzado<T>(accion: PanelLecturaAccion): Promise<T> {
    const res = await api.post<{ ok?: boolean; data?: T }>('/api/network-ops/acciones/lectura', {
        accion,
    });
    const next = (res.data?.data ?? {}) as T;
    cacheByAccion.set(accion, { data: next, at: Date.now() });
    return next;
}

/** Devuelve la lectura guardada si sigue vigente; si no, la pide al panel. */
export async function leerPanelConCache<T>(accion: PanelLecturaAccion, cacheMs: number): Promise<T> {
    const hit = cacheVigente(accion, cacheMs);
    if (hit) return hit.data as T;
    return leerPanelForzado<T>(accion);
}

/** Descarta una lectura guardada para que la próxima vez se pida de nuevo. */
export function invalidarPanelLectura(accion: PanelLecturaAccion): void {
    cacheByAccion.delete(accion);
}

/**
 * Lectura del panel (POST /api/network-ops/acciones/lectura).
 * Cachea en memoria 60 s por acción para no repetir al cambiar de pestaña.
 * `cacheMs` opcional cambia el tiempo de cache y el intervalo de refresco
 * (por defecto 60 s; `equipos` usa 10 min).
 */
export function usePanelLectura<T>(
    accion: PanelLecturaAccion,
    opts: { auto: boolean; cacheMs?: number }
) {
    const auto = opts.auto;
    const cacheMs = opts.cacheMs ?? CACHE_MS;
    const inicial = cacheVigente(accion, cacheMs);
    const [data, setData] = useState<T | null>(inicial ? (inicial.data as T) : null);
    const [loading, setLoading] = useState(Boolean(auto && !inicial));
    const [error, setError] = useState<string | null>(null);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const pedir = useCallback(
        async (forzar: boolean) => {
            if (!forzar) {
                const hit = cacheVigente(accion, cacheMs);
                if (hit) {
                    if (mountedRef.current) {
                        setData(hit.data as T);
                        setError(null);
                        setLoading(false);
                    }
                    return;
                }
            }
            if (mountedRef.current) {
                setLoading(true);
                setError(null);
            }
            try {
                const next = await leerPanelForzado<T>(accion);
                if (mountedRef.current) {
                    setData(next);
                    setError(null);
                }
            } catch (err) {
                if (mountedRef.current) setError(extractErrorMessage(err));
            } finally {
                if (mountedRef.current) setLoading(false);
            }
        },
        [accion, cacheMs]
    );

    const recargar = useCallback(() => pedir(true), [pedir]);

    useEffect(() => {
        if (!auto) return;
        void pedir(false);
    }, [auto, pedir]);

    // Mismo ritmo que el cache: no pedir de nuevo si los datos siguen vigentes.
    useEffect(() => {
        if (!auto) return;
        const tick = () => {
            if (typeof document !== 'undefined' && document.hidden) return;
            void pedir(false);
        };
        const id = window.setInterval(tick, cacheMs);
        return () => window.clearInterval(id);
    }, [auto, pedir, cacheMs]);

    return { data, loading, error, recargar };
}
