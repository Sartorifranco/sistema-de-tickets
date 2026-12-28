import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
    AutorizacionFila,
    AutorizacionesLeerData,
    IncidenteFila,
    IncidentesLeerData,
    MapaLeer,
} from './types';
import {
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
import { usePanelLectura } from './usePanelLectura';
import {
    ACTIONS_FOOTER,
    estadoIncidentePillClass,
    formatFecha,
    gravedadPillClass,
    incidenteAbierto,
    labelTipoIncidente,
    PROXIMA_ETAPA,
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
}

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

const PasosYNotas: React.FC<{ incidente: IncidenteFila }> = ({ incidente }) => {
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
                        {siguiente >= 0 && incidente.estado !== 'Cerrado' ? (
                            <p className="text-sm text-amber-700">
                                Sigue: paso {siguiente + 1}
                            </p>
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
                            const esSiguiente = i === siguiente && incidente.estado !== 'Cerrado';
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
                                        {notasPaso.length ? (
                                            <ul className="mt-1 space-y-0.5 border-l-2 border-gray-200 pl-2">
                                                {notasPaso.map((n, k) => (
                                                    <NotaLinea key={k} nota={n} />
                                                ))}
                                            </ul>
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
            </div>
            <div className="flex flex-wrap gap-2">
                <button type="button" className={btnSecondary} disabled title={PROXIMA_ETAPA}>
                    Guardar
                </button>
                {incidente.estado === 'Abierto' ? (
                    <button type="button" className={btnSecondary} disabled title={PROXIMA_ETAPA}>
                        Marcar como contenido
                    </button>
                ) : null}
                {incidente.estado !== 'Cerrado' ? (
                    <button type="button" className={btnSecondary} disabled title={PROXIMA_ETAPA}>
                        Cerrar incidente
                    </button>
                ) : (
                    <button type="button" className={btnSecondary} disabled title={PROXIMA_ETAPA}>
                        Reabrir
                    </button>
                )}
            </div>
        </div>
    );
};

const IncidentesTab: React.FC<Props> = ({ refreshNonce }) => {
    const incidentes = usePanelLectura<IncidentesLeerData>('incidentes_leer', { auto: true });
    const autorizaciones = usePanelLectura<AutorizacionesLeerData>('autorizaciones_leer', {
        auto: true,
    });
    const mapa = usePanelLectura<MapaLeer>('mapa_leer', { auto: true });
    const [filtro, setFiltro] = useState<'abiertos' | 'todos'>('abiertos');
    const [abierto, setAbierto] = useState<string | null>(null);
    const nonceVisto = useRef(refreshNonce);
    const recargarIncidentes = incidentes.recargar;
    const recargarAutorizaciones = autorizaciones.recargar;
    const recargarMapa = mapa.recargar;

    useEffect(() => {
        if (refreshNonce === nonceVisto.current) return;
        nonceVisto.current = refreshNonce;
        void recargarIncidentes();
        void recargarAutorizaciones();
        void recargarMapa();
    }, [refreshNonce, recargarIncidentes, recargarAutorizaciones, recargarMapa]);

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
                    disabled={incidentes.loading}
                >
                    Actualizar
                </button>
                <button type="button" className={btnSecondary} disabled title={PROXIMA_ETAPA}>
                    Abrir incidente
                </button>
            </div>
            <p className={`${muted} mb-4`}>
                Cada incidente sigue el plan de contingencia: marca los pasos a medida que los haces;
                todo queda registrado con hora en el Historial.
            </p>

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

            {visibles.length === 0 ? (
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
                            {open ? <PasosYNotas incidente={inc} /> : null}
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
                                            <div className="flex flex-wrap gap-1">
                                                <button
                                                    type="button"
                                                    className={btnSecondary}
                                                    disabled
                                                    title={PROXIMA_ETAPA}
                                                >
                                                    Aprobar y ejecutar
                                                </button>
                                                <button
                                                    type="button"
                                                    className={btnSecondary}
                                                    disabled
                                                    title={PROXIMA_ETAPA}
                                                >
                                                    Rechazar
                                                </button>
                                            </div>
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

            <p className={noteFooter}>{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default IncidentesTab;
