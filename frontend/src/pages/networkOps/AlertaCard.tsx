import React from 'react';
import { Link } from 'react-router-dom';
import type { Alerta } from './types';
import { estadoPillClass, formatFecha, gravedadPillClass } from './utils';

interface Props {
    alerta: Alerta;
    open: boolean;
    onToggle: (open: boolean) => void;
    ticketBasePath: '/admin/tickets' | '/agent/tickets';
}

const AlertaCard: React.FC<Props> = ({ alerta: a, open, onToggle, ticketBasePath }) => {
    const pasos = a.pasos
        ? String(a.pasos)
              .split(' | ')
              .map((p) => p.trim())
              .filter(Boolean)
        : [];

    return (
        <details
            className="vb-alerta"
            open={open}
            onToggle={(e) => onToggle((e.target as HTMLDetailsElement).open)}
        >
            <summary>
                <span className={gravedadPillClass(a.gravedad)}>{a.gravedad}</span>
                <span className="vb-pc">{a.pc}</span>
                <span className="vb-tit">{a.titulo}</span>
                <span className={estadoPillClass(a.estado)}>{a.estado}</span>
                <span className="vb-f">
                    {formatFecha(a.fecha)}
                    {a.responsable ? ` · ${a.responsable}` : ''}
                </span>
            </summary>
            <div className="vb-alerta-cuerpo">
                <p>
                    <b>Qué pasó:</b> {a.que_paso}
                </p>
                {a.por_que ? (
                    <p>
                        <b>Por qué importa:</b> {a.por_que}
                    </p>
                ) : null}
                {pasos.length > 0 ? (
                    <>
                        <p>
                            <b>Qué hacer:</b>
                        </p>
                        <ol>
                            {pasos.map((p, i) => (
                                <li key={i}>{p}</li>
                            ))}
                        </ol>
                    </>
                ) : null}
                <p className="vb-f">
                    {a.ip}
                    {a.usuario_equipo ? ` · usuario ${a.usuario_equipo}` : ''}
                    {` · regla ${a.regla} (nivel ${a.nivel})`}
                    {a.repeticiones ? ` · se repitió ${a.repeticiones} veces` : ''}
                    {a.responsable ? ` · responsable ${a.responsable}` : ''}
                    {/^https?:\/\//i.test(a.enlace || '') ? (
                        <>
                            {' · '}
                            <a href={a.enlace} target="_blank" rel="noopener noreferrer">
                                Wazuh (solo oficina o VPN)
                            </a>
                        </>
                    ) : null}
                </p>
                {a.notas ? (
                    <p>
                        <b>Notas:</b> {a.notas}
                    </p>
                ) : null}
                {a.actualizado_por && a.actualizado_por !== 'sistema' ? (
                    <p className="vb-f">
                        Última actualización: {a.actualizado_por} · {formatFecha(a.actualizado)}
                    </p>
                ) : a.actualizado ? (
                    <p className="vb-f">Última actualización: {formatFecha(a.actualizado)}</p>
                ) : null}
                {a.ticket_id != null ? (
                    <Link className="vb-link-btn" to={`${ticketBasePath}/${a.ticket_id}`}>
                        Ver ticket #{a.ticket_id}
                    </Link>
                ) : null}
            </div>
        </details>
    );
};

export default AlertaCard;
