import React, { useMemo, useState } from 'react';
import type { SeguridadData } from './types';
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
        return <div className="vb-vacio">Consultando Omada y Wazuh…</div>;
    }
    if (!seguridad) {
        return <div className="vb-vacio">Sin datos de seguridad.</div>;
    }

    const R = seguridad.resumen;

    return (
        <div>
            <div className="vb-cards">
                {[
                    { t: 'Equipos en la red', v: R.total, c: 'var(--vb-tx)' },
                    { t: 'Con Wazuh', v: R.con_wazuh, c: 'var(--vb-ok)' },
                    { t: 'Sin Wazuh', v: R.total - R.con_wazuh, c: 'var(--vb-wa)' },
                    { t: 'Sin nombre', v: R.sin_nombre, c: 'var(--vb-da)' },
                ].map((x) => (
                    <div key={x.t} className="vb-card">
                        <div className="vb-v" style={{ color: x.c }}>
                            {x.v}
                        </div>
                        <div className="vb-t">{x.t}</div>
                    </div>
                ))}
            </div>

            <div className="vb-filtros" style={{ marginTop: 14 }}>
                <select value={filtro} onChange={(e) => setFiltro(e.target.value)}>
                    <option value="">Todos</option>
                    <option value="sin">Sin Wazuh</option>
                    <option value="nom">Sin nombre</option>
                    <option value="off">Wazuh desconectado</option>
                </select>
            </div>

            <div className="vb-table-wrap">
                <table className="vb-m">
                    <thead>
                        <tr>
                            <th>IP</th>
                            <th>Nombre</th>
                            <th>MAC</th>
                            <th>Conectado</th>
                            <th>Wazuh</th>
                            <th>Tráfico</th>
                        </tr>
                    </thead>
                    <tbody>
                        {lista.map((e) => (
                            <tr key={e.mac || e.ip}>
                                <td data-l="IP">{e.ip}</td>
                                <td data-l="Nombre">
                                    {e.nombre ? (
                                        e.nombre
                                    ) : (
                                        <span className="vb-f">sin nombre</span>
                                    )}
                                    {e.sugerido ? (
                                        <div className="vb-f">se puede cargar en Omada</div>
                                    ) : null}
                                </td>
                                <td data-l="MAC" className="vb-f">
                                    {e.mac || '—'}
                                </td>
                                <td data-l="Conectado">
                                    {e.conectado ? (
                                        <span className="vb-pill vb-e-Resuelta">conectado</span>
                                    ) : (
                                        <span className="vb-pill vb-e-Falso">sin actividad</span>
                                    )}
                                </td>
                                <td data-l="Wazuh">
                                    {e.wazuh ? (
                                        <>
                                            <span
                                                className={
                                                    e.wazuh.estado === 'active'
                                                        ? 'vb-pill vb-e-Resuelta'
                                                        : 'vb-pill vb-e-Nueva'
                                                }
                                            >
                                                {e.wazuh.estado === 'active'
                                                    ? 'activo'
                                                    : e.wazuh.estado}
                                            </span>
                                            <div className="vb-f">{e.wazuh.so}</div>
                                            <div className="vb-f">
                                                última conexión {formatFecha(e.wazuh.ultimo)}
                                            </div>
                                        </>
                                    ) : (
                                        <span className="vb-pill vb-e-En">sin agente</span>
                                    )}
                                </td>
                                <td data-l="Tráfico" className="vb-f">
                                    {e.trafico_mb
                                        ? `${e.trafico_mb.toLocaleString('es-AR')} MB`
                                        : '—'}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <p className="vb-actions-note">{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default SeguridadTab;
