import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { SitiosResumenData } from './types';
import {
    btnSecondary,
    clCard,
    emptyBox,
    errorBox,
    KpiCard,
    muted,
    noteFooter,
    sectionTitle,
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
    NAV_CAT_LISTA,
    NAV_CATG,
    NAV_EXC,
    NAV_OCIO,
    NAV_RESTO,
    navCatColor,
    navGrupo,
    nfmtNav,
    PROXIMA_ETAPA,
} from './utils';

interface Props {
    onBack: () => void;
    refreshNonce: number;
}

function deltaTexto(a: number, b: number): string {
    if (!b) return 'sin datos previos';
    const d = Math.round(((a - b) * 100) / b);
    return `${d > 0 ? '▲ +' : d < 0 ? '▼ ' : ''}${d}% vs. 24 h anteriores`;
}

const DonutNav: React.FC<{
    grupos: { k: string; v: number }[];
    total: number;
    filtro: string;
    onPick: (k: string) => void;
}> = ({ grupos, total, filtro, onPick }) => {
    const R = 78;
    const W = 26;
    const L = 2 * Math.PI * R;
    let off = 0;
    const fc = filtro ? grupos.find((g) => g.k === navGrupo(filtro)) : null;
    return (
        <svg viewBox="0 0 200 200" className="h-44 w-44 shrink-0">
            <circle cx="100" cy="100" r={R} fill="none" stroke="#f3f4f6" strokeWidth={W} />
            {grupos.map((g) => {
                const len = (g.v / total) * L;
                const gap = grupos.length > 1 ? Math.min(2, len / 2) : 0;
                const dash = `${Math.max(0, len - gap)} ${L - len + gap}`;
                const node = (
                    <circle
                        key={g.k}
                        cx="100"
                        cy="100"
                        r={R}
                        fill="none"
                        stroke={navCatColor(g.k)}
                        strokeWidth={W}
                        strokeDasharray={dash}
                        strokeDashoffset={-off}
                        transform="rotate(-90 100 100)"
                        className="cursor-pointer"
                        opacity={filtro && navGrupo(filtro) !== g.k ? 0.25 : 1}
                        onClick={() => onPick(g.k === NAV_RESTO ? '' : g.k)}
                    >
                        <title>
                            {g.k}: {nfmtNav(g.v)} visitas · {Math.round((g.v * 1000) / total) / 10}%
                        </title>
                    </circle>
                );
                off += len;
                return node;
            })}
            <text x="100" y="96" textAnchor="middle" className="fill-gray-900 text-[22px] font-bold">
                {fc ? `${Math.round((fc.v * 1000) / total) / 10}%` : nfmtNav(total)}
            </text>
            <text x="100" y="116" textAnchor="middle" className="fill-gray-500 text-[11px]">
                {fc ? filtro : 'visitas'}
            </text>
        </svg>
    );
};

const HorasChart: React.FC<{
    horas: SitiosResumenData['horas'];
    ocultarSistema: boolean;
    filtro: string;
}> = ({ horas, ocultarSistema, filtro }) => {
    const Hlist = horas || [];
    const W = 720;
    const Hh = 180;
    const pl = 34;
    const pb = 22;
    if (!Hlist.length) return <p className={muted}>Sin datos por hora.</p>;
    const bw = (W - pl) / Hlist.length;
    const vals = Hlist.map((h) => {
        const c: Record<string, number> = {};
        let t = 0;
        for (const [k, v] of Object.entries(h.cats || {})) {
            if (ocultarSistema && NAV_EXC.includes(k)) continue;
            if (filtro && k !== filtro) continue;
            const g = filtro ? k : navGrupo(k);
            c[g] = (c[g] || 0) + v;
            t += v;
        }
        return { t: h.t, c, tot: t };
    });
    const mx = Math.max(1, ...vals.map((v) => v.tot));
    const y = (v: number) => Hh - pb - (v / mx) * (Hh - pb - 8);
    const orden = filtro ? [filtro] : NAV_CATG;

    return (
        <svg viewBox={`0 0 ${W} ${Hh}`} className="h-48 w-full" preserveAspectRatio="none">
            {[0, 0.5, 1].map((f) => {
                const yy = y(mx * f);
                return (
                    <g key={f}>
                        <line x1={pl} x2={W} y1={yy} y2={yy} stroke="#e5e7eb" strokeWidth="1" />
                        <text x={pl - 6} y={yy + 4} textAnchor="end" fontSize="10" fill="#6b7280">
                            {nfmtNav(Math.round(mx * f))}
                        </text>
                    </g>
                );
            })}
            {vals.map((v, i) => {
                const x = pl + i * bw + 2;
                const w = Math.max(2, bw - 4);
                let yb = Hh - pb;
                const bars: React.ReactNode[] = [];
                for (const k of orden) {
                    const val = v.c[k];
                    if (!val) continue;
                    const hgt = (val / mx) * (Hh - pb - 8);
                    bars.push(
                        <rect
                            key={`${i}-${k}`}
                            x={x}
                            y={yb - hgt}
                            width={w}
                            height={Math.max(0, hgt - (hgt > 3 ? 1 : 0))}
                            rx="1.5"
                            fill={navCatColor(k)}
                        />
                    );
                    yb -= hgt;
                }
                return (
                    <g key={v.t}>
                        {bars}
                        {i % 3 === 0 ? (
                            <text
                                x={x + w / 2}
                                y={Hh - 6}
                                textAnchor="middle"
                                fontSize="10"
                                fill="#6b7280"
                            >
                                {new Date(v.t).toLocaleTimeString('es-AR', {
                                    hour: '2-digit',
                                    hour12: false,
                                })}
                                h
                            </text>
                        ) : null}
                    </g>
                );
            })}
        </svg>
    );
};

const CatSelect: React.FC<{ actual: string }> = ({ actual }) => (
    <select
        className="max-w-[12rem] rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700"
        value={actual}
        disabled
        title={PROXIMA_ETAPA}
        aria-label="Cambiar categoría"
        onChange={() => undefined}
    >
        {actual === 'Sin clasificar' ? <option>Sin clasificar</option> : null}
        {NAV_CAT_LISTA.map((c) => (
            <option key={c} value={c}>
                {c}
            </option>
        ))}
        {actual && actual !== 'Sin clasificar' && !NAV_CAT_LISTA.includes(actual) ? (
            <option value={actual}>{actual}</option>
        ) : null}
    </select>
);

const RedNavegacionView: React.FC<Props> = ({ onBack, refreshNonce }) => {
    const { data, loading, error, recargar } = usePanelLectura<SitiosResumenData>('sitios_resumen', {
        auto: true,
    });
    const nonceVisto = useRef(refreshNonce);
    const [filtro, setFiltro] = useState('');
    const [ocultarSistema, setOcultarSistema] = useState(false);

    useEffect(() => {
        if (refreshNonce === nonceVisto.current) return;
        nonceVisto.current = refreshNonce;
        void recargar();
    }, [refreshNonce, recargar]);

    const okCat = (c: string) => !(ocultarSistema && NAV_EXC.includes(c));

    const categorias = useMemo(
        () =>
            (data?.categorias || []).filter(
                (c) => !(ocultarSistema && NAV_EXC.includes(c.categoria))
            ),
        [data, ocultarSistema]
    );
    const T = categorias.reduce((t, c) => t + c.veces, 0) || 1;
    const TP = (data?.categorias || [])
        .filter((c) => okCat(c.categoria))
        .reduce((t, c) => t + c.prev, 0);

    const grupos = NAV_CATG.map((k) => ({
        k,
        v: categorias.filter((c) => navGrupo(c.categoria) === k).reduce((t, c) => t + c.veces, 0),
    })).filter((g) => g.v);

    const ocio = categorias
        .filter((c) => NAV_OCIO.includes(c.categoria))
        .reduce((t, c) => t + c.veces, 0);

    const sitios = (data?.sitios || []).filter(
        (s) => okCat(s.categoria) && (!filtro || s.categoria === filtro)
    );
    const sitiosDistintos = new Set(
        (data?.sitios || []).filter((s) => okCat(s.categoria)).map((s) => s.sitio)
    ).size;

    const equiposNav = (data?.equipos || [])
        .map((e) => {
            const cs = Object.entries(e.cats || {}).filter(([k]) => okCat(k));
            const t = cs.reduce((a, b) => a + b[1], 0);
            const f = filtro ? e.cats[filtro] || 0 : t;
            return { e, cs, t, f };
        })
        .filter((x) => x.t)
        .sort((a, b) => (filtro ? b.f / b.t - a.f / a.t : b.t - a.t));

    const pickFiltro = (c: string) => setFiltro((prev) => (prev === c ? '' : c));

    if (loading && !data) {
        return (
            <div>
                <SubCab title="Navegación" onBack={onBack} />
                <div className={emptyBox}>Consultando Wazuh…</div>
            </div>
        );
    }

    if (error && !data) {
        return (
            <div>
                <SubCab title="Navegación" onBack={onBack} />
                <div className={errorBox}>{error}</div>
                <button type="button" className={btnSecondary} onClick={() => void recargar()}>
                    Reintentar
                </button>
            </div>
        );
    }

    const sinClasificar = data?.sin_clasificar || [];
    const mxs = Math.max(1, ...sitios.slice(0, 12).map((s) => s.veces));

    return (
        <div>
            <SubCab title="Navegación" onBack={onBack} />
            {error ? <div className={errorBox}>{error}</div> : null}

            <div className="mb-4 flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm text-gray-800">
                    <input
                        type="checkbox"
                        checked={ocultarSistema}
                        onChange={(e) => {
                            const v = e.target.checked;
                            setOcultarSistema(v);
                            if (v && NAV_EXC.includes(filtro)) setFiltro('');
                        }}
                    />
                    Ocultar tráfico de sistema (Drive, Windows, red local, publicidad)
                </label>
                {filtro ? (
                    <button type="button" className={btnSecondary} onClick={() => setFiltro('')}>
                        ✕ {filtro}
                    </button>
                ) : null}
                <button
                    type="button"
                    className={btnSecondary}
                    onClick={() => void recargar()}
                    disabled={loading}
                >
                    Actualizar
                </button>
                <button type="button" className={btnSecondary} disabled title={PROXIMA_ETAPA}>
                    Bloquear sitios
                </button>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard label="Visitas (24 h)" value={nfmtNav(T)} hint={deltaTexto(T, TP)} />
                <KpiCard
                    label="Sitios distintos"
                    value={nfmtNav(sitiosDistintos)}
                    hint="dominios base"
                />
                <KpiCard
                    label="Equipos que miden"
                    value={(data?.equipos || []).length}
                    hint="con Wazuh y Sysmon"
                />
                <KpiCard
                    label="Ocio"
                    value={`${Math.round((ocio * 1000) / T) / 10}%`}
                    hint="redes, video, música, juegos, compras"
                />
            </div>

            <div className="mb-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className={`${clCard} p-4`}>
                    <h3 className={`${sectionTitle} mt-0`}>Por tipo de sitio</h3>
                    <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
                        <DonutNav
                            grupos={grupos}
                            total={T}
                            filtro={filtro}
                            onPick={(k) => setFiltro(k)}
                        />
                        <div className="min-w-0 flex-1 text-sm">
                            {categorias.slice(0, 14).map((c) => (
                                <button
                                    key={c.categoria}
                                    type="button"
                                    className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left ${
                                        filtro === c.categoria ? 'bg-gray-100' : 'hover:bg-gray-50'
                                    }`}
                                    onClick={() => pickFiltro(c.categoria)}
                                >
                                    <i
                                        className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                                        style={{ background: navCatColor(c.categoria) }}
                                    />
                                    <span className="min-w-0 flex-1 truncate">{c.categoria}</span>
                                    <b>{Math.round((c.veces * 1000) / T) / 10}%</b>
                                </button>
                            ))}
                        </div>
                    </div>
                    <p className={`${muted} mt-2`}>Tocá un tipo para filtrar todo.</p>
                    <div className="mt-3 flex h-3 overflow-hidden rounded-md bg-gray-100">
                        {NAV_CATG.filter((k) => grupos.find((g) => g.k === k)).map((k) => {
                            const v = grupos.find((g) => g.k === k)?.v || 0;
                            return (
                                <span
                                    key={k}
                                    title={`${k} · ${Math.round((v * 1000) / T) / 10}%`}
                                    style={{
                                        width: `${(v * 100) / T}%`,
                                        background: navCatColor(k),
                                    }}
                                />
                            );
                        })}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500">
                        {categorias.slice(0, 8).map((c) => (
                            <span key={c.categoria}>
                                <i
                                    className="mr-1 inline-block h-2 w-2 rounded-sm"
                                    style={{ background: navCatColor(c.categoria) }}
                                />
                                {c.categoria} <b>{c.pct}%</b>
                            </span>
                        ))}
                    </div>
                </div>
                <div className={`${clCard} p-4`}>
                    <h3 className={`${sectionTitle} mt-0`}>
                        Por hora{filtro ? ` · ${filtro}` : ''}
                    </h3>
                    <HorasChart
                        horas={data?.horas}
                        ocultarSistema={ocultarSistema}
                        filtro={filtro}
                    />
                </div>
            </div>

            <div className="mb-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className={`${clCard} p-4`}>
                    <h3 className={`${sectionTitle} mt-0`}>
                        Sitios más visitados{filtro ? ` · ${filtro}` : ''}
                    </h3>
                    {sitios.length ? (
                        sitios.slice(0, 12).map((s) => (
                            <div
                                key={s.sitio}
                                className="mb-1.5 grid grid-cols-[minmax(0,8rem)_1fr_3.5rem] items-center gap-2 text-sm"
                                title={`${s.sitio} · ${s.categoria} · ${nfmtNav(s.veces)} visitas en ${s.equipos} equipo(s)`}
                            >
                                <span className="truncate">{s.sitio}</span>
                                <span className="flex h-3 overflow-hidden rounded bg-gray-100">
                                    <span
                                        style={{
                                            width: `${(s.veces * 100) / mxs}%`,
                                            background: navCatColor(s.categoria),
                                        }}
                                    />
                                </span>
                                <span className="text-right text-gray-500">{nfmtNav(s.veces)}</span>
                            </div>
                        ))
                    ) : (
                        <p className={muted}>Sin visitas.</p>
                    )}
                </div>
                <div className={`${clCard} p-4`}>
                    <h3 className={`${sectionTitle} mt-0`}>
                        Por equipo{filtro ? ` · % de ${filtro}` : ''}
                    </h3>
                    {equiposNav.map((x) => (
                        <div
                            key={x.e.equipo}
                            className="mb-1.5 grid grid-cols-[minmax(0,8rem)_1fr_3.5rem] items-center gap-2 text-sm"
                        >
                            <span className="truncate">{x.e.equipo}</span>
                            <span className="flex h-3 overflow-hidden rounded bg-gray-100">
                                {filtro ? (
                                    <span
                                        title={`${x.e.equipo} · ${filtro}: ${Math.round((x.f * 1000) / x.t) / 10}%`}
                                        style={{
                                            width: `${(x.f * 100) / x.t}%`,
                                            background: navCatColor(filtro),
                                        }}
                                    />
                                ) : (
                                    NAV_CATG.map((k) => {
                                        const v = x.cs
                                            .filter((c) => navGrupo(c[0]) === k)
                                            .reduce((a, b) => a + b[1], 0);
                                        return v ? (
                                            <span
                                                key={k}
                                                title={`${x.e.equipo} · ${k}: ${Math.round((v * 1000) / x.t) / 10}% · ${nfmtNav(v)} visitas`}
                                                style={{
                                                    width: `${(v * 100) / x.t}%`,
                                                    background: navCatColor(k),
                                                }}
                                            />
                                        ) : null;
                                    })
                                )}
                            </span>
                            <span className="text-right text-gray-500">
                                {filtro ? `${Math.round((x.f * 1000) / x.t) / 10}%` : nfmtNav(x.t)}
                            </span>
                        </div>
                    ))}
                </div>
            </div>

            <details className={`${clCard} mb-3 overflow-hidden`}>
                <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-900">
                    Tabla por tipo (comparada con las 24 h anteriores)
                </summary>
                <div className="border-t border-gray-100 p-3">
                    <TableWrap>
                        <Table>
                            <Thead>
                                <tr>
                                    <Th>Tipo</Th>
                                    <Th>Visitas</Th>
                                    <Th>%</Th>
                                    <Th>24 h antes</Th>
                                    <Th>Cambio</Th>
                                </tr>
                            </Thead>
                            <tbody>
                                {categorias.map((c) => {
                                    const d = c.prev
                                        ? Math.round(((c.veces - c.prev) * 100) / c.prev)
                                        : null;
                                    return (
                                        <Tr key={c.categoria} onClick={() => pickFiltro(c.categoria)}>
                                            <Td label="Tipo">
                                                <span
                                                    className="mr-1.5 inline-block h-2 w-2 rounded-sm"
                                                    style={{ background: navCatColor(c.categoria) }}
                                                />
                                                {c.categoria}
                                            </Td>
                                            <Td label="Visitas">{nfmtNav(c.veces)}</Td>
                                            <Td label="%">
                                                {Math.round((c.veces * 1000) / T) / 10}%
                                            </Td>
                                            <Td label="24 h antes">{nfmtNav(c.prev)}</Td>
                                            <Td label="Cambio">
                                                {d == null
                                                    ? 'nuevo'
                                                    : `${d > 0 ? '▲ +' : d < 0 ? '▼ ' : ''}${d}%`}
                                            </Td>
                                        </Tr>
                                    );
                                })}
                            </tbody>
                        </Table>
                    </TableWrap>
                </div>
            </details>

            <details className={`${clCard} mb-3 overflow-hidden`}>
                <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-900">
                    Todos los sitios{filtro ? ` de ${filtro}` : ''} ({sitios.length})
                </summary>
                <div className="border-t border-gray-100 p-3">
                    <TableWrap>
                        <Table>
                            <Thead>
                                <tr>
                                    <Th>Sitio</Th>
                                    <Th>Visitas</Th>
                                    <Th>Equipos</Th>
                                    <Th>Tipo</Th>
                                </tr>
                            </Thead>
                            <tbody>
                                {sitios.slice(0, 200).map((s) => (
                                    <Tr key={s.sitio}>
                                        <Td label="Sitio">
                                            <b>{s.sitio}</b>
                                        </Td>
                                        <Td label="Visitas">{nfmtNav(s.veces)}</Td>
                                        <Td label="Equipos">{s.equipos}</Td>
                                        <Td label="Tipo">
                                            <CatSelect actual={s.categoria} />
                                        </Td>
                                    </Tr>
                                ))}
                            </tbody>
                        </Table>
                    </TableWrap>
                </div>
            </details>

            <details className={`${clCard} mb-3 overflow-hidden`} open={sinClasificar.length > 0}>
                <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-900">
                    Sin clasificar ({sinClasificar.length})
                </summary>
                <div className="border-t border-gray-100 p-3">
                    {sinClasificar.length ? (
                        <>
                            <p className={`${muted} mb-2`}>
                                La IA los clasifica cada hora. También podés elegir el tipo acá y
                                queda para todos los equipos.
                            </p>
                            <TableWrap>
                                <Table>
                                    <Thead>
                                        <tr>
                                            <Th>Sitio</Th>
                                            <Th>Visitas</Th>
                                            <Th>Tipo</Th>
                                        </tr>
                                    </Thead>
                                    <tbody>
                                        {sinClasificar.map((s) => (
                                            <Tr key={s.sitio}>
                                                <Td label="Sitio">
                                                    <b>{s.sitio}</b>
                                                </Td>
                                                <Td label="Visitas">{s.veces}</Td>
                                                <Td label="Tipo">
                                                    <CatSelect actual="Sin clasificar" />
                                                </Td>
                                            </Tr>
                                        ))}
                                    </tbody>
                                </Table>
                            </TableWrap>
                        </>
                    ) : (
                        <p className={muted}>Todos los sitios tienen tipo.</p>
                    )}
                </div>
            </details>

            <p className={muted}>
                Cuenta consultas DNS (cada vez que un equipo se conecta a un sitio), no el tiempo de
                uso. Navegadores: solo en PCs con la política del instalador 2026-12-12.1.
            </p>
            <p className={noteFooter}>{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default RedNavegacionView;
