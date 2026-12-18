import React, { useMemo, useState } from 'react';
import type { ResumenData } from './types';
import { clInput, muted, Table, TableWrap, Td, Th, Thead, Tr } from './ui';
import { formatFecha } from './utils';

interface Props {
    resumen: ResumenData;
}

const HistorialTab: React.FC<Props> = ({ resumen }) => {
    const [q, setQ] = useState('');

    const filas = useMemo(() => {
        const list = resumen.historial || [];
        if (!q.trim()) return list;
        const qq = q.toLowerCase();
        return list.filter((x) =>
            `${x.fecha} ${x.usuario} ${x.accion} ${x.objeto} ${x.detalle}`
                .toLowerCase()
                .includes(qq)
        );
    }, [resumen.historial, q]);

    return (
        <div>
            <div className="mb-4">
                <input
                    placeholder="Buscar en historial…"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    className={`${clInput} max-w-md`}
                />
            </div>
            <TableWrap>
                <Table>
                    <Thead>
                        <tr>
                            <Th>Fecha</Th>
                            <Th>Usuario</Th>
                            <Th>Acción</Th>
                            <Th>Sobre qué</Th>
                            <Th>Detalle</Th>
                        </tr>
                    </Thead>
                    <tbody className="md:divide-y md:divide-gray-100">
                        {filas.length ? (
                            filas.map((x) => (
                                <Tr key={x.id}>
                                    <Td label="Fecha" className={muted}>
                                        {formatFecha(x.fecha)}
                                    </Td>
                                    <Td label="Usuario">{x.usuario}</Td>
                                    <Td label="Acción">{x.accion}</Td>
                                    <Td label="Sobre qué">{x.objeto}</Td>
                                    <Td label="Detalle" className={muted}>
                                        {x.detalle}
                                    </Td>
                                </Tr>
                            ))
                        ) : (
                            <Tr>
                                <td colSpan={5} className="block px-3 py-4 text-sm text-gray-500 md:table-cell">
                                    Sin movimientos.
                                </td>
                            </Tr>
                        )}
                    </tbody>
                </Table>
            </TableWrap>
        </div>
    );
};

export default HistorialTab;
