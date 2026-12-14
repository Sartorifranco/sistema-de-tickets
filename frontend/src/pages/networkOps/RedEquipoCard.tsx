import React, { useMemo } from 'react';
import type { InventarioItem } from './types';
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
            className="vb-alerta vb-eq"
            open={open}
            onToggle={(ev) => {
                if (ev.target !== ev.currentTarget) return;
                onToggle((ev.currentTarget as HTMLDetailsElement).open);
            }}
        >
            <summary>
                <span className={`vb-dot ${online ? 'ok' : 'off'}`} />
                <span className="vb-tit">
                    <b>{e.nombre}</b> <span className="vb-f">{tipoLabel}</span>
                </span>
                <span className="vb-pc">{e.ip}</span>
                {e.vigilado ? <span className="vb-pill vb-e-En">vigilado</span> : null}
            </summary>
            <div className="vb-alerta-cuerpo">
                <details className="vb-sub" open>
                    <summary>Datos del equipo</summary>
                    <dl className="vb-kv">
                        <dt>Estado</dt>
                        <dd>{online ? 'en línea' : 'sin conexión'}</dd>
                        <dt>MAC</dt>
                        <dd className="vb-pc">{e.mac}</dd>
                        <dt>IP</dt>
                        <dd className="vb-pc">{e.ip || '—'}</dd>
                        <dt>VLAN / red</dt>
                        <dd>
                            {e.vlan} · {e.red || ''}
                        </dd>
                        <dt>Conectado a</dt>
                        <dd>
                            {e.switch || '—'}
                            {e.puerto ? ` · puerto ${e.puerto}` : ''} ({e.conexion})
                        </dd>
                        <dt>Visto por primera vez</dt>
                        <dd>{formatFecha(e.primero_visto)}</dd>
                        <dt>Visto por última vez</dt>
                        <dd>{formatFecha(e.ultimo_visto)}</dd>
                        {e.nota ? (
                            <>
                                <dt>Nota</dt>
                                <dd>{e.nota}</dd>
                            </>
                        ) : null}
                        <dt>Vigilado</dt>
                        <dd>{e.vigilado ? 'sí' : 'no'}</dd>
                    </dl>
                </details>

                {e.tipo === 'switch' ? (
                    <details className="vb-sub" open>
                        <summary>Qué hay conectado en cada puerto ({conectados.length})</summary>
                        <div className="vb-puertos-lista">
                            {conectados.length ? (
                                conectados.map((c) => (
                                    <div key={c.mac || `${c.nombre}-${c.puerto}`} className="vb-wfit">
                                        <div>
                                            <b>
                                                {c.puerto ? `P${c.puerto}` : '—'} · {c.nombre}
                                            </b>
                                            <br />
                                            <span className="vb-f">
                                                {TIPOS[c.tipo] || c.tipo}
                                                {c.ip ? ` · ${c.ip}` : ''}
                                                {c.estado !== 'en línea' ? ' · sin conexión' : ''}
                                            </span>
                                        </div>
                                        <span className={`vb-dot ${c.estado === 'en línea' ? 'ok' : 'off'}`} />
                                    </div>
                                ))
                            ) : (
                                <p className="vb-f">Ningún equipo del inventario apunta a este switch.</p>
                            )}
                        </div>
                    </details>
                ) : null}
            </div>
        </details>
    );
};

export default RedEquipoCard;
