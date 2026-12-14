import React, { useMemo } from 'react';
import type { ResumenData } from './types';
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
            <h3>Usuarios activos ({activos.length})</h3>
            <div className="vb-table-wrap">
                <table className="vb-m">
                    <thead>
                        <tr>
                            <th>Nombre</th>
                            <th>Grupo</th>
                            <th>IP</th>
                            <th>Vence</th>
                            <th>Alta</th>
                        </tr>
                    </thead>
                    <tbody>
                        {activos.length ? (
                            activos.map((v) => (
                                <tr
                                    key={v.id}
                                    className={vpnVenceEn7Dias(v.vence) ? 'vb-warn' : undefined}
                                >
                                    <td data-l="Nombre">
                                        {v.nombre}
                                        <div className="vb-f">{v.email}</div>
                                    </td>
                                    <td data-l="Grupo">{v.grupo}</td>
                                    <td data-l="IP">{v.ip}</td>
                                    <td data-l="Vence">{formatFechaCorta(v.vence)}</td>
                                    <td data-l="Alta">
                                        {formatFechaCorta(v.alta)}
                                        <div className="vb-f">{v.creado_por}</div>
                                    </td>
                                </tr>
                            ))
                        ) : (
                            <tr>
                                <td colSpan={5}>Sin usuarios activos.</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            <h3>Bajas y vencidos</h3>
            <div className="vb-table-wrap">
                <table className="vb-m">
                    <thead>
                        <tr>
                            <th>Nombre</th>
                            <th>Grupo</th>
                            <th>IP</th>
                            <th>Estado</th>
                            <th>Notas</th>
                        </tr>
                    </thead>
                    <tbody>
                        {bajas.length ? (
                            bajas.map((v) => (
                                <tr key={v.id}>
                                    <td data-l="Nombre">{v.nombre}</td>
                                    <td data-l="Grupo">{v.grupo}</td>
                                    <td data-l="IP">{v.ip}</td>
                                    <td data-l="Estado">{v.estado}</td>
                                    <td data-l="Notas" className="vb-f">
                                        {v.notas}
                                    </td>
                                </tr>
                            ))
                        ) : (
                            <tr>
                                <td colSpan={5}>—</td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            <p className="vb-actions-note">{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default VpnTab;
