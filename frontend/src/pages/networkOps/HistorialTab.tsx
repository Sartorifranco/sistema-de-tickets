import React, { useMemo, useState } from 'react';
import type { ResumenData } from './types';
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
            <div className="vb-buscador">
                <input
                    placeholder="Buscar en historial…"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                />
            </div>
            <div className="vb-table-wrap">
                <table className="vb-m">
                    <thead>
                        <tr>
                            <th>Fecha</th>
                            <th>Usuario</th>
                            <th>Acción</th>
                            <th>Sobre qué</th>
                            <th>Detalle</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filas.length ? (
                            filas.map((x) => (
                                <tr key={x.id}>
                                    <td data-l="Fecha" className="vb-f">
                                        {formatFecha(x.fecha)}
                                    </td>
                                    <td data-l="Usuario">{x.usuario}</td>
                                    <td data-l="Acción">{x.accion}</td>
                                    <td data-l="Sobre qué">{x.objeto}</td>
                                    <td data-l="Detalle" className="vb-f">
                                        {x.detalle}
                                    </td>
                                </tr>
                            ))
                        ) : (
                            <tr>
                                <td colSpan={5}>Sin movimientos.</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default HistorialTab;
