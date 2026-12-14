import React, { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import type { InventarioItem } from './types';
import { clCard, KvDd, KvDt, KvList, muted, pillBase, StatusDot } from './ui';
import { formatFecha, TIPOS } from './utils';

interface Props {
    equipo: InventarioItem;
    inventario: InventarioItem[];
    open: boolean;
    onToggle: (open: boolean) => void;
}

const RedEquipoCard: React.FC<Props> = ({ equipo: e, inventario, open, onToggle }) => {
    const online = e.estado === 'en línea';
    const tipoLabel = TIPOS[e.tipo] || e.tipo;

    const conectados = useMemo(() => {
        if (e.tipo !== 'switch') return [];
        return inventario
            .filter((x) => x.switch === e.nombre && x.mac !== e.mac)
            .slice()
            .sort((a, b) => (Number(a.puerto) || 0) - (Number(b.puerto) || 0));
    }, [e, inventario]);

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
                <ChevronDown
                    className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
                    aria-hidden
                />
                <StatusDot tone={online ? 'ok' : 'off'} />
                <span className="min-w-0 flex-1 text-sm text-gray-900">
                    <b>{e.nombre}</b> <span className={muted}>{tipoLabel}</span>
                </span>
                <span className="font-mono text-sm font-semibold text-red-700">{e.ip}</span>
                {e.vigilado ? (
                    <span className={`${pillBase} bg-amber-100 text-amber-700`}>vigilado</span>
                ) : null}
            </summary>
            <div className="space-y-3 border-t border-gray-100 px-4 py-3">
                <details className="group" open>
                    <summary className="cursor-pointer list-none text-sm font-semibold text-gray-600 hover:text-gray-900 [&::-webkit-details-marker]:hidden">
                        Datos del equipo
                    </summary>
                    <div className="mt-2">
                        <KvList>
                            <KvDt>Estado</KvDt>
                            <KvDd>{online ? 'en línea' : 'sin conexión'}</KvDd>
                            <KvDt>MAC</KvDt>
                            <KvDd className="font-mono text-red-700">{e.mac}</KvDd>
                            <KvDt>IP</KvDt>
                            <KvDd className="font-mono text-red-700">{e.ip || '—'}</KvDd>
                            <KvDt>VLAN / red</KvDt>
                            <KvDd>
                                {e.vlan} · {e.red || ''}
                            </KvDd>
                            <KvDt>Conectado a</KvDt>
                            <KvDd>
                                {e.switch || '—'}
                                {e.puerto ? ` · puerto ${e.puerto}` : ''} ({e.conexion})
                            </KvDd>
                            <KvDt>Visto por primera vez</KvDt>
                            <KvDd>{formatFecha(e.primero_visto)}</KvDd>
                            <KvDt>Visto por última vez</KvDt>
                            <KvDd>{formatFecha(e.ultimo_visto)}</KvDd>
                            {e.nota ? (
                                <>
                                    <KvDt>Nota</KvDt>
                                    <KvDd>{e.nota}</KvDd>
                                </>
                            ) : null}
                            <KvDt>Vigilado</KvDt>
                            <KvDd>{e.vigilado ? 'sí' : 'no'}</KvDd>
                        </KvList>
                    </div>
                </details>

                {e.tipo === 'switch' ? (
                    <details className="group" open>
                        <summary className="cursor-pointer list-none text-sm font-semibold text-gray-600 hover:text-gray-900 [&::-webkit-details-marker]:hidden">
                            Qué hay conectado en cada puerto ({conectados.length})
                        </summary>
                        <div className="mt-2 space-y-2">
                            {conectados.length ? (
                                conectados.map((c) => (
                                    <div
                                        key={c.mac || `${c.nombre}-${c.puerto}`}
                                        className="flex items-center justify-between gap-3 rounded-xl border border-gray-100 bg-gray-50 px-3 py-2"
                                    >
                                        <div className="min-w-0">
                                            <b className="text-sm text-gray-900">
                                                {c.puerto ? `P${c.puerto}` : '—'} · {c.nombre}
                                            </b>
                                            <br />
                                            <span className={muted}>
                                                {TIPOS[c.tipo] || c.tipo}
                                                {c.ip ? ` · ${c.ip}` : ''}
                                                {c.estado !== 'en línea' ? ' · sin conexión' : ''}
                                            </span>
                                        </div>
                                        <StatusDot tone={c.estado === 'en línea' ? 'ok' : 'off'} />
                                    </div>
                                ))
                            ) : (
                                <p className={muted}>
                                    Ningún equipo del inventario apunta a este switch.
                                </p>
                            )}
                        </div>
                    </details>
                ) : null}
            </div>
        </details>
    );
};

export default RedEquipoCard;
