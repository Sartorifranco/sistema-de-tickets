import React, { useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import AlertaCard from './AlertaCard';
import type { Conocimiento, ResumenData } from './types';
import {
    btnSecondary,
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
    extractErrorMessage,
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
    const [recientes, setRecientes] = useState<number[]>([]);
    const [quitandoId, setQuitandoId] = useState<number | null>(null);

    const quitarConocimiento = async (k: Conocimiento) => {
        if (quitandoId != null) return;
        const caso = k.descripcion || `regla ${k.regla}`;
        if (!window.confirm(`¿Volver a avisar de este caso? (${caso})`)) return;
        const texto = `${k.descripcion || ''} · ${k.equipo === '*' ? 'todos los equipos' : k.equipo}`;
        setQuitandoId(k.id);
        try {
            await api.post('/api/network-ops/acciones/conocimiento-quitar', {
                id: k.id,
                texto,
            });
            toast.success('Listo: se vuelve a avisar');
            onRefresh?.();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setQuitandoId(null);
        }
    };

    const handleEstadoChange = (newEstado: string) => {
        setEstado(newEstado);
        setRecientes([]);
    };

    const handleEstadoCambiado = (id: number) => {
        setRecientes((prev) => (prev.includes(id) ? prev : [...prev, id]));
    };

    const { filtradas, haySoloRecientes } = useMemo(() => {
        const rawList = resumen.alertas || [];
        const qTrim = q.trim().toLowerCase();
        const qNum = qTrim.replace(/[#\s]/g, '');
        const qDigits = /^\d+$/.test(qNum) ? qNum : null;

        const cumpleGravedadYBusqueda = (a: (typeof rawList)[number]) => {
            if (grav && a.gravedad !== grav) return false;
            if (!qTrim) return true;
            const textoMatch = `${a.pc} ${a.titulo} ${a.que_paso}`.toLowerCase().includes(qTrim);
            const numMatch =
                qDigits != null &&
                (String(a.id) === qDigits || (a.ticket_id != null && String(a.ticket_id) === qDigits));
            return textoMatch || numMatch;
        };

        const cumpleEstado = (a: (typeof rawList)[number]) => {
            if (estado === 'abiertas') return alertaAbierta(a);
            if (estado) return a.estado === estado;
            return true;
        };

        const filtradasBase = rawList.filter((a) => cumpleEstado(a) && cumpleGravedadYBusqueda(a));
        const baseIds = new Set(filtradasBase.map((a) => a.id));
        const adicionales = rawList.filter(
            (a) => recientes.includes(a.id) && !baseIds.has(a.id) && cumpleGravedadYBusqueda(a)
        );

        const combined = [...filtradasBase, ...adicionales];
        const ordenadas = ordenarAlertas(combined);

        return { filtradas: ordenadas, haySoloRecientes: adicionales.length > 0 };
    }, [resumen.alertas, estado, grav, q, recientes]);

    const conocimiento = resumen.conocimiento || [];

    return (
        <div>
            <FiltersRow>
                <select value={estado} onChange={(e) => handleEstadoChange(e.target.value)}>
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
                    placeholder="Buscar equipo, texto o número…"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    className="sm:min-w-[16rem]"
                />
            </FiltersRow>

            <div className="mb-2 flex items-center justify-between">
                <span className={muted}>{filtradas.length} alerta(s)</span>
            </div>

            {haySoloRecientes && (
                <p className={`${muted} mb-2`}>
                    Las alertas que acabás de cambiar siguen visibles hasta que cambies el filtro.
                </p>
            )}

            {filtradas.length ? (
                filtradas.map((a) => (
                    <AlertaCard
                        key={a.id}
                        alerta={a}
                        open={!!openIds[`alerta:${a.id}`]}
                        onToggle={(o) => onToggleOpen(`alerta:${a.id}`, o)}
                        ticketBasePath={ticketBasePath}
                        onRefresh={onRefresh}
                        onEstadoCambiado={handleEstadoCambiado}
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
                                <Th> </Th>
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
                                    <Td label="">
                                        <button
                                            type="button"
                                            className={btnSecondary}
                                            disabled={quitandoId != null}
                                            onClick={() => void quitarConocimiento(k)}
                                        >
                                            {quitandoId === k.id ? 'Quitando…' : 'Volver a avisar'}
                                        </button>
                                    </Td>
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
