import React, { useMemo, useState } from 'react';
import RedWifiSerie from './RedWifiSerie';
import type { WifiConsumo, WifiConsumoTop, WifiData } from './types';
import { ACTIONS_FOOTER, formatFecha, formatMbps, limTxt } from './utils';

interface Props {
    wifi: WifiData | null;
    wifiLoading: boolean;
    openIds: Record<string, boolean>;
    onToggleOpen: (id: string, open: boolean) => void;
    onBack: () => void;
}

type OrdMode = 'ahora' | 'total';

function eqOrdenados(top: WifiConsumoTop[], ord: OrdMode): WifiConsumoTop[] {
    return top.slice().sort((a, b) =>
        ord === 'total' ? b.gb - a.gb : b.mbps - a.mbps || b.gb - a.gb
    );
}

const RedWifiView: React.FC<Props> = ({
    wifi,
    wifiLoading,
    openIds,
    onToggleOpen,
    onBack,
}) => {
    const [eqOrd, setEqOrd] = useState<Record<string, OrdMode>>({});
    const [eqTodos, setEqTodos] = useState<Record<string, boolean>>({});

    const consumo = wifi?.consumo || [];
    const redes = wifi?.redes || [];
    const bloqueados = wifi?.bloqueados || [];
    const pendientes = wifi?.pendientes || [];

    if (wifiLoading && !wifi) {
        return (
            <div>
                <div className="vb-rvcab">
                    <button type="button" className="vb-btn vb-btn-s" onClick={onBack}>
                        ← Red
                    </button>
                    <h2>Wi-Fi</h2>
                </div>
                <div className="vb-vacio">Consultando Omada…</div>
            </div>
        );
    }

    if (!wifi) {
        return (
            <div>
                <div className="vb-rvcab">
                    <button type="button" className="vb-btn vb-btn-s" onClick={onBack}>
                        ← Red
                    </button>
                    <h2>Wi-Fi</h2>
                </div>
                <div className="vb-vacio">Sin datos de Wi-Fi.</div>
            </div>
        );
    }

    return (
        <div>
            <div className="vb-rvcab">
                <button type="button" className="vb-btn vb-btn-s" onClick={onBack}>
                    ← Red
                </button>
                <h2>Wi-Fi</h2>
            </div>

            <div className="vb-cards">
                {consumo.slice(0, 4).map((c) => (
                    <div key={c.ssid} className="vb-card">
                        <div className="vb-v">{formatMbps(c.mbps)}</div>
                        <div className="vb-t">
                            {c.ssid} · {c.clientes} equipos
                        </div>
                    </div>
                ))}
                <div
                    className="vb-card"
                    style={{ cursor: 'pointer' }}
                    onClick={() => {
                        onToggleOpen('sec:wifi-bloqueados', true);
                        requestAnimationFrame(() => {
                            document.getElementById('secbloq')?.scrollIntoView({
                                behavior: 'smooth',
                                block: 'start',
                            });
                        });
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            onToggleOpen('sec:wifi-bloqueados', true);
                        }
                    }}
                    role="button"
                    tabIndex={0}
                >
                    <div className="vb-v" style={{ color: 'var(--vb-da)' }}>
                        {bloqueados.length}
                    </div>
                    <div className="vb-t">Bloqueados · ver</div>
                </div>
            </div>

            {pendientes.length ? (
                <div className="vb-wfred" style={{ borderColor: 'var(--vb-wa)' }}>
                    <b style={{ color: 'var(--vb-wa)' }}>
                        Pendientes de aprobación ({pendientes.length})
                    </b>
                    <p className="vb-f">
                        Se registraron en la red del personal pero sus datos no coinciden con la
                        lista de sueldos.
                    </p>
                    {pendientes.map((p) => (
                        <div key={p.id || `${p.mac}-${p.fecha}`} className="vb-wfit">
                            <div>
                                <b>{p.nombre}</b>
                                {p.equipo ? (
                                    <span className="vb-eqd"> · {p.equipo}</span>
                                ) : null}
                                <br />
                                <span className="vb-f">
                                    {p.detalle || ''}
                                    {p.detalle ? <br /> : null}
                                    {p.mac} · {p.ssid} · {formatFecha(p.fecha)}
                                </span>
                            </div>
                        </div>
                    ))}
                </div>
            ) : null}

            <h3>Redes</h3>
            {consumo.map((c) => (
                <SsidSection
                    key={c.ssid}
                    c={c}
                    open={!!openIds[`ssid:${c.ssid}`]}
                    onToggle={(o) => onToggleOpen(`ssid:${c.ssid}`, o)}
                    ord={eqOrd[c.ssid] || 'ahora'}
                    onOrd={(o) => setEqOrd((prev) => ({ ...prev, [c.ssid]: o }))}
                    verTodos={!!eqTodos[c.ssid]}
                    onVerTodos={() => setEqTodos((prev) => ({ ...prev, [c.ssid]: true }))}
                />
            ))}

            <h3>Equipos autorizados</h3>
            {redes.map((r) => {
                const con = r.autorizados.filter((a) => a.conectado).length;
                const autOpen = openIds[`wifi-aut:${r.ssid}`] ?? false;
                return (
                    <div key={r.ssid} className="vb-wfred">
                        <div className="vb-wfcab">
                            <div>
                                <b>{r.ssid}</b> <span className="vb-f">· {r.uso}</span>
                            </div>
                            <div>
                                {r.filtro ? (
                                    <span className="vb-pill vb-e-Resuelta">Solo autorizados</span>
                                ) : (
                                    <span className="vb-pill vb-e-En">
                                        Entra cualquiera con la clave
                                    </span>
                                )}
                            </div>
                        </div>

                        {r.sin_autorizar.length ? (
                            <>
                                <p
                                    className="vb-f"
                                    style={{ color: 'var(--vb-wa)', margin: '10px 0 4px' }}
                                >
                                    Conectados sin autorización ({r.sin_autorizar.length})
                                </p>
                                {r.sin_autorizar.map((c) => (
                                    <div key={c.mac} className="vb-wfit">
                                        <div>
                                            <b>{c.nombre}</b>
                                            <br />
                                            <span className="vb-f">
                                                {c.mac}
                                                {c.ip ? ` · ${c.ip}` : ''}
                                                {c.privada ? ' · celular (MAC privada)' : ''}
                                                {c.host ? ` · se presenta como ${c.host}` : ''}
                                                {c.sin_nombre ? ' · no envía nombre' : ''}
                                            </span>
                                        </div>
                                    </div>
                                ))}
                            </>
                        ) : (
                            <p className="vb-f" style={{ margin: '10px 0 4px' }}>
                                No hay equipos sin autorizar conectados.
                            </p>
                        )}

                        <details
                            className="vb-sub"
                            open={autOpen}
                            onToggle={(e) => {
                                if (e.target !== e.currentTarget) return;
                                onToggleOpen(
                                    `wifi-aut:${r.ssid}`,
                                    (e.currentTarget as HTMLDetailsElement).open
                                );
                            }}
                        >
                            <summary>
                                Autorizados: {r.autorizados.length} ({con} conectados ahora)
                            </summary>
                            {r.autorizados.map((a) => (
                                <div key={a.mac} className="vb-wfit">
                                    <div>
                                        <span
                                            className={`vb-dot ${a.conectado ? 'ok' : 'gris'}`}
                                            style={{
                                                display: 'inline-block',
                                                marginRight: 7,
                                            }}
                                        />
                                        <b>{a.nombre}</b>
                                        <br />
                                        <span className="vb-f">
                                            {a.mac}
                                            {a.ip && a.conectado ? ` · ${a.ip}` : ''}
                                            {a.en_otra ? ` · ahora en ${a.en_otra}` : ''}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </details>
                    </div>
                );
            })}

            <details
                className="vb-sec"
                id="secbloq"
                open={openIds['sec:wifi-bloqueados'] ?? false}
                onToggle={(e) => {
                    if (e.target !== e.currentTarget) return;
                    onToggleOpen(
                        'sec:wifi-bloqueados',
                        (e.currentTarget as HTMLDetailsElement).open
                    );
                }}
            >
                <summary>Equipos bloqueados ({bloqueados.length})</summary>
                {bloqueados.length ? (
                    bloqueados.map((b) => (
                        <div key={b.mac} className="vb-wfit">
                            <div>
                                <b>{b.nombre || 'Sin nombre'}</b>
                                <br />
                                <span className="vb-f">
                                    {b.mac}
                                    {b.visto
                                        ? ` · visto por última vez ${formatFecha(b.visto)}`
                                        : ''}
                                </span>
                            </div>
                        </div>
                    ))
                ) : (
                    <p className="vb-f">No hay equipos bloqueados.</p>
                )}
            </details>

            <p className="vb-actions-note">{ACTIONS_FOOTER}</p>
        </div>
    );
};

interface SsidProps {
    c: WifiConsumo;
    open: boolean;
    onToggle: (open: boolean) => void;
    ord: OrdMode;
    onOrd: (o: OrdMode) => void;
    verTodos: boolean;
    onVerTodos: () => void;
}

const SsidSection: React.FC<SsidProps> = ({
    c,
    open,
    onToggle,
    ord,
    onOrd,
    verTodos,
    onVerTodos,
}) => {
    const hay = c.muestras > 0;
    const lista = useMemo(() => eqOrdenados(c.top || [], ord), [c.top, ord]);
    const key = ord === 'total' ? 'gb' : 'mbps';
    const mx = Math.max(0.1, ...lista.map((e) => e[key]));
    const ver = verTodos ? lista : lista.slice(0, 15);

    return (
        <details
            className="vb-ssid"
            open={open}
            onToggle={(e) => {
                if (e.target !== e.currentTarget) return;
                onToggle((e.currentTarget as HTMLDetailsElement).open);
            }}
        >
            <summary>
                <div>
                    <b>{c.ssid}</b>
                    {c.oculta ? <span className="vb-f"> (oculta)</span> : null}
                </div>
                <div className="vb-ssnum">
                    <span>
                        <b>{c.clientes}</b> equipos
                    </span>
                    <span>
                        <b>{formatMbps(c.mbps)}</b> ahora
                    </span>
                    {hay ? (
                        <span>
                            pico 24 h <b>{formatMbps(c.pico24)}</b>
                        </span>
                    ) : null}
                </div>
                <div className="vb-f">
                    Por equipo: {limTxt(c.lim_equipo)} · Toda la red: {limTxt(c.lim_red)}
                </div>
            </summary>
            <div className="vb-ssid-cuerpo">
                {hay ? (
                    <>
                        <p className="vb-f">
                            Consumo de las últimas 24 h (máximo cada 30 min)
                        </p>
                        <RedWifiSerie serie={c.serie || []} />
                        <dl className="vb-kv">
                            <dt>Promedio 24 h</dt>
                            <dd>{formatMbps(c.prom24)}</dd>
                            <dt>Pico 24 h</dt>
                            <dd>{formatMbps(c.pico24)}</dd>
                            <dt>Pico 7 días</dt>
                            <dd>{formatMbps(c.pico7)}</dd>
                            <dt>Máximo de equipos (7 días)</dt>
                            <dd>{c.max_clientes7}</dd>
                            <dt>Registro desde</dt>
                            <dd>{formatFecha(c.desde)}</dd>
                        </dl>
                    </>
                ) : (
                    <p className="vb-f">
                        Todavía no hay historial: se registra cada 5 minutos desde hoy.
                    </p>
                )}

                {!lista.length ? (
                    <p className="vb-f">No hay equipos conectados.</p>
                ) : (
                    <>
                        <div className="vb-limt" style={{ marginTop: 14 }}>
                            <h4 className="vb-st" style={{ margin: 0 }}>
                                Equipos conectados ({lista.length})
                            </h4>
                            <div className="vb-seg">
                                <button
                                    type="button"
                                    className={ord === 'ahora' ? 'on' : ''}
                                    onClick={() => onOrd('ahora')}
                                >
                                    Consumo ahora
                                </button>
                                <button
                                    type="button"
                                    className={ord === 'total' ? 'on' : ''}
                                    onClick={() => onOrd('total')}
                                >
                                    Total desde que se conectó
                                </button>
                            </div>
                        </div>
                        {ver.map((e) => {
                            const v = e[key];
                            const pc = Math.max(1, Math.round((v / mx) * 100));
                            return (
                                <div key={e.mac} className="vb-eqb">
                                    <div className="vb-eqn">
                                        <b>
                                            {e.nombre}
                                            {e.host ? (
                                                <span className="vb-eqd"> · {e.host}</span>
                                            ) : e.reg &&
                                              e.reg.equipo &&
                                              e.reg.equipo !== e.nombre ? (
                                                <span className="vb-eqd"> · {e.reg.equipo}</span>
                                            ) : null}
                                        </b>
                                        <span className="vb-f">
                                            {e.mac}
                                            {e.ip ? ` · ${e.ip}` : ''}
                                            {e.privada ? ' · celular' : ''}
                                            {` · conectado hace ${e.horas} h · ↓${e.bajada_gb} GB ↑${e.subida_gb} GB`}
                                        </span>
                                        {e.sin_acceso ? (
                                            <span className="vb-f" style={{ color: 'var(--vb-wa)' }}>
                                                Sin internet:{' '}
                                                {e.reg?.nombre
                                                    ? `se le terminó el acceso de ${e.reg.nombre}, tiene que volver a completar el formulario`
                                                    : 'todavía no completó el formulario'}
                                            </span>
                                        ) : null}
                                        {e.reg && !e.sin_acceso ? (
                                            e.reg.vigente ? (
                                                <span
                                                    className="vb-f"
                                                    style={{ color: 'var(--vb-ok)' }}
                                                >
                                                    Registrado como <b>{e.reg.nombre}</b> ·{' '}
                                                    {formatFecha(e.reg.fecha)}
                                                    {e.reg.detalle ? ` · ${e.reg.detalle}` : ''}
                                                </span>
                                            ) : (
                                                <span
                                                    className="vb-f"
                                                    style={{ color: 'var(--vb-wa)' }}
                                                >
                                                    Registro quitado ({e.reg.nombre}): tiene que
                                                    volver a completar el formulario
                                                </span>
                                            )
                                        ) : null}
                                    </div>
                                    <div className="vb-eqbar">
                                        <div style={{ width: `${pc}%` }} />
                                    </div>
                                    <div className="vb-eqv">
                                        {key === 'gb' ? `${v} GB` : formatMbps(v)}
                                    </div>
                                </div>
                            );
                        })}
                        {!verTodos && lista.length > 15 ? (
                            <p>
                                <button
                                    type="button"
                                    className="vb-btn vb-btn-s"
                                    onClick={onVerTodos}
                                >
                                    Ver los {lista.length}
                                </button>
                            </p>
                        ) : null}
                    </>
                )}
            </div>
        </details>
    );
};

export default RedWifiView;
