import React from 'react';
import RedServicioCard from './RedServicioCard';
import type { EstadoRed, UsoInternet } from './types';
import { clCard, KpiCard, muted, noteFooter, StatusDot } from './ui';
import {
    ACTIONS_FOOTER,
    formatFecha,
    formatMbUso,
    horaMinUso,
    parseUsoDias,
    parseUsoSerie,
    pillEstRed,
    statsUsoInternet,
    USO_INTERNET_CONTRATO,
    usoInternetIsp,
    usoInternetRouter,
} from './utils';

interface Props {
    uso: UsoInternet[];
    wv: EstadoRed[];
    wans: EstadoRed[];
    openIds: Record<string, boolean>;
    onToggleOpen: (id: string, open: boolean) => void;
}

function colorUso(p: number): string {
    if (p >= 80) return 'bg-red-500';
    if (p >= 50) return 'bg-amber-500';
    return 'bg-emerald-500';
}

const BarraUso: React.FC<{ v: number; cap: number }> = ({ v, cap }) => {
    const p = cap ? Math.max(0, Math.min(100, (v / cap) * 100)) : 0;
    return (
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-gray-100">
            <div className={`h-full ${colorUso(p)}`} style={{ width: `${p.toFixed(1)}%` }} />
        </div>
    );
};

const SparkUso: React.FC<{ serie: ReturnType<typeof parseUsoSerie> }> = ({ serie }) => {
    const W = 640;
    const H = 120;
    const pl = 40;
    const pr = 6;
    const pt = 8;
    const pb = 18;
    if (serie.length < 2) {
        return <p className={muted}>Todavía no hay suficientes mediciones para el gráfico.</p>;
    }
    let mx = 1;
    for (const x of serie) mx = Math.max(mx, x[1], x[2]);
    const pasos = [5, 10, 20, 30, 50, 100, 200, 300, 500, 1000];
    let top = pasos[pasos.length - 1];
    for (const p of pasos) {
        if (mx <= p) {
            top = p;
            break;
        }
    }
    const t1 = serie[serie.length - 1][0];
    const t0 = t1 - 1440;
    const X = (t: number) => pl + ((t - t0) / 1440) * (W - pl - pr);
    const Y = (v: number) => H - pb - (Math.min(v, top) / top) * (H - pb - pt);
    let d = '';
    let u = '';
    serie.forEach((x, i) => {
        const px = X(x[0]).toFixed(1);
        d += `${i ? 'L' : 'M'}${px} ${Y(x[1]).toFixed(1)}`;
        u += `${i ? 'L' : 'M'}${px} ${Y(x[2]).toFixed(1)}`;
    });
    const last = serie[serie.length - 1];
    const first = serie[0];
    const area = `${d}L${X(last[0]).toFixed(1)} ${H - pb}L${X(first[0]).toFixed(1)} ${H - pb}Z`;

    return (
        <div>
            <svg
                viewBox={`0 0 ${W} ${H}`}
                className="h-32 w-full"
                role="img"
                aria-label="Uso de las últimas 24 horas en Mbps"
            >
                {[0, 0.5, 1].map((f) => {
                    const y = Y(top * f);
                    return (
                        <g key={f}>
                            <line
                                x1={pl}
                                x2={W - pr}
                                y1={y}
                                y2={y}
                                stroke="#e5e7eb"
                                strokeWidth="1"
                            />
                            <text
                                x={pl - 5}
                                y={y + 3}
                                textAnchor="end"
                                fontSize="10"
                                fill="#6b7280"
                            >
                                {top * f}
                            </text>
                        </g>
                    );
                })}
                {[0, 1, 2, 3, 4].map((k) => {
                    const t = t0 + k * 360;
                    return (
                        <text
                            key={k}
                            x={X(t)}
                            y={H - 4}
                            textAnchor={k === 0 ? 'start' : k === 4 ? 'end' : 'middle'}
                            fontSize="10"
                            fill="#6b7280"
                        >
                            {horaMinUso(t)}
                        </text>
                    );
                })}
                <path d={area} fill="rgba(14,165,233,.16)" />
                <path d={d} fill="none" stroke="#0ea5e9" strokeWidth="1.6" />
                <path d={u} fill="none" stroke="#fb923c" strokeWidth="1.4" />
            </svg>
            <div className={`${muted} mt-1 flex flex-wrap gap-4`}>
                <span>
                    <span className="mr-1 inline-block h-0.5 w-3 bg-sky-500 align-middle" /> Bajada
                </span>
                <span>
                    <span className="mr-1 inline-block h-0.5 w-3 bg-orange-400 align-middle" /> Subida
                </span>
                <span>Mbps · últimas 24 h</span>
            </div>
        </div>
    );
};

function analisisUso(U: UsoInternet[]): { tono: 'da' | 'wa' | 'ok' | 'in'; texto: string }[] {
    const L: { tono: 'da' | 'wa' | 'ok' | 'in'; texto: string }[] = [];
    for (const r of U) {
        const isp = usoInternetIsp(r.salida);
        const cap = USO_INTERNET_CONTRATO[isp] || 0;
        const st = statsUsoInternet(parseUsoSerie(r.serie));
        if (r.estado !== 'ok') L.push({ tono: 'da', texto: `La salida ${isp} está caída.` });
        if (cap && st.n && st.pd / cap >= 0.8) {
            L.push({
                tono: 'wa',
                texto: `${isp} llegó al ${((st.pd / cap) * 100).toFixed(0)}% de su capacidad (pico de ${formatMbUso(st.pd)} Mb/s a las ${horaMinUso(st.tp)}). Si pasa seguido, conviene revisar quién consume.`,
            });
        } else if (cap && st.n >= 36 && st.pd / cap < 0.3) {
            L.push({
                tono: 'ok',
                texto: `${isp} está holgada: en lo medido nunca pasó del ${((st.pd / cap) * 100).toFixed(0)}% de lo contratado. Si hay lentitud, no es por saturación de esta salida.`,
            });
        }
        if (r.lat > 100) {
            L.push({ tono: 'wa', texto: `La latencia de ${isp} es alta (${r.lat} ms).` });
        }
        if (r.perdida > 0) {
            L.push({
                tono: 'wa',
                texto: `${isp} está perdiendo paquetes (${r.perdida} %).`,
            });
        }
    }
    const r2 = U.filter((r) => usoInternetRouter(r.salida) === 'RT02' && r.estado === 'ok');
    if (r2.length >= 2) {
        const tot = r2.reduce((a, r) => a + (Number(r.down) || 0), 0);
        if (tot > 1) {
            L.push({
                tono: 'in',
                texto: `Reparto de la bajada por RT02 ahora: ${r2
                    .map(
                        (r) =>
                            `${usoInternetIsp(r.salida)} ${(((Number(r.down) || 0) / tot) * 100).toFixed(0)}%`
                    )
                    .join(' · ')}.`,
            });
        }
        const a = r2.find((r) => usoInternetIsp(r.salida) === 'IPLAN');
        const b = r2.find((r) => usoInternetIsp(r.salida) === 'Starlink');
        if (a && b && a.lat && b.lat && b.lat > a.lat * 1.5) {
            L.push({
                tono: 'in',
                texto: `Starlink tiene más latencia que IPLAN (${b.lat} ms contra ${a.lat} ms): se nota en videollamadas y páginas que cargan muchas cosas chicas.`,
            });
        }
        L.push({
            tono: 'in',
            texto: 'Con el balanceo, cada conexión va entera por una sola salida. Un test de velocidad usa una sola línea (a veces Starlink). La suma de las dos se nota cuando hay muchos equipos descargando a la vez.',
        });
    }
    return L;
}

const CardUso: React.FC<{
    r: UsoInternet;
    open: boolean;
    onToggle: (open: boolean) => void;
}> = ({ r, open, onToggle }) => {
    const isp = usoInternetIsp(r.salida);
    const cap = USO_INTERNET_CONTRATO[isp] || 0;
    const serie = parseUsoSerie(r.serie);
    const st = statsUsoInternet(serie);
    const pc = cap ? ((Number(r.down) || 0) / cap) * 100 : 0;
    const pcp = cap ? (st.pd / cap) * 100 : 0;
    const ok = r.estado === 'ok';
    const pill = pillEstRed(r.estado);
    const dias = parseUsoDias(r.dias);
    const ds = Object.keys(dias)
        .sort()
        .reverse()
        .slice(0, 7);

    return (
        <details
            className={`${clCard} mb-3 overflow-hidden`}
            open={open}
            onToggle={(ev) => {
                if (ev.target !== ev.currentTarget) return;
                onToggle((ev.currentTarget as HTMLDetailsElement).open);
            }}
        >
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
                <StatusDot tone={ok ? 'ok' : 'off'} />
                <b className="text-base text-gray-900">{isp}</b>
                <span className={muted}>{usoInternetRouter(r.salida)}</span>
                <span className="text-sm text-gray-800">
                    ↓ <b>{formatMbUso(r.down)}</b> · ↑ <b>{formatMbUso(r.up)}</b> Mb/s
                </span>
                <span className={muted}>
                    {r.lat ? `${r.lat} ms` : ''}
                    {cap ? ` · ${pc.toFixed(0)}% de uso` : ''}
                </span>
                <span className={`ml-auto ${pill.className}`}>{pill.label}</span>
            </summary>
            <div className="border-t border-gray-100 px-4 py-3">
                <p className={muted}>
                    {r.ip || ''}
                    {cap ? ` · contratado ${cap} Mb` : ''}
                </p>
                <div className="my-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                        <p className={muted}>Bajada ahora</p>
                        <p className="text-2xl font-semibold text-gray-900">
                            {formatMbUso(r.down)} <span className={muted}>Mb/s</span>
                        </p>
                        <BarraUso v={Number(r.down) || 0} cap={cap} />
                        <p className={muted}>{cap ? `${pc.toFixed(0)}% de la capacidad` : ''}</p>
                    </div>
                    <div>
                        <p className={muted}>Subida ahora</p>
                        <p className="text-2xl font-semibold text-gray-900">
                            {formatMbUso(r.up)} <span className={muted}>Mb/s</span>
                        </p>
                        <BarraUso
                            v={Number(r.up) || 0}
                            cap={cap}
                        />
                        <p className={muted}>
                            {cap ? `${(((Number(r.up) || 0) / cap) * 100).toFixed(0)}% de la capacidad` : ''}
                        </p>
                    </div>
                    <div>
                        <p className={muted}>Latencia</p>
                        <p className="text-2xl font-semibold text-gray-900">
                            {r.lat ? r.lat : '—'} <span className={muted}>ms</span>
                        </p>
                        <p className={muted}>
                            Pérdida de paquetes: {r.perdida ? `${r.perdida} %` : '0 %'}
                        </p>
                    </div>
                </div>
                <SparkUso serie={serie} />
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    <div>
                        <p className={muted}>Promedio bajada</p>
                        <b>{formatMbUso(st.ad)} Mb/s</b>
                    </div>
                    <div>
                        <p className={muted}>Pico bajada</p>
                        <b>{formatMbUso(st.pd)} Mb/s</b>
                        <p className={muted}>
                            {st.tp
                                ? `a las ${horaMinUso(st.tp)}${cap ? ` · ${pcp.toFixed(0)}%` : ''}`
                                : ''}
                        </p>
                    </div>
                    <div>
                        <p className={muted}>Promedio subida</p>
                        <b>{formatMbUso(st.au)} Mb/s</b>
                    </div>
                    <div>
                        <p className={muted}>Pico subida</p>
                        <b>{formatMbUso(st.pu)} Mb/s</b>
                    </div>
                    <div>
                        <p className={muted}>Datos en el período</p>
                        <b>{formatMbUso(st.gd)} GB bajados</b>
                        <p className={muted}>{formatMbUso(st.gu)} GB subidos</p>
                    </div>
                </div>
                {ds.length ? (
                    <details className="mt-3">
                        <summary className="cursor-pointer text-sm font-semibold text-gray-700">
                            Consumo por día ({ds.length})
                        </summary>
                        <table className="mt-2 min-w-full text-sm">
                            <thead>
                                <tr className="text-left text-xs uppercase tracking-wide text-gray-500">
                                    <th className="py-1 pr-3">Día</th>
                                    <th className="py-1 pr-3">Bajada</th>
                                    <th className="py-1">Subida</th>
                                </tr>
                            </thead>
                            <tbody>
                                {ds.map((k) => (
                                    <tr key={k} className="border-t border-gray-100">
                                        <td className="py-1 pr-3">
                                            {k.slice(8, 10)}/{k.slice(5, 7)}
                                        </td>
                                        <td className="py-1 pr-3">{formatMbUso(dias[k].gd)} GB</td>
                                        <td className="py-1">{formatMbUso(dias[k].gu)} GB</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </details>
                ) : null}
            </div>
        </details>
    );
};

const RedInternetView: React.FC<Props> = ({ uso, wv, wans, openIds, onToggleOpen }) => {
    const U = uso.slice().sort((a, b) => String(a.salida).localeCompare(String(b.salida)));
    const sinEnlace = wans.filter((w) => w.estado === 'sin enlace');

    if (!U.length) {
        return (
            <div>
                <div className="mb-4 rounded-2xl border border-dashed border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-500">
                    Todavía no hay mediciones de uso. Se toman cada 5 minutos desde Omada.
                </div>
                {wv.map((e) => (
                    <RedServicioCard
                        key={e.clave || e.nombre}
                        estado={e}
                        open={!!openIds[`serv:${e.clave || e.nombre}`]}
                        onToggle={(o) => onToggleOpen(`serv:${e.clave || e.nombre}`, o)}
                    />
                ))}
            </div>
        );
    }

    const td = U.reduce((a, r) => a + (Number(r.down) || 0), 0);
    const tu = U.reduce((a, r) => a + (Number(r.up) || 0), 0);
    const okN = U.filter((r) => r.estado === 'ok').length;
    let mayor: { p: number; n: string } | null = null;
    for (const r of U) {
        const cap = USO_INTERNET_CONTRATO[usoInternetIsp(r.salida)] || 0;
        if (!cap) continue;
        const p = ((Number(r.down) || 0) / cap) * 100;
        if (!mayor || p > mayor.p) mayor = { p, n: usoInternetIsp(r.salida) };
    }
    const analisis = analisisUso(U);
    const nr = analisis.filter((x) => x.tono === 'da' || x.tono === 'wa').length;
    const ult = U.reduce((a, r) => (String(r.ts) > a ? String(r.ts) : a), '');
    const tonoDot = (t: string) =>
        t === 'da' ? 'bg-red-500' : t === 'wa' ? 'bg-amber-500' : t === 'ok' ? 'bg-emerald-500' : 'bg-sky-500';

    return (
        <div>
            <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard
                    label="Bajada total ahora"
                    value={`${formatMbUso(td)} Mb/s`}
                    hint="suma de todas las salidas"
                />
                <KpiCard
                    label="Subida total ahora"
                    value={`${formatMbUso(tu)} Mb/s`}
                    hint="suma de todas las salidas"
                />
                <KpiCard
                    label="Salidas funcionando"
                    value={`${okN} de ${U.length}`}
                    hint={okN === U.length ? 'todas arriba' : 'hay salidas caídas'}
                    valueClassName={okN === U.length ? 'text-emerald-600' : 'text-red-600'}
                />
                <KpiCard
                    label="Más cargada"
                    value={mayor ? `${mayor.p.toFixed(0)}%` : '—'}
                    hint={mayor ? `${mayor.n} de su capacidad` : ''}
                />
            </div>

            <details className={`${clCard} mb-3 overflow-hidden`} open>
                <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-900">
                    Análisis{' '}
                    <span className={muted}>{nr ? `${nr} para revisar` : 'sin novedades'}</span>
                </summary>
                <div className="border-t border-gray-100 px-4 py-3">
                    {analisis.length ? (
                        analisis.map((x) => (
                            <div key={x.texto} className="mt-2 flex gap-2 first:mt-0">
                                <span
                                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${tonoDot(x.tono)}`}
                                />
                                <span className="text-sm text-gray-800">{x.texto}</span>
                            </div>
                        ))
                    ) : (
                        <p className={muted}>Sin novedades.</p>
                    )}
                </div>
            </details>

            {U.map((r) => (
                <CardUso
                    key={r.salida}
                    r={r}
                    open={!!openIds[`uso:${r.salida}`]}
                    onToggle={(o) => onToggleOpen(`uso:${r.salida}`, o)}
                />
            ))}

            <details className={`${clCard} mb-3 overflow-hidden`}>
                <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-900">
                    Estado de las revisiones ({wv.length})
                </summary>
                <div className="border-t border-gray-100 px-4 py-3">
                    {wv.map((e) => (
                        <RedServicioCard
                            key={e.clave || e.nombre}
                            estado={e}
                            open={!!openIds[`serv:${e.clave || e.nombre}`]}
                            onToggle={(o) => onToggleOpen(`serv:${e.clave || e.nombre}`, o)}
                        />
                    ))}
                    {sinEnlace.length ? (
                        <p className={muted}>
                            Puertos WAN sin cable: {sinEnlace.map((w) => w.nombre).join(', ')}.
                        </p>
                    ) : null}
                </div>
            </details>

            <p className={muted}>
                Datos de Omada, una medición cada 5 minutos
                {ult ? ` (última: ${formatFecha(ult)})` : ''}. Velocidades en megabits por segundo,
                promedio de cada período de 5 minutos. Avisa si una salida a internet se cae.
            </p>
            <p className={noteFooter}>{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default RedInternetView;
