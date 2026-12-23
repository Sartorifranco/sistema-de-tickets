import React, { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../../config/axiosConfig';
import { toast } from 'react-toastify';
import type { Alerta, AlertaEstado } from './types';
import {
    btnPrimary,
    btnSecondary,
    clCard,
    clInput,
    errorBox,
    KvDd,
    KvDt,
    KvList,
    muted,
} from './ui';
import { estadoPillClass, extractErrorMessage, formatFecha, gravedadPillClass } from './utils';

const ESTADOS = ['Nueva', 'En revisión', 'Resuelta', 'Falso positivo'] as const;
const NOTAS_MAX = 500;

function estadoInicial(estado: AlertaEstado): string {
    return (ESTADOS as readonly string[]).includes(estado) ? estado : 'Nueva';
}

interface Props {
    alerta: Alerta;
    open: boolean;
    onToggle: (open: boolean) => void;
    ticketBasePath: '/admin/tickets' | '/agent/tickets';
    onRefresh?: () => void;
    onEstadoCambiado?: (id: number) => void;
}

type BusyAction = 'detalle' | 'estado' | 'reavisar' | null;

function formatDetalleValue(value: unknown): string {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return String(value);
    }
}

const AlertaCard: React.FC<Props> = ({
    alerta: a,
    open,
    onToggle,
    ticketBasePath,
    onRefresh,
    onEstadoCambiado,
}) => {
    const pasos = a.pasos
        ? String(a.pasos)
              .split(' | ')
              .map((p) => p.trim())
              .filter(Boolean)
        : [];

    const [draftEstado, setDraftEstado] = useState<string>(() => estadoInicial(a.estado));
    const [notas, setNotas] = useState('');
    const [busy, setBusy] = useState<BusyAction>(null);
    const [actionMsg, setActionMsg] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [detalle, setDetalle] = useState<Record<string, unknown> | null>(null);
    const [detalleError, setDetalleError] = useState<string | null>(null);
    const [detalleLoading, setDetalleLoading] = useState(false);

    // Solo al cambiar de alerta (id): el refresco de 30 s no borra selector, notas ni detalle.
    const alertaId = a.id;
    useEffect(() => {
        setDraftEstado(estadoInicial(a.estado));
        setNotas('');
        setBusy(null);
        setActionMsg(null);
        setActionError(null);
        setDetalle(null);
        setDetalleError(null);
        setDetalleLoading(false);
        // a.estado se lee solo al montar/cambiar id; no depende del polling.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [alertaId]);

    const estadoSinCambio = draftEstado === a.estado;
    const anyBusy = busy != null || detalleLoading;

    const handleVerDetalle = async () => {
        if (anyBusy) return;
        setDetalleLoading(true);
        setDetalleError(null);
        setActionError(null);
        setActionMsg(null);
        try {
            const res = await api.post<{ ok?: boolean; detalle?: Record<string, unknown> }>(
                '/api/network-ops/acciones/alerta-detalle',
                { id: a.id }
            );
            const data = res.data;
            if (!data || data.ok === false) {
                setDetalleError('Respuesta inválida del servidor.');
                setDetalle(null);
                return;
            }
            setDetalle(data.detalle && typeof data.detalle === 'object' ? data.detalle : {});
        } catch (err) {
            setDetalle(null);
            setDetalleError(extractErrorMessage(err));
        } finally {
            setDetalleLoading(false);
        }
    };

    const handleCambiarEstado = async () => {
        if (anyBusy || estadoSinCambio) return;
        const msgConfirm =
            `¿Cambiar la alerta #${a.id} (${a.pc} – ${a.titulo}) de "${a.estado}" a "${draftEstado}"?` +
            (a.ticket_id != null ? `\nEl ticket #${a.ticket_id} se va a actualizar.` : '');
        const ok = window.confirm(msgConfirm);
        if (!ok) return;

        setBusy('estado');
        setActionError(null);
        setActionMsg(null);
        try {
            const body: { id: number; estado: string; notas?: string; ticket_id?: number } = {
                id: a.id,
                estado: draftEstado,
            };
            const notasTrim = notas.trim();
            if (notasTrim) body.notas = notasTrim;
            if (Number.isInteger(a.ticket_id) && (a.ticket_id as number) > 0) {
                body.ticket_id = a.ticket_id as number;
            }

            const res = await api.post<{
                ok?: boolean;
                msg?: string;
                asignacion?: { ticket_id: number; asignado: boolean; motivo?: string };
            }>('/api/network-ops/acciones/alerta-estado', body);
            if (!res.data || res.data.ok === false) {
                setActionError('Respuesta inválida del servidor.');
                return;
            }
            const asig = res.data.asignacion;
            const msg =
                (res.data.msg || 'Listo') +
                (asig && asig.asignado === true ? ` · Ticket #${asig.ticket_id} asignado a vos` : '');
            setActionMsg(msg);
            toast.success(`Alerta #${a.id}: ${msg}`);
            setNotas('');
            onEstadoCambiado?.(a.id);
            onRefresh?.();
        } catch (err) {
            setActionError(extractErrorMessage(err));
        } finally {
            setBusy(null);
        }
    };

    const handleReavisar = async () => {
        if (anyBusy) return;
        const ok = window.confirm(
            `¿Volver a avisar la alerta #${a.id} al grupo de seguridad?`
        );
        if (!ok) return;

        setBusy('reavisar');
        setActionError(null);
        setActionMsg(null);
        try {
            const res = await api.post<{ ok?: boolean; msg?: string }>(
                '/api/network-ops/acciones/alerta-reavisar',
                { id: a.id }
            );
            if (!res.data || res.data.ok === false) {
                setActionError('Respuesta inválida del servidor.');
                return;
            }
            setActionMsg(res.data.msg || 'Listo');
            toast.success(`Alerta #${a.id}: ${res.data.msg || 'Listo'}`);
            onRefresh?.();
        } catch (err) {
            setActionError(extractErrorMessage(err));
        } finally {
            setBusy(null);
        }
    };

    const detalleEntries =
        detalle && typeof detalle === 'object' ? Object.entries(detalle) : [];

    return (
        <details
            className={`${clCard} mb-3 overflow-hidden`}
            open={open}
            onToggle={(e) => onToggle((e.target as HTMLDetailsElement).open)}
        >
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
                <ChevronDown
                    className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
                    aria-hidden
                />
                <span className="font-mono text-xs font-semibold text-gray-500">#{a.id}</span>
                <span className={gravedadPillClass(a.gravedad)}>{a.gravedad}</span>
                <span className="font-mono text-sm font-semibold text-red-700">{a.pc}</span>
                <span className="min-w-0 flex-1 text-sm font-medium text-gray-900">
                    {a.titulo}
                    {a.ticket_id != null && (
                        <span className="ml-2 inline-block rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700">
                            Ticket #{a.ticket_id}
                        </span>
                    )}
                </span>
                <span className={estadoPillClass(a.estado)}>{a.estado}</span>
                <span className={muted}>
                    {formatFecha(a.fecha)}
                    {a.responsable ? ` · ${a.responsable}` : ''}
                </span>
            </summary>
            <div className="space-y-2 border-t border-gray-100 px-4 py-3 text-sm text-gray-700">
                <p>
                    <b>Qué pasó:</b> {a.que_paso}
                </p>
                {a.por_que ? (
                    <p>
                        <b>Por qué importa:</b> {a.por_que}
                    </p>
                ) : null}
                {pasos.length > 0 ? (
                    <>
                        <p>
                            <b>Qué hacer:</b>
                        </p>
                        <ol className="list-decimal space-y-1 pl-5">
                            {pasos.map((p, i) => (
                                <li key={i}>{p}</li>
                            ))}
                        </ol>
                    </>
                ) : null}
                <p className={muted}>
                    {a.ip}
                    {a.usuario_equipo ? ` · usuario ${a.usuario_equipo}` : ''}
                    {` · regla ${a.regla} (nivel ${a.nivel})`}
                    {a.repeticiones ? ` · se repitió ${a.repeticiones} veces` : ''}
                    {a.responsable ? ` · responsable ${a.responsable}` : ''}
                    {/^https?:\/\//i.test(a.enlace || '') ? (
                        <>
                            {' · '}
                            <a
                                href={a.enlace}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-medium text-red-700 hover:underline"
                            >
                                Wazuh (solo oficina o VPN)
                            </a>
                        </>
                    ) : null}
                </p>
                {a.notas ? (
                    <p>
                        <b>Notas:</b> {a.notas}
                    </p>
                ) : null}
                {a.actualizado_por && a.actualizado_por !== 'sistema' ? (
                    <p className={muted}>
                        Última actualización: {a.actualizado_por} · {formatFecha(a.actualizado)}
                    </p>
                ) : a.actualizado ? (
                    <p className={muted}>Última actualización: {formatFecha(a.actualizado)}</p>
                ) : null}
                {a.ticket_id != null ? (
                    <Link className={`${btnSecondary} mt-2 inline-flex`} to={`${ticketBasePath}/${a.ticket_id}`}>
                        Ver ticket #{a.ticket_id}
                    </Link>
                ) : null}

                <div className="mt-4 space-y-3 border-t border-gray-100 pt-3">
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            className={btnSecondary}
                            onClick={handleVerDetalle}
                            disabled={anyBusy}
                        >
                            {detalleLoading ? 'Cargando detalle…' : 'Ver detalle'}
                        </button>
                        <button
                            type="button"
                            className={btnSecondary}
                            onClick={handleReavisar}
                            disabled={anyBusy}
                        >
                            {busy === 'reavisar' ? 'Avisando…' : 'Volver a avisar'}
                        </button>
                    </div>

                    {detalleError ? <div className={`${errorBox} mb-0`}>{detalleError}</div> : null}
                    {detalleLoading && !detalle ? (
                        <p className={muted}>Cargando detalle…</p>
                    ) : null}
                    {detalleEntries.length > 0 ? (
                        <div className="rounded-xl border border-gray-100 bg-gray-50 px-3 py-3">
                            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                                Detalle
                            </p>
                            <KvList>
                                {detalleEntries.map(([key, value]) => {
                                    const text = formatDetalleValue(value);
                                    const multiline =
                                        typeof value === 'object' && value !== null
                                            ? true
                                            : text.includes('\n');
                                    return (
                                        <React.Fragment key={key}>
                                            <KvDt>{key}</KvDt>
                                            <KvDd className={multiline ? 'whitespace-pre-wrap font-mono text-xs' : ''}>
                                                {text}
                                            </KvDd>
                                        </React.Fragment>
                                    );
                                })}
                            </KvList>
                        </div>
                    ) : detalle && detalleEntries.length === 0 ? (
                        <p className={muted}>El panel no devolvió campos de detalle.</p>
                    ) : null}

                    <div className="space-y-2">
                        <label className="block text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Estado
                        </label>
                        <select
                            className={`${clInput} w-full sm:max-w-xs`}
                            value={draftEstado}
                            onChange={(e) => setDraftEstado(e.target.value)}
                            disabled={anyBusy}
                            aria-label="Estado de la alerta"
                        >
                            {ESTADOS.map((e) => (
                                <option key={e} value={e}>
                                    {e}
                                    {e === a.estado ? ' (actual)' : ''}
                                </option>
                            ))}
                        </select>

                        <label className="mt-2 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Notas (opcional)
                        </label>
                        <textarea
                            className={`${clInput} min-h-[4.5rem] w-full resize-y`}
                            value={notas}
                            onChange={(e) => setNotas(e.target.value.slice(0, NOTAS_MAX))}
                            disabled={anyBusy}
                            maxLength={NOTAS_MAX}
                            placeholder="Notas para el cambio de estado"
                            aria-label="Notas del cambio de estado"
                        />
                        <p className={muted}>
                            {notas.length}/{NOTAS_MAX}
                        </p>

                        <button
                            type="button"
                            className={btnPrimary}
                            onClick={handleCambiarEstado}
                            disabled={anyBusy || estadoSinCambio}
                        >
                            {busy === 'estado' ? 'Cambiando…' : 'Cambiar estado'}
                        </button>
                    </div>

                    {actionMsg ? (
                        <p className="text-sm font-medium text-emerald-700">{actionMsg}</p>
                    ) : null}
                    {actionError ? <div className={`${errorBox} mb-0`}>{actionError}</div> : null}
                </div>
            </div>
        </details>
    );
};

export default AlertaCard;
