import React from 'react';
import { ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Alerta } from './types';
import { btnSecondary, clCard, muted } from './ui';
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
            className={`${clCard} mb-3 overflow-hidden`}
            open={open}
            onToggle={(e) => onToggle((e.target as HTMLDetailsElement).open)}
        >
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
                <ChevronDown
                    className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
                    aria-hidden
                />
                <span className={gravedadPillClass(a.gravedad)}>{a.gravedad}</span>
                <span className="font-mono text-sm font-semibold text-red-700">{a.pc}</span>
                <span className="min-w-0 flex-1 text-sm font-medium text-gray-900">{a.titulo}</span>
                <span className={estadoPillClass(a.estado)}>{a.estado}</span>
                <span className={muted}>
                    {formatFecha(a.fecha)}
                    {a.responsable ? ` · ${a.responsable}` : ''}
                </span>
            </summary>
            <div className="space-y-2 border-t border-gray-100 px-4 py-3 text-sm text-gray-700">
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
                        <ol className="list-decimal space-y-1 pl-5">
                            {pasos.map((p, i) => (
                                <li key={i}>{p}</li>
                            ))}
                        </ol>
                    </>
                ) : null}
                <p className={muted}>
                    {a.ip}
                    {a.usuario_equipo ? ` · usuario ${a.usuario_equipo}` : ''}
                    {` · regla ${a.regla} (nivel ${a.nivel})`}
                    {a.repeticiones ? ` · se repitió ${a.repeticiones} veces` : ''}
                    {a.responsable ? ` · responsable ${a.responsable}` : ''}
                    {/^https?:\/\//i.test(a.enlace || '') ? (
                        <>
                            {' · '}
                            <a
                                href={a.enlace}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-medium text-red-700 hover:underline"
                            >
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
                    <p className={muted}>
                        Última actualización: {a.actualizado_por} · {formatFecha(a.actualizado)}
                    </p>
                ) : a.actualizado ? (
                    <p className={muted}>Última actualización: {formatFecha(a.actualizado)}</p>
                ) : null}
                {a.ticket_id != null ? (
                    <Link className={`${btnSecondary} mt-2 inline-flex`} to={`${ticketBasePath}/${a.ticket_id}`}>
                        Ver ticket #{a.ticket_id}
                    </Link>
                ) : null}
            </div>
        </details>
    );
};

export default AlertaCard;
