import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import EquipoNavegacion from './EquipoNavegacion';
import HistorialConexiones from './HistorialConexiones';
import type { InventarioItem, RedBuscarData, RedHistorialItem } from './types';
import { btnSecondary, clCard, KvDd, KvDt, KvList, muted, pillBase, StatusDot } from './ui';
import { equipoTieneSitios, extractErrorMessage, formatFecha, TIPOS } from './utils';

interface Props {
    equipo: InventarioItem;
    inventario: InventarioItem[];
    open: boolean;
    onToggle: (open: boolean) => void;
    onRefresh?: () => void;
    onVerPuertos?: (equipo: InventarioItem) => void;
}

const TIPOS_SIN_HISTORIAL = new Set(['switch', 'ap', 'router']);

/** Caché de historial por MAC: no se vuelve a pedir al reabrir la tarjeta. */
const historialCache = new Map<string, RedHistorialItem[]>();

const RedEquipoCard: React.FC<Props> = ({
    equipo: e,
    inventario,
    open,
    onToggle,
    onRefresh,
    onVerPuertos,
}) => {
    const online = e.estado === 'en línea';
    const tipoLabel = TIPOS[e.tipo] || e.tipo;
    const pedirHistorial = !TIPOS_SIN_HISTORIAL.has(e.tipo);

    const [vigiladoLocal, setVigiladoLocal] = useState<boolean | null>(null);
    const [notaLocal, setNotaLocal] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [historial, setHistorial] = useState<RedHistorialItem[] | null>(() =>
        e.mac && historialCache.has(e.mac) ? historialCache.get(e.mac) || [] : null
    );
    const [historialError, setHistorialError] = useState<string | null>(null);
    const [historialLoading, setHistorialLoading] = useState(false);
    const [historialPedido, setHistorialPedido] = useState(false);

    useEffect(() => {
        setVigiladoLocal(null);
    }, [e.vigilado]);

    useEffect(() => {
        setNotaLocal(null);
    }, [e.nota]);

    const vigilado = vigiladoLocal !== null ? vigiladoLocal : e.vigilado;
    const nota = notaLocal !== null ? notaLocal : e.nota;

    useEffect(() => {
        if (!open || !pedirHistorial || historialPedido) return;
        const mac = e.mac;
        if (!mac) return;
        setHistorialPedido(true);
        if (historialCache.has(mac)) {
            setHistorial(historialCache.get(mac) || []);
            return;
        }
        setHistorialLoading(true);
        setHistorialError(null);
        void api
            .post<{ ok?: boolean; data?: RedBuscarData }>('/api/network-ops/acciones/red-buscar', {
                mac,
            })
            .then((res) => {
                const lista = res.data?.data?.resultados;
                const hist =
                    Array.isArray(lista) && lista[0] && Array.isArray(lista[0].historial)
                        ? lista[0].historial
                        : [];
                historialCache.set(mac, hist);
                setHistorial(hist);
            })
            .catch((err) => {
                setHistorialError(extractErrorMessage(err));
            })
            .finally(() => {
                setHistorialLoading(false);
            });
    }, [open, pedirHistorial, historialPedido, e.mac]);

    const conectados = useMemo(() => {
        if (e.tipo !== 'switch') return [];
        return inventario
            .filter((x) => x.switch === e.nombre && x.mac !== e.mac)
            .slice()
            .sort((a, b) => (Number(a.puerto) || 0) - (Number(b.puerto) || 0));
    }, [e, inventario]);

    const guardar = async (body: { id: number; vigilado?: boolean; nota?: string }) => {
        if (busy) return;
        setBusy(true);
        try {
            const res = await api.post<{ ok?: boolean; msg?: string }>(
                '/api/network-ops/acciones/red-equipo',
                body
            );
            if (!res.data || res.data.ok === false) {
                toast.error('Respuesta inválida del servidor.');
                return;
            }
            const msg = res.data.msg || 'Listo';
            toast.success(msg);
            if (body.vigilado !== undefined) setVigiladoLocal(body.vigilado);
            if (body.nota !== undefined) setNotaLocal(body.nota);
            onRefresh?.();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    const handleVigilado = (checked: boolean) => {
        void guardar({ id: e.id, vigilado: checked });
    };

    const handleNota = () => {
        const actual = nota || '';
        const next = window.prompt(`Nota para ${e.nombre} (qué es, dónde está):`, actual);
        if (next === null) return;
        void guardar({ id: e.id, nota: next });
    };

    return (
        <details
            className={`${clCard} mb-3 overflow-hidden`}
            open={open}
            onToggle={(ev) => {
                if (ev.target !== ev.currentTarget) return;
                onToggle((ev.currentTarget as HTMLDetailsElement).open);
            }}
        >
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
                <ChevronDown
                    className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
                    aria-hidden
                />
                <StatusDot tone={online ? 'ok' : 'off'} />
                <span className="min-w-0 flex-1 text-sm text-gray-900">
                    <b>{e.nombre}</b> <span className={muted}>{tipoLabel}</span>
                </span>
                <span className="font-mono text-sm font-semibold text-red-700">{e.ip}</span>
                {vigilado ? (
                    <span className={`${pillBase} bg-amber-100 text-amber-700`}>vigilado</span>
                ) : null}
            </summary>
            <div className="space-y-3 border-t border-gray-100 px-4 py-3">
                <details className="group" open>
                    <summary className="cursor-pointer list-none text-sm font-semibold text-gray-600 hover:text-gray-900 [&::-webkit-details-marker]:hidden">
                        Datos del equipo
                    </summary>
                    <div className="mt-2">
                        <KvList>
                            <KvDt>Estado</KvDt>
                            <KvDd>{online ? 'en línea' : 'sin conexión'}</KvDd>
                            <KvDt>MAC</KvDt>
                            <KvDd className="font-mono text-red-700">{e.mac}</KvDd>
                            <KvDt>IP</KvDt>
                            <KvDd className="font-mono text-red-700">{e.ip || '—'}</KvDd>
                            <KvDt>VLAN / red</KvDt>
                            <KvDd>
                                {e.vlan} · {e.red || ''}
                            </KvDd>
                            <KvDt>Conectado a</KvDt>
                            <KvDd>
                                {e.switch || '—'}
                                {e.puerto ? ` · puerto ${e.puerto}` : ''} ({e.conexion})
                            </KvDd>
                            <KvDt>Visto por primera vez</KvDt>
                            <KvDd>{formatFecha(e.primero_visto)}</KvDd>
                            <KvDt>Visto por última vez</KvDt>
                            <KvDd>{formatFecha(e.ultimo_visto)}</KvDd>
                            {nota ? (
                                <>
                                    <KvDt>Nota</KvDt>
                                    <KvDd>{nota}</KvDd>
                                </>
                            ) : null}
                        </KvList>
                        <div className="mt-3 flex flex-wrap items-center gap-3">
                            <label className="inline-flex items-center gap-2 text-sm font-medium text-gray-800">
                                <input
                                    type="checkbox"
                                    className="h-4 w-4 rounded border-gray-300"
                                    checked={!!vigilado}
                                    onChange={(ev) => handleVigilado(ev.target.checked)}
                                    disabled={busy}
                                />
                                Avisar si se cae
                            </label>
                            <button
                                type="button"
                                className={btnSecondary}
                                onClick={handleNota}
                                disabled={busy}
                            >
                                Nota
                            </button>
                            {e.tipo === 'switch' && online ? (
                                <button
                                    type="button"
                                    className={btnSecondary}
                                    onClick={() => onVerPuertos?.(e)}
                                >
                                    Ver puertos
                                </button>
                            ) : null}
                        </div>
                    </div>
                </details>

                {equipoTieneSitios(e.tipo) ? (
                    <EquipoNavegacion mac={e.mac} ip={e.ip} nombre={e.nombre} />
                ) : null}

                {pedirHistorial ? (
                    <div>
                        {historialLoading ? (
                            <p className={muted}>Cargando dónde estuvo conectado…</p>
                        ) : null}
                        {historialError ? <p className={muted}>{historialError}</p> : null}
                        {!historialLoading && !historialError && historial ? (
                            <HistorialConexiones historial={historial} />
                        ) : null}
                    </div>
                ) : null}

                {e.tipo === 'switch' ? (
                    <details className="group" open>
                        <summary className="cursor-pointer list-none text-sm font-semibold text-gray-600 hover:text-gray-900 [&::-webkit-details-marker]:hidden">
                            Qué hay conectado en cada puerto ({conectados.length})
                        </summary>
                        <div className="mt-2 space-y-2">
                            {conectados.length ? (
                                conectados.map((c) => (
                                    <div
                                        key={c.mac || `${c.nombre}-${c.puerto}`}
                                        className="flex items-center justify-between gap-3 rounded-xl border border-gray-100 bg-gray-50 px-3 py-2"
                                    >
                                        <div className="min-w-0">
                                            <b className="text-sm text-gray-900">
                                                {c.puerto ? `P${c.puerto}` : '—'} · {c.nombre}
                                            </b>
                                            <br />
                                            <span className={muted}>
                                                {TIPOS[c.tipo] || c.tipo}
                                                {c.ip ? ` · ${c.ip}` : ''}
                                                {c.estado !== 'en línea' ? ' · sin conexión' : ''}
                                            </span>
                                        </div>
                                        <StatusDot tone={c.estado === 'en línea' ? 'ok' : 'off'} />
                                    </div>
                                ))
                            ) : (
                                <p className={muted}>
                                    Ningún equipo del inventario apunta a este switch.
                                </p>
                            )}
                        </div>
                    </details>
                ) : null}
            </div>
        </details>
    );
};

export default RedEquipoCard;
