import React from 'react';
import { ChevronDown } from 'lucide-react';
import type { EstadoRed } from './types';
import { clCard, KvDd, KvDt, KvList, muted, StatusDot } from './ui';
import { formatFecha, pillEstRed } from './utils';

interface Props {
    estado: EstadoRed;
    open: boolean;
    onToggle: (open: boolean) => void;
}

const RedServicioCard: React.FC<Props> = ({ estado: e, open, onToggle }) => {
    const ok = e.estado === 'ok';
    const pill = pillEstRed(e.estado);
    const dotTone = ok ? 'ok' : e.estado === 'caído' ? 'off' : 'gris';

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
                <StatusDot tone={dotTone} />
                <span className="min-w-0 flex-1 text-sm text-gray-900">
                    <b>{e.nombre}</b>
                </span>
                <span className={pill.className}>{pill.label}</span>
            </summary>
            <div className="border-t border-gray-100 px-4 py-3">
                <KvList>
                    <KvDt>Estado</KvDt>
                    <KvDd>{pill.label}</KvDd>
                    <KvDt>Detalle</KvDt>
                    <KvDd>{e.detalle || '—'}</KvDd>
                    {e.latencia && ok ? (
                        <>
                            <KvDt>Tiempo de respuesta</KvDt>
                            <KvDd>{e.latencia} ms</KvDd>
                        </>
                    ) : null}
                    {e.ip ? (
                        <>
                            <KvDt>Dirección</KvDt>
                            <KvDd className="font-mono text-red-700">{e.ip}</KvDd>
                        </>
                    ) : null}
                    <KvDt>En este estado desde</KvDt>
                    <KvDd>{formatFecha(e.desde)}</KvDd>
                    <KvDt>Última revisión</KvDt>
                    <KvDd>{formatFecha(e.actualizado)}</KvDd>
                </KvList>
                {e.estado === 'sin datos' && e.grupo === 'servicio' ? (
                    <p className={`${muted} mt-3`}>
                        Este servicio lo revisa la sonda instalada en SIS3. Si dice &quot;sin
                        datos&quot;, la sonda no está instalada o no reportó en los últimos 12
                        minutos.
                    </p>
                ) : null}
            </div>
        </details>
    );
};

export default RedServicioCard;
