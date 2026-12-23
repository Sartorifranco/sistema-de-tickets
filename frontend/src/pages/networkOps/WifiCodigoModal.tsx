import React, { useEffect, useMemo, useState } from 'react';
import { Copy, X } from 'lucide-react';
import api from '../../config/axiosConfig';
import { clInput, clModalPanel } from '../../utils/cleanLightUi';
import type { WifiData } from './types';
import { btnPrimary, btnSecondary, errorBox, muted } from './ui';
import { extractErrorMessage } from './utils';

const BASE_SSIDS = ['Prueba_IT', 'Bacar sa'] as const;

interface WifiCodigoOk {
    ok: true;
    msg?: string;
    codigo: string;
    ssid: string;
    vence: string;
}

interface Props {
    open: boolean;
    wifi: WifiData | null;
    onClose: () => void;
}

function buildSsidOptions(wifi: WifiData | null): string[] {
    const set = new Set<string>(BASE_SSIDS);
    const redes = wifi?.redes || [];
    for (const r of redes) {
        const name = String(r.ssid || '');
        if (!name) continue;
        if (BASE_SSIDS.some((base) => name === base || name.startsWith(base))) {
            set.add(name);
        }
    }
    return Array.from(set);
}

function formatVenceLocal(iso: string): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
}

function useCountdown(venceIso: string | null): { label: string; expired: boolean } {
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        if (!venceIso) return undefined;
        const id = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(id);
    }, [venceIso]);

    return useMemo(() => {
        if (!venceIso) return { label: '', expired: false };
        const end = new Date(venceIso).getTime();
        if (Number.isNaN(end)) return { label: '', expired: false };
        const left = end - now;
        if (left <= 0) return { label: 'Vencido', expired: true };
        const totalSec = Math.floor(left / 1000);
        const m = Math.floor(totalSec / 60);
        const s = totalSec % 60;
        return {
            label: `${m}:${String(s).padStart(2, '0')}`,
            expired: false,
        };
    }, [venceIso, now]);
}

const WifiCodigoModal: React.FC<Props> = ({ open, wifi, onClose }) => {
    const options = useMemo(() => buildSsidOptions(wifi), [wifi]);
    const [ssid, setSsid] = useState<string>(BASE_SSIDS[0]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [result, setResult] = useState<WifiCodigoOk | null>(null);
    const [copied, setCopied] = useState(false);
    const countdown = useCountdown(result?.vence ?? null);

    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !loading) onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, loading, onClose]);

    useEffect(() => {
        if (!open) {
            setError(null);
            setResult(null);
            setCopied(false);
            setLoading(false);
            return;
        }
        setSsid((prev) => (options.includes(prev) ? prev : options[0] || BASE_SSIDS[0]));
    }, [open, options]);

    if (!open) return null;

    const handleClose = () => {
        if (loading) return;
        onClose();
    };

    const handleGenerate = async () => {
        if (loading || !ssid) return;
        setLoading(true);
        setError(null);
        setResult(null);
        setCopied(false);
        try {
            const res = await api.post<WifiCodigoOk>('/api/network-ops/acciones/wifi-codigo', {
                ssid,
            });
            const data = res.data;
            if (!data || !data.ok || !data.codigo) {
                setError('Respuesta inválida del servidor.');
                return;
            }
            setResult({
                ok: true,
                msg: data.msg,
                codigo: data.codigo,
                ssid: data.ssid || ssid,
                vence: data.vence,
            });
        } catch (err) {
            setError(extractErrorMessage(err));
        } finally {
            setLoading(false);
        }
    };

    const handleCopy = async () => {
        if (!result?.codigo) return;
        try {
            await navigator.clipboard.writeText(result.codigo);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
        } catch {
            setCopied(false);
        }
    };

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            onClick={handleClose}
            role="presentation"
        >
            <div
                className={`${clModalPanel} max-w-md p-5`}
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label="Generar código de Wi-Fi"
            >
                <div className="mb-4 flex items-start justify-between gap-3">
                    <h3 className="text-base font-bold text-gray-900">Generar código de Wi-Fi</h3>
                    <button
                        type="button"
                        onClick={handleClose}
                        disabled={loading}
                        className="text-gray-400 hover:text-gray-700 disabled:opacity-60"
                        aria-label="Cerrar"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>

                {!result ? (
                    <>
                        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Red
                        </label>
                        <select
                            className={clInput}
                            value={ssid}
                            onChange={(e) => setSsid(e.target.value)}
                            disabled={loading}
                            aria-label="Red Wi-Fi"
                        >
                            {options.map((opt) => (
                                <option key={opt} value={opt}>
                                    {opt}
                                </option>
                            ))}
                        </select>
                        <p className={`${muted} mt-3`}>
                            El código sirve una sola vez y vence a los 15 minutos.
                        </p>
                        {error ? <div className={`${errorBox} mt-3 mb-0`}>{error}</div> : null}
                        <div className="mt-5 flex justify-end gap-2">
                            <button
                                type="button"
                                className={btnSecondary}
                                onClick={handleClose}
                                disabled={loading}
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                className={btnPrimary}
                                onClick={handleGenerate}
                                disabled={loading || !ssid}
                            >
                                {loading ? 'Generando…' : 'Generar'}
                            </button>
                        </div>
                    </>
                ) : (
                    <>
                        <p className={muted}>
                            Red: <b className="text-gray-900">{result.ssid}</b>
                        </p>
                        <div className="mt-4 flex flex-col items-center gap-3 rounded-xl border border-gray-100 bg-gray-50 px-4 py-6">
                            <p
                                className={`text-3xl font-bold tracking-widest tabular-nums ${
                                    countdown.expired ? 'text-gray-400 line-through' : 'text-gray-900'
                                }`}
                            >
                                {result.codigo}
                            </p>
                            <button
                                type="button"
                                className={btnSecondary}
                                onClick={handleCopy}
                                disabled={countdown.expired}
                            >
                                <Copy className="h-4 w-4" aria-hidden />
                                {copied ? 'Copiado' : 'Copiar'}
                            </button>
                        </div>
                        <p className={`${muted} mt-3`}>
                            {countdown.expired ? (
                                <span className="font-semibold text-red-600">Vencido</span>
                            ) : (
                                <>
                                    Vence a las {formatVenceLocal(result.vence)}
                                    {countdown.label ? (
                                        <>
                                            {' '}
                                            · <span className="tabular-nums">{countdown.label}</span>
                                        </>
                                    ) : null}
                                </>
                            )}
                        </p>
                        <div className="mt-5 flex justify-end">
                            <button type="button" className={btnSecondary} onClick={handleClose}>
                                Cerrar
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};

export default WifiCodigoModal;
