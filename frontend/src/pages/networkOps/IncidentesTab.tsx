import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import { useAuth } from '../../context/AuthContext';
import { clInput } from '../../utils/cleanLightUi';
import EquipoFicha from './EquipoFicha';
import MapaEquipos from './MapaEquipos';
import {
    ACCION_AUTH_LABEL,
    ejecutarAccionAutorizada,
    enviarOrdenPc,
    nombreEquipoMapa,
    nombreParaOrden,
} from './ordenesPcApi';
import type {
    Alerta,
    AutorizacionFila,
    AutorizacionesLeerData,
    EquiposLeerData,
    HistorialItem,
    IncidenteFila,
    IncidentesLeerData,
    InventarioItem,
    MapaLeer,
    PanelEquipo,
} from './types';
import {
    btnPrimary,
    btnSecondary,
    clCard,
    emptyBox,
    errorBox,
    FiltersRow,
    muted,
    noteFooter,
    sectionTitle,
    Table,
    TableWrap,
    Td,
    Th,
    Thead,
    Tr,
} from './ui';
import { leerPanelForzado, usePanelLectura } from './usePanelLectura';
import {
    ACTIONS_FOOTER,
    estadoIncidentePillClass,
    extractErrorMessage,
    formatFecha,
    gravedadPillClass,
    INCIDENTE_GRAVEDAD_DEFECTO,
    INCIDENTE_TIPOS_ABRIR,
    INCIDENTE_TIPO_LABEL,
    incidenteAbierto,
    labelTipoIncidente,
    normalizarMac,
    tieneCaracteresDeControl,
} from './utils';
import {
    leerNotas,
    leerPasosHechos,
    notasPorPaso,
    pasosDelTipo,
    type IrA,
    type NotaIncidente,
} from './incidentesPlan';

interface Props {
    refreshNonce: number;
    alertas?: Alerta[];
    historial?: HistorialItem[];
    inventario?: InventarioItem[];
    onRefresh?: () => void;
}

const EQUIPOS_CACHE_MS = 10 * 60_000;

function textoCampo(v: string | null | undefined): string {
    const t = String(v || '').trim();
    return t || '—';
}

const NotaLinea: React.FC<{ nota: NotaIncidente }> = ({ nota }) => (
    <li className="text-sm text-gray-800">
        <span className="whitespace-pre-wrap">{nota.texto}</span>
        <span className="text-xs text-gray-500">
            {' '}
            · {nota.usuario || 'sin usuario'}
            {nota.fecha ? ` · ${formatFecha(nota.fecha)}` : ''}
        </span>
    </li>
);

function irA(dest: IrA) {
    if ('url' in dest) {
        window.open(dest.url, '_blank', 'noopener,noreferrer');
        return;
    }
    window.location.hash = dest.tab;
    window.scrollTo(0, 0);
}

function pasosComoObjeto(pasos: string | null | undefined): Record<string, { u?: string; f?: string }> {
    const t = String(pasos || '').trim();
    if (!t) return {};
    let v: unknown;
    try {
        v = JSON.parse(t);
    } catch {
        throw new Error('Los pasos del incidente no se pudieron leer.');
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
        throw new Error('Los pasos del incidente no se pudieron leer.');
    }
    return { ...(v as Record<string, { u?: string; f?: string }>) };
}

function notasComoArray(notas: string | null | undefined): { f?: string; u?: string; t?: string }[] {
    const t = String(notas || '').trim();
    if (!t) return [];
    let v: unknown;
    try {
        v = JSON.parse(t);
    } catch {
        throw new Error('Las notas del incidente no se pudieron leer.');
    }
    if (!Array.isArray(v)) {
        throw new Error('Las notas del incidente no se pudieron leer.');
    }
    return v.filter((n) => n && typeof n === 'object') as { f?: string; u?: string; t?: string }[];
}

function jsonPasos(inc: IncidenteFila): string {
    return JSON.stringify(pasosComoObjeto(inc.pasos));
}

function jsonNotas(inc: IncidenteFila): string {
    return JSON.stringify(notasComoArray(inc.notas));
}

interface CambioIncidente {
    estado: string;
    pasos: string;
    notas: string;
    evento: string;
    detalle: string;
}

const PasosYNotas: React.FC<{
    incidente: IncidenteFila;
    usuario: string;
    busy: boolean;
    onBusy: (v: boolean) => void;
    onReload: () => Promise<void>;
}> = ({ incidente, usuario, busy, onBusy, onReload }) => {
    const plan = pasosDelTipo(incidente.tipo);
    const hechos = leerPasosHechos(incidente.pasos);
    const notas = leerNotas(incidente.notas);
    const { porPaso, generales } = notasPorPaso(Array.isArray(notas) ? notas : []);
    const hechosMap = hechos || {};
    const cantHechos = plan.filter((x) => hechosMap[x.id]).length;
    const idsPlan = new Set(plan.map((x) => x.id));
    const extras = Object.entries(hechosMap).filter(([id]) => !idsPlan.has(id));
    const siguiente = plan.findIndex((x) => !hechosMap[x.id]);
    const pct = plan.length ? Math.round((cantHechos / plan.length) * 100) : 0;
    const cerrado = incidente.estado === 'Cerrado';
    const puedeEditar = hechos !== undefined && notas !== undefined && !cerrado;

    const [notaPaso, setNotaPaso] = useState<Record<string, string>>({});
    const [notaGeneral, setNotaGeneral] = useState('');

    const guardarCambio = async (aplicar: (inc: IncidenteFila) => CambioIncidente) => {
        if (busy) return false;
        onBusy(true);
        try {
            const data = await leerPanelForzado<IncidentesLeerData>('incidentes_leer');
            const filas = Array.isArray(data.filas) ? data.filas : [];
            const newest = filas.find((x) => x.codigo === incidente.codigo);
            if (!newest) {
                toast.error('No se encontró el incidente.');
                await onReload();
                return false;
            }
            const cambio = aplicar(newest);
            await api.post('/api/network-ops/acciones/incidente-guardar', {
                codigo: newest.codigo,
                estado: cambio.estado,
                pasos: cambio.pasos,
                notas: cambio.notas,
                evento: cambio.evento,
                detalle: cambio.detalle,
            });
            await onReload();
            return true;
        } catch (err) {
            toast.error(extractErrorMessage(err));
            return false;
        } finally {
            onBusy(false);
        }
    };

    const marcarPaso = (pasoId: string, texto: string, hecho: boolean) => {
        void guardarCambio((inc) => {
            const q = pasosComoObjeto(inc.pasos);
            if (hecho) {
                q[pasoId] = { u: usuario, f: new Date().toISOString() };
            } else {
                delete q[pasoId];
            }
            return {
                estado: inc.estado,
                pasos: JSON.stringify(q),
                notas: jsonNotas(inc),
                evento: hecho ? 'paso hecho' : 'paso desmarcado',
                detalle: texto.slice(0, 120),
            };
        });
    };

    const anotarPaso = (pasoNum: number, pasoId: string) => {
        const v = String(notaPaso[pasoId] || '')
            .replace(/[<>]/g, '')
            .trim()
            .slice(0, 300);
        if (!v) return;
        const pref = `Paso ${pasoNum} - `;
        void guardarCambio((inc) => {
            const q = notasComoArray(inc.notas);
            q.push({ f: new Date().toISOString(), u: usuario, t: pref + v });
            return {
                estado: inc.estado,
                pasos: jsonPasos(inc),
                notas: JSON.stringify(q),
                evento: 'nota',
                detalle: (pref + v).slice(0, 100),
            };
        }).then((ok) => {
            if (ok) setNotaPaso((prev) => ({ ...prev, [pasoId]: '' }));
        });
    };

    const anotarGeneral = () => {
        const v = notaGeneral.replace(/[<>]/g, '').trim().slice(0, 300);
        if (!v) return;
        void guardarCambio((inc) => {
            const q = notasComoArray(inc.notas);
            q.push({ f: new Date().toISOString(), u: usuario, t: v });
            return {
                estado: inc.estado,
                pasos: jsonPasos(inc),
                notas: JSON.stringify(q),
                evento: 'nota',
                detalle: v.slice(0, 100),
            };
        }).then((ok) => {
            if (ok) setNotaGeneral('');
        });
    };

    const marcarContenido = () => {
        if (
            !window.confirm(
                'Marcar el incidente como contenido? Significa que ya no se esta propagando.'
            )
        ) {
            return;
        }
        void guardarCambio((inc) => ({
            estado: 'Contenido',
            pasos: jsonPasos(inc),
            notas: jsonNotas(inc),
            evento: 'contenido',
            detalle: '',
        }));
    };

    const cerrarIncidente = () => {
        if (
            !window.confirm(
                `Cerrar el incidente ${incidente.codigo}? Recorda dejar el informe corto dentro de los 5 dias.`
            )
        ) {
            return;
        }
        void guardarCambio((inc) => ({
            estado: 'Cerrado',
            pasos: jsonPasos(inc),
            notas: jsonNotas(inc),
            evento: 'cerrado',
            detalle: '',
        }));
    };

    const reabrir = () => {
        void guardarCambio((inc) => ({
            estado: 'Abierto',
            pasos: jsonPasos(inc),
            notas: jsonNotas(inc),
            evento: 'reabierto',
            detalle: '',
        }));
    };

    return (
        <div className="mt-3 space-y-4 border-t border-gray-100 pt-3">
            {hechos === undefined ? (
                <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Pasos</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-gray-900">
                        {textoCampo(incidente.pasos)}
                    </p>
                </div>
            ) : (
                <div>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-sm font-semibold text-gray-900">
                            Plan de respuesta: {cantHechos} de {plan.length} pasos hechos
                        </p>
                        {siguiente >= 0 && !cerrado ? (
                            <p className="text-sm text-amber-700">Sigue: paso {siguiente + 1}</p>
                        ) : null}
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-gray-100">
                        <div
                            className={`h-full rounded-full ${pct === 100 ? 'bg-emerald-500' : 'bg-amber-400'}`}
                            style={{ width: `${pct}%` }}
                        />
                    </div>
                    <ol className="mt-3 space-y-2">
                        {plan.map((paso, i) => {
                            const hecho = hechosMap[paso.id];
                            const esSiguiente = i === siguiente && !cerrado;
                            const notasPaso = porPaso[i + 1] || [];
                            return (
                                <li
                                    key={paso.id}
                                    className={`flex gap-3 rounded-xl border px-3 py-2 ${
                                        hecho
                                            ? 'border-emerald-100 bg-emerald-50'
                                            : esSiguiente
                                              ? 'border-amber-200 bg-amber-50'
                                              : 'border-gray-100 bg-white'
                                    }`}
                                >
                                    <span
                                        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                                            hecho ? 'bg-emerald-500 text-white' : 'bg-gray-200 text-gray-600'
                                        }`}
                                        aria-label={hecho ? 'Hecho' : 'Pendiente'}
                                    >
                                        {hecho ? '✓' : i + 1}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                        <p className={`text-sm ${hecho ? 'text-gray-700' : 'text-gray-900'}`}>
                                            {paso.texto}
                                        </p>
                                        <p className="mt-0.5 text-xs text-gray-500">
                                            {hecho
                                                ? `Hecho por ${hecho.usuario || 'sin usuario'}${
                                                      hecho.fecha ? ` · ${formatFecha(hecho.fecha)}` : ''
                                                  }`
                                                : 'Pendiente'}
                                        </p>
                                        {puedeEditar || (hechos !== undefined && notas !== undefined) ? (
                                            <label className="mt-2 flex items-center gap-2 text-sm text-gray-800">
                                                <input
                                                    type="checkbox"
                                                    checked={Boolean(hecho)}
                                                    disabled={busy || cerrado || hechos === undefined}
                                                    onChange={(e) =>
                                                        marcarPaso(paso.id, paso.texto, e.target.checked)
                                                    }
                                                />
                                                {hecho
                                                    ? `Hecho el ${formatFecha(hecho.fecha) || ''}`
                                                    : 'Marcar este paso como hecho'}
                                            </label>
                                        ) : null}
                                        {notasPaso.length ? (
                                            <ul className="mt-1 space-y-0.5 border-l-2 border-gray-200 pl-2">
                                                {notasPaso.map((n, k) => (
                                                    <NotaLinea key={k} nota={n} />
                                                ))}
                                            </ul>
                                        ) : null}
                                        {puedeEditar ? (
                                            <div className="mt-2 flex flex-wrap gap-2">
                                                <input
                                                    className={`${clInput} min-w-0 flex-1`}
                                                    value={notaPaso[paso.id] || ''}
                                                    maxLength={300}
                                                    placeholder="Anotar que se hizo o se encontro en este paso..."
                                                    disabled={busy}
                                                    onChange={(e) =>
                                                        setNotaPaso((prev) => ({
                                                            ...prev,
                                                            [paso.id]: e.target.value,
                                                        }))
                                                    }
                                                />
                                                <button
                                                    type="button"
                                                    className={btnSecondary}
                                                    disabled={busy}
                                                    onClick={() => anotarPaso(i + 1, paso.id)}
                                                >
                                                    Anotar
                                                </button>
                                            </div>
                                        ) : null}
                                        {paso.irA.length ? (
                                            <div className="mt-1.5 flex flex-wrap gap-1.5">
                                                {paso.irA.map((d) => (
                                                    <button
                                                        key={d.texto}
                                                        type="button"
                                                        className="rounded-lg border border-gray-200 bg-white px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                                        onClick={() => irA(d)}
                                                    >
                                                        {d.texto}
                                                    </button>
                                                ))}
                                            </div>
                                        ) : null}
                                    </div>
                                </li>
                            );
                        })}
                    </ol>
                    {extras.length ? (
                        <p className="mt-2 text-xs text-gray-500">
                            Otros pasos registrados por el panel:{' '}
                            {extras
                                .map(
                                    ([id, h]) =>
                                        `${id} (${h.usuario || 'sin usuario'}${h.fecha ? `, ${formatFecha(h.fecha)}` : ''})`
                                )
                                .join(' · ')}
                        </p>
                    ) : null}
                </div>
            )}

            <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Notas generales
                </p>
                {notas === undefined ? (
                    <p className="mt-1 whitespace-pre-wrap text-sm text-gray-900">
                        {textoCampo(incidente.notas)}
                    </p>
                ) : generales.length ? (
                    <ul className="mt-1 space-y-1">
                        {generales.map((n, k) => (
                            <NotaLinea key={k} nota={n} />
                        ))}
                    </ul>
                ) : (
                    <p className={`mt-1 ${muted}`}>Sin notas generales.</p>
                )}
                {puedeEditar ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                        <input
                            className={`${clInput} min-w-0 flex-1`}
                            value={notaGeneral}
                            maxLength={300}
                            placeholder="Agregar una nota (que se hizo, que se encontro)..."
                            disabled={busy}
                            onChange={(e) => setNotaGeneral(e.target.value)}
                        />
                        <button
                            type="button"
                            className={btnSecondary}
                            disabled={busy}
                            onClick={anotarGeneral}
                        >
                            Agregar nota
                        </button>
                    </div>
                ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
                {incidente.estado === 'Abierto' ? (
                    <button
                        type="button"
                        className={btnSecondary}
                        disabled={busy}
                        onClick={marcarContenido}
                    >
                        Marcar como contenido
                    </button>
                ) : null}
                {incidente.estado !== 'Cerrado' ? (
                    <button
                        type="button"
                        className={btnSecondary}
                        disabled={busy}
                        onClick={cerrarIncidente}
                    >
                        Cerrar incidente
                    </button>
                ) : (
                    <button type="button" className={btnSecondary} disabled={busy} onClick={reabrir}>
                        Reabrir
                    </button>
                )}
            </div>
        </div>
    );
};

const IncidentesTab: React.FC<Props> = ({
    refreshNonce,
    alertas = [],
    historial,
    inventario = [],
    onRefresh,
}) => {
    const { user } = useAuth();
    const usuario = String(user?.email || user?.username || '').trim();
    const incidentes = usePanelLectura<IncidentesLeerData>('incidentes_leer', { auto: true });
    const autorizaciones = usePanelLectura<AutorizacionesLeerData>('autorizaciones_leer', {
        auto: true,
    });
    const mapa = usePanelLectura<MapaLeer>('mapa_leer', { auto: true });
    const equipos = usePanelLectura<EquiposLeerData>('equipos', {
        auto: true,
        cacheMs: EQUIPOS_CACHE_MS,
    });
    const [filtro, setFiltro] = useState<'abiertos' | 'todos'>('abiertos');
    const [ficha, setFicha] = useState<PanelEquipo | null>(null);
    const [authBusy, setAuthBusy] = useState<string | null>(null);
    const [abierto, setAbierto] = useState<string | null>(null);
    const nonceVisto = useRef(refreshNonce);
    const recargarIncidentes = incidentes.recargar;
    const recargarAutorizaciones = autorizaciones.recargar;
    const recargarMapa = mapa.recargar;
    const recargarEquipos = equipos.recargar;
    const [busy, setBusy] = useState(false);
    const [mostrarForm, setMostrarForm] = useState(false);
    const [tipo, setTipo] = useState<(typeof INCIDENTE_TIPOS_ABRIR)[number]>('ransomware');
    const [gravedad, setGravedad] = useState<'ALTA' | 'MEDIA' | 'BAJA'>('ALTA');
    const [equipo, setEquipo] = useState('');
    const [notaIni, setNotaIni] = useState('');
    const [formError, setFormError] = useState<string | null>(null);

    useEffect(() => {
        if (refreshNonce === nonceVisto.current) return;
        nonceVisto.current = refreshNonce;
        void recargarIncidentes();
        void recargarAutorizaciones();
        void recargarMapa();
        void recargarEquipos();
    }, [refreshNonce, recargarIncidentes, recargarAutorizaciones, recargarMapa, recargarEquipos]);

    const filas = useMemo(() => {
        const filasData = incidentes.data?.filas;
        const list = Array.isArray(filasData) ? filasData.slice() : [];
        return list.sort((a, b) => String(b.fecha_abierto).localeCompare(String(a.fecha_abierto)));
    }, [incidentes.data]);

    const visibles = useMemo(() => {
        if (filtro === 'todos') return filas;
        return filas.filter((x) => incidenteAbierto(x.estado));
    }, [filas, filtro]);

    const autFilas = useMemo(() => {
        const filasAuth = autorizaciones.data?.filas;
        return Array.isArray(filasAuth) ? filasAuth : [];
    }, [autorizaciones.data]);

    const pendientes = autFilas.filter((r) => r.estado === 'Pendiente').length;
    const listaEquipos = Array.isArray(equipos.data?.equipos) ? equipos.data?.equipos || [] : [];

    const invByMac = useMemo(() => {
        const m = new Map<string, InventarioItem>();
        for (const e of inventario) {
            const k = normalizarMac(e.mac);
            if (k) m.set(k, e);
        }
        return m;
    }, [inventario]);

    const recargarMapaEquipos = async () => {
        await Promise.all([recargarEquipos(), recargarAutorizaciones()]);
    };

    const aprobarAuth = async (r: AutorizacionFila) => {
        if (authBusy) return;
        const e = listaEquipos.find((x) => x.wazuh && String(x.wazuh.id) === String(r.agente_id));
        if (!e) {
            toast.error('No encuentro el equipo en el inventario. Abrilo desde Equipos.');
            return;
        }
        const label = ACCION_AUTH_LABEL[r.accion] || r.accion;
        const srv = e.tipo === 'Servidor';
        if (
            !window.confirm(
                `${label} en ${r.equipo}?${
                    r.accion === 'aislar' ? ' El equipo pierde la red (se puede revertir desde aca).' : ''
                }${srv ? ' ATENCION: es un SERVIDOR, puede cortar un servicio de la empresa.' : ''}`
            )
        ) {
            return;
        }
        if (
            srv &&
            !window.confirm(
                `Confirmacion final: ${r.equipo} es un servidor. Seguro que queres ${label.toLowerCase()}?`
            )
        ) {
            return;
        }
        const nombre = nombreParaOrden(e, nombreEquipoMapa(e));
        if (!nombre) {
            toast.error('No encuentro el equipo en el inventario. Abrilo desde Equipos.');
            return;
        }
        setAuthBusy(r.codigo);
        try {
            await ejecutarAccionAutorizada(
                r.accion,
                e,
                nombre,
                `Autorizado por incidente ${r.incidente || ''}`
            );
            await enviarOrdenPc('autorizacion_resolver', {
                codigo: r.codigo,
                estado: 'Ejecutada',
                resultado: 'Orden enviada',
            });
            toast.success('Orden enviada');
            await recargarAutorizaciones();
        } catch (err) {
            const msg = extractErrorMessage(err).slice(0, 300);
            try {
                await enviarOrdenPc('autorizacion_resolver', {
                    codigo: r.codigo,
                    estado: 'Fallida',
                    resultado: msg,
                });
            } catch {
                /* el error de la orden ya se muestra */
            }
            toast.error(msg);
            await recargarAutorizaciones();
        } finally {
            setAuthBusy(null);
        }
    };

    const rechazarAuth = async (r: AutorizacionFila) => {
        if (authBusy) return;
        if (!window.confirm('Rechazar esta autorizacion?')) return;
        setAuthBusy(r.codigo);
        try {
            await enviarOrdenPc('autorizacion_resolver', {
                codigo: r.codigo,
                estado: 'Rechazada',
                resultado: 'Rechazada desde el panel',
            });
            toast.success('Autorización rechazada.');
            await recargarAutorizaciones();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setAuthBusy(null);
        }
    };

    const abrirIncidente = async () => {
        if (busy) return;
        const eq = equipo.trim();
        const nota = notaIni.trim();
        if (eq.length > 120) {
            setFormError('equipo no puede superar 120 caracteres.');
            return;
        }
        if (tieneCaracteresDeControl(eq, false)) {
            setFormError('equipo no puede contener caracteres de control.');
            return;
        }
        if (nota.length > 1000) {
            setFormError('nota no puede superar 1000 caracteres.');
            return;
        }
        if (tieneCaracteresDeControl(nota, true)) {
            setFormError('nota no puede contener caracteres de control.');
            return;
        }
        setBusy(true);
        setFormError(null);
        try {
            const res = await api.post<{ ok?: boolean; data?: { codigo?: string } }>(
                '/api/network-ops/acciones/incidente-abrir',
                { tipo, gravedad, equipo: eq, nota }
            );
            const codigo = res.data?.data?.codigo != null ? String(res.data.data.codigo) : '';
            setMostrarForm(false);
            setEquipo('');
            setNotaIni('');
            await recargarIncidentes();
            if (codigo) setAbierto(codigo);
        } catch (err) {
            setFormError(extractErrorMessage(err));
            toast.error(extractErrorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    if (incidentes.loading && !incidentes.data) {
        return <div className={emptyBox}>Cargando incidentes...</div>;
    }

    if (incidentes.error && !incidentes.data) {
        return (
            <div>
                <div className={errorBox}>{incidentes.error}</div>
                <button
                    type="button"
                    className={btnSecondary}
                    onClick={() => void incidentes.recargar()}
                >
                    Reintentar
                </button>
            </div>
        );
    }

    return (
        <div>
            {incidentes.error ? <div className={errorBox}>{incidentes.error}</div> : null}

            <div className="mb-3 flex flex-wrap items-center gap-2">
                <h3 className="flex-1 text-sm font-bold uppercase tracking-wide text-gray-500">
                    Incidentes de seguridad
                </h3>
                <button
                    type="button"
                    className={btnSecondary}
                    onClick={() => void incidentes.recargar()}
                    disabled={incidentes.loading || busy}
                >
                    Actualizar
                </button>
                <button
                    type="button"
                    className={btnPrimary}
                    disabled={busy}
                    onClick={() => {
                        setMostrarForm(true);
                        setFormError(null);
                    }}
                >
                    Abrir incidente
                </button>
            </div>
            <p className={`${muted} mb-4`}>
                Cada incidente sigue el plan de contingencia: marca los pasos a medida que los haces;
                todo queda registrado con hora en el Historial.
            </p>

            {mostrarForm ? (
                <div className={`${clCard} mb-4 p-4`}>
                    <p className="mb-3 text-sm font-bold text-gray-900">Abrir un incidente</p>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                        Tipo de ataque
                    </label>
                    <select
                        className={`${clInput} mb-3`}
                        value={tipo}
                        disabled={busy}
                        onChange={(e) => {
                            const next = e.target.value as (typeof INCIDENTE_TIPOS_ABRIR)[number];
                            setTipo(next);
                            setGravedad(INCIDENTE_GRAVEDAD_DEFECTO[next] || 'MEDIA');
                        }}
                    >
                        {INCIDENTE_TIPOS_ABRIR.map((k) => (
                            <option key={k} value={k}>
                                {INCIDENTE_TIPO_LABEL[k] || k}
                            </option>
                        ))}
                    </select>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                        Gravedad (se propone según el tipo; vos decidís)
                    </label>
                    <select
                        className={`${clInput} mb-3`}
                        value={gravedad}
                        disabled={busy}
                        onChange={(e) =>
                            setGravedad(
                                e.target.value === 'ALTA' || e.target.value === 'BAJA'
                                    ? e.target.value
                                    : 'MEDIA'
                            )
                        }
                    >
                        <option value="ALTA">ALTA</option>
                        <option value="MEDIA">MEDIA</option>
                        <option value="BAJA">BAJA</option>
                    </select>
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                        Equipo, servidor o cuenta
                    </label>
                    <input
                        className={`${clInput} mb-3`}
                        value={equipo}
                        maxLength={120}
                        placeholder="Nombre del equipo, servidor o cuenta afectada"
                        disabled={busy}
                        onChange={(e) => setEquipo(e.target.value)}
                    />
                    <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                        Nota inicial
                    </label>
                    <textarea
                        className={`${clInput} mb-3`}
                        value={notaIni}
                        maxLength={1000}
                        rows={3}
                        placeholder="Que se vio y como se detecto"
                        disabled={busy}
                        onChange={(e) => setNotaIni(e.target.value)}
                    />
                    {formError ? <div className={errorBox}>{formError}</div> : null}
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            className={btnPrimary}
                            disabled={busy}
                            onClick={() => void abrirIncidente()}
                        >
                            {busy ? 'Abriendo...' : 'Abrir incidente'}
                        </button>
                        <button
                            type="button"
                            className={btnSecondary}
                            disabled={busy}
                            onClick={() => {
                                setMostrarForm(false);
                                setFormError(null);
                            }}
                        >
                            Cancelar
                        </button>
                    </div>
                </div>
            ) : null}

            <FiltersRow>
                <select
                    value={filtro}
                    onChange={(e) => setFiltro(e.target.value === 'todos' ? 'todos' : 'abiertos')}
                    aria-label="Filtrar incidentes"
                >
                    <option value="abiertos">Abiertos</option>
                    <option value="todos">Todos</option>
                </select>
            </FiltersRow>

            {visibles.length === 0 && !mostrarForm ? (
                <div className={emptyBox}>
                    {filtro === 'abiertos' ? 'No hay incidentes abiertos.' : 'No hay incidentes.'}
                </div>
            ) : (
                visibles.map((inc: IncidenteFila) => {
                    const open = abierto === inc.codigo;
                    return (
                        <div key={inc.codigo} className={`${clCard} mb-3 p-4`}>
                            <button
                                type="button"
                                className="flex w-full flex-wrap items-center gap-2 text-left"
                                onClick={() => setAbierto(open ? null : inc.codigo)}
                            >
                                <span className={gravedadPillClass(inc.gravedad)}>{inc.gravedad}</span>
                                <span className={estadoIncidentePillClass(inc.estado)}>{inc.estado}</span>
                                <b className="min-w-0 flex-1 text-sm text-gray-900">
                                    {labelTipoIncidente(inc.tipo)}
                                    {inc.equipo ? ` · ${inc.equipo}` : ''}
                                </b>
                                <span className={muted}>
                                    {inc.codigo} · {formatFecha(inc.fecha_abierto)} · {inc.abierto_por}
                                </span>
                            </button>
                            <div className="mt-2 grid grid-cols-1 gap-1 text-sm text-gray-700 sm:grid-cols-2">
                                <div>
                                    Abierto por {textoCampo(inc.abierto_por)} ·{' '}
                                    {formatFecha(inc.fecha_abierto) || '—'}
                                </div>
                                <div>
                                    Cerrado por {textoCampo(inc.cerrado_por)} ·{' '}
                                    {formatFecha(inc.fecha_cierre) || '—'}
                                </div>
                            </div>
                            {open ? (
                                <PasosYNotas
                                    incidente={inc}
                                    usuario={usuario}
                                    busy={busy}
                                    onBusy={setBusy}
                                    onReload={async () => {
                                        await recargarIncidentes();
                                    }}
                                />
                            ) : null}
                        </div>
                    );
                })
            )}

            <h3 className={sectionTitle}>
                Autorizaciones que pide el agente IA ({pendientes} pendientes)
            </h3>
            {autorizaciones.error ? <div className={errorBox}>{autorizaciones.error}</div> : null}
            {autorizaciones.loading && !autorizaciones.data ? (
                <div className={emptyBox}>Cargando autorizaciones...</div>
            ) : (
                <TableWrap>
                    <Table>
                        <Thead>
                            <tr>
                                <Th>Código</Th>
                                <Th>Incidente</Th>
                                <Th>Equipo</Th>
                                <Th>Acción</Th>
                                <Th>Motivo</Th>
                                <Th>Pedida por</Th>
                                <Th>Estado</Th>
                                <Th>Fecha</Th>
                                <Th>Resuelta</Th>
                                <Th> </Th>
                            </tr>
                        </Thead>
                        <tbody className="md:divide-y md:divide-gray-100">
                            {autFilas.length ? (
                                autFilas.map((r: AutorizacionFila) => (
                                    <Tr key={r.codigo}>
                                        <Td label="Código">{r.codigo}</Td>
                                        <Td label="Incidente">{r.incidente || 'sin incidente'}</Td>
                                        <Td label="Equipo">{r.equipo}</Td>
                                        <Td label="Acción">{r.accion}</Td>
                                        <Td label="Motivo">{r.motivo}</Td>
                                        <Td label="Pedida por">
                                            {r.solicitada_por}
                                            <div className={muted}>{formatFecha(r.fecha)}</div>
                                        </Td>
                                        <Td label="Estado">{r.estado}</Td>
                                        <Td label="Fecha">{formatFecha(r.fecha) || '—'}</Td>
                                        <Td label="Resuelta">
                                            {r.resuelta_por || '—'}
                                            <div className={muted}>
                                                {formatFecha(r.fecha_resuelta) || ''}
                                            </div>
                                            {r.resultado ? (
                                                <div className={muted}>{r.resultado}</div>
                                            ) : null}
                                        </Td>
                                        <Td label="">
                                            {r.estado === 'Pendiente' ? (
                                                <div className="flex flex-wrap gap-1">
                                                    <button
                                                        type="button"
                                                        className={btnSecondary}
                                                        disabled={Boolean(authBusy)}
                                                        onClick={() => void aprobarAuth(r)}
                                                    >
                                                        Aprobar y ejecutar
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className={btnSecondary}
                                                        disabled={Boolean(authBusy)}
                                                        onClick={() => void rechazarAuth(r)}
                                                    >
                                                        Rechazar
                                                    </button>
                                                </div>
                                            ) : (
                                                '—'
                                            )}
                                        </Td>
                                    </Tr>
                                ))
                            ) : (
                                <Tr>
                                    <td
                                        colSpan={10}
                                        className="block px-3 py-4 text-sm text-gray-500 md:table-cell"
                                    >
                                        Nada pendiente. Cuando el agente detecte un incidente y quiera
                                        contener un equipo, te lo va a pedir acá.
                                    </td>
                                </Tr>
                            )}
                        </tbody>
                    </Table>
                </TableWrap>
            )}

            <details className={`${clCard} mb-4 overflow-hidden`}>
                <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-900">
                    Mapa de red
                    {mapa.data?.fecha ? ` · ${formatFecha(mapa.data.fecha)}` : ''}
                </summary>
                <div className="border-t border-gray-100 px-4 py-3">
                    {mapa.error ? <div className={errorBox}>{mapa.error}</div> : null}
                    {mapa.loading && !mapa.data ? (
                        <p className={muted}>Cargando mapa...</p>
                    ) : (
                        <pre className="overflow-x-auto whitespace-pre-wrap break-all text-xs text-gray-700">
                            {mapa.data?.datos != null && mapa.data.datos !== ''
                                ? String(mapa.data.datos)
                                : 'Sin datos del mapa.'}
                        </pre>
                    )}
                </div>
            </details>

            <h3 className={sectionTitle}>Mapa de equipos</h3>
            {equipos.error ? <div className={errorBox}>{equipos.error}</div> : null}
            <MapaEquipos
                equipos={listaEquipos}
                autorizaciones={autFilas}
                incidentes={filas}
                alertas={alertas}
                loading={equipos.loading}
                onAbrirFicha={setFicha}
                onReload={recargarMapaEquipos}
            />

            {ficha ? (
                <EquipoFicha
                    equipo={ficha}
                    inv={invByMac.get(normalizarMac(ficha.mac))}
                    historial={historial}
                    onRefresh={onRefresh}
                    onClose={() => setFicha(null)}
                />
            ) : null}

            <p className={noteFooter}>{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default IncidentesTab;
