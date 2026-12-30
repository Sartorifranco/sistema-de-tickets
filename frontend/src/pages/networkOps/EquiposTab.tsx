import React, { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import BarridoRed from './BarridoRed';
import EquipoFicha from './EquipoFicha';
import ProgramasBloqueadosModal from './ProgramasBloqueadosModal';
import type {
    BarridoRedData,
    EquiposLeerData,
    HistorialItem,
    InventarioItem,
    PanelEquipo,
    SeguridadData,
    SeguridadEquipo,
} from './types';
import {
    btnSecondary,
    emptyBox,
    FiltersRow,
    KpiCard,
    muted,
    noteFooter,
    pillBase,
    sectionTitle,
    Table,
    TableWrap,
    Td,
    Th,
    Thead,
    Tr,
} from './ui';
import { usePanelLectura } from './usePanelLectura';
import {
    ACTIONS_FOOTER,
    buscarEquipoPorMac,
    extractErrorMessage,
    formatFecha,
    labelTipoEquipo,
    macConSeparadores,
    normalizarMac,
    ordenTipoEquipo,
} from './utils';

const EQUIPOS_CACHE_MS = 10 * 60_000;

interface Props {
    seguridad: SeguridadData | null;
    inventario: InventarioItem[];
    historial?: HistorialItem[];
    isLoading: boolean;
    refreshNonce?: number;
    onRefresh?: () => void;
    barridoRed?: BarridoRedData | null;
}

type EquipoFila = SeguridadEquipo & {
    tipo: string;
    red: string;
};

function fichaDesdeFila(
    fila: SeguridadEquipo,
    equipos: PanelEquipo[] | undefined
): PanelEquipo | null {
    const found = buscarEquipoPorMac(equipos, fila.mac);
    if (found) return found;
    return {
        mac: fila.mac,
        sitio: fila.sitio,
        ip: fila.ip,
        nombre: fila.nombre,
        nombre_omada: fila.nombre_omada,
        sugerido: fila.sugerido,
        conectado: fila.conectado,
        trafico_mb: fila.trafico_mb,
        wazuh: fila.wazuh,
        energia: '',
        tipo: '',
    };
}

const EquiposTab: React.FC<Props> = ({
    seguridad,
    inventario,
    historial,
    isLoading,
    refreshNonce = 0,
    onRefresh,
    barridoRed,
}) => {
    const [q, setQ] = useState('');
    const [tipoFiltro, setTipoFiltro] = useState('');
    const [ficha, setFicha] = useState<PanelEquipo | null>(null);
    const [nombrando, setNombrando] = useState(false);
    const [bloqOpen, setBloqOpen] = useState(false);
    const { data: equiposData, recargar } = usePanelLectura<EquiposLeerData>('equipos', {
        auto: true,
        cacheMs: EQUIPOS_CACHE_MS,
    });
    const nonceVisto = useRef(refreshNonce);

    useEffect(() => {
        if (refreshNonce === nonceVisto.current) return;
        nonceVisto.current = refreshNonce;
        void recargar();
    }, [refreshNonce, recargar]);

    useEffect(() => {
        if (!ficha?.mac) return;
        const found = buscarEquipoPorMac(equiposData?.equipos, ficha.mac);
        if (found && found !== ficha) setFicha(found);
    }, [equiposData, ficha]);

    const invByMac = useMemo(() => {
        const m = new Map<string, InventarioItem>();
        for (const e of inventario) {
            const k = normalizarMac(e.mac);
            if (k) m.set(k, e);
        }
        return m;
    }, [inventario]);

    const invByIp = useMemo(() => {
        const m = new Map<string, InventarioItem>();
        for (const e of inventario) {
            const ip = String(e.ip || '').trim();
            if (ip) m.set(ip, e);
        }
        return m;
    }, [inventario]);

    const porTipo = useMemo(() => {
        const map = new Map<string, { total: number; enLinea: number }>();
        for (const e of inventario) {
            const t = e.tipo || '';
            const cur = map.get(t) || { total: 0, enLinea: 0 };
            cur.total += 1;
            if (e.estado === 'en línea') cur.enLinea += 1;
            map.set(t, cur);
        }
        return Array.from(map.entries())
            .map(([tipo, stats]) => ({ tipo, ...stats }))
            .sort(
                (a, b) =>
                    ordenTipoEquipo(a.tipo) - ordenTipoEquipo(b.tipo) ||
                    labelTipoEquipo(a.tipo).localeCompare(labelTipoEquipo(b.tipo), 'es')
            );
    }, [inventario]);

    const tiposDisponibles = useMemo(
        () =>
            Array.from(new Set(inventario.map((e) => e.tipo).filter(Boolean))).sort(
                (a, b) =>
                    ordenTipoEquipo(a) - ordenTipoEquipo(b) ||
                    labelTipoEquipo(a).localeCompare(labelTipoEquipo(b), 'es')
            ),
        [inventario]
    );

    const filas = useMemo((): EquipoFila[] => {
        if (!seguridad) return [];
        return (seguridad.equipos || []).map((e) => {
            const inv =
                invByMac.get(normalizarMac(e.mac)) ||
                (e.ip ? invByIp.get(String(e.ip).trim()) : undefined);
            return {
                ...e,
                tipo: inv?.tipo || '',
                red: inv?.red || '',
            };
        });
    }, [seguridad, invByMac, invByIp]);

    const lista = useMemo(() => {
        const qq = q.trim().toLowerCase();
        return filas.filter((e) => {
            if (tipoFiltro && e.tipo !== tipoFiltro) return false;
            if (!qq) return true;
            const wazuhTxt = e.wazuh
                ? `${e.wazuh.nombre} ${e.wazuh.estado} ${e.wazuh.so}`
                : 'sin agente';
            const hay = [e.nombre, e.ip, e.mac, e.red, wazuhTxt]
                .join(' ')
                .toLowerCase();
            return hay.includes(qq);
        });
    }, [filas, q, tipoFiltro]);

    const sugeridos = useMemo(() => {
        const src =
            equiposData?.equipos && equiposData.equipos.length
                ? equiposData.equipos
                : seguridad?.equipos || [];
        return src.filter((e) => e.sugerido);
    }, [equiposData, seguridad]);

    const cargarNombres = async () => {
        if (!sugeridos.length || nombrando) return;
        if (
            !window.confirm(
                `Cargar en Omada el nombre de ${sugeridos.length} equipos tomado de Wazuh?`
            )
        ) {
            return;
        }
        setNombrando(true);
        try {
            const res = await api.post<{ ok?: boolean; data?: { cambiados?: number } }>(
                '/api/network-ops/acciones/nombrar',
                {
                    nombres: sugeridos.map((e) => ({
                        mac: macConSeparadores(e.mac),
                        nombre: e.sugerido,
                        sitio: e.sitio || 'Bacar',
                    })),
                }
            );
            const cambiados = res.data?.data?.cambiados;
            toast.success(`${cambiados ?? 0} nombres cargados en Omada`);
            await recargar();
            onRefresh?.();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setNombrando(false);
        }
    };

    if (isLoading && !seguridad) {
        return <div className={emptyBox}>Consultando Omada y Wazuh…</div>;
    }
    if (!seguridad) {
        return <div className={emptyBox}>Sin datos de equipos.</div>;
    }

    const R = seguridad.resumen;

    return (
        <div>
            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                    { t: 'Equipos en la red', v: R.total, c: 'text-gray-900' },
                    { t: 'Con Wazuh', v: R.con_wazuh, c: 'text-emerald-600' },
                    { t: 'Sin Wazuh', v: R.total - R.con_wazuh, c: 'text-amber-600' },
                    { t: 'Sin nombre', v: R.sin_nombre, c: 'text-red-600' },
                ].map((x) => (
                    <KpiCard key={x.t} label={x.t} value={x.v} valueClassName={x.c} />
                ))}
            </div>

            {porTipo.length > 0 ? (
                <>
                    <h3 className={sectionTitle}>Por tipo de equipo</h3>
                    <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                        {porTipo.map((x) => (
                            <KpiCard
                                key={x.tipo || 'sin-tipo'}
                                label={labelTipoEquipo(x.tipo)}
                                value={x.total}
                                hint={`${x.enLinea} en línea`}
                            />
                        ))}
                    </div>
                </>
            ) : null}

            <div className="mb-4 flex flex-wrap gap-2">
                <button
                    type="button"
                    className={btnSecondary}
                    onClick={() => void recargar()}
                    disabled={nombrando}
                >
                    Actualizar
                </button>
                {sugeridos.length ? (
                    <button
                        type="button"
                        className={btnSecondary}
                        onClick={() => void cargarNombres()}
                        disabled={nombrando}
                    >
                        {nombrando
                            ? 'Cargando…'
                            : `Cargar ${sugeridos.length} nombres en Omada`}
                    </button>
                ) : null}
            </div>

            <FiltersRow>
                <input
                    type="search"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Buscar nombre, IP, MAC, red, Wazuh…"
                    aria-label="Buscar equipos"
                />
                <select
                    value={tipoFiltro}
                    onChange={(e) => setTipoFiltro(e.target.value)}
                    aria-label="Filtrar por tipo"
                >
                    <option value="">Todos</option>
                    {tiposDisponibles.map((t) => (
                        <option key={t} value={t}>
                            {labelTipoEquipo(t)}
                        </option>
                    ))}
                </select>
            </FiltersRow>
            <div className="mb-4">
                <button type="button" className={btnSecondary} onClick={() => setBloqOpen(true)}>
                    Programas bloqueados
                </button>
            </div>

            <h3 className={`${sectionTitle} mt-0`}>Equipos ({lista.length})</h3>

            <TableWrap>
                <Table>
                    <Thead>
                        <tr>
                            <Th>IP</Th>
                            <Th>Nombre</Th>
                            <Th>MAC</Th>
                            <Th>Conectado</Th>
                            <Th>Wazuh</Th>
                            <Th>Tráfico</Th>
                        </tr>
                    </Thead>
                    <tbody className="md:divide-y md:divide-gray-100">
                        {lista.map((e) => (
                            <Tr
                                key={e.mac || e.ip}
                                onClick={() => setFicha(fichaDesdeFila(e, equiposData?.equipos))}
                            >
                                <Td label="IP">{e.ip}</Td>
                                <Td label="Nombre">
                                    {e.nombre ? (
                                        e.nombre
                                    ) : (
                                        <span className={muted}>sin nombre</span>
                                    )}
                                    {e.sugerido ? (
                                        <div className={muted}>se puede cargar en Omada</div>
                                    ) : null}
                                </Td>
                                <Td label="MAC" className={muted}>
                                    {e.mac || '—'}
                                </Td>
                                <Td label="Conectado">
                                    {e.conectado ? (
                                        <span className={`${pillBase} bg-emerald-100 text-emerald-700`}>
                                            conectado
                                        </span>
                                    ) : (
                                        <span className={`${pillBase} bg-gray-100 text-gray-600`}>
                                            sin actividad
                                        </span>
                                    )}
                                </Td>
                                <Td label="Wazuh">
                                    {e.wazuh ? (
                                        <>
                                            <span
                                                className={
                                                    e.wazuh.estado === 'active'
                                                        ? `${pillBase} bg-emerald-100 text-emerald-700`
                                                        : `${pillBase} bg-red-100 text-red-700`
                                                }
                                            >
                                                {e.wazuh.estado === 'active'
                                                    ? 'activo'
                                                    : e.wazuh.estado}
                                            </span>
                                            <div className={muted}>{e.wazuh.so}</div>
                                            <div className={muted}>
                                                última conexión {formatFecha(e.wazuh.ultimo)}
                                            </div>
                                        </>
                                    ) : (
                                        <span className={`${pillBase} bg-amber-100 text-amber-700`}>
                                            sin agente
                                        </span>
                                    )}
                                </Td>
                                <Td label="Tráfico" className={muted}>
                                    {e.trafico_mb
                                        ? `${e.trafico_mb.toLocaleString('es-AR')} MB`
                                        : '—'}
                                </Td>
                            </Tr>
                        ))}
                    </tbody>
                </Table>
            </TableWrap>

            {lista.length === 0 ? (
                <div className={emptyBox}>Ningún equipo coincide con el filtro.</div>
            ) : null}

            <BarridoRed barrido={barridoRed} />

            <p className={noteFooter}>{ACTIONS_FOOTER}</p>

            <ProgramasBloqueadosModal open={bloqOpen} onClose={() => setBloqOpen(false)} />

            {ficha ? (
                <EquipoFicha
                    equipo={ficha}
                    inv={invByMac.get(normalizarMac(ficha.mac))}
                    historial={historial}
                    onRefresh={onRefresh}
                    onClose={() => setFicha(null)}
                />
            ) : null}
        </div>
    );
};

export default EquiposTab;
