import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Cable, Globe, Radio, Server, Warehouse } from 'lucide-react';
import RedBusqueda from './RedBusqueda';
import RedCableView from './RedCableView';
import RedInfraView from './RedInfraView';
import RedInternetView from './RedInternetView';
import RedNavegacionView from './RedNavegacionView';
import RedServicioCard from './RedServicioCard';
import RedWifiView from './RedWifiView';
import type { ResumenData, WifiData } from './types';
import {
    AttentionRow,
    emptyBox,
    muted,
    noteFooter,
    sectionTitle,
    SubCab,
    TileButton,
} from './ui';
import {
    ACTIONS_FOOTER,
    formatMbps,
    infraResumen,
    redSubviewFromHash,
    type RedSubview,
} from './utils';

interface Props {
    resumen: ResumenData;
    wifi: WifiData | null;
    wifiLoading: boolean;
    openIds: Record<string, boolean>;
    onToggleOpen: (id: string, open: boolean) => void;
    onRefresh?: () => void;
    refreshNonce?: number;
}

function setRedHash(sub: RedSubview) {
    const next = sub ? `red/${sub}` : 'red';
    try {
        window.history.replaceState(null, '', `#${next}`);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch {
        window.location.hash = next;
    }
}

const RedTab: React.FC<Props> = ({
    resumen,
    wifi,
    wifiLoading,
    openIds,
    onToggleOpen,
    onRefresh,
    refreshNonce = 0,
}) => {
    const [sub, setSub] = useState<RedSubview>(() =>
        typeof window !== 'undefined' ? redSubviewFromHash() : ''
    );

    useEffect(() => {
        const onHash = () => setSub(redSubviewFromHash());
        window.addEventListener('hashchange', onHash);
        return () => window.removeEventListener('hashchange', onHash);
    }, []);

    const goSub = useCallback((next: RedSubview) => {
        setSub(next);
        setRedHash(next);
        window.scrollTo(0, 0);
    }, []);

    const inventario = useMemo(() => resumen.inventario || [], [resumen.inventario]);
    const estados = useMemo(() => resumen.estados_red || [], [resumen.estados_red]);

    const wans = useMemo(
        () =>
            estados
                .filter((e) => e.grupo === 'wan')
                .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre))),
        [estados]
    );
    const svs = useMemo(
        () =>
            estados
                .filter((e) => e.grupo === 'servicio')
                .sort((a, b) => String(a.nombre).localeCompare(String(b.nombre))),
        [estados]
    );
    const wv = useMemo(() => wans.filter((w) => w.estado !== 'sin enlace'), [wans]);
    const wok = wv.filter((w) => w.estado === 'ok').length;
    const sok = svs.filter((e) => e.estado === 'ok').length;
    const scai = svs.filter((e) => e.estado === 'caído');
    const vigiladosCaidos = useMemo(
        () => inventario.filter((e) => e.vigilado && e.estado !== 'en línea'),
        [inventario]
    );
    const cab = inventario.filter(
        (e) => e.conexion !== 'wifi' && e.estado === 'en línea'
    ).length;
    const inf = infraResumen(inventario);

    const consumo = wifi?.consumo || null;
    const wcl = consumo ? consumo.reduce((t, c) => t + c.clientes, 0) : null;
    const wmb = consumo ? consumo.reduce((t, c) => t + c.mbps, 0) : null;
    const sinA = wifi?.redes
        ? wifi.redes.reduce((t, r) => t + r.sin_autorizar.length, 0)
        : 0;

    const atencion = useMemo(
        () => [
            ...wv
                .filter((w) => w.estado !== 'ok')
                .map((w) => ({
                    sub: 'internet' as RedSubview,
                    nombre: w.nombre,
                    estado: w.estado,
                })),
            ...scai.map((e) => ({
                sub: 'servicios' as RedSubview,
                nombre: e.nombre,
                estado: 'caído',
            })),
            ...vigiladosCaidos.map((e) => ({
                sub: 'cable' as RedSubview,
                nombre: e.nombre,
                estado: 'sin conexión',
            })),
        ],
        [wv, scai, vigiladosCaidos]
    );

    if (sub === 'internet') {
        const uso = Array.isArray(resumen.uso_internet) ? resumen.uso_internet : [];
        if (uso.length) {
            return (
                <div>
                    <SubCab title="Internet" onBack={() => goSub('')} />
                    <RedInternetView
                        uso={uso}
                        wv={wv}
                        wans={wans}
                        openIds={openIds}
                        onToggleOpen={onToggleOpen}
                    />
                </div>
            );
        }
        const sinEnlace = wans.filter((w) => w.estado === 'sin enlace');
        return (
            <div>
                <SubCab title="Internet" onBack={() => goSub('')} />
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
                <p className={muted}>
                    Se revisa cada 5 minutos. Avisa si una salida a internet se cae.
                </p>
                <p className={noteFooter}>{ACTIONS_FOOTER}</p>
            </div>
        );
    }

    if (sub === 'servicios') {
        return (
            <div>
                <SubCab title="Servicios" onBack={() => goSub('')} />
                {svs.map((e) => (
                    <RedServicioCard
                        key={e.clave || e.nombre}
                        estado={e}
                        open={!!openIds[`serv:${e.clave || e.nombre}`]}
                        onToggle={(o) => onToggleOpen(`serv:${e.clave || e.nombre}`, o)}
                    />
                ))}
                <p className={muted}>
                    Los puertos que no son web (escritorio remoto, bases de datos) los revisa la
                    sonda instalada en SIS3.
                </p>
                <p className={noteFooter}>{ACTIONS_FOOTER}</p>
            </div>
        );
    }

    if (sub === 'cable') {
        return (
            <RedCableView
                inventario={inventario}
                vigiladosCaidos={vigiladosCaidos}
                openIds={openIds}
                onToggleOpen={onToggleOpen}
                onBack={() => goSub('')}
                onRefresh={onRefresh}
            />
        );
    }

    if (sub === 'wifi') {
        return (
            <RedWifiView
                wifi={wifi}
                wifiLoading={wifiLoading}
                openIds={openIds}
                onToggleOpen={onToggleOpen}
                onBack={() => goSub('')}
                onRefresh={onRefresh}
            />
        );
    }

    if (sub === 'infra') {
        return (
            <RedInfraView
                inventario={inventario}
                historial={resumen.historial}
                onRefresh={onRefresh}
                onBack={() => goSub('')}
                refreshNonce={refreshNonce}
            />
        );
    }

    if (sub === 'navegacion') {
        return <RedNavegacionView onBack={() => goSub('')} refreshNonce={refreshNonce} />;
    }

    return (
        <div>
            <RedBusqueda />

            <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <TileButton
                    onClick={() => goSub('internet')}
                    icon={<Globe className="h-5 w-5" />}
                    title="Internet"
                    value={`${wok} de ${wv.length}`}
                    valueClassName={wok === wv.length ? 'text-emerald-600' : 'text-red-600'}
                    subtitle={
                        wok === wv.length
                            ? 'todas las salidas funcionan'
                            : 'hay salidas con problemas'
                    }
                />
                <TileButton
                    onClick={() => goSub('servicios')}
                    icon={<Server className="h-5 w-5" />}
                    title="Servicios"
                    value={`${sok} de ${svs.length}`}
                    valueClassName={scai.length ? 'text-red-600' : 'text-emerald-600'}
                    subtitle={scai.length ? `${scai.length} caído(s)` : 'todos funcionan'}
                />
                <TileButton
                    onClick={() => goSub('cable')}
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
                    onClick={() => goSub('infra')}
                    icon={<Warehouse className="h-5 w-5" />}
                    title="Infra"
                    value={`${inf.n} equipos`}
                    subtitle={inf.sub}
                />
                <TileButton
                    onClick={() => goSub('navegacion')}
                    icon={<BarChart3 className="h-5 w-5" />}
                    title="Navegación"
                    value="24 h"
                    subtitle="tipos de sitios y % por equipo"
                />
                <TileButton
                    onClick={() => goSub('wifi')}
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
                            key={`${p.sub}-${p.nombre}-${p.estado}`}
                            name={p.nombre}
                            estado={p.estado}
                            onClick={() => goSub(p.sub)}
                        />
                    ))}
                </>
            ) : (
                <div className={`${emptyBox} mt-3.5`}>
                    Todo funciona. Se revisa cada 5 minutos desde Omada.
                </div>
            )}

            <p className={noteFooter}>{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default RedTab;
