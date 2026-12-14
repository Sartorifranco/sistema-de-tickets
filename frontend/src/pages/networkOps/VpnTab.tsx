import React, { useMemo } from 'react';
import type { ResumenData } from './types';
import {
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
import {
    ACTIONS_FOOTER,
    formatFechaCorta,
    vpnVenceEn7Dias,
} from './utils';

interface Props {
    resumen: ResumenData;
}

const VpnTab: React.FC<Props> = ({ resumen }) => {
    const activos = useMemo(
        () => (resumen.vpn || []).filter((v) => v.estado === 'activo'),
        [resumen.vpn]
    );
    const bajas = useMemo(
        () => (resumen.vpn || []).filter((v) => v.estado !== 'activo'),
        [resumen.vpn]
    );

    return (
        <div>
            <h3 className={sectionTitle}>Usuarios activos ({activos.length})</h3>
            <TableWrap>
                <Table>
                    <Thead>
                        <tr>
                            <Th>Nombre</Th>
                            <Th>Grupo</Th>
                            <Th>IP</Th>
                            <Th>Vence</Th>
                            <Th>Alta</Th>
                        </tr>
                    </Thead>
                    <tbody className="md:divide-y md:divide-gray-100">
                        {activos.length ? (
                            activos.map((v) => (
                                <Tr key={v.id} warn={vpnVenceEn7Dias(v.vence)}>
                                    <Td label="Nombre">
                                        {v.nombre}
                                        <div className={muted}>{v.email}</div>
                                    </Td>
                                    <Td label="Grupo">{v.grupo}</Td>
                                    <Td label="IP">{v.ip}</Td>
                                    <Td label="Vence">{formatFechaCorta(v.vence)}</Td>
                                    <Td label="Alta">
                                        {formatFechaCorta(v.alta)}
                                        <div className={muted}>{v.creado_por}</div>
                                    </Td>
                                </Tr>
                            ))
                        ) : (
                            <Tr>
                                <td colSpan={5} className="block px-3 py-4 text-sm text-gray-500 md:table-cell">
                                    Sin usuarios activos.
                                </td>
                            </Tr>
                        )}
                    </tbody>
                </Table>
            </TableWrap>

            <h3 className={sectionTitle}>Bajas y vencidos</h3>
            <TableWrap>
                <Table>
                    <Thead>
                        <tr>
                            <Th>Nombre</Th>
                            <Th>Grupo</Th>
                            <Th>IP</Th>
                            <Th>Estado</Th>
                            <Th>Notas</Th>
                        </tr>
                    </Thead>
                    <tbody className="md:divide-y md:divide-gray-100">
                        {bajas.length ? (
                            bajas.map((v) => (
                                <Tr key={v.id}>
                                    <Td label="Nombre">{v.nombre}</Td>
                                    <Td label="Grupo">{v.grupo}</Td>
                                    <Td label="IP">{v.ip}</Td>
                                    <Td label="Estado">{v.estado}</Td>
                                    <Td label="Notas" className={muted}>
                                        {v.notas}
                                    </Td>
                                </Tr>
                            ))
                        ) : (
                            <Tr>
                                <td colSpan={5} className="block px-3 py-4 text-sm text-gray-500 md:table-cell">
                                    —
                                </td>
                            </Tr>
                        )}
                    </tbody>
                </Table>
            </TableWrap>

            <p className={noteFooter}>{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default VpnTab;
