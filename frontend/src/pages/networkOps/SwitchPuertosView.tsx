import React, { useEffect, useState } from 'react';
import api from '../../config/axiosConfig';
import type { InventarioItem, SwitchData, SwitchPuerto } from './types';
import {
    btnSecondary,
    errorBox,
    KpiCard,
    muted,
    pillBase,
    Table,
    TableWrap,
    Td,
    Th,
    Thead,
    Tr,
} from './ui';
import { extractErrorMessage, TIPOS } from './utils';

interface Props {
    equipo: InventarioItem;
    onBack: () => void;
}

function puertoBtnClass(p: SwitchPuerto): string {
    let fondo = 'bg-gray-200 text-gray-700';
    if (p.deshabilitado) fondo = 'bg-red-500 text-white';
    else if (p.lenta) fondo = 'bg-amber-400 text-gray-900';
    else if (p.activo) fondo = 'bg-emerald-500 text-white';
    const borde = p.uplink ? 'ring-2 ring-cyan-400' : '';
    return `flex h-14 w-14 flex-col items-center justify-center rounded-lg text-[10px] font-semibold leading-tight ${fondo} ${borde}`;
}

function velocidadCorta(p: SwitchPuerto): string {
    if (p.deshabilitado) return 'off';
    if (p.activo && p.velocidad) return p.velocidad;
    return '—';
}

function nombrePuerto(p: SwitchPuerto): string {
    const n = p.nombre || '';
    if (!n || n === `Port${p.puerto}`) return '';
    return n;
}

const SwitchPuertosView: React.FC<Props> = ({ equipo, onBack }) => {
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [data, setData] = useState<SwitchData | null>(null);
    const [resaltado, setResaltado] = useState<number | null>(null);

    useEffect(() => {
        let cancel = false;
        setLoading(true);
        setError(null);
        setData(null);
        setResaltado(null);
        const sitio = equipo.sitio || 'Bacar';
        void api
            .post<{ ok?: boolean; data?: SwitchData }>('/api/network-ops/acciones/switch', {
                mac: equipo.mac,
                sitio,
            })
            .then((res) => {
                if (cancel) return;
                setData(res.data?.data || {});
            })
            .catch((err) => {
                if (cancel) return;
                setError(extractErrorMessage(err));
            })
            .finally(() => {
                if (!cancel) setLoading(false);
            });
        return () => {
            cancel = true;
        };
    }, [equipo.mac, equipo.sitio]);

    const sw = data?.sw;
    const puertos = data && Array.isArray(data.puertos) ? data.puertos : [];
    const activos = puertos.filter((p) => p.activo).length;
    const lentos = puertos.filter((p) => p.lenta).length;

    const irAPuerto = (n: number) => {
        setResaltado(n);
        const el = document.getElementById(`sw-puerto-${n}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };

    return (
        <div>
            <div className="mb-4 flex items-center gap-3">
                <button type="button" className={btnSecondary} onClick={onBack}>
                    ← Volver a la red
                </button>
            </div>

            {loading ? (
                <p className={muted}>Consultando {equipo.nombre} en Omada…</p>
            ) : null}
            {error ? <div className={errorBox}>{error}</div> : null}
            {!loading && !error && !sw ? (
                <p className={muted}>El panel no devolvió datos del switch.</p>
            ) : null}

            {!loading && !error && sw ? (
                <>
                    <h2 className="mb-4 text-lg font-bold text-gray-900">
                        {sw.nombre} · {sw.modelo}
                    </h2>
                    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
                        <KpiCard
                            label="Puertos con enlace"
                            value={`${activos}/${puertos.length}`}
                        />
                        <KpiCard
                            label="Enlaces a 10 o 100 Mbps"
                            value={lentos}
                            valueClassName={lentos > 0 ? 'text-amber-600' : 'text-emerald-600'}
                        />
                        <KpiCard
                            label="CPU / memoria"
                            value={`${sw.cpu}% / ${sw.mem}%`}
                        />
                        <KpiCard label="Encendido hace" value={sw.uptime || '—'} />
                    </div>
                    {sw.uplink ? (
                        <p className={`${muted} mb-4`}>
                            Sube a: {sw.uplink} · IP {sw.ip} · firmware {sw.firmware}
                        </p>
                    ) : null}

                    <div className="mb-3 flex flex-wrap gap-2">
                        {puertos.map((p) => (
                            <button
                                key={p.puerto}
                                type="button"
                                className={puertoBtnClass(p)}
                                onClick={() => irAPuerto(p.puerto)}
                                title={`Puerto ${p.puerto}`}
                            >
                                <span>{p.puerto}</span>
                                <span>{velocidadCorta(p)}</span>
                                {p.poe ? <span>PoE</span> : null}
                            </button>
                        ))}
                    </div>
                    <p className={`${muted} mb-4`}>
                        Verde: con enlace · Amarillo: enlace lento (10 o 100 Mbps) · Gris: sin
                        enlace · Rojo: deshabilitado · Borde cian: uplink
                    </p>

                    <TableWrap>
                        <Table>
                            <Thead>
                                <Tr>
                                    <Th>Puerto</Th>
                                    <Th>Estado</Th>
                                    <Th>Conectado</Th>
                                    <Th>VLAN</Th>
                                    <Th>Tráfico</Th>
                                </Tr>
                            </Thead>
                            <tbody>
                                {puertos.map((p) => {
                                    const nombre = nombrePuerto(p);
                                    const equipos = Array.isArray(p.equipos) ? p.equipos : [];
                                    const mostrarTrafico =
                                        p.activo || Number(p.rx_gb) > 0 || Number(p.tx_gb) > 0;
                                    let pill = (
                                        <span className={`${pillBase} bg-gray-100 text-gray-600`}>
                                            sin enlace
                                        </span>
                                    );
                                    if (p.deshabilitado) {
                                        pill = (
                                            <span className={`${pillBase} bg-red-100 text-red-700`}>
                                                deshabilitado
                                            </span>
                                        );
                                    } else if (p.activo) {
                                        pill = (
                                            <span
                                                className={`${pillBase} ${
                                                    p.lenta
                                                        ? 'bg-amber-100 text-amber-700'
                                                        : 'bg-emerald-100 text-emerald-700'
                                                }`}
                                            >
                                                {p.velocidad || 'con enlace'}
                                                {p.poe ? ' · PoE' : ''}
                                            </span>
                                        );
                                    }
                                    return (
                                        <Tr
                                            key={p.puerto}
                                            id={`sw-puerto-${p.puerto}`}
                                            className={
                                                resaltado === p.puerto
                                                    ? 'bg-amber-50 md:bg-amber-50'
                                                    : ''
                                            }
                                        >
                                            <Td label="Puerto">
                                                {p.puerto}
                                                {nombre ? ` · ${nombre}` : ''}
                                                {p.uplink ? (
                                                    <span className={`block ${muted}`}>
                                                        uplink a {p.uplink}
                                                    </span>
                                                ) : null}
                                            </Td>
                                            <Td label="Estado">
                                                <div className="flex flex-wrap items-center gap-1">
                                                    {pill}
                                                    {p.bloqueado_stp ? (
                                                        <span className={muted}>
                                                            bloqueado por STP
                                                        </span>
                                                    ) : null}
                                                </div>
                                            </Td>
                                            <Td label="Conectado">
                                                {equipos.length ? (
                                                    <div className="space-y-1">
                                                        {equipos.map((eq, i) => (
                                                            <div key={eq.mac || `${eq.nombre}-${i}`}>
                                                                <b>{eq.nombre || 'sin nombre'}</b>
                                                                <span className={muted}>
                                                                    {' '}
                                                                    {TIPOS[eq.tipo] || eq.tipo}
                                                                    {eq.ip ? ` · ${eq.ip}` : ''}
                                                                    {eq.vlan != null
                                                                        ? ` · VLAN ${eq.vlan}`
                                                                        : ''}
                                                                </span>
                                                            </div>
                                                        ))}
                                                        {p.mas > 0 ? (
                                                            <span className={muted}>
                                                                y {p.mas} más
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                ) : p.activo ? (
                                                    <p className="text-amber-700">
                                                        Hay enlace pero Omada no informa qué equipo
                                                        es (puede ser un router, un switch no
                                                        administrado o un equipo sin tráfico). Ponele
                                                        nombre al puerto para identificarlo.
                                                    </p>
                                                ) : (
                                                    '—'
                                                )}
                                            </Td>
                                            <Td label="VLAN">{p.perfil || '—'}</Td>
                                            <Td label="Tráfico">
                                                {mostrarTrafico
                                                    ? `↓ ${p.rx_gb} GB · ↑ ${p.tx_gb} GB`
                                                    : '—'}
                                            </Td>
                                        </Tr>
                                    );
                                })}
                            </tbody>
                        </Table>
                    </TableWrap>
                </>
            ) : null}
        </div>
    );
};

export default SwitchPuertosView;
