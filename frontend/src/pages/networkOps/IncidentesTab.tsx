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
    pasosIncidenteLista,
    PROXIMA_ETAPA,
} from './utils';

interface Props {
    refreshNonce: number;
}

function textoCampo(v: string | null | undefined): string {
    const t = String(v || '').trim();
    return t || '—';
}

const PasosYNotas: React.FC<{ incidente: IncidenteFila }> = ({ incidente }) => {
    const lista = pasosIncidenteLista(incidente.pasos);
    return (
        <div className="mt-3 space-y-3 border-t border-gray-100 pt-3">
            <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Pasos</p>
                {lista ? (
                    <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm text-gray-900">
                        {lista.map((p, i) => (
                            <li key={`${incidente.codigo}-paso-${i}`}>{p}</li>
                        ))}
                    </ol>
                ) : (
                    <p className="mt-1 whitespace-pre-wrap text-sm text-gray-900">
                        {textoCampo(incidente.pasos)}
                    </p>
                )}
            </div>
            <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Notas</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-gray-900">
                    {textoCampo(incidente.notas)}
                </p>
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
