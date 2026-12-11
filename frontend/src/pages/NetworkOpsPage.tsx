/**
 * Operaciones de red IT (Victor Bravo / n8n etapa 1).
 * Solo lectura. El backend proxyea; requiere permiso monitoring.network_ops + red interna/VPN.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Network, Radio, RefreshCw, Shield, Wifi } from 'lucide-react';
import api from '../config/axiosConfig';

type Recurso = 'resumen' | 'red' | 'wifi' | 'seguridad';

const RECURSOS: { id: Recurso; label: string; icon: React.ReactNode }[] = [
    { id: 'resumen', label: 'Resumen', icon: <Activity className="w-4 h-4" /> },
    { id: 'red', label: 'Red', icon: <Network className="w-4 h-4" /> },
    { id: 'wifi', label: 'WiFi', icon: <Wifi className="w-4 h-4" /> },
    { id: 'seguridad', label: 'Seguridad', icon: <Shield className="w-4 h-4" /> },
];

const POLL_INTERVAL_MS = 45_000;

interface AccessInfo {
    allowed: boolean;
    internalNetwork: boolean;
    clientIp?: string | null;
    message?: string;
    tokenConfigured?: boolean;
    code?: string;
}

function extractErrorMessage(err: unknown): string {
    if (err && typeof err === 'object' && 'response' in err) {
        const response = (err as { response?: { data?: { message?: string; code?: string }; status?: number } })
            .response;
        if (response?.data?.message) return response.data.message;
        if (response?.status) return `Error del servidor (HTTP ${response.status}).`;
    }
    if (err instanceof Error) return err.message;
    return 'Error desconocido al obtener datos.';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatCell(value: unknown): string {
    if (value == null) return '—';
    if (typeof value === 'boolean') return value ? 'Sí' : 'No';
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string') return value;
    try {
        return JSON.stringify(value);
    } catch {
        return String(value);
    }
}

function pickArray(raw: unknown): Record<string, unknown>[] | null {
    if (Array.isArray(raw)) {
        return raw.every((item) => isPlainObject(item)) ? (raw as Record<string, unknown>[]) : null;
    }
    if (!isPlainObject(raw)) return null;
    const candidates = ['items', 'data', 'results', 'rows', 'list', 'equipos', 'aps', 'hosts', 'alertas'];
    for (const key of candidates) {
        const value = raw[key];
        if (Array.isArray(value) && value.every((item) => isPlainObject(item))) {
            return value as Record<string, unknown>[];
        }
    }
    return null;
}

const MetricCards: React.FC<{ data: Record<string, unknown> }> = ({ data }) => {
    const entries = Object.entries(data).filter(([, v]) => v == null || ['string', 'number', 'boolean'].includes(typeof v));
    if (entries.length === 0) return null;
    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            {entries.slice(0, 12).map(([key, value]) => (
                <div key={key} className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
                    <p className="text-xs uppercase tracking-wide text-slate-500 font-semibold mb-1">{key}</p>
                    <p className="text-xl font-bold text-slate-800 break-words">{formatCell(value)}</p>
                </div>
            ))}
        </div>
    );
};

const DataTable: React.FC<{ rows: Record<string, unknown>[] }> = ({ rows }) => {
    const columns = useMemo(() => {
        const keys = new Set<string>();
        rows.slice(0, 50).forEach((row) => Object.keys(row).forEach((k) => keys.add(k)));
        return Array.from(keys);
    }, [rows]);

    if (rows.length === 0) {
        return (
            <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-slate-500">
                Sin registros para este recurso.
            </div>
        );
    }

    return (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                            {columns.map((col) => (
                                <th key={col} className="px-3 py-2.5 text-left font-semibold text-slate-600 whitespace-nowrap">
                                    {col}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row, idx) => (
                            <tr key={idx} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/80">
                                {columns.map((col) => (
                                    <td key={col} className="px-3 py-2 text-slate-700 whitespace-nowrap max-w-xs truncate">
                                        {formatCell(row[col])}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

const JsonFallback: React.FC<{ data: unknown }> = ({ data }) => (
    <pre className="bg-slate-900 text-slate-100 text-xs rounded-xl p-4 overflow-auto max-h-[32rem]">
        {JSON.stringify(data, null, 2)}
    </pre>
);

const ResourceView: React.FC<{ data: unknown }> = ({ data }) => {
    const rows = pickArray(data);
    if (rows) {
        const parentMetrics = isPlainObject(data)
            ? Object.fromEntries(
                  Object.entries(data).filter(([, v]) => !Array.isArray(v) && (v == null || ['string', 'number', 'boolean'].includes(typeof v)))
              )
            : null;
        return (
            <>
                {parentMetrics && Object.keys(parentMetrics).length > 0 && <MetricCards data={parentMetrics} />}
                <DataTable rows={rows} />
            </>
        );
    }
    if (isPlainObject(data)) {
        const nestedArrays = Object.entries(data).filter(([, v]) => Array.isArray(v));
        const scalars = Object.fromEntries(
            Object.entries(data).filter(([, v]) => v == null || ['string', 'number', 'boolean'].includes(typeof v))
        );
        return (
            <>
                {Object.keys(scalars).length > 0 && <MetricCards data={scalars} />}
                {nestedArrays.length > 0 ? (
                    nestedArrays.map(([key, value]) => {
                        const nestedRows = pickArray(value) || (Array.isArray(value) && value.every(isPlainObject) ? (value as Record<string, unknown>[]) : null);
                        return (
                            <div key={key} className="mb-6">
                                <h3 className="text-sm font-semibold text-slate-700 mb-2 uppercase tracking-wide">{key}</h3>
                                {nestedRows ? <DataTable rows={nestedRows} /> : <JsonFallback data={value} />}
                            </div>
                        );
                    })
                ) : (
                    <JsonFallback data={data} />
                )}
            </>
        );
    }
    if (Array.isArray(data)) {
        return <JsonFallback data={data} />;
    }
    return <JsonFallback data={data} />;
};

const NetworkOpsPage: React.FC = () => {
    const [recurso, setRecurso] = useState<Recurso>('resumen');
    const [access, setAccess] = useState<AccessInfo | null>(null);
    const [data, setData] = useState<unknown>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notFound, setNotFound] = useState(false);

    const loadAccess = useCallback(async () => {
        const response = await api.get('/api/network-ops/access');
        const info = response.data as AccessInfo;
        setAccess(info);
        return info;
    }, []);

    const loadResource = useCallback(async (selected: Recurso) => {
        const response = await api.get(`/api/network-ops/${selected}`);
        setData(response.data?.data ?? response.data);
        setError(null);
    }, []);

    const refresh = useCallback(async () => {
        setIsLoading(true);
        setError(null);
        try {
            const info = await loadAccess();
            if (!info.allowed) {
                setData(null);
                return;
            }
            await loadResource(recurso);
        } catch (err) {
            const status = (err as { response?: { status?: number } })?.response?.status;
            if (status === 404) {
                // Fuera de la red interna/VPN el módulo no existe.
                setNotFound(true);
            } else {
                setError(extractErrorMessage(err));
            }
            setData(null);
        } finally {
            setIsLoading(false);
        }
    }, [loadAccess, loadResource, recurso]);

    useEffect(() => {
        if (notFound) return undefined;
        refresh();
        const interval = setInterval(refresh, POLL_INTERVAL_MS);
        return () => clearInterval(interval);
    }, [refresh, notFound]);

    if (notFound) {
        return (
            <div className="container mx-auto p-8 text-center text-slate-600">
                <h1 className="text-2xl font-bold text-slate-900">Página no encontrada</h1>
                <p className="mt-2">La página que buscás no existe.</p>
            </div>
        );
    }

    const blockedExternal = access && !access.allowed;

    return (
        <div className="container mx-auto p-4 sm:p-6 lg:p-8 bg-slate-50 min-h-full">
            <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
                <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-slate-900 text-amber-300">
                        <Radio className="w-7 h-7" />
                    </div>
                    <div>
                        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">Operaciones de red</h1>
                        <p className="text-sm text-slate-500">
                            Panel IT · solo lectura · Victor Bravo / n8n
                            {access?.clientIp ? ` · tu IP: ${access.clientIp}` : ''}
                        </p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={refresh}
                    disabled={isLoading}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white font-semibold rounded-lg shadow-sm transition-colors"
                >
                    <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
                    Actualizar
                </button>
            </header>

            {blockedExternal && (
                <div className="mb-6 p-5 bg-amber-50 border border-amber-200 rounded-xl text-amber-950">
                    <p className="font-semibold">Acceso restringido a red interna / VPN</p>
                    <p className="text-sm mt-1">{access?.message}</p>
                    {access?.clientIp && (
                        <p className="text-xs mt-2 text-amber-800">IP detectada: {access.clientIp}</p>
                    )}
                </div>
            )}

            {access?.allowed && access.tokenConfigured === false && (
                <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-red-800 text-sm">
                    Falta configurar <code className="bg-red-100 px-1 rounded">N8N_NETWORK_OPS_API_TOKEN</code> en el
                    backend.
                </div>
            )}

            {error && !blockedExternal && (
                <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-red-800">
                    <p className="font-semibold">No se pudieron cargar los datos</p>
                    <p className="text-sm mt-1">{error}</p>
                </div>
            )}

            <div className="flex flex-wrap gap-2 mb-6">
                {RECURSOS.map((item) => {
                    const active = recurso === item.id;
                    return (
                        <button
                            key={item.id}
                            type="button"
                            disabled={Boolean(blockedExternal)}
                            onClick={() => setRecurso(item.id)}
                            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold border transition-colors ${
                                active
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                            } disabled:opacity-50`}
                        >
                            {item.icon}
                            {item.label}
                        </button>
                    );
                })}
            </div>

            {isLoading && !data && !blockedExternal ? (
                <div className="flex items-center justify-center py-16 text-slate-500">Cargando datos…</div>
            ) : blockedExternal ? null : data != null ? (
                <ResourceView data={data} />
            ) : !error ? (
                <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-slate-500">
                    Sin datos para mostrar.
                </div>
            ) : null}
        </div>
    );
};

export default NetworkOpsPage;
