import React from 'react';
import type { RedHistorialItem } from './types';
import { muted, Table, TableWrap, Td, Th, Thead, Tr } from './ui';
import { formatFecha } from './utils';

interface Props {
    historial: RedHistorialItem[] | null | undefined;
}

function redVlan(h: RedHistorialItem): string {
    const vlan = h.vlan != null ? `VLAN ${h.vlan}` : '';
    return [h.red, vlan].filter(Boolean).join(' · ') || '—';
}

const HistorialConexiones: React.FC<Props> = ({ historial }) => {
    const items = Array.isArray(historial) ? historial : [];
    if (!items.length) {
        return (
            <p className={muted}>
                Todavía no hay cambios registrados de este equipo. El historial se arma desde hoy:
                cada vez que cambia de IP, switch, puerto o red queda anotado.
            </p>
        );
    }

    const n = items.length;
    const titulo = `Dónde estuvo conectado (${n} ${n === 1 ? 'cambio' : 'cambios'})`;

    return (
        <details>
            <summary className="cursor-pointer list-none text-sm font-semibold text-gray-600 hover:text-gray-900 [&::-webkit-details-marker]:hidden">
                {titulo}
            </summary>
            <div className="mt-2">
                <TableWrap>
                    <Table>
                        <Thead>
                            <Tr>
                                <Th>Desde</Th>
                                <Th>IP</Th>
                                <Th>Switch / AP</Th>
                                <Th>Puerto</Th>
                                <Th>Red</Th>
                            </Tr>
                        </Thead>
                        <tbody>
                            {items.map((h, i) => (
                                <Tr key={`${h.fecha}-${h.ip}-${h.puerto}-${i}`}>
                                    <Td label="Desde">{formatFecha(h.fecha) || '—'}</Td>
                                    <Td label="IP" className="font-mono text-red-700">
                                        {h.ip || '—'}
                                    </Td>
                                    <Td label="Switch / AP">{h.switch || '—'}</Td>
                                    <Td label="Puerto">{h.puerto || '—'}</Td>
                                    <Td label="Red">{redVlan(h)}</Td>
                                </Tr>
                            ))}
                        </tbody>
                    </Table>
                </TableWrap>
            </div>
        </details>
    );
};

export default HistorialConexiones;
