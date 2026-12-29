import React, { useEffect, useMemo, useRef, useState } from 'react';
import EquipoFicha from './EquipoFicha';
import type { EquiposLeerData, HistorialItem, InventarioItem, PanelEquipo } from './types';
import {
    btnSecondary,
    emptyBox,
    errorBox,
    FiltersRow,
    KpiCard,
    muted,
    noteFooter,
    pillBase,
    StatusDot,
    SubCab,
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
    INFRA_GRUPOS,
    infraFilas,
    infraGrupo,
    type InfraFiltros,
    latRb,
    normalizarMac,
    pillTonoClass,
} from './utils';

const EQUIPOS_CACHE_MS = 10 * 60_000;
const PAGINA = 80;

interface Props {
    inventario: InventarioItem[];
    historial?: HistorialItem[];
    onRefresh?: () => void;
    onBack: () => void;
    refreshNonce: number;
}

function wazuhPill(z: PanelEquipo | null): React.ReactNode {
    const wz = z?.wazuh;
    if (wz) {
        return wz.estado === 'active' ? (
            <span className={`${pillBase} bg-emerald-100 text-emerald-700`}>activo</span>
        ) : (
            <span className={`${pillBase} bg-red-100 text-red-700`}>{wz.estado}</span>
        );
    }
    if (z) {
        return <span className={`${pillBase} bg-gray-100 text-gray-600`}>sin agente</span>;
    }
    return <span className={muted}>—</span>;
}

const RedInfraView: React.FC<Props> = ({
    inventario,
    historial,
    onRefresh,
    onBack,
    refreshNonce,
}) => {
    const { data, loading, error, recargar } = usePanelLectura<EquiposLeerData>('equipos', {
        auto: true,
        cacheMs: EQUIPOS_CACHE_MS,
    });
    const nonceVisto = useRef(refreshNonce);
    const [q, setQ] = useState('');
    const [estado, setEstado] = useState<InfraFiltros['estado']>('on');
    const [wazuh, setWazuh] = useState<InfraFiltros['wazuh']>('');
    const [grupo, setGrupo] = useState('');
    const [n, setN] = useState(PAGINA);
    const [ficha, setFicha] = useState<PanelEquipo | null>(null);

    useEffect(() => {
        if (refreshNonce === nonceVisto.current) return;
        nonceVisto.current = refreshNonce;
        void recargar();
    }, [refreshNonce, recargar]);

    const equipos = data?.equipos;
    const filtros: InfraFiltros = useMemo(
        () => ({ q, estado, wazuh, grupo }),
        [q, estado, wazuh, grupo]
    );

    const filas = useMemo(
        () => infraFilas(inventario, equipos, filtros),
        [inventario, equipos, filtros]
    );

    const conteos = useMemo(() => {
        const todas = infraFilas(
            inventario,
            equipos,
            { q: '', estado: 'all', wazuh: '', grupo: '' },
            true
        );
        const c = INFRA_GRUPOS.map(() => [0, 0] as [number, number]);
        let on = 0;
        let tot = 0;
        for (const r of todas) {
            const k = infraGrupo(r.cls);
            c[k][1] += 1;
            tot += 1;
            if (r.on) {
                c[k][0] += 1;
                on += 1;
            }
        }
        return { c, on, tot };
    }, [inventario, equipos]);

    const abrirFicha = (z: PanelEquipo | null, mac: string) => {
        const found = z || buscarEquipoPorMac(equipos, mac) || null;
        if (found) setFicha(found);
    };

    if (loading && !data) {
        return (
            <div>
                <SubCab title="Infra" onBack={onBack} />
                <div className={emptyBox}>Cargando equipos…</div>
            </div>
        );
    }

    if (error && !data) {
        return (
            <div>
                <SubCab title="Infra" onBack={onBack} />
                <div className={errorBox}>{error}</div>
                <button type="button" className={btnSecondary} onClick={() => void recargar()}>
                    Reintentar
                </button>
            </div>
        );
    }

    const cards: { t: string; v: number; s: string; g: string }[] = [
        { t: 'Todos', v: conteos.on, s: `en línea de ${conteos.tot}`, g: '' },
    ];
    [1, 2, 3, 4, 5, 6, 7, 0].forEach((k) => {
        if (conteos.c[k][1] > 0 || (k < 5 && k > 0)) {
            cards.push({
                t: INFRA_GRUPOS[k],
                v: conteos.c[k][0],
                s: `en línea de ${conteos.c[k][1]}`,
                g: String(k),
            });
        }
    });

    return (
        <div>
            <SubCab title="Infra" onBack={onBack} />
            {error ? <div className={errorBox}>{error}</div> : null}

            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {cards.map((it) => (
                    <KpiCard
                        key={it.t}
                        label={it.t}
                        value={it.v}
                        hint={it.s}
                        onClick={() => {
                            setGrupo(it.g);
                            setN(PAGINA);
                        }}
                        onKeyDown={(ev) => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                                ev.preventDefault();
                                setGrupo(it.g);
                                setN(PAGINA);
                            }
                        }}
                        role="button"
                        tabIndex={0}
                        className={grupo === it.g ? 'border-red-300 ring-2 ring-red-100' : ''}
                    />
                ))}
            </div>

            <FiltersRow>
                <input
                    type="search"
                    value={q}
                    onChange={(e) => {
                        setQ(e.target.value);
                        setN(PAGINA);
                    }}
                    placeholder="Buscar por nombre, MAC, IP o puerto"
                    aria-label="Buscar por nombre, MAC, IP o puerto"
                />
                <select
                    value={estado}
                    onChange={(e) => {
                        setEstado(e.target.value as InfraFiltros['estado']);
                        setN(PAGINA);
                    }}
                    aria-label="Filtrar por estado"
                >
                    <option value="on">Activos</option>
                    <option value="off">Apagados</option>
                    <option value="all">Todos</option>
                    <option value="vig">Vigilados</option>
                </select>
                <select
                    value={wazuh}
                    onChange={(e) => {
                        setWazuh(e.target.value as InfraFiltros['wazuh']);
                        setN(PAGINA);
                    }}
                    aria-label="Filtrar por Wazuh"
                >
                    <option value="">Con y sin Wazuh</option>
                    <option value="con">Con Wazuh</option>
                    <option value="sin">Sin Wazuh</option>
                </select>
                <select
                    value={grupo}
                    onChange={(e) => {
                        setGrupo(e.target.value);
                        setN(PAGINA);
                    }}
                    aria-label="Filtrar por tipo"
                >
                    <option value="">Todos los tipos</option>
                    {INFRA_GRUPOS.map((g, i) => (
                        <option key={g} value={String(i)}>
                            {g}
                        </option>
                    ))}
                </select>
            </FiltersRow>

            <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className={muted}>
                    Mostrando {Math.min(n, filas.length)} de {filas.length}
                </span>
                <button
                    type="button"
                    className={btnSecondary}
                    onClick={() => void recargar()}
                    disabled={loading}
                >
                    Actualizar
                </button>
            </div>

            {!filas.length ? (
                <div className={emptyBox}>No hay equipos con esos filtros.</div>
            ) : (
                <TableWrap>
                    <Table>
                        <Thead>
                            <tr>
                                <Th> </Th>
                                <Th>Nombre</Th>
                                <Th>Tipo</Th>
                                <Th>IP</Th>
                                <Th>MAC</Th>
                                <Th>Switch / puerto</Th>
                                <Th>VLAN</Th>
                                <Th>Wazuh</Th>
                                <Th>Reinicio</Th>
                                <Th> </Th>
                            </tr>
                        </Thead>
                        <tbody className="md:divide-y md:divide-gray-100">
                            {filas.slice(0, n).map((r, i) => {
                                const e = r.inv;
                                const mac = e?.mac || r.equipo?.mac || '';
                                const sw = r.extra
                                    ? 'apagada, fuera de Omada'
                                    : e?.switch
                                      ? `${e.switch}${e.puerto ? ` / ${e.puerto}` : ''}`
                                      : '—';
                                const rb = r.equipo?.lat?.rb
                                    ? latRb(r.equipo.lat.rb)
                                    : null;
                                const puedeFicha = Boolean(
                                    r.equipo || buscarEquipoPorMac(equipos, mac)
                                );
                                return (
                                    <Tr
                                        key={`${mac || r.nom}-${i}`}
                                        onClick={
                                            puedeFicha
                                                ? () => abrirFicha(r.equipo, mac)
                                                : undefined
                                        }
                                    >
                                        <Td label="">
                                            <StatusDot tone={r.on ? 'ok' : 'off'} />
                                        </Td>
                                        <Td label="Nombre">
                                            <b>{r.nom || '—'}</b>
                                        </Td>
                                        <Td label="Tipo">{r.cls || '—'}</Td>
                                        <Td label="IP">{e?.ip || r.equipo?.ip || ''}</Td>
                                        <Td label="MAC" className={muted}>
                                            {mac}
                                        </Td>
                                        <Td label="Switch / puerto">{sw}</Td>
                                        <Td label="VLAN">{e?.vlan || ''}</Td>
                                        <Td label="Wazuh">{wazuhPill(r.equipo)}</Td>
                                        <Td label="Reinicio">
                                            {rb ? (
                                                <span className={pillTonoClass(rb.tono)}>
                                                    {rb.texto}
                                                </span>
                                            ) : null}
                                        </Td>
                                        <Td label="">
                                            {puedeFicha ? (
                                                <button
                                                    type="button"
                                                    className={btnSecondary}
                                                    onClick={(ev) => {
                                                        ev.stopPropagation();
                                                        abrirFicha(r.equipo, mac);
                                                    }}
                                                >
                                                    Herramientas
                                                </button>
                                            ) : null}
                                        </Td>
                                    </Tr>
                                );
                            })}
                        </tbody>
                    </Table>
                </TableWrap>
            )}

            {filas.length > n ? (
                <p>
                    <button
                        type="button"
                        className={btnSecondary}
                        onClick={() => setN((prev) => prev + PAGINA)}
                    >
                        Mostrar más
                    </button>
                </p>
            ) : null}

            <p className={noteFooter}>{ACTIONS_FOOTER}</p>

            {ficha ? (
                <EquipoFicha
                    equipo={ficha}
                    inv={
                        ficha.mac
                            ? inventario.find(
                                  (x) => normalizarMac(x.mac) === normalizarMac(ficha.mac)
                              )
                            : null
                    }
                    historial={historial}
                    onRefresh={onRefresh}
                    onClose={() => setFicha(null)}
                />
            ) : null}
        </div>
    );
};

export default RedInfraView;
