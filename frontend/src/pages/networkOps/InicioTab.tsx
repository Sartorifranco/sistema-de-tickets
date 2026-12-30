import React, { useMemo } from 'react';
import { Cable, Globe, Radio, Server } from 'lucide-react';
import AlertaCard from './AlertaCard';
import type { NetworkOpsTab, ResumenData, WifiData } from './types';
import {
    AttentionRow,
    CollapsibleSection,
    emptyBox,
    KpiCard,
    muted,
    sectionTitle,
    Table,
    TableWrap,
    Td,
    Th,
    Thead,
    TileButton,
    Tr,
} from './ui';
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
    onRefresh?: () => void;
}

const InicioTab: React.FC<Props> = ({
    resumen,
    wifi,
    wifiLoading,
    openIds,
    onToggleOpen,
    onGoTab,
    ticketBasePath,
    onRefresh,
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
        { t: 'Alertas abiertas', v: abiertas.length, col: 'text-gray-900' },
        {
            t: 'Críticas / Altas',
            v: countG('CRÍTICA') + countG('ALTA'),
            col: 'text-red-600',
        },
        { t: 'Medias', v: countG('MEDIA'), col: 'text-amber-600' },
        { t: 'Bajas', v: countG('BAJA'), col: 'text-blue-500' },
        { t: 'Bloqueos activos', v: bloqueosActivos, col: 'text-orange-600' },
        { t: 'Usuarios VPN activos', v: vpnActivos.length, col: 'text-emerald-600' },
        { t: 'VPN vencen en 7 días', v: vpnPronto.length, col: 'text-amber-600' },
        {
            t: 'Red: vigilados caídos',
            v: vigiladosCaidos.length,
            col: vigiladosCaidos.length ? 'text-red-600' : 'text-emerald-600',
        },
        {
            t: 'Servicios caídos',
            v: serviciosCaidos.length,
            col: serviciosCaidos.length ? 'text-red-600' : 'text-emerald-600',
        },
        {
            t: 'Internet',
            v: internetFalla ? 'con fallas' : 'OK',
            col: internetFalla ? 'text-red-600' : 'text-emerald-600',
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
            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
                {cards.map((c) => (
                    <KpiCard key={c.t} label={c.t} value={c.v} valueClassName={c.col} />
                ))}
            </div>

            <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <TileButton
                    onClick={() => onGoTab('red')}
                    icon={<Globe className="h-5 w-5" />}
                    title="Internet"
                    value={`${wok} de ${wv.length}`}
                    valueClassName={wok === wv.length ? 'text-emerald-600' : 'text-red-600'}
                    subtitle={
                        wok === wv.length ? 'todas las salidas funcionan' : 'hay salidas con problemas'
                    }
                />
                <TileButton
                    onClick={() => onGoTab('red')}
                    icon={<Server className="h-5 w-5" />}
                    title="Servicios"
                    value={`${sok} de ${svs.length}`}
                    valueClassName={scai.length ? 'text-red-600' : 'text-emerald-600'}
                    subtitle={scai.length ? `${scai.length} caído(s)` : 'todos funcionan'}
                />
                <TileButton
                    onClick={() => onGoTab('red')}
                    icon={<Cable className="h-5 w-5" />}
                    title="Cable"
                    value={`${cab} equipos`}
                    valueClassName={vigiladosCaidos.length ? 'text-red-600' : 'text-gray-900'}
                    subtitle={
                        vigiladosCaidos.length
                            ? `${vigiladosCaidos.length} vigilado(s) sin conexión`
                            : 'switches, VLAN y puertos'
                    }
                />
                <TileButton
                    onClick={() => onGoTab('red')}
                    icon={<Radio className="h-5 w-5" />}
                    title="Wi-Fi"
                    value={wcl == null || wifiLoading ? '…' : `${wcl} equipos`}
                    valueClassName={sinA ? 'text-amber-600' : 'text-gray-900'}
                    subtitle={
                        wmb == null || wifiLoading
                            ? 'consumo y autorizados'
                            : `${formatMbps(wmb)} ahora${sinA ? ` · ${sinA} sin autorizar` : ''}`
                    }
                />
            </div>

            {atencion.length > 0 ? (
                <>
                    <h3 className={sectionTitle}>Requiere atención</h3>
                    {atencion.map((p) => (
                        <AttentionRow
                            key={`${p.nombre}-${p.estado}`}
                            name={p.nombre}
                            estado={p.estado}
                            onClick={() => onGoTab('red')}
                        />
                    ))}
                </>
            ) : (
                <div className={`${emptyBox} mt-3.5`}>
                    Todo funciona. Se revisa cada 5 minutos desde Omada.
                </div>
            )}

            <h3 className={sectionTitle}>Últimas alertas abiertas</h3>
            {abiertas.slice(0, 8).length ? (
                abiertas.slice(0, 8).map((a) => (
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
                <div className={emptyBox}>No hay alertas abiertas.</div>
            )}

            <CollapsibleSection
                open={histOpen}
                onToggle={(o) => onToggleOpen('sec:ultimos-movimientos', o)}
                title={`Últimos movimientos (${resumen.historial?.length || 0})`}
            >
                <TableWrap>
                    <Table>
                        <Thead>
                            <tr>
                                <Th>Fecha</Th>
                                <Th>Usuario</Th>
                                <Th>Acción</Th>
                                <Th>Sobre</Th>
                                <Th>Detalle</Th>
                            </tr>
                        </Thead>
                        <tbody className="md:divide-y md:divide-gray-100">
                            {hist.length ? (
                                hist.map((x) => (
                                    <Tr key={x.id}>
                                        <Td label="Fecha" className={muted}>
                                            {formatFecha(x.fecha)}
                                        </Td>
                                        <Td label="Usuario">{x.usuario}</Td>
                                        <Td label="Acción">{x.accion}</Td>
                                        <Td label="Sobre">{x.objeto}</Td>
                                        <Td label="Detalle" className={muted}>
                                            {x.detalle}
                                        </Td>
                                    </Tr>
                                ))
                            ) : (
                                <Tr>
                                    <td colSpan={5} className="block px-3 py-4 text-sm text-gray-500 md:table-cell">
                                        Sin movimientos.
                                    </td>
                                </Tr>
                            )}
                        </tbody>
                    </Table>
                </TableWrap>
            </CollapsibleSection>
        </div>
    );
};

export default InicioTab;
