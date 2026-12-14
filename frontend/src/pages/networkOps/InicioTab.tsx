import React, { useMemo } from 'react';
import { Cable, Globe, Radio, Server } from 'lucide-react';
import AlertaCard from './AlertaCard';
import type { NetworkOpsTab, ResumenData, WifiData } from './types';
import {
    alertaAbierta,
    formatFecha,
    formatMbps,
    grupoBloqueos,
    vpnVenceEn7Dias,
} from './utils';

interface Props {
    resumen: ResumenData;
    wifi: WifiData | null;
    wifiLoading: boolean;
    openIds: Record<string, boolean>;
    onToggleOpen: (id: string, open: boolean) => void;
    onGoTab: (tab: NetworkOpsTab) => void;
    ticketBasePath: '/admin/tickets' | '/agent/tickets';
}

const InicioTab: React.FC<Props> = ({
    resumen,
    wifi,
    wifiLoading,
    openIds,
    onToggleOpen,
    onGoTab,
    ticketBasePath,
}) => {
    const abiertas = useMemo(
        () => (resumen.alertas || []).filter(alertaAbierta),
        [resumen.alertas]
    );
    const countG = (g: string) => abiertas.filter((a) => a.gravedad === g).length;
    const vpnActivos = (resumen.vpn || []).filter((v) => v.estado === 'activo');
    const vpnPronto = vpnActivos.filter((v) => vpnVenceEn7Dias(v.vence));
    const bloqueosActivos = grupoBloqueos(resumen.bloqueos || []).filter(
        (b) => b.estado === 'bloqueado'
    ).length;
    const inventario = resumen.inventario || [];
    const estados = resumen.estados_red || [];
    const vigiladosCaidos = inventario.filter((e) => e.vigilado && e.estado !== 'en línea');
    const serviciosCaidos = estados.filter((e) => e.grupo === 'servicio' && e.estado === 'caído');
    const internetFalla = estados.some((e) => e.grupo === 'wan' && e.estado === 'caído');

    const wans = estados
        .filter((e) => e.grupo === 'wan')
        .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
    const svs = estados
        .filter((e) => e.grupo === 'servicio')
        .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
    const wv = wans.filter((w) => w.estado !== 'sin enlace');
    const wok = wv.filter((w) => w.estado === 'ok').length;
    const sok = svs.filter((e) => e.estado === 'ok').length;
    const scai = svs.filter((e) => e.estado === 'caído');
    const cab = inventario.filter((e) => e.conexion !== 'wifi' && e.estado === 'en línea').length;

    const consumo = wifi?.consumo || null;
    const wcl = consumo ? consumo.reduce((t, c) => t + c.clientes, 0) : null;
    const wmb = consumo ? consumo.reduce((t, c) => t + c.mbps, 0) : null;
    const sinA = wifi?.redes ? wifi.redes.reduce((t, r) => t + r.sin_autorizar.length, 0) : 0;

    const cards: { t: string; v: string | number; col: string }[] = [
        { t: 'Alertas abiertas', v: abiertas.length, col: 'var(--vb-tx)' },
        {
            t: 'Críticas / Altas',
            v: countG('CRÍTICA') + countG('ALTA'),
            col: 'var(--vb-da)',
        },
        { t: 'Medias', v: countG('MEDIA'), col: 'var(--vb-wa)' },
        { t: 'Bajas', v: countG('BAJA'), col: '#93c5fd' },
        { t: 'Bloqueos activos', v: bloqueosActivos, col: 'var(--vb-or)' },
        { t: 'Usuarios VPN activos', v: vpnActivos.length, col: 'var(--vb-ok)' },
        { t: 'VPN vencen en 7 días', v: vpnPronto.length, col: 'var(--vb-wa)' },
        {
            t: 'Red: vigilados caídos',
            v: vigiladosCaidos.length,
            col: vigiladosCaidos.length ? 'var(--vb-da)' : 'var(--vb-ok)',
        },
        {
            t: 'Servicios caídos',
            v: serviciosCaidos.length,
            col: serviciosCaidos.length ? 'var(--vb-da)' : 'var(--vb-ok)',
        },
        {
            t: 'Internet',
            v: internetFalla ? 'con fallas' : 'OK',
            col: internetFalla ? 'var(--vb-da)' : 'var(--vb-ok)',
        },
    ];

    const atencion: { nombre: string; estado: string }[] = [
        ...wv.filter((w) => w.estado !== 'ok').map((w) => ({ nombre: w.nombre, estado: w.estado })),
        ...scai.map((e) => ({ nombre: e.nombre, estado: 'caído' })),
        ...vigiladosCaidos.map((e) => ({ nombre: e.nombre, estado: 'sin conexión' })),
    ];

    const hist = (resumen.historial || []).slice(0, 40);
    const histOpen = openIds['sec:ultimos-movimientos'] ?? true;

    return (
        <div>
            <div className="vb-cards">
                {cards.map((c) => (
                    <div key={c.t} className="vb-card">
                        <div className="vb-v" style={{ color: c.col }}>
                            {c.v}
                        </div>
                        <div className="vb-t">{c.t}</div>
                    </div>
                ))}
            </div>

            <div className="vb-tiles">
                <button type="button" className="vb-tile" onClick={() => onGoTab('red')}>
                    <Globe className="vb-tile-ico" />
                    <div className="vb-tt">Internet</div>
                    <div
                        className="vb-tv"
                        style={{ color: wok === wv.length ? 'var(--vb-ok)' : 'var(--vb-da)' }}
                    >
                        {wok} de {wv.length}
                    </div>
                    <div className="vb-ts">
                        {wok === wv.length ? 'todas las salidas funcionan' : 'hay salidas con problemas'}
                    </div>
                </button>
                <button type="button" className="vb-tile" onClick={() => onGoTab('red')}>
                    <Server className="vb-tile-ico" />
                    <div className="vb-tt">Servicios</div>
                    <div
                        className="vb-tv"
                        style={{ color: scai.length ? 'var(--vb-da)' : 'var(--vb-ok)' }}
                    >
                        {sok} de {svs.length}
                    </div>
                    <div className="vb-ts">
                        {scai.length ? `${scai.length} caído(s)` : 'todos funcionan'}
                    </div>
                </button>
                <button type="button" className="vb-tile" onClick={() => onGoTab('red')}>
                    <Cable className="vb-tile-ico" />
                    <div className="vb-tt">Cable</div>
                    <div
                        className="vb-tv"
                        style={{
                            color: vigiladosCaidos.length ? 'var(--vb-da)' : 'var(--vb-tx)',
                        }}
                    >
                        {cab} equipos
                    </div>
                    <div className="vb-ts">
                        {vigiladosCaidos.length
                            ? `${vigiladosCaidos.length} vigilado(s) sin conexión`
                            : 'switches, VLAN y puertos'}
                    </div>
                </button>
                <button type="button" className="vb-tile" onClick={() => onGoTab('red')}>
                    <Radio className="vb-tile-ico" />
                    <div className="vb-tt">Wi-Fi</div>
                    <div
                        className="vb-tv"
                        style={{ color: sinA ? 'var(--vb-wa)' : 'var(--vb-tx)' }}
                    >
                        {wcl == null || wifiLoading ? '…' : `${wcl} equipos`}
                    </div>
                    <div className="vb-ts">
                        {wmb == null || wifiLoading
                            ? 'consumo y autorizados'
                            : `${formatMbps(wmb)} ahora${sinA ? ` · ${sinA} sin autorizar` : ''}`}
                    </div>
                </button>
            </div>

            {atencion.length > 0 ? (
                <>
                    <h3>Requiere atención</h3>
                    {atencion.map((p) => (
                        <div
                            key={`${p.nombre}-${p.estado}`}
                            className="vb-wfit"
                            style={{ cursor: 'pointer' }}
                            onClick={() => onGoTab('red')}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') onGoTab('red');
                            }}
                            role="button"
                            tabIndex={0}
                        >
                            <div>
                                <span className="vb-dot off" />
                                <b>{p.nombre}</b>
                            </div>
                            <div className="vb-f">{p.estado} ›</div>
                        </div>
                    ))}
                </>
            ) : (
                <div className="vb-vacio" style={{ marginTop: 14 }}>
                    Todo funciona. Se revisa cada 5 minutos desde Omada.
                </div>
            )}

            <h3>Últimas alertas abiertas</h3>
            {abiertas.slice(0, 8).length ? (
                abiertas.slice(0, 8).map((a) => (
                    <AlertaCard
                        key={a.id}
                        alerta={a}
                        open={!!openIds[`alerta:${a.id}`]}
                        onToggle={(o) => onToggleOpen(`alerta:${a.id}`, o)}
                        ticketBasePath={ticketBasePath}
                    />
                ))
            ) : (
                <div className="vb-vacio">No hay alertas abiertas.</div>
            )}

            <details
                className="vb-sec"
                open={histOpen}
                onToggle={(e) =>
                    onToggleOpen('sec:ultimos-movimientos', (e.target as HTMLDetailsElement).open)
                }
            >
                <summary>Últimos movimientos ({resumen.historial?.length || 0})</summary>
                <div className="vb-hs">
                    <div className="vb-table-wrap">
                        <table className="vb-m">
                            <thead>
                                <tr>
                                    <th>Fecha</th>
                                    <th>Usuario</th>
                                    <th>Acción</th>
                                    <th>Sobre</th>
                                    <th>Detalle</th>
                                </tr>
                            </thead>
                            <tbody>
                                {hist.length ? (
                                    hist.map((x) => (
                                        <tr key={x.id}>
                                            <td data-l="Fecha" className="vb-f">
                                                {formatFecha(x.fecha)}
                                            </td>
                                            <td data-l="Usuario">{x.usuario}</td>
                                            <td data-l="Acción">{x.accion}</td>
                                            <td data-l="Sobre">{x.objeto}</td>
                                            <td data-l="Detalle" className="vb-f">
                                                {x.detalle}
                                            </td>
                                        </tr>
                                    ))
                                ) : (
                                    <tr>
                                        <td colSpan={5}>Sin movimientos.</td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </details>
        </div>
    );
};

export default InicioTab;
