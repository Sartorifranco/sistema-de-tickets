import React, { useMemo, useState } from 'react';
import AlertaCard from './AlertaCard';
import type { ResumenData } from './types';
import {
    emptyBox,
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
    onRefresh?: () => void;
}

const AlertasTab: React.FC<Props> = ({
    resumen,
    openIds,
    onToggleOpen,
    ticketBasePath,
    onRefresh,
}) => {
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
            <FiltersRow>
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
                    className="sm:min-w-[16rem]"
                />
            </FiltersRow>

            {filtradas.length ? (
                filtradas.map((a) => (
                    <AlertaCard
                        key={a.id}
                        alerta={a}
                        open={!!openIds[`alerta:${a.id}`]}
                        onToggle={(o) => onToggleOpen(`alerta:${a.id}`, o)}
                        ticketBasePath={ticketBasePath}
                        onRefresh={onRefresh}
                    />
                ))
            ) : (
                <div className={emptyBox}>No hay alertas con ese filtro.</div>
            )}

            <h3 className={sectionTitle}>Lo que el sistema aprendió ({conocimiento.length})</h3>
            {conocimiento.length ? (
                <TableWrap>
                    <Table>
                        <Thead>
                            <tr>
                                <Th>Caso</Th>
                                <Th>Equipo</Th>
                                <Th>Qué es</Th>
                                <Th>Cargado por</Th>
                                <Th>Vence</Th>
                                <Th>Silenció</Th>
                            </tr>
                        </Thead>
                        <tbody className="md:divide-y md:divide-gray-100">
                            {conocimiento.map((k) => (
                                <Tr key={k.id}>
                                    <Td label="Caso">
                                        <b>{k.descripcion || `Regla ${k.regla}`}</b>
                                        <div className={muted}>
                                            regla {k.regla}
                                            {k.programa ? ` · ${k.programa}` : ''}
                                        </div>
                                    </Td>
                                    <Td label="Equipo">{k.equipo === '*' ? 'Todos' : k.equipo}</Td>
                                    <Td label="Qué es">{k.motivo}</Td>
                                    <Td label="Cargado por">
                                        {k.creado_por}
                                        <div className={muted}>{formatFecha(k.fecha)}</div>
                                    </Td>
                                    <Td label="Vence" className={muted}>
                                        {String(k.vence || '').slice(0, 10)}
                                    </Td>
                                    <Td label="Silenció">{k.veces || 0} veces</Td>
                                </Tr>
                            ))}
                        </tbody>
                    </Table>
                </TableWrap>
            ) : (
                <div className={emptyBox}>
                    Todavía no hay casos aprendidos. Cuando marques una alerta como Falso positivo,
                    tildá No volver a avisar y explicá qué es en Notas.
                </div>
            )}

            <p className={noteFooter}>{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default AlertasTab;
