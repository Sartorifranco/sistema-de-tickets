import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Cable, Globe, Radio, Server } from 'lucide-react';
import RedCableView from './RedCableView';
import RedServicioCard from './RedServicioCard';
import RedWifiView from './RedWifiView';
import type { ResumenData, WifiData } from './types';
import {
    ACTIONS_FOOTER,
    formatMbps,
    redSubviewFromHash,
    type RedSubview,
} from './utils';

interface Props {
    resumen: ResumenData;
    wifi: WifiData | null;
    wifiLoading: boolean;
    openIds: Record<string, boolean>;
    onToggleOpen: (id: string, open: boolean) => void;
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

    const inventario = resumen.inventario || [];
    const estados = resumen.estados_red || [];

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
        const sinEnlace = wans.filter((w) => w.estado === 'sin enlace');
        return (
            <div>
                <div className="vb-rvcab">
                    <button type="button" className="vb-btn vb-btn-s" onClick={() => goSub('')}>
                        ← Red
                    </button>
                    <h2>Internet</h2>
                </div>
                {wv.map((e) => (
                    <RedServicioCard
                        key={e.clave || e.nombre}
                        estado={e}
                        open={!!openIds[`serv:${e.clave || e.nombre}`]}
                        onToggle={(o) => onToggleOpen(`serv:${e.clave || e.nombre}`, o)}
                    />
                ))}
                {sinEnlace.length ? (
                    <p className="vb-f">
                        Puertos WAN sin cable: {sinEnlace.map((w) => w.nombre).join(', ')}.
                    </p>
                ) : null}
                <p className="vb-f">
                    Se revisa cada 5 minutos. Avisa si una salida a internet se cae.
                </p>
                <p className="vb-actions-note">{ACTIONS_FOOTER}</p>
            </div>
        );
    }

    if (sub === 'servicios') {
        return (
            <div>
                <div className="vb-rvcab">
                    <button type="button" className="vb-btn vb-btn-s" onClick={() => goSub('')}>
                        ← Red
                    </button>
                    <h2>Servicios</h2>
                </div>
                {svs.map((e) => (
                    <RedServicioCard
                        key={e.clave || e.nombre}
                        estado={e}
                        open={!!openIds[`serv:${e.clave || e.nombre}`]}
                        onToggle={(o) => onToggleOpen(`serv:${e.clave || e.nombre}`, o)}
                    />
                ))}
                <p className="vb-f">
                    Los puertos que no son web (escritorio remoto, bases de datos) los revisa la
                    sonda instalada en SIS3.
                </p>
                <p className="vb-actions-note">{ACTIONS_FOOTER}</p>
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
            />
        );
    }

    return (
        <div>
            <div className="vb-tiles">
                <button
                    type="button"
                    className="vb-tile"
                    onClick={() => goSub('internet')}
                >
                    <Globe className="vb-tile-ico" />
                    <div className="vb-tt">Internet</div>
                    <div
                        className="vb-tv"
                        style={{
                            color: wok === wv.length ? 'var(--vb-ok)' : 'var(--vb-da)',
                        }}
                    >
                        {wok} de {wv.length}
                    </div>
                    <div className="vb-ts">
                        {wok === wv.length
                            ? 'todas las salidas funcionan'
                            : 'hay salidas con problemas'}
                    </div>
                </button>
                <button
                    type="button"
                    className="vb-tile"
                    onClick={() => goSub('servicios')}
                >
                    <Server className="vb-tile-ico" />
                    <div className="vb-tt">Servicios</div>
                    <div
                        className="vb-tv"
                        style={{
                            color: scai.length ? 'var(--vb-da)' : 'var(--vb-ok)',
                        }}
                    >
                        {sok} de {svs.length}
                    </div>
                    <div className="vb-ts">
                        {scai.length ? `${scai.length} caído(s)` : 'todos funcionan'}
                    </div>
                </button>
                <button type="button" className="vb-tile" onClick={() => goSub('cable')}>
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
                <button type="button" className="vb-tile" onClick={() => goSub('wifi')}>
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
                            key={`${p.sub}-${p.nombre}-${p.estado}`}
                            className="vb-wfit"
                            style={{ cursor: 'pointer' }}
                            onClick={() => goSub(p.sub)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') goSub(p.sub);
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

            <p className="vb-actions-note">{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default RedTab;
