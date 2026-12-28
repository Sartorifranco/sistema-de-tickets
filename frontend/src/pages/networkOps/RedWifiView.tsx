import React, { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import { clInput } from '../../utils/cleanLightUi';
import RedWifiSerie from './RedWifiSerie';
import WifiCodigoModal from './WifiCodigoModal';
import type {
    WifiConsumo,
    WifiConsumoTop,
    WifiData,
    WifiLimite,
    WifiOtro,
    WifiRed,
} from './types';
import {
    btnPrimary,
    btnSecondary,
    clCard,
    CollapsibleSection,
    emptyBox,
    KpiCard,
    KvDd,
    KvDt,
    KvList,
    muted,
    pillBase,
    sectionTitle,
    StatusDot,
    SubCab,
} from './ui';
import { extractErrorMessage, formatFecha, formatMbps, limTxt, macConSeparadores } from './utils';

interface Props {
    wifi: WifiData | null;
    wifiLoading: boolean;
    openIds: Record<string, boolean>;
    onToggleOpen: (id: string, open: boolean) => void;
    onBack: () => void;
    onRefresh?: () => void;
}

type OrdMode = 'ahora' | 'total';
type LimTipo = 'cliente' | 'red';

interface WifiOpBody {
    op: string;
    ssid?: string;
    mac?: string;
    id?: number;
    nombre?: string;
    bajada?: number;
    subida?: number;
    tipo?: LimTipo;
    on?: boolean;
}

function eqOrdenados(top: WifiConsumoTop[], ord: OrdMode): WifiConsumoTop[] {
    return top.slice().sort((a, b) =>
        ord === 'total' ? b.gb - a.gb : b.mbps - a.mbps || b.gb - a.gb
    );
}

function limLbl(v: number): string {
    return v ? `${v} Mbps` : 'Sin límite';
}

const RedWifiView: React.FC<Props> = ({
    wifi,
    wifiLoading,
    openIds,
    onToggleOpen,
    onBack,
    onRefresh,
}) => {
    const [eqOrd, setEqOrd] = useState<Record<string, OrdMode>>({});
    const [eqTodos, setEqTodos] = useState<Record<string, boolean>>({});
    const [codigoModalOpen, setCodigoModalOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [nuevoSsid, setNuevoSsid] = useState('');
    const [nuevoMac, setNuevoMac] = useState('');
    const [nuevoNombre, setNuevoNombre] = useState('');

    const consumo = wifi?.consumo || [];
    const redes = wifi?.redes || [];
    const bloqueados = wifi?.bloqueados || [];
    const pendientes = wifi?.pendientes || [];
    const otros = wifi?.otros || [];

    const ssidNuevo = nuevoSsid || redes[0]?.ssid || '';

    const wifiOp = async (body: WifiOpBody, conf?: string) => {
        if (busy) return;
        if (conf && !window.confirm(conf)) return;
        setBusy(true);
        try {
            const res = await api.post<{ ok?: boolean; msg?: string }>(
                '/api/network-ops/acciones/wifi',
                body
            );
            toast.success(res.data?.msg || 'Listo');
            onRefresh?.();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    const handleAutorizar = (r: WifiRed, c: { mac: string; nombre: string }) => {
        const n = window.prompt(
            `Nombre para identificarlo en ${r.ssid} (ej. CAM Depósito):`,
            c.nombre === c.mac ? '' : c.nombre
        );
        if (n === null) return;
        void wifiOp({
            op: 'autorizar',
            ssid: r.ssid,
            mac: c.mac,
            nombre: n.trim() || c.nombre,
        });
    };

    const handleDesconectarSinAut = (r: WifiRed, c: { mac: string; nombre: string }) => {
        void wifiOp(
            { op: 'desconectar', ssid: r.ssid, mac: c.mac, nombre: c.nombre },
            `¿Desconectar ${c.nombre} de ${r.ssid}?${
                r.filtro
                    ? ''
                    : '\n\nOjo: la red no tiene el filtro activo, así que puede volver a conectarse.'
            }`
        );
    };

    const handleQuitar = (
        r: WifiRed,
        a: { mac: string; nombre: string; conectado: boolean }
    ) => {
        void wifiOp(
            { op: 'quitar', ssid: r.ssid, mac: a.mac, nombre: a.nombre },
            `¿Quitar la autorización de ${a.nombre} en ${r.ssid}?${
                r.filtro && a.conectado ? '\n\nSe va a desconectar y no podrá volver a entrar.' : ''
            }`
        );
    };

    const handleFiltro = (r: WifiRed, on: boolean) => {
        const n = r.sin_autorizar.length;
        void wifiOp(
            { op: 'filtro', ssid: r.ssid, on },
            on
                ? `¿Activar "solo autorizados" en ${r.ssid}?\n\nSolo podrán conectarse los ${r.autorizados.length} equipos de la lista.${
                      n ? ` Los ${n} conectados sin autorización se van a desconectar.` : ''
                  }`
                : `¿Desactivar el filtro en ${r.ssid}?\n\nPodrá conectarse cualquiera que tenga la clave.`
        );
    };

    const handleNuevo = () => {
        const m = nuevoMac.trim();
        const n = nuevoNombre.trim();
        if (!m) {
            toast.error('Falta la MAC');
            return;
        }
        if (!n) {
            toast.error('Poné un nombre para identificarlo');
            return;
        }
        const mac = macConSeparadores(m);
        void wifiOp({ op: 'autorizar', ssid: ssidNuevo, mac, nombre: n });
    };

    const handleMacNuevo = (valor: string) => {
        setNuevoMac(valor);
        const m = valor.trim().toUpperCase();
        const o = otros.find((x) => String(x.mac || '').toUpperCase() === m);
        if (o && !nuevoNombre) {
            setNuevoNombre(o.nombre === o.mac ? '' : o.nombre);
        }
    };

    if (wifiLoading && !wifi) {
        return (
            <div>
                <SubCab title="Wi-Fi" onBack={onBack} />
                <div className={emptyBox}>Consultando Omada…</div>
            </div>
        );
    }

    if (!wifi) {
        return (
            <div>
                <SubCab title="Wi-Fi" onBack={onBack} />
                <div className={emptyBox}>Sin datos de Wi-Fi.</div>
            </div>
        );
    }

    return (
        <div>
            <SubCab title="Wi-Fi" onBack={onBack} />

            {busy ? <p className={`${muted} mb-3`}>Aplicando en Omada…</p> : null}

            <div className="mb-4">
                <button
                    type="button"
                    className={btnPrimary}
                    onClick={() => setCodigoModalOpen(true)}
                    disabled={busy}
                >
                    Generar código de Wi-Fi
                </button>
            </div>

            <WifiCodigoModal
                open={codigoModalOpen}
                wifi={wifi}
                onClose={() => setCodigoModalOpen(false)}
            />

            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
                {consumo.slice(0, 4).map((c) => (
                    <KpiCard
                        key={c.ssid}
                        label={`${c.ssid} · ${c.clientes} equipos`}
                        value={formatMbps(c.mbps)}
                    />
                ))}
                <KpiCard
                    label="Bloqueados · ver"
                    value={bloqueados.length}
                    valueClassName="text-red-600"
                    onClick={() => {
                        onToggleOpen('sec:wifi-bloqueados', true);
                        requestAnimationFrame(() => {
                            document.getElementById('secbloq')?.scrollIntoView({
                                behavior: 'smooth',
                                block: 'start',
                            });
                        });
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            onToggleOpen('sec:wifi-bloqueados', true);
                        }
                    }}
                    role="button"
                    tabIndex={0}
                />
            </div>

            {pendientes.length ? (
                <div className={`${clCard} mb-4 border-amber-200 p-4`}>
                    <b className="text-amber-700">
                        Pendientes de aprobación ({pendientes.length})
                    </b>
                    <p className={`${muted} mt-1`}>
                        Se registraron en la red del personal pero sus datos no coinciden con la
                        lista de sueldos.
                    </p>
                    {pendientes.map((p) => (
                        <div
                            key={p.id || `${p.mac}-${p.fecha}`}
                            className="mt-2 flex flex-wrap items-start justify-between gap-2 border-t border-gray-100 pt-2"
                        >
                            <div>
                                <b className="text-sm text-gray-900">{p.nombre}</b>
                                {p.equipo ? (
                                    <span className="text-xs text-gray-500"> · {p.equipo}</span>
                                ) : null}
                                <br />
                                <span className={muted}>
                                    {p.detalle || ''}
                                    {p.detalle ? <br /> : null}
                                    {p.mac} · {p.ssid} · {formatFecha(p.fecha)}
                                </span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    className={btnPrimary}
                                    disabled={busy}
                                    onClick={() =>
                                        void wifiOp(
                                            {
                                                op: 'aprobar',
                                                id: p.id,
                                                mac: p.mac,
                                                ssid: p.ssid,
                                                nombre: p.nombre,
                                            },
                                            `¿Aprobar a ${p.nombre}? Va a tener internet en ${p.ssid}.`
                                        )
                                    }
                                >
                                    Aprobar
                                </button>
                                <button
                                    type="button"
                                    className={btnSecondary}
                                    disabled={busy}
                                    onClick={() =>
                                        void wifiOp(
                                            {
                                                op: 'rechazar',
                                                id: p.id,
                                                mac: p.mac,
                                                ssid: p.ssid,
                                                nombre: p.nombre,
                                            },
                                            `¿Rechazar el registro de ${p.nombre}? No va a tener internet.`
                                        )
                                    }
                                >
                                    Rechazar
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            ) : null}

            <h3 className={sectionTitle}>Redes</h3>
            {consumo.map((c) => (
                <SsidSection
                    key={c.ssid}
                    c={c}
                    open={!!openIds[`ssid:${c.ssid}`]}
                    onToggle={(o) => onToggleOpen(`ssid:${c.ssid}`, o)}
                    ord={eqOrd[c.ssid] || 'ahora'}
                    onOrd={(o) => setEqOrd((prev) => ({ ...prev, [c.ssid]: o }))}
                    verTodos={!!eqTodos[c.ssid]}
                    onVerTodos={() => setEqTodos((prev) => ({ ...prev, [c.ssid]: true }))}
                    busy={busy}
                    onWifiOp={wifiOp}
                />
            ))}

            <h3 className={sectionTitle}>Equipos autorizados</h3>
            {redes.map((r) => {
                const con = r.autorizados.filter((a) => a.conectado).length;
                const autOpen = openIds[`wifi-aut:${r.ssid}`] ?? false;
                return (
                    <div key={r.ssid} className={`${clCard} mb-3 overflow-hidden p-4`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <b className="text-sm text-gray-900">{r.ssid}</b>{' '}
                                <span className={muted}>· {r.uso}</span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                {r.filtro ? (
                                    <span className={`${pillBase} bg-emerald-100 text-emerald-700`}>
                                        Solo autorizados
                                    </span>
                                ) : (
                                    <span className={`${pillBase} bg-amber-100 text-amber-700`}>
                                        Entra cualquiera con la clave
                                    </span>
                                )}
                                <button
                                    type="button"
                                    className={btnSecondary}
                                    disabled={busy}
                                    onClick={() => handleFiltro(r, !r.filtro)}
                                >
                                    {r.filtro ? 'Desactivar filtro' : 'Activar: solo autorizados'}
                                </button>
                            </div>
                        </div>

                        {r.sin_autorizar.length ? (
                            <>
                                <p className="mt-2.5 mb-1 text-sm text-amber-700">
                                    Conectados sin autorización ({r.sin_autorizar.length})
                                </p>
                                {r.sin_autorizar.map((c) => (
                                    <div
                                        key={c.mac}
                                        className="flex flex-wrap items-start justify-between gap-2 border-t border-gray-100 py-2"
                                    >
                                        <div>
                                            <b className="text-sm text-gray-900">{c.nombre}</b>
                                            <br />
                                            <span className={muted}>
                                                {c.mac}
                                                {c.ip ? ` · ${c.ip}` : ''}
                                                {c.privada ? ' · celular (MAC privada)' : ''}
                                                {c.host ? ` · se presenta como ${c.host}` : ''}
                                                {c.sin_nombre ? ' · no envía nombre' : ''}
                                            </span>
                                        </div>
                                        <div className="flex flex-wrap gap-2">
                                            <button
                                                type="button"
                                                className={btnPrimary}
                                                disabled={busy}
                                                onClick={() => handleAutorizar(r, c)}
                                            >
                                                Autorizar
                                            </button>
                                            <button
                                                type="button"
                                                className={btnSecondary}
                                                disabled={busy}
                                                onClick={() => handleDesconectarSinAut(r, c)}
                                            >
                                                Desconectar
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </>
                        ) : (
                            <p className={`${muted} mt-2.5 mb-1`}>
                                No hay equipos sin autorizar conectados.
                            </p>
                        )}

                        <details
                            className="mt-2"
                            open={autOpen}
                            onToggle={(e) => {
                                if (e.target !== e.currentTarget) return;
                                onToggleOpen(
                                    `wifi-aut:${r.ssid}`,
                                    (e.currentTarget as HTMLDetailsElement).open
                                );
                            }}
                        >
                            <summary className="flex cursor-pointer list-none items-center gap-1 text-sm font-semibold text-gray-600 hover:text-gray-900 [&::-webkit-details-marker]:hidden">
                                <ChevronDown
                                    className={`h-3.5 w-3.5 transition-transform ${autOpen ? 'rotate-180' : ''}`}
                                    aria-hidden
                                />
                                Autorizados: {r.autorizados.length} ({con} conectados ahora)
                            </summary>
                            {r.autorizados.map((a) => (
                                <div
                                    key={a.mac}
                                    className="flex flex-wrap items-start justify-between gap-2 border-t border-gray-100 py-2"
                                >
                                    <div className="flex items-start gap-2">
                                        <StatusDot
                                            tone={a.conectado ? 'ok' : 'gris'}
                                            className="mt-1.5"
                                        />
                                        <div>
                                            <b className="text-sm text-gray-900">{a.nombre}</b>
                                            <br />
                                            <span className={muted}>
                                                {a.mac}
                                                {a.ip && a.conectado ? ` · ${a.ip}` : ''}
                                                {a.en_otra ? ` · ahora en ${a.en_otra}` : ''}
                                            </span>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        className={btnSecondary}
                                        disabled={busy}
                                        onClick={() => handleQuitar(r, a)}
                                    >
                                        Quitar
                                    </button>
                                </div>
                            ))}
                        </details>
                    </div>
                );
            })}

            {redes.length ? (
                <div className={`${clCard} mb-3 overflow-hidden p-4`}>
                    <b className="text-sm text-gray-900">Autorizar un equipo</b>
                    <p className={`${muted} mt-1`}>
                        Cámara nueva: cargala acá antes de conectarla (la MAC está en la etiqueta
                        del equipo). También podés elegir un equipo que hoy está en otra red Wi-Fi.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                        <select
                            className={`${clInput} w-full sm:w-auto sm:min-w-[10rem]`}
                            value={ssidNuevo}
                            onChange={(e) => setNuevoSsid(e.target.value)}
                            disabled={busy}
                            aria-label="Red Wi-Fi"
                        >
                            {redes.map((r) => (
                                <option key={r.ssid} value={r.ssid}>
                                    {r.ssid}
                                </option>
                            ))}
                        </select>
                        <input
                            className={`${clInput} w-full sm:w-auto sm:min-w-[12rem]`}
                            list="wfotros"
                            placeholder="MAC: AA-BB-CC-DD-EE-FF"
                            value={nuevoMac}
                            onChange={(e) => handleMacNuevo(e.target.value)}
                            disabled={busy}
                            aria-label="MAC"
                        />
                        <input
                            className={`${clInput} w-full sm:w-auto sm:min-w-[12rem]`}
                            maxLength={32}
                            placeholder="Nombre (ej. CAM Depósito)"
                            value={nuevoNombre}
                            onChange={(e) => setNuevoNombre(e.target.value)}
                            disabled={busy}
                            aria-label="Nombre"
                        />
                        <button
                            type="button"
                            className={btnPrimary}
                            disabled={busy}
                            onClick={handleNuevo}
                        >
                            Autorizar
                        </button>
                    </div>
                    <datalist id="wfotros">
                        {otros.map((o: WifiOtro) => (
                            <option key={`${o.mac}-${o.ssid}`} value={o.mac}>
                                {`${o.nombre} · ${o.ssid}`}
                            </option>
                        ))}
                    </datalist>
                </div>
            ) : null}

            <CollapsibleSection
                id="secbloq"
                open={openIds['sec:wifi-bloqueados'] ?? false}
                onToggle={(o) => onToggleOpen('sec:wifi-bloqueados', o)}
                guardNested
                title={`Equipos bloqueados (${bloqueados.length})`}
            >
                {bloqueados.length ? (
                    bloqueados.map((b) => (
                        <div
                            key={b.mac}
                            className="flex flex-wrap items-start justify-between gap-2 border-t border-gray-100 py-2 first:border-0"
                        >
                            <div>
                                <b className="text-sm text-gray-900">{b.nombre || 'Sin nombre'}</b>
                                <br />
                                <span className={muted}>
                                    {b.mac}
                                    {b.visto
                                        ? ` · visto por última vez ${formatFecha(b.visto)}`
                                        : ''}
                                </span>
                            </div>
                            <button
                                type="button"
                                className={btnSecondary}
                                disabled={busy}
                                onClick={() =>
                                    void wifiOp(
                                        {
                                            op: 'desbloquear',
                                            mac: b.mac,
                                            nombre: b.nombre || b.mac,
                                        },
                                        `¿Desbloquear ${b.nombre || b.mac}?`
                                    )
                                }
                            >
                                Desbloquear
                            </button>
                        </div>
                    ))
                ) : (
                    <p className={muted}>No hay equipos bloqueados.</p>
                )}
            </CollapsibleSection>
        </div>
    );
};

interface SsidProps {
    c: WifiConsumo;
    open: boolean;
    onToggle: (open: boolean) => void;
    ord: OrdMode;
    onOrd: (o: OrdMode) => void;
    verTodos: boolean;
    onVerTodos: () => void;
    busy: boolean;
    onWifiOp: (body: WifiOpBody, conf?: string) => Promise<void>;
}

const SsidSection: React.FC<SsidProps> = ({
    c,
    open,
    onToggle,
    ord,
    onOrd,
    verTodos,
    onVerTodos,
    busy,
    onWifiOp,
}) => {
    const hay = c.muestras > 0;
    const lista = useMemo(() => eqOrdenados(c.top || [], ord), [c.top, ord]);
    const key = ord === 'total' ? 'gb' : 'mbps';
    const mx = Math.max(0.1, ...lista.map((e) => e[key]));
    const ver = verTodos ? lista : lista.slice(0, 15);

    const handleDesc = (e: WifiConsumoTop) => {
        void onWifiOp(
            { op: 'desconectar', ssid: c.ssid, mac: e.mac, nombre: e.nombre },
            `¿Sacar a ${e.nombre} de ${c.ssid}?${
                e.reg && e.reg.vigente
                    ? ' Se le quita el registro: para volver a navegar tiene que completar el formulario otra vez.'
                    : ' Puede volver a conectarse si tiene la clave; para que no pueda, usá Bloquear.'
            }`
        );
    };

    const handleBloq = (e: WifiConsumoTop) => {
        void onWifiOp(
            { op: 'bloquear', ssid: c.ssid, mac: e.mac, nombre: e.nombre },
            `¿Bloquear ${e.nombre}?\n\nNo va a poder conectarse a ninguna red Wi-Fi de la empresa hasta que lo desbloquees.`
        );
    };

    return (
        <details
            className={`${clCard} mb-3 overflow-hidden`}
            open={open}
            onToggle={(e) => {
                if (e.target !== e.currentTarget) return;
                onToggle((e.currentTarget as HTMLDetailsElement).open);
            }}
        >
            <summary className="flex cursor-pointer list-none flex-col gap-1 px-4 py-3 [&::-webkit-details-marker]:hidden">
                <div className="flex items-center gap-2">
                    <ChevronDown
                        className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
                        aria-hidden
                    />
                    <div>
                        <b className="text-sm text-gray-900">{c.ssid}</b>
                        {c.oculta ? <span className={muted}> (oculta)</span> : null}
                    </div>
                </div>
                <div className="flex flex-wrap gap-3 pl-6 text-sm text-gray-700">
                    <span>
                        <b>{c.clientes}</b> equipos
                    </span>
                    <span>
                        <b>{formatMbps(c.mbps)}</b> ahora
                    </span>
                    {hay ? (
                        <span>
                            pico 24 h <b>{formatMbps(c.pico24)}</b>
                        </span>
                    ) : null}
                </div>
                <div className={`${muted} pl-6`}>
                    Por equipo: {limTxt(c.lim_equipo)} · Toda la red: {limTxt(c.lim_red)}
                </div>
            </summary>
            <div className="border-t border-gray-100 px-4 py-3">
                {hay ? (
                    <>
                        <p className={muted}>
                            Consumo de las últimas 24 h (máximo cada 30 min)
                        </p>
                        <RedWifiSerie serie={c.serie || []} />
                        <KvList>
                            <KvDt>Promedio 24 h</KvDt>
                            <KvDd>{formatMbps(c.prom24)}</KvDd>
                            <KvDt>Pico 24 h</KvDt>
                            <KvDd>{formatMbps(c.pico24)}</KvDd>
                            <KvDt>Pico 7 días</KvDt>
                            <KvDd>{formatMbps(c.pico7)}</KvDd>
                            <KvDt>Máximo de equipos (7 días)</KvDt>
                            <KvDd>{c.max_clientes7}</KvDd>
                            <KvDt>Registro desde</KvDt>
                            <KvDd>{formatFecha(c.desde)}</KvDd>
                        </KvList>
                    </>
                ) : (
                    <p className={muted}>
                        Todavía no hay historial: se registra cada 5 minutos desde hoy.
                    </p>
                )}

                {!lista.length ? (
                    <p className={muted}>No hay equipos conectados.</p>
                ) : (
                    <>
                        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
                            <h4 className="m-0 text-xs font-semibold uppercase tracking-wide text-gray-500">
                                Equipos conectados ({lista.length})
                            </h4>
                            <div className="inline-flex gap-1 rounded-xl border border-gray-200 bg-white p-1 shadow-sm">
                                <button
                                    type="button"
                                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                                        ord === 'ahora'
                                            ? 'bg-gray-900 text-white shadow-sm'
                                            : 'text-gray-600 hover:bg-gray-100'
                                    }`}
                                    onClick={() => onOrd('ahora')}
                                >
                                    Consumo ahora
                                </button>
                                <button
                                    type="button"
                                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                                        ord === 'total'
                                            ? 'bg-gray-900 text-white shadow-sm'
                                            : 'text-gray-600 hover:bg-gray-100'
                                    }`}
                                    onClick={() => onOrd('total')}
                                >
                                    Total desde que se conectó
                                </button>
                            </div>
                        </div>
                        {ver.map((e) => {
                            const v = e[key];
                            const pc = Math.max(1, Math.round((v / mx) * 100));
                            return (
                                <div
                                    key={e.mac}
                                    className="mt-2 grid grid-cols-1 items-center gap-2 border-t border-gray-100 pt-2 sm:grid-cols-[minmax(0,1fr)_120px_4.5rem_auto]"
                                >
                                    <div className="min-w-0">
                                        <b className="text-sm text-gray-900">
                                            {e.nombre}
                                            {e.host ? (
                                                <span className="text-xs font-normal text-gray-500">
                                                    {' '}
                                                    · {e.host}
                                                </span>
                                            ) : e.reg &&
                                              e.reg.equipo &&
                                              e.reg.equipo !== e.nombre ? (
                                                <span className="text-xs font-normal text-gray-500">
                                                    {' '}
                                                    · {e.reg.equipo}
                                                </span>
                                            ) : null}
                                        </b>
                                        <span className={`block ${muted}`}>
                                            {e.mac}
                                            {e.ip ? ` · ${e.ip}` : ''}
                                            {e.privada ? ' · celular' : ''}
                                            {` · conectado hace ${e.horas} h · ↓${e.bajada_gb} GB ↑${e.subida_gb} GB`}
                                        </span>
                                        {e.sin_acceso ? (
                                            <span className="block text-sm text-amber-700">
                                                Sin internet:{' '}
                                                {e.reg?.nombre
                                                    ? `se le terminó el acceso de ${e.reg.nombre}, tiene que volver a completar el formulario`
                                                    : 'todavía no completó el formulario'}
                                            </span>
                                        ) : null}
                                        {e.reg && !e.sin_acceso ? (
                                            e.reg.vigente ? (
                                                <span className="block text-sm text-emerald-700">
                                                    Registrado como <b>{e.reg.nombre}</b> ·{' '}
                                                    {formatFecha(e.reg.fecha)}
                                                    {e.reg.detalle ? ` · ${e.reg.detalle}` : ''}
                                                </span>
                                            ) : (
                                                <span className="block text-sm text-amber-700">
                                                    Registro quitado ({e.reg.nombre}): tiene que
                                                    volver a completar el formulario
                                                </span>
                                            )
                                        ) : null}
                                    </div>
                                    <div className="h-1.5 overflow-hidden rounded-full bg-gray-100">
                                        <div
                                            className="h-full rounded-full bg-red-600"
                                            style={{ width: `${pc}%` }}
                                        />
                                    </div>
                                    <div className="text-right text-sm font-semibold tabular-nums text-gray-900">
                                        {key === 'gb' ? `${v} GB` : formatMbps(v)}
                                    </div>
                                    <div className="flex flex-wrap justify-end gap-1">
                                        <button
                                            type="button"
                                            className={btnSecondary}
                                            title="Sacar de la red (en redes con formulario, le quita el registro)"
                                            disabled={busy}
                                            onClick={() => handleDesc(e)}
                                        >
                                            ✕
                                        </button>
                                        <button
                                            type="button"
                                            className={btnSecondary}
                                            title="Bloquear en todo el Wi-Fi"
                                            disabled={busy}
                                            onClick={() => handleBloq(e)}
                                        >
                                            ⊘
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                        {!verTodos && lista.length > 15 ? (
                            <p className="mt-3">
                                <button
                                    type="button"
                                    className={btnSecondary}
                                    onClick={onVerTodos}
                                >
                                    Ver los {lista.length}
                                </button>
                            </p>
                        ) : null}
                    </>
                )}

                <h4 className="mt-4 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Límite de velocidad
                </h4>
                <p className={muted}>
                    Mové el control y tocá Aplicar. Todo a la izquierda = sin límite. Total
                    disponible: RT02 600 Mbps (IPLAN + Starlink), RT01 1000 Mbps.
                </p>
                <LimiteForm
                    key={`${c.ssid}-cliente-${c.lim_equipo?.propio}-${c.lim_equipo?.bajada}-${c.lim_equipo?.subida}`}
                    ssid={c.ssid}
                    tipo="cliente"
                    limite={c.lim_equipo}
                    titulo="Por equipo"
                    max={100}
                    busy={busy}
                    onWifiOp={onWifiOp}
                />
                <LimiteForm
                    key={`${c.ssid}-red-${c.lim_red?.propio}-${c.lim_red?.bajada}-${c.lim_red?.subida}`}
                    ssid={c.ssid}
                    tipo="red"
                    limite={c.lim_red}
                    titulo="Toda la red junta"
                    max={600}
                    busy={busy}
                    onWifiOp={onWifiOp}
                />
            </div>
        </details>
    );
};

interface LimiteProps {
    ssid: string;
    tipo: LimTipo;
    limite: WifiLimite;
    titulo: string;
    max: number;
    busy: boolean;
    onWifiOp: (body: WifiOpBody, conf?: string) => Promise<void>;
}

const LimiteForm: React.FC<LimiteProps> = ({
    ssid,
    tipo,
    limite,
    titulo,
    max,
    busy,
    onWifiOp,
}) => {
    const inicialB = limite?.propio ? limite.bajada || 0 : 0;
    const inicialS = limite?.propio ? limite.subida || 0 : 0;
    const [bajada, setBajada] = useState(Math.min(max, inicialB));
    const [subida, setSubida] = useState(Math.min(max, inicialS));
    const step = max > 100 ? 5 : 1;
    const que = tipo === 'red' ? 'toda la red' : 'cada equipo';

    const aplicar = () => {
        const b = Number(bajada) || 0;
        const s = Number(subida) || 0;
        void onWifiOp(
            { op: 'limite', ssid, tipo, bajada: b, subida: s },
            `¿Aplicar en ${ssid} para ${que}: ${b ? `${b} Mbps de bajada` : 'bajada sin límite'} y ${
                s ? `${s} Mbps de subida` : 'subida sin límite'
            }?`
        );
    };

    return (
        <div className="mt-3 rounded-xl border border-gray-100 bg-gray-50 p-3">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                <b className="text-sm text-gray-900">{titulo}</b>
                <span className={muted}>ahora: {limTxt(limite)}</span>
            </div>
            <label className="mb-2 flex flex-wrap items-center gap-2 text-sm text-gray-700">
                <span className="w-20 shrink-0">↓ Bajada</span>
                <input
                    type="range"
                    min={0}
                    max={max}
                    step={step}
                    value={bajada}
                    disabled={busy}
                    onChange={(e) => setBajada(Number(e.target.value) || 0)}
                    className="min-w-[8rem] flex-1"
                />
                <b className="w-24 text-right text-sm tabular-nums">{limLbl(bajada)}</b>
            </label>
            <label className="mb-2 flex flex-wrap items-center gap-2 text-sm text-gray-700">
                <span className="w-20 shrink-0">↑ Subida</span>
                <input
                    type="range"
                    min={0}
                    max={max}
                    step={step}
                    value={subida}
                    disabled={busy}
                    onChange={(e) => setSubida(Number(e.target.value) || 0)}
                    className="min-w-[8rem] flex-1"
                />
                <b className="w-24 text-right text-sm tabular-nums">{limLbl(subida)}</b>
            </label>
            <div className="text-right">
                <button type="button" className={btnPrimary} disabled={busy} onClick={aplicar}>
                    Aplicar
                </button>
            </div>
        </div>
    );
};

export default RedWifiView;
