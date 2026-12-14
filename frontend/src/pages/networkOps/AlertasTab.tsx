import React, { useMemo, useState } from 'react';
import AlertaCard from './AlertaCard';
import type { ResumenData } from './types';
import {
    ACTIONS_FOOTER,
    alertaAbierta,
    formatFecha,
    ordenarAlertas,
} from './utils';

interface Props {
    resumen: ResumenData;
    openIds: Record<string, boolean>;
    onToggleOpen: (id: string, open: boolean) => void;
    ticketBasePath: '/admin/tickets' | '/agent/tickets';
}

const AlertasTab: React.FC<Props> = ({ resumen, openIds, onToggleOpen, ticketBasePath }) => {
    const [estado, setEstado] = useState('abiertas');
    const [grav, setGrav] = useState('');
    const [q, setQ] = useState('');

    const filtradas = useMemo(() => {
        let l = resumen.alertas || [];
        if (estado === 'abiertas') l = l.filter(alertaAbierta);
        else if (estado) l = l.filter((a) => a.estado === estado);
        if (grav) l = l.filter((a) => a.gravedad === grav);
        if (q) {
            const qq = q.toLowerCase();
            l = l.filter((a) =>
                `${a.pc} ${a.titulo} ${a.que_paso}`.toLowerCase().includes(qq)
            );
        }
        return ordenarAlertas(l);
    }, [resumen.alertas, estado, grav, q]);

    const conocimiento = resumen.conocimiento || [];

    return (
        <div>
            <div className="vb-filtros">
                <select value={estado} onChange={(e) => setEstado(e.target.value)}>
                    <option value="abiertas">Abiertas</option>
                    <option value="">Todas</option>
                    <option value="Nueva">Nuevas</option>
                    <option value="En revisión">En revisión</option>
                    <option value="Resuelta">Resueltas</option>
                    <option value="Falso positivo">Falsos positivos</option>
                </select>
                <select value={grav} onChange={(e) => setGrav(e.target.value)}>
                    <option value="">Todas las gravedades</option>
                    <option value="CRÍTICA">CRÍTICA</option>
                    <option value="ALTA">ALTA</option>
                    <option value="MEDIA">MEDIA</option>
                    <option value="BAJA">BAJA</option>
                </select>
                <input
                    placeholder="Buscar equipo o texto…"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                />
            </div>

            {filtradas.length ? (
                filtradas.map((a) => (
                    <AlertaCard
                        key={a.id}
                        alerta={a}
                        open={!!openIds[`alerta:${a.id}`]}
                        onToggle={(o) => onToggleOpen(`alerta:${a.id}`, o)}
                        ticketBasePath={ticketBasePath}
                    />
                ))
            ) : (
                <div className="vb-vacio">No hay alertas con ese filtro.</div>
            )}

            <h3>Lo que el sistema aprendió ({conocimiento.length})</h3>
            {conocimiento.length ? (
                <div className="vb-table-wrap">
                    <table className="vb-m">
                        <thead>
                            <tr>
                                <th>Caso</th>
                                <th>Equipo</th>
                                <th>Qué es</th>
                                <th>Cargado por</th>
                                <th>Vence</th>
                                <th>Silenció</th>
                            </tr>
                        </thead>
                        <tbody>
                            {conocimiento.map((k) => (
                                <tr key={k.id}>
                                    <td data-l="Caso">
                                        <b>{k.descripcion || `Regla ${k.regla}`}</b>
                                        <div className="vb-f">
                                            regla {k.regla}
                                            {k.programa ? ` · ${k.programa}` : ''}
                                        </div>
                                    </td>
                                    <td data-l="Equipo">{k.equipo === '*' ? 'Todos' : k.equipo}</td>
                                    <td data-l="Qué es">{k.motivo}</td>
                                    <td data-l="Cargado por">
                                        {k.creado_por}
                                        <div className="vb-f">{formatFecha(k.fecha)}</div>
                                    </td>
                                    <td data-l="Vence" className="vb-f">
                                        {String(k.vence || '').slice(0, 10)}
                                    </td>
                                    <td data-l="Silenció">{k.veces || 0} veces</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : (
                <div className="vb-vacio">
                    Todavía no hay casos aprendidos. Cuando marques una alerta como Falso positivo,
                    tildá No volver a avisar y explicá qué es en Notas.
                </div>
            )}

            <p className="vb-actions-note">{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default AlertasTab;
