import React from 'react';
import type { EstadoRed } from './types';
import { formatFecha, pillEstRed } from './utils';

interface Props {
    estado: EstadoRed;
    open: boolean;
    onToggle: (open: boolean) => void;
}

const RedServicioCard: React.FC<Props> = ({ estado: e, open, onToggle }) => {
    const ok = e.estado === 'ok';
    const pill = pillEstRed(e.estado);
    const dotClass = ok ? 'ok' : e.estado === 'caído' ? 'off' : 'gris';

    return (
        <details
            className="vb-alerta vb-eq"
            open={open}
            onToggle={(ev) => {
                if (ev.target !== ev.currentTarget) return;
                onToggle((ev.currentTarget as HTMLDetailsElement).open);
            }}
        >
            <summary>
                <span className={`vb-dot ${dotClass}`} />
                <span className="vb-tit">
                    <b>{e.nombre}</b>
                </span>
                <span className={pill.className}>{pill.label}</span>
            </summary>
            <div className="vb-alerta-cuerpo">
                <dl className="vb-kv">
                    <dt>Estado</dt>
                    <dd>{pill.label}</dd>
                    <dt>Detalle</dt>
                    <dd>{e.detalle || '—'}</dd>
                    {e.latencia && ok ? (
                        <>
                            <dt>Tiempo de respuesta</dt>
                            <dd>{e.latencia} ms</dd>
                        </>
                    ) : null}
                    {e.ip ? (
                        <>
                            <dt>Dirección</dt>
                            <dd className="vb-pc">{e.ip}</dd>
                        </>
                    ) : null}
                    <dt>En este estado desde</dt>
                    <dd>{formatFecha(e.desde)}</dd>
                    <dt>Última revisión</dt>
                    <dd>{formatFecha(e.actualizado)}</dd>
                </dl>
                {e.estado === 'sin datos' && e.grupo === 'servicio' ? (
                    <p className="vb-f">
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
