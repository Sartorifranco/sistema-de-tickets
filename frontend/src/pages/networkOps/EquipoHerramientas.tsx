import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { clInput, clModalPanel } from '../../utils/cleanLightUi';
import {
    base64Utf8,
    enviarOrdenPc,
    leerListaPc,
    nombrePc,
    nombrePcReinicio,
    type EstadoAislamiento,
    type ListaPcItem,
    type OrdenPcAccion,
    type OrdenPcCampos,
} from './ordenesPcApi';
import type { PanelEquipo } from './types';
import { btnPrimary, btnSecondary, muted, pillBase } from './ui';
import { extractErrorMessage, formatFecha, pillTonoClass, PROXIMA_ETAPA } from './utils';

const MINUTOS = [5, 10, 15, 30];
const SONDEO_MS = 3000;
const SONDEO_MAX = 30;
const SUFIJO_AVISO = ' Por favor guardá tu trabajo. Si necesitás más tiempo, respondé desde esta ventana.';

type TipoLista = 'info' | 'procesos' | 'archivos';

const LISTAS: Record<TipoLista, { accion: OrdenPcAccion; boton: string }> = {
    info: { accion: 'info_pc', boton: 'Actualizar información' },
    procesos: { accion: 'procesos_pc', boton: 'Ver procesos activos' },
    archivos: { accion: 'archivos_pc', boton: 'Ver archivos recientes' },
};

interface Modo {
    modo: string;
    label: string;
    /** Acción distinta de la de la herramienta. */
    accion?: OrdenPcAccion;
    confirmar?: (valor: string, pc: string) => string;
    aviso?: string;
}

export type HerramientaId =
    | 'aislar'
    | 'reiniciar'
    | 'apagar'
    | 'cuenta'
    | 'sesion'
    | 'proceso'
    | 'cuarentena'
    | 'programas'
    | 'update'
    | 'info'
    | 'mensaje'
    | 'renombrar';

interface Herramienta {
    id?: HerramientaId;
    icono: string;
    titulo: string;
    nivel: '2' | '3';
    detalle: string;
    boton?: string;
    accion?: OrdenPcAccion;
    enServidor?: boolean;
    /** Programada con aviso previo; sin `modos`. */
    programada?: { cancelar: OrdenPcAccion; aviso: string; avisoCancelar: string };
    modos?: Modo[];
    valor?: string;
    /** '*' o el modo que exige valor. */
    exige?: string;
    lista?: TipoLista;
}

/** Tiles de la ficha con los textos y parámetros vigentes del panel (CFG y popup de Reiniciar). */
const HERRAMIENTAS: Herramienta[] = [
    {
        id: 'aislar',
        icono: '🔌',
        titulo: 'Aislar o liberar',
        nivel: '2',
        detalle: 'Corta la red del equipo y deja solo Wazuh. Si ya esta aislado, lo libera. Se confirma antes.',
        boton: 'Aislar / liberar',
        accion: 'aislar',
        enServidor: true,
    },
    { icono: '🔓', titulo: 'Desbloquear una IP', nivel: '2', detalle: 'Se hace desde la pestaña Bloqueos.' },
    {
        id: 'mensaje',
        icono: '💬',
        titulo: 'Mensaje en pantalla',
        nivel: '2',
        detalle: 'Aviso al usuario. Va con la ventana de IT.',
        boton: 'Abrir mensajes',
    },
    {
        id: 'renombrar',
        icono: '🏷️',
        titulo: 'Renombrar el equipo',
        nivel: '3',
        detalle: 'Pone el nombre guardado. Vale al reiniciar. No reinicia.',
        boton: 'Renombrar',
    },
    {
        id: 'reiniciar',
        icono: '🔁',
        titulo: 'Reiniciar con aviso',
        nivel: '3',
        detalle: 'Avisa al usuario por el chat y reinicia la PC pasados unos minutos. Se puede cancelar. No funciona en servidores.',
        boton: 'Reiniciar…',
        accion: 'reiniciar_pc',
        programada: {
            cancelar: 'cancelar_reinicio_pc',
            aviso: `Mantenimiento: esta PC se va a reiniciar en N minutos.${SUFIJO_AVISO}`,
            avisoCancelar: 'Se canceló el reinicio de esta PC. Gracias.',
        },
    },
    {
        id: 'apagar',
        icono: '🛑',
        titulo: 'Apagar con aviso',
        nivel: '3',
        detalle: 'Avisa al usuario y apaga la PC a los minutos elegidos.',
        boton: 'Apagar…',
        accion: 'apagar_pc',
        programada: {
            cancelar: 'cancelar_reinicio_pc',
            aviso: `Mantenimiento: esta PC se va a apagar en N minutos.${SUFIJO_AVISO}`,
            avisoCancelar: 'Se canceló el apagado de esta PC. Gracias.',
        },
    },
    {
        id: 'cuenta',
        icono: '👤',
        titulo: 'Usuario local',
        nivel: '3',
        detalle: 'Deshabilita o habilita una cuenta local de Windows.',
        boton: 'Usuario…',
        accion: 'usuario_local_pc',
        modos: [
            {
                modo: 'deshabilitar',
                label: 'Deshabilitar',
                confirmar: (v, pc) => `¿Deshabilitar la cuenta local ${v} en ${pc}?`,
            },
            { modo: 'habilitar', label: 'Habilitar' },
        ],
        valor: 'Nombre de la cuenta (sin espacios)',
        exige: '*',
    },
    {
        id: 'sesion',
        icono: '🚪',
        titulo: 'Cerrar sesión con aviso',
        nivel: '3',
        detalle: 'Avisa al usuario y cierra su sesión de Windows a los minutos elegidos.',
        boton: 'Cerrar sesión…',
        accion: 'cerrar_sesion_pc',
        programada: {
            cancelar: 'cancelar_cierre_pc',
            aviso: `Mantenimiento: tu sesión de Windows se va a cerrar en N minutos.${SUFIJO_AVISO}`,
            avisoCancelar: 'Se canceló el cierre de tu sesión. Gracias.',
        },
    },
    {
        id: 'proceso',
        icono: '🧩',
        titulo: 'Terminar proceso',
        nivel: '3',
        detalle: 'Cierra a la fuerza un programa por su nombre.',
        boton: 'Proceso…',
        accion: 'terminar_proceso_pc',
        enServidor: true,
        lista: 'procesos',
        modos: [
            {
                modo: 'terminar',
                label: 'Reiniciar proceso',
                accion: 'reiniciar_proceso_pc',
                confirmar: (v, pc) =>
                    `¿Reiniciar el proceso ${v} en ${pc}? Se cierra y se vuelve a abrir; se puede perder lo que no esté guardado.`,
            },
            {
                modo: 'terminar',
                label: 'Terminar proceso',
                confirmar: (v, pc) =>
                    `¿Terminar el proceso ${v} en ${pc}? Se cierra a la fuerza y se puede perder lo que no esté guardado.`,
            },
        ],
        valor: 'Nombre del proceso (ej. chrome)',
        exige: '*',
    },
    {
        id: 'cuarentena',
        icono: '🗃️',
        titulo: 'Cuarentena de archivo',
        nivel: '3',
        detalle: 'Mueve un archivo sospechoso a cuarentena en la PC, o lo restaura.',
        boton: 'Archivo…',
        accion: 'cuarentena_pc',
        enServidor: true,
        lista: 'archivos',
        modos: [
            {
                modo: 'mover',
                label: 'Mover a cuarentena',
                confirmar: (v, pc) => `¿Mover a cuarentena este archivo en ${pc}?\n\n${v}`,
            },
            { modo: 'restaurar', label: 'Restaurar de cuarentena', accion: 'cuarentena_restaurar_pc' },
        ],
        valor: 'Ruta completa del archivo (o nombre .bacarit para restaurar)',
        exige: '*',
    },
    {
        id: 'programas',
        icono: '📦',
        titulo: 'Programas',
        nivel: '3',
        detalle: 'Lista los programas con versión nueva y actualiza uno por su identificador.',
        boton: 'Programas…',
        accion: 'programas_pc',
        modos: [
            { modo: 'listar', label: 'Listar novedades' },
            { modo: 'actualizar', label: 'Actualizar este programa' },
        ],
        valor: 'Identificador (ej. Google.Chrome)',
        exige: 'actualizar',
    },
    {
        id: 'update',
        icono: '⬇️',
        titulo: 'Windows Update',
        nivel: '3',
        detalle: 'Busca o instala las actualizaciones de Windows. No reinicia la PC.',
        boton: 'Actualizaciones…',
        accion: 'windows_update_pc',
        modos: [
            { modo: 'buscar', label: 'Buscar pendientes' },
            {
                modo: 'instalar',
                label: 'Instalar ahora',
                confirmar: (_v, pc) => `¿Instalar ahora las actualizaciones de Windows en ${pc}?`,
                aviso: 'Mantenimiento: IT está instalando actualizaciones de Windows en tu PC. Puede ir un poco más lenta; no hace falta apagarla.',
            },
        ],
    },
    {
        id: 'info',
        icono: '🛠️',
        titulo: 'Información de la PC',
        nivel: '3',
        detalle: 'Pide a la PC su AnyDesk, programas abiertos, puertos escuchando y reglas de firewall abiertas.',
        boton: 'Información…',
        accion: 'info_pc',
        enServidor: true,
        lista: 'info',
        modos: [],
    },
];

export interface ContextoHerramientas {
    equipo: PanelEquipo;
    servidor: boolean;
    aislamiento: EstadoAislamiento | null;
}

function buscar(id: HerramientaId): Herramienta {
    return HERRAMIENTAS.find((h) => h.id === id) as Herramienta;
}

/** Motivo por el que no se puede aislar (botonAislar del panel); '' si se puede. */
function bloqueoAislar(e: PanelEquipo): string {
    const w = e.wazuh;
    if (!w || !w.id) return 'Esta PC no tiene agente Wazuh.';
    if (/^(SIS3|wazuh)$/i.test(w.nombre || '')) return 'Este equipo no se aísla desde acá.';
    if (String(w.estado) !== 'active') return `La PC no está conectada ahora (agente ${w.estado}).`;
    return '';
}

/** Motivo por el que la herramienta no se puede usar (noOk y bloq del panel); '' si se puede. */
function bloqueo(h: Herramienta, { equipo: e, servidor, aislamiento }: ContextoHerramientas): string {
    const w = e.wazuh;
    if (h.id === 'aislar') return aislamiento && w?.id ? '' : bloqueoAislar(e);
    if (h.id === 'mensaje') {
        if (!w || !w.id) return 'Esta PC no tiene agente Wazuh.';
        return '';
    }
    if (h.id === 'renombrar') {
        if (!w || !w.id) return 'Esta PC no tiene agente Wazuh.';
        if (servidor) return 'Es un servidor: estas herramientas no se usan en servidores.';
        return '';
    }
    if (h.id === 'reiniciar') {
        if (!w || !w.id) return 'Esta PC no tiene agente Wazuh: no se le puede mandar la orden.';
        if (servidor) return 'Es un servidor: los servidores no se reinician desde acá.';
        if (String(w.estado || '') !== 'active') {
            return 'El agente de esta PC no está activo: no recibiría la orden.';
        }
        return '';
    }
    if (!w || !w.id) return 'Esta PC no tiene agente Wazuh.';
    if (servidor && !h.enServidor) return 'Es un servidor: estas herramientas no se usan en servidores.';
    if (String(w.estado) !== 'active') return `La PC no está conectada ahora (agente ${w.estado}).`;
    return '';
}

export function bloqueoHerramienta(id: HerramientaId, ctx: ContextoHerramientas): string {
    return bloqueo(buscar(id), ctx);
}

function textoItem(x: ListaPcItem, tipo: TipoLista): string {
    if (tipo === 'procesos') {
        return `${x.n ?? ''}  ·  ${x.c ?? ''} × · ${x.mb ?? ''} MB${x.p ? '  · protegido' : ''}`;
    }
    if (tipo === 'info') return `${x.s ?? ''}: ${x.t ?? ''}`;
    return `${x.q ? '[cuarentena] ' : ''}${x.r ?? ''}  ·  ${x.kb ?? ''} KB · ${x.f ?? ''}`;
}

const EstadoAislado: React.FC<{ a: EstadoAislamiento }> = ({ a }) => {
    const t = a.estado === 'quitando' ? a.hq : a.h;
    const mins = t ? (Date.now() - new Date(t.fecha).getTime()) / 60000 : 0;
    let etiqueta = 'Quitando aislamiento…';
    let detalle = mins > 3 ? 'sin confirmación del equipo' : 'esperando confirmación';
    if (a.estado === 'aislado') {
        etiqueta = 'AISLADO';
        detalle = `confirmado ${t ? formatFecha(t.fecha) : ''}${a.por ? ` · pedido por ${a.por}` : ''}`;
    } else if (a.estado === 'aislando') {
        etiqueta = 'Aislando…';
        detalle =
            mins > 3
                ? 'sin confirmación del equipo: revisá que tenga el instalador al día'
                : 'esperando confirmación del equipo';
    }
    return (
        <div className="space-y-1">
            <span className={pillTonoClass(a.estado === 'aislado' ? 'mal' : 'aviso')}>{etiqueta}</span>
            <p className={muted}>{detalle}</p>
            {a.error ? <p className="text-sm text-red-700">Error en el equipo: {a.error}</p> : null}
        </div>
    );
};

interface ModalProps {
    id: HerramientaId;
    ctx: ContextoHerramientas;
    onClose: () => void;
    onAislamiento: (modo: 'aislar' | 'desaislar') => void;
}

export const HerramientaModal: React.FC<ModalProps> = ({ id, ctx, onClose, onAislamiento }) => {
    const h = buscar(id);
    const e = ctx.equipo;
    const esReinicio = id === 'reiniciar';
    const why = bloqueo(h, ctx);
    const agenteId = String(e.wazuh?.id ?? '');
    const pc = esReinicio ? nombrePcReinicio(e) : nombrePc(e);
    const tipoLista = h.lista;

    const [minutos, setMinutos] = useState(10);
    const [valor, setValor] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [cargando, setCargando] = useState(false);
    const [lista, setLista] = useState<ListaPcItem[]>([]);
    const [estado, setEstado] = useState<{ texto: string; error?: boolean }>({ texto: '' });

    const enviandoRef = useRef(false);
    const vivoRef = useRef(false);
    const sondeoRef = useRef<number | undefined>(undefined);
    const cierreRef = useRef<number | undefined>(undefined);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    useEffect(() => {
        const onKey = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape' && !enviandoRef.current) onCloseRef.current();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        vivoRef.current = true;
        return () => {
            vivoRef.current = false;
            window.clearTimeout(sondeoRef.current);
            window.clearTimeout(cierreRef.current);
        };
    }, []);

    const avisarError = useCallback((texto: string) => setEstado({ texto, error: true }), []);

    const pedirLista = useCallback(async () => {
        if (!tipoLista) return;
        if (why) {
            avisarError(why);
            return;
        }
        const rid = String(Date.now());
        const fallar = (err: unknown) => {
            if (!vivoRef.current) return;
            const msg = extractErrorMessage(err);
            setCargando(false);
            avisarError(`No se pudo: ${msg}`);
            toast.error(msg);
        };
        let intentos = 0;
        const sondear = async () => {
            intentos += 1;
            try {
                const r = await leerListaPc(rid);
                if (!vivoRef.current) return;
                if (r.listo) {
                    const items = Array.isArray(r.lista) ? r.lista.filter(Boolean) : [];
                    setCargando(false);
                    setLista(items);
                    setEstado({
                        texto: `${items.length} elementos${tipoLista === 'info' ? '.' : '. Tocá uno para elegirlo.'}`,
                    });
                } else if (intentos < SONDEO_MAX) {
                    sondeoRef.current = window.setTimeout(sondear, SONDEO_MS);
                } else {
                    setCargando(false);
                    avisarError('La PC no respondió a tiempo (¿tiene la versión nueva del instalador?).');
                }
            } catch (err) {
                fallar(err);
            }
        };
        window.clearTimeout(sondeoRef.current);
        setCargando(true);
        setEstado({ texto: 'Pidiendo la lista a la PC…' });
        try {
            await enviarOrdenPc(LISTAS[tipoLista].accion, { agente_id: agenteId, pc, rid });
            if (vivoRef.current) sondeoRef.current = window.setTimeout(sondear, SONDEO_MS);
        } catch (err) {
            fallar(err);
        }
    }, [tipoLista, why, agenteId, pc, avisarError]);

    // Información carga sola al abrir (el timer evita el doble pedido de StrictMode).
    const pedirListaRef = useRef(pedirLista);
    pedirListaRef.current = pedirLista;
    useEffect(() => {
        if (tipoLista !== 'info') return undefined;
        const t = window.setTimeout(() => void pedirListaRef.current(), 50);
        return () => window.clearTimeout(t);
    }, [tipoLista]);

    const ejecutar = async (pasos: () => Promise<void>, ok: string, cerrarEn?: number) => {
        if (enviandoRef.current) return;
        enviandoRef.current = true;
        window.clearTimeout(cierreRef.current);
        setEnviando(true);
        setEstado({ texto: esReinicio ? 'Enviando...' : 'Enviando…' });
        try {
            await pasos();
            toast.success(ok);
            if (!vivoRef.current) return;
            setEstado({ texto: ok });
            if (cerrarEn) cierreRef.current = window.setTimeout(() => onCloseRef.current(), cerrarEn);
        } catch (err) {
            const msg = extractErrorMessage(err);
            toast.error(msg);
            if (vivoRef.current) avisarError(`${esReinicio ? 'No se pudo enviar: ' : 'No se pudo: '}${msg}`);
        } finally {
            enviandoRef.current = false;
            if (vivoRef.current) setEnviando(false);
        }
    };

    const base: OrdenPcCampos = { agente_id: agenteId, pc };
    const mensaje = (texto: string) => enviarOrdenPc('mensaje_pc_enviar', { ...base, texto });

    const hacer = (m?: Modo) => {
        if (why) {
            avisarError(why);
            return;
        }
        if (enviandoRef.current || !h.accion) return;
        const v = h.valor ? valor.trim() : '';
        if (h.valor && (h.exige === '*' || (h.exige && m?.modo === h.exige)) && !v) {
            avisarError(`Falta completar: ${h.valor}`);
            return;
        }
        if (m?.confirmar && !window.confirm(m.confirmar(v, pc))) return;

        const accion = m?.accion || h.accion;
        const campos: OrdenPcCampos = { ...base };
        if (m) campos.modo = m.modo;
        if (h.programada) campos.minutos = minutos;
        if (v) campos.valor = accion === 'cuarentena_pc' ? base64Utf8(v) : v;
        const aviso = h.programada ? h.programada.aviso.replace('N', String(minutos)) : m?.aviso;

        void ejecutar(
            async () => {
                if (aviso) await mensaje(aviso);
                await enviarOrdenPc(accion, campos);
            },
            esReinicio
                ? `Orden enviada: se avisó al usuario y el reinicio queda programado en ${minutos} minutos.`
                : `Orden enviada a ${pc}. El resultado aparece en el Historial y en las alertas del equipo.`,
            esReinicio ? 3000 : undefined
        );
    };

    const cancelar = () => {
        const p = h.programada;
        if (!p) return;
        if (why) {
            avisarError(why);
            return;
        }
        void ejecutar(
            async () => {
                await enviarOrdenPc(p.cancelar, base);
                await mensaje(p.avisoCancelar);
            },
            esReinicio
                ? 'Orden enviada: se cancela el reinicio y se le avisa al usuario.'
                : `Se canceló lo programado en ${pc}.`,
            esReinicio ? 2500 : undefined
        );
    };

    const aislar = (modo: 'aislar' | 'desaislar') => {
        const n = e.wazuh?.nombre || '';
        const motivoBloqueo = modo === 'aislar' ? bloqueoAislar(e) : why;
        if (motivoBloqueo) {
            avisarError(motivoBloqueo);
            return;
        }
        if (enviandoRef.current) return;
        let motivo = '';
        if (modo === 'aislar') {
            const c = window.prompt(
                `AISLAR ${n}: el equipo se queda sin red (solo sigue hablando con Wazuh) hasta que quites el aislamiento.\n\nEscribí el nombre del equipo para confirmar:`,
                ''
            );
            if (c === null) return;
            if (c.trim().toUpperCase() !== n.toUpperCase()) {
                avisarError('El nombre no coincide, no se aisló');
                toast.error('El nombre no coincide, no se aisló');
                return;
            }
            motivo = window.prompt('Motivo (queda en el Historial):', '') || '';
        } else if (!window.confirm(`Quitar el aislamiento de ${n}?`)) {
            return;
        }
        void ejecutar(async () => {
            await enviarOrdenPc('aislar', { modo, agente_id: agenteId, agente: n, motivo });
            onAislamiento(modo);
        }, `Orden enviada a ${n}. Esperando la confirmación del equipo…`);
    };

    const cerrar = () => {
        if (!enviandoRef.current) onClose();
    };

    const titulo = esReinicio ? `Reiniciar ${pc}` : h.titulo;
    const descripcion = esReinicio
        ? 'Se le avisa al usuario por la ventana de chat de IT y la PC se reinicia cuando termina el tiempo. Lo que tenga sin guardar se pierde. Si pide más tiempo, cancelá el reinicio y programá otro.'
        : h.detalle;
    const bloqueado = enviando || Boolean(why);
    const textoEstado = why || estado.texto;

    const botonCerrar = (
        <button type="button" className={btnSecondary} onClick={cerrar} disabled={enviando}>
            Cerrar
        </button>
    );
    const botonCancelar = h.programada ? (
        <button type="button" className={btnSecondary} onClick={cancelar} disabled={bloqueado}>
            {esReinicio ? 'Cancelar un reinicio programado' : 'Cancelar uno programado'}
        </button>
    ) : null;
    const lineaEstado = (
        <p
            role="status"
            className={`min-h-[1.25rem] break-words text-sm ${
                why || estado.error ? 'text-red-700' : 'text-emerald-700'
            }`}
        >
            {textoEstado}
        </p>
    );

    return (
        <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3 sm:p-4"
            onClick={cerrar}
            role="presentation"
        >
            <div
                className={`${clModalPanel} max-w-md space-y-3 p-5`}
                onClick={(ev) => ev.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label={titulo}
            >
                <div>
                    <h3 className="text-base font-bold text-gray-900">{titulo}</h3>
                    {!esReinicio && pc ? <p className="text-xs text-gray-500">{pc}</p> : null}
                </div>
                <p className={muted}>{descripcion}</p>

                {id === 'aislar' ? (
                    ctx.aislamiento ? (
                        <EstadoAislado a={ctx.aislamiento} />
                    ) : (
                        <>
                            <p className={muted}>No figura aislado en el historial reciente.</p>
                            {ctx.servidor ? (
                                <p className="text-sm font-semibold text-red-700">
                                    Atención: es un servidor, puede cortar un servicio de la empresa.
                                </p>
                            ) : null}
                        </>
                    )
                ) : null}

                {h.programada ? (
                    <label className="block text-sm text-gray-700">
                        <span className="mb-1 block">
                            {esReinicio ? 'Avisar con esta anticipación:' : 'Avisar con anticipación:'}
                        </span>
                        <select
                            className={clInput}
                            value={minutos}
                            onChange={(ev) => setMinutos(Number(ev.target.value))}
                            disabled={bloqueado}
                        >
                            {MINUTOS.map((m) => (
                                <option key={m} value={m}>
                                    {m} minutos
                                </option>
                            ))}
                        </select>
                    </label>
                ) : null}

                {h.valor ? (
                    <input
                        type="text"
                        className={clInput}
                        value={valor}
                        onChange={(ev) => setValor(ev.target.value)}
                        placeholder={h.valor}
                        aria-label={h.valor}
                        disabled={bloqueado}
                        autoComplete="off"
                    />
                ) : null}

                {tipoLista ? (
                    <div className="space-y-2">
                        <button
                            type="button"
                            className={btnSecondary}
                            onClick={() => void pedirLista()}
                            disabled={bloqueado || cargando}
                        >
                            {LISTAS[tipoLista].boton}
                        </button>
                        {lista.length ? (
                            <div className="max-h-60 divide-y divide-gray-100 overflow-auto rounded-lg border border-gray-100 text-xs text-gray-800">
                                {lista.map((x, i) => {
                                    const texto = textoItem(x, tipoLista);
                                    const clase = 'block w-full whitespace-pre-wrap break-words px-2 py-1.5 text-left';
                                    if (tipoLista === 'info') {
                                        return (
                                            <div key={i} className={clase}>
                                                {texto}
                                            </div>
                                        );
                                    }
                                    return (
                                        <button
                                            key={i}
                                            type="button"
                                            className={`${clase} enabled:hover:bg-gray-50 disabled:opacity-50`}
                                            disabled={Boolean(x.p) || bloqueado}
                                            onClick={() =>
                                                setValor(String((tipoLista === 'procesos' ? x.n : x.r) ?? ''))
                                            }
                                        >
                                            {texto}
                                        </button>
                                    );
                                })}
                            </div>
                        ) : null}
                    </div>
                ) : null}

                {esReinicio ? lineaEstado : null}

                <div className="flex flex-wrap justify-end gap-2">
                    {esReinicio ? botonCerrar : null}
                    {esReinicio ? botonCancelar : null}
                    {id === 'aislar' ? (
                        <>
                            <button
                                type="button"
                                className={btnSecondary}
                                onClick={() => aislar('desaislar')}
                                disabled={bloqueado}
                            >
                                Quitar aislamiento
                            </button>
                            {!ctx.aislamiento ? (
                                <button
                                    type="button"
                                    className={btnPrimary}
                                    onClick={() => aislar('aislar')}
                                    disabled={bloqueado}
                                >
                                    Aislar
                                </button>
                            ) : null}
                        </>
                    ) : null}
                    {h.programada ? (
                        <button type="button" className={btnPrimary} onClick={() => hacer()} disabled={bloqueado}>
                            Avisar y programar
                        </button>
                    ) : null}
                    {(h.modos || []).map((m) => (
                        <button
                            key={m.label}
                            type="button"
                            className={m.confirmar ? btnPrimary : btnSecondary}
                            onClick={() => hacer(m)}
                            disabled={bloqueado}
                        >
                            {m.label}
                        </button>
                    ))}
                    {!esReinicio ? botonCancelar : null}
                    {!esReinicio ? botonCerrar : null}
                </div>

                {!esReinicio ? lineaEstado : null}
            </div>
        </div>
    );
};

interface Props {
    ctx: ContextoHerramientas;
    onAbrir: (id: HerramientaId) => void;
    onIr?: (destino: 'msg' | 'renombrar') => void;
}

const EquipoHerramientas: React.FC<Props> = ({ ctx, onAbrir, onIr }) => {
    const { equipo: e, servidor, aislamiento } = ctx;
    return (
        <div>
            {!e.wazuh ? (
                <p className={`${muted} mb-3`}>
                    Este equipo no tiene agente Wazuh, así que no hay herramientas para usar.
                </p>
            ) : (
                <p className={`${muted} mb-3`}>
                    Nivel 2: automática y reversible. Nivel 3: pide confirmar.
                    {servidor
                        ? ' Es un servidor: solo se ofrecen Aislar, Información de la PC, Terminar proceso y Cuarentena.'
                        : ''}
                </p>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {HERRAMIENTAS.map((t) => {
                    const id = t.id;
                    const why = id ? bloqueo(t, ctx) : '';
                    return (
                        <div
                            key={t.titulo}
                            className="flex flex-col gap-2 rounded-xl border border-gray-100 bg-gray-50 p-3"
                        >
                            <div className="flex items-start justify-between gap-2">
                                <span className="text-xl leading-none">{t.icono}</span>
                                <span
                                    className={`${pillBase} ${
                                        t.nivel === '3'
                                            ? 'bg-amber-100 text-amber-700'
                                            : 'bg-emerald-100 text-emerald-700'
                                    }`}
                                >
                                    Nivel {t.nivel}
                                </span>
                            </div>
                            <b className="text-sm text-gray-900">{t.titulo}</b>
                            <p className={muted}>{t.detalle}</p>
                            {id === 'aislar' && aislamiento ? <EstadoAislado a={aislamiento} /> : null}
                            {why ? <p className="text-xs text-red-700">{why}</p> : null}
                            {id === 'mensaje' || id === 'renombrar' ? (
                                <button
                                    type="button"
                                    className={`${btnSecondary} mt-auto`}
                                    disabled={Boolean(why)}
                                    title={why || undefined}
                                    onClick={() => onIr?.(id === 'mensaje' ? 'msg' : 'renombrar')}
                                >
                                    {t.boton}
                                </button>
                            ) : id ? (
                                <button
                                    type="button"
                                    className={`${btnSecondary} mt-auto`}
                                    disabled={Boolean(why)}
                                    title={why || undefined}
                                    onClick={() => onAbrir(id)}
                                >
                                    {t.boton}
                                </button>
                            ) : t.titulo === 'Desbloquear una IP' ? (
                                <button
                                    type="button"
                                    className={`${btnSecondary} mt-auto`}
                                    onClick={() => {
                                        window.location.hash = 'bloqueos';
                                    }}
                                >
                                    Ir a Bloqueos
                                </button>
                            ) : (
                                <button type="button" className={btnSecondary} disabled title={PROXIMA_ETAPA}>
                                    Usar
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default EquipoHerramientas;
