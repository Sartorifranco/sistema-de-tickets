import React, { useMemo } from 'react';
import type { ResumenData } from './types';
import { ACTIONS_FOOTER, formatFecha, grupoBloqueos } from './utils';

interface Props {
    resumen: ResumenData;
    openIds: Record<string, boolean>;
    onToggleOpen: (id: string, open: boolean) => void;
}

const BloqueosTab: React.FC<Props> = ({ resumen, openIds, onToggleOpen }) => {
    const grupos = useMemo(() => grupoBloqueos(resumen.bloqueos || []), [resumen.bloqueos]);
    const activos = grupos.filter((b) => b.estado === 'bloqueado');
    const historial = grupos.filter((b) => b.estado !== 'bloqueado');
    const histOpen = openIds['sec:historial-bloqueos'] ?? true;

    return (
        <div>
            <div className="vb-cards">
                <div className="vb-card">
                    <div
                        className="vb-v"
                        style={{ color: activos.length ? 'var(--vb-da)' : 'var(--vb-ok)' }}
                    >
                        {activos.length}
                    </div>
                    <div className="vb-t">Bloqueos activos</div>
                </div>
                <div className="vb-card">
                    <div className="vb-v" style={{ color: 'var(--vb-tx)' }}>
                        {grupos.length}
                    </div>
                    <div className="vb-t">Bloqueos en el historial</div>
                </div>
            </div>

            <p className="vb-f">
                Wazuh bloquea una IP en el firewall del equipo cuando ve muchos inicios de sesión
                fallidos desde afuera de la red, y la desbloquea solo a la hora. Los equipos de la
                red interna y la VPN no se bloquean.
            </p>

            <h3>Activos</h3>
            {activos.length ? (
                <div className="vb-table-wrap">
                    <table className="vb-m">
                        <thead>
                            <tr>
                                <th>Equipo que bloqueó</th>
                                <th>IP bloqueada</th>
                                <th>Usuario que falló</th>
                                <th>Desde</th>
                            </tr>
                        </thead>
                        <tbody>
                            {activos.map((b) => (
                                <tr key={`${b.agente}|${b.ip}|${b.id}`}>
                                    <td data-l="Equipo">
                                        <b>{b.agente}</b>
                                    </td>
                                    <td data-l="IP">{b.ip}</td>
                                    <td data-l="Usuario">{b.usuario_win}</td>
                                    <td data-l="Desde" className="vb-f">
                                        {formatFecha(b.fecha)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <div className="vb-vacio">No hay IPs bloqueadas en este momento.</div>
            )}

            <details
                className="vb-sec"
                open={histOpen}
                onToggle={(e) =>
                    onToggleOpen('sec:historial-bloqueos', (e.target as HTMLDetailsElement).open)
                }
            >
                <summary>Historial de bloqueos ({historial.length})</summary>
                <div className="vb-hs">
                    <div className="vb-table-wrap">
                        <table className="vb-m">
                            <thead>
                                <tr>
                                    <th>Equipo</th>
                                    <th>IP</th>
                                    <th>Usuario</th>
                                    <th>Bloqueado</th>
                                    <th>Desbloqueado</th>
                                    <th>Por</th>
                                </tr>
                            </thead>
                            <tbody>
                                {historial.length ? (
                                    historial.map((b) => (
                                        <tr key={`${b.agente}|${b.ip}|${b.id}|hist`}>
                                            <td data-l="Equipo">{b.agente}</td>
                                            <td data-l="IP">{b.ip}</td>
                                            <td data-l="Usuario">{b.usuario_win}</td>
                                            <td data-l="Bloqueado" className="vb-f">
                                                {formatFecha(b.fecha)}
                                            </td>
                                            <td data-l="Desbloqueado" className="vb-f">
                                                {formatFecha(b.hasta)}
                                            </td>
                                            <td data-l="Por" className="vb-f">
                                                {b.por || ''}
                                            </td>
                                        </tr>
                                    ))
                                ) : (
                                    <tr>
                                        <td colSpan={6}>—</td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </details>

            <p className="vb-actions-note">{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default BloqueosTab;
