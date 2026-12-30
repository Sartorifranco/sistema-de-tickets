import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { clInput } from '../../utils/cleanLightUi';
import {
    enviarOrdenPc,
    leerOrdenPc,
    nombrePc,
    type MensajePc,
    type MensajesLeerData,
    type MensajesResumenItem,
} from './ordenesPcApi';
import type { PanelEquipo } from './types';
import { btnPrimary, btnSecondary, muted } from './ui';
import { extractErrorMessage } from './utils';

const PLANT: [string, string][] = [
    ['Saludo', 'Hola, te saludamos de Bacar IT. Si necesitas algo o tenes una consulta, respondenos desde esta ventana.'],
    [
        'Pedir AnyDesk',
        'Hola, te escribimos de Bacar IT. Necesitamos conectarnos a tu equipo. Por favor respondenos con tu ID de AnyDesk.',
    ],
    [
        'Mantenimiento',
        'Hola, desde Bacar IT te avisamos que vamos a hacer una tarea de mantenimiento en tu equipo. Guarda tu trabajo, por favor.',
    ],
];

const CHAT_MS = 6000;
const CLAVE_VISTO = 'bvu_';

function fechaHora(x: string | undefined): string {
    if (!x) return '';
    try {
        return new Date(x).toLocaleString('es-AR', {
            timeZone: 'America/Argentina/Buenos_Aires',
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        });
    } catch {
        return '';
    }
}

function estadoMensaje(s: string | undefined): string {
    if (s === 'respondido') return '↩ Respondió';
    if (s === 'leido') return '✓✓ Leído';
    if (s === 'visto') return '✓✓ Visto';
    if (s === 'entregado') return '✓✓ Entregado';
    if (s === 'no_entregado') return '⚠ No entregado';
    return '✓ Enviado';
}

function leerVisto(pc: string): string {
    try {
        return window.localStorage.getItem(CLAVE_VISTO + pc) || '';
    } catch {
        return '';
    }
}

function guardarVisto(pc: string, visto: string): void {
    try {
        window.localStorage.setItem(CLAVE_VISTO + pc, visto);
    } catch {
        /* sin almacenamiento */
    }
}

/** Nombre de PC para mensajes_visto: el de mensajes_resumen si está, si no el de la ficha. */
export function pcMensajes(e: PanelEquipo, items?: MensajesResumenItem[] | null): string {
    const candidatos = [e.wazuh?.nombre, e.nombre, e.nombre_omada].filter(Boolean) as string[];
    if (Array.isArray(items)) {
        for (const c of candidatos) {
            if (items.some((it) => it.pc === c)) return c;
        }
    }
    return nombrePc(e);
}

export function hayMensajesNuevos(item: MensajesResumenItem | undefined, pc: string): boolean {
    if (!item?.ultima) return false;
    return item.ultima > leerVisto(pc);
}

interface Props {
    equipo: PanelEquipo;
    resumen?: MensajesResumenItem[] | null;
    onVisto?: () => void;
}

const EquipoMensajes: React.FC<Props> = ({ equipo: e, resumen, onVisto }) => {
    const agenteId = String(e.wazuh?.id ?? '');
    const pc = nombrePc(e);
    const pcVisto = pcMensajes(e, resumen);
    const sinAgente = !e.wazuh || !e.wazuh.id || agenteId === '000';
    const agenteInactivo = Boolean(e.wazuh?.id) && String(e.wazuh?.estado || '') !== 'active';
    const bloqueoEnvio = sinAgente
        ? 'Esta PC no tiene agente Wazuh.'
        : agenteInactivo
          ? `La PC no está conectada ahora (agente ${e.wazuh?.estado}).`
          : '';

    const [mensajes, setMensajes] = useState<MensajePc[]>([]);
    const [texto, setTexto] = useState(PLANT[0][1]);
    const [estado, setEstado] = useState('');
    const [enviando, setEnviando] = useState(false);
    const vivoRef = useRef(true);
    const listaRef = useRef<HTMLDivElement>(null);
    const lastLen = useRef(-1);

    const marcarVisto = useCallback(() => {
        const item = (resumen || []).find((x) => x.pc === pcVisto);
        const visto = item?.ultima || new Date().toISOString();
        if (!pcVisto || !visto) return;
        guardarVisto(pcVisto, visto);
        void enviarOrdenPc('mensajes_visto', { pc: pcVisto, visto }).catch(() => undefined);
        onVisto?.();
    }, [pcVisto, resumen, onVisto]);

    const cargar = useCallback(async () => {
        if (!agenteId || document.hidden) return;
        try {
            const r = await leerOrdenPc<MensajesLeerData>('mensajes_pc_leer', { agente_id: agenteId });
            if (!vivoRef.current) return;
            const lista = Array.isArray(r.mensajes) ? r.mensajes : [];
            setMensajes(lista);
        } catch {
            /* el panel ignora errores de sondeo */
        }
    }, [agenteId]);

    useEffect(() => {
        vivoRef.current = true;
        marcarVisto();
        void cargar();
        const iv = window.setInterval(() => {
            if (!document.hidden) void cargar();
        }, CHAT_MS);
        const onVis = () => {
            if (!document.hidden) void cargar();
        };
        document.addEventListener('visibilitychange', onVis);
        return () => {
            vivoRef.current = false;
            window.clearInterval(iv);
            document.removeEventListener('visibilitychange', onVis);
        };
    }, [cargar, marcarVisto]);

    useEffect(() => {
        const el = listaRef.current;
        if (!el) return;
        if (mensajes.length !== lastLen.current) {
            el.scrollTop = el.scrollHeight;
            lastLen.current = mensajes.length;
        }
    }, [mensajes]);

    const enviar = async () => {
        if (bloqueoEnvio) {
            setEstado(bloqueoEnvio);
            return;
        }
        const tx = texto.trim();
        if (!tx) {
            setEstado('Escribí el mensaje.');
            return;
        }
        setEnviando(true);
        setEstado('Enviando...');
        try {
            await enviarOrdenPc('mensaje_pc_enviar', { agente_id: agenteId, pc, texto: tx });
            if (!vivoRef.current) return;
            setTexto('');
            setEstado('Enviado. La PC lo muestra en unos segundos.');
            window.setTimeout(() => {
                if (vivoRef.current) void cargar();
            }, 2500);
        } catch (err) {
            const msg = extractErrorMessage(err);
            toast.error(msg);
            if (vivoRef.current) setEstado(`Error: ${msg}`);
        } finally {
            if (vivoRef.current) setEnviando(false);
        }
    };

    const cerrarConversacion = async () => {
        if (
            !window.confirm(
                `Se borran todos los mensajes con ${pc}. En el historial queda solo una línea con la fecha y quién la cerró. No se puede deshacer.`
            )
        ) {
            return;
        }
        setEnviando(true);
        setEstado('Borrando…');
        try {
            await enviarOrdenPc('mensajes_cerrar', { agente_id: agenteId, pc });
            if (!vivoRef.current) return;
            setMensajes([]);
            setEstado('Conversación cerrada.');
            toast.success('Conversación cerrada.');
        } catch (err) {
            const msg = extractErrorMessage(err);
            toast.error(msg);
            if (vivoRef.current) setEstado(`No se pudo: ${msg}`);
        } finally {
            if (vivoRef.current) setEnviando(false);
        }
    };

    const ordenados = mensajes.slice().sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));

    return (
        <div className="space-y-3">
            {bloqueoEnvio ? <p className="text-sm text-red-700">{bloqueoEnvio}</p> : null}
            <div
                ref={listaRef}
                className="flex max-h-[50vh] min-h-[140px] flex-col gap-2 overflow-auto rounded-xl border border-gray-100 bg-gray-50 p-3"
            >
                {!ordenados.length ? (
                    <p className={muted}>Todavía no hay mensajes con esta PC. Escribí el primero abajo.</p>
                ) : (
                    ordenados.map((m, i) => (
                        <React.Fragment key={`${m.fecha || ''}|${i}`}>
                            <div className="ml-auto max-w-[82%] whitespace-pre-wrap break-words rounded-xl rounded-br-sm bg-blue-700 px-3 py-2 text-sm text-white">
                                {m.texto}
                                <div className="mt-1 text-[11px] opacity-70">
                                    {fechaHora(m.fecha)} · {m.de || 'IT'} · {estadoMensaje(m.estado)}
                                </div>
                            </div>
                            {m.respuesta ? (
                                <div className="mr-auto max-w-[82%] whitespace-pre-wrap break-words rounded-xl rounded-bl-sm bg-white px-3 py-2 text-sm text-gray-800 shadow-sm">
                                    {m.respuesta}
                                    <div className="mt-1 text-[11px] text-gray-500">
                                        {fechaHora(m.actualizado)} · el usuario
                                    </div>
                                </div>
                            ) : null}
                        </React.Fragment>
                    ))
                )}
            </div>
            <div className="flex flex-wrap gap-2">
                {PLANT.map(([label, body]) => (
                    <button
                        key={label}
                        type="button"
                        className="rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-50"
                        onClick={() => setTexto(body)}
                    >
                        {label}
                    </button>
                ))}
            </div>
            <textarea
                className={`${clInput} min-h-[5rem] resize-none`}
                rows={3}
                maxLength={500}
                value={texto}
                onChange={(ev) => setTexto(ev.target.value)}
                aria-label="Mensaje"
            />
            <div className="flex flex-wrap items-center gap-2">
                <button
                    type="button"
                    className={btnPrimary}
                    onClick={() => void enviar()}
                    disabled={enviando || Boolean(bloqueoEnvio)}
                >
                    Enviar mensaje
                </button>
                <button
                    type="button"
                    className={btnSecondary}
                    onClick={() => void cerrarConversacion()}
                    disabled={enviando || Boolean(bloqueoEnvio)}
                >
                    Cerrar conversación
                </button>
            </div>
            <p role="status" className={`min-h-[1.25rem] text-sm ${estado.startsWith('Error') || estado.startsWith('No se') || estado.startsWith('Esta') || estado.startsWith('Escribí') ? 'text-red-700' : 'text-emerald-700'}`}>
                {estado}
            </p>
        </div>
    );
};

export default EquipoMensajes;
