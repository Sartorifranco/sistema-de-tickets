import React, { useMemo, useState } from 'react';
import type { SeguridadData } from './types';
import {
    emptyBox,
    FiltersRow,
    KpiCard,
    muted,
    noteFooter,
    pillBase,
    Table,
    TableWrap,
    Td,
    Th,
    Thead,
    Tr,
} from './ui';
import { ACTIONS_FOOTER, formatFecha } from './utils';

interface Props {
    seguridad: SeguridadData | null;
    isLoading: boolean;
}

const SeguridadTab: React.FC<Props> = ({ seguridad, isLoading }) => {
    const [filtro, setFiltro] = useState('');

    const lista = useMemo(() => {
        if (!seguridad) return [];
        let l = seguridad.equipos || [];
        if (filtro === 'sin') l = l.filter((e) => !e.wazuh);
        else if (filtro === 'nom') l = l.filter((e) => !e.nombre);
        else if (filtro === 'off') l = l.filter((e) => e.wazuh && e.wazuh.estado !== 'active');
        return l;
    }, [seguridad, filtro]);

    if (isLoading && !seguridad) {
        return <div className={emptyBox}>Consultando Omada y Wazuh…</div>;
    }
    if (!seguridad) {
        return <div className={emptyBox}>Sin datos de seguridad.</div>;
    }

    const R = seguridad.resumen;

    return (
        <div>
            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                    { t: 'Equipos en la red', v: R.total, c: 'text-gray-900' },
                    { t: 'Con Wazuh', v: R.con_wazuh, c: 'text-emerald-600' },
                    { t: 'Sin Wazuh', v: R.total - R.con_wazuh, c: 'text-amber-600' },
                    { t: 'Sin nombre', v: R.sin_nombre, c: 'text-red-600' },
                ].map((x) => (
                    <KpiCard key={x.t} label={x.t} value={x.v} valueClassName={x.c} />
                ))}
            </div>

            <FiltersRow className="mt-3.5">
                <select value={filtro} onChange={(e) => setFiltro(e.target.value)}>
                    <option value="">Todos</option>
                    <option value="sin">Sin Wazuh</option>
                    <option value="nom">Sin nombre</option>
                    <option value="off">Wazuh desconectado</option>
                </select>
            </FiltersRow>

            <TableWrap>
                <Table>
                    <Thead>
                        <tr>
                            <Th>IP</Th>
                            <Th>Nombre</Th>
                            <Th>MAC</Th>
                            <Th>Conectado</Th>
                            <Th>Wazuh</Th>
                            <Th>Tráfico</Th>
                        </tr>
                    </Thead>
                    <tbody className="md:divide-y md:divide-gray-100">
                        {lista.map((e) => (
                            <Tr key={e.mac || e.ip}>
                                <Td label="IP">{e.ip}</Td>
                                <Td label="Nombre">
                                    {e.nombre ? (
                                        e.nombre
                                    ) : (
                                        <span className={muted}>sin nombre</span>
                                    )}
                                    {e.sugerido ? (
                                        <div className={muted}>se puede cargar en Omada</div>
                                    ) : null}
                                </Td>
                                <Td label="MAC" className={muted}>
                                    {e.mac || '—'}
                                </Td>
                                <Td label="Conectado">
                                    {e.conectado ? (
                                        <span className={`${pillBase} bg-emerald-100 text-emerald-700`}>
                                            conectado
                                        </span>
                                    ) : (
                                        <span className={`${pillBase} bg-gray-100 text-gray-600`}>
                                            sin actividad
                                        </span>
                                    )}
                                </Td>
                                <Td label="Wazuh">
                                    {e.wazuh ? (
                                        <>
                                            <span
                                                className={
                                                    e.wazuh.estado === 'active'
                                                        ? `${pillBase} bg-emerald-100 text-emerald-700`
                                                        : `${pillBase} bg-red-100 text-red-700`
                                                }
                                            >
                                                {e.wazuh.estado === 'active'
                                                    ? 'activo'
                                                    : e.wazuh.estado}
                                            </span>
                                            <div className={muted}>{e.wazuh.so}</div>
                                            <div className={muted}>
                                                última conexión {formatFecha(e.wazuh.ultimo)}
                                            </div>
                                        </>
                                    ) : (
                                        <span className={`${pillBase} bg-amber-100 text-amber-700`}>
                                            sin agente
                                        </span>
                                    )}
                                </Td>
                                <Td label="Tráfico" className={muted}>
                                    {e.trafico_mb
                                        ? `${e.trafico_mb.toLocaleString('es-AR')} MB`
                                        : '—'}
                                </Td>
                            </Tr>
                        ))}
                    </tbody>
                </Table>
            </TableWrap>

            <p className={noteFooter}>{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default SeguridadTab;
