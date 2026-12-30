import React, { useEffect, useMemo, useState } from 'react';
import { Lock, MessageSquare, Tag, Unlock, X } from 'lucide-react';
import EquipoHerramientas, {
    bloqueoHerramienta,
    HerramientaModal,
    type ContextoHerramientas,
    type HerramientaId,
} from './EquipoHerramientas';
import EquipoMensajes, { hayMensajesNuevos, pcMensajes } from './EquipoMensajes';
import EquipoNavegacion from './EquipoNavegacion';
import EquipoProgramas from './EquipoProgramas';
import EquipoRenombrar from './EquipoRenombrar';
import { esServidor, estadoAislamiento, type EstadoAislamiento, type MensajesResumenData } from './ordenesPcApi';
import type { HistorialItem, InventarioItem, PanelEquipo } from './types';
import { usePanelLectura } from './usePanelLectura';
import { KvDd, KvDt, KvList, muted } from './ui';
import {
    equipoTieneSitios,
    formatFecha,
    latAd,
    latBl,
    latDef,
    latFd,
    latInst,
    latMins,
    latPd,
    latRb,
    latUp,
    pillTonoClass,
    PROXIMA_ETAPA,
    textoEnergia,
} from './utils';

type FichaTab = 'datos' | 'salud' | 'herr' | 'msg' | 'inv';

const TABS: { id: FichaTab; label: string }[] = [
    { id: 'datos', label: 'Datos' },
    { id: 'salud', label: 'Salud' },
    { id: 'herr', label: 'Herramientas' },
    { id: 'msg', label: 'Mensajes' },
    { id: 'inv', label: 'Inventario' },
];

interface Props {
    equipo: PanelEquipo;
    /** Entrada del inventario de red; sin ella no se muestran sitios ni bloqueos. */
    inv?: InventarioItem | null;
    /** Historial del panel: de ahí sale si el equipo está aislado. */
    historial?: HistorialItem[] | null;
    onRefresh?: () => void;
    onClose: () => void;
}

/** Orden de aislamiento recién enviada, hasta que aparezca en el historial. */
interface OrdenLocal {
    agente: string;
    modo: 'aislar' | 'desaislar';
    fecha: string;
    previo: string;
}

function firmaAislamiento(a: EstadoAislamiento | null): string {
    return a ? `${a.estado}|${a.h?.fecha || ''}|${a.hq?.fecha || ''}` : '';
}

function textoCampo(v: string | number | null | undefined): string {
    if (v === null || v === undefined || v === '') return '—';
    return String(v);
}

const SaludFila: React.FC<{ label: string; lectura: { texto: string; tono: 'ok' | 'aviso' | 'mal' | 'gris' } }> = ({
    label,
    lectura,
}) => (
    <>
        <KvDt>{label}</KvDt>
        <KvDd>
            <span className={pillTonoClass(lectura.tono)}>{lectura.texto}</span>
        </KvDd>
    </>
);

const EquipoFicha: React.FC<Props> = ({ equipo: e, inv, historial, onRefresh, onClose }) => {
    const [tab, setTab] = useState<FichaTab>('datos');
    const [abierta, setAbierta] = useState<HerramientaId | null>(null);
    const [ordenLocal, setOrdenLocal] = useState<OrdenLocal | null>(null);
    const [vistoTick, setVistoTick] = useState(0);
    const resumenMsg = usePanelLectura<MensajesResumenData>('mensajes_resumen', { auto: true });
    const ipSitios = inv ? inv.ip || e.ip : '';
    const nombreSitios = inv ? inv.nombre || e.nombre || e.wazuh?.nombre || '' : '';
    const energia = textoEnergia(e.energia);
    const w = e.wazuh;
    const nombre = e.nombre || e.nombre_omada || 'Sin nombre';

    const agente = w?.nombre || '';
    const delHistorial = useMemo(() => estadoAislamiento(historial, agente), [historial, agente]);
    let aislamiento = delHistorial;
    if (ordenLocal && ordenLocal.agente === agente && ordenLocal.previo === firmaAislamiento(delHistorial)) {
        const ev = { fecha: ordenLocal.fecha } as HistorialItem;
        aislamiento =
            ordenLocal.modo === 'aislar'
                ? { estado: 'aislando', h: ev }
                : { ...delHistorial, estado: 'quitando', hq: ev };
    }
    const ctx: ContextoHerramientas = { equipo: e, servidor: esServidor(e, inv?.tipo), aislamiento };
    const bloqueoCandado = bloqueoHerramienta('aislar', ctx);
    const pcMsg = pcMensajes(e, resumenMsg.data?.items);
    const itemMsg = (resumenMsg.data?.items || []).find((x) => x.pc === pcMsg);
    const msgNuevos = hayMensajesNuevos(itemMsg, pcMsg) && vistoTick >= 0;
    const bloqueoProgramas = (() => {
        if (!w || !w.id) return 'Esta PC no tiene agente Wazuh.';
        if (String(w.estado) !== 'active') return `La PC no está conectada ahora (agente ${w.estado}).`;
        return '';
    })();
    const irA = (destino: FichaTab, scrollRenombrar = false) => {
        setTab(destino);
        if (scrollRenombrar) {
            window.setTimeout(() => {
                document.getElementById('renombrar-equipo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 50);
        }
    };

    const onAislamiento = (modo: 'aislar' | 'desaislar') => {
        setOrdenLocal({
            agente,
            modo,
            fecha: new Date().toISOString(),
            previo: firmaAislamiento(delHistorial),
        });
        onRefresh?.();
    };

    useEffect(() => {
        const onKey = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape' && !abierta) onClose();
        };
        document.addEventListener('keydown', onKey);
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.removeEventListener('keydown', onKey);
            document.body.style.overflow = prev;
        };
    }, [onClose, abierta]);

    const iconos: { title: string; icon: React.ReactNode; aislar?: boolean }[] = [
        { title: 'Mensaje en pantalla', icon: <MessageSquare className="h-5 w-5" /> },
        { title: 'Aislar o liberar', icon: <Lock className="h-5 w-5" />, aislar: true },
        { title: 'Desbloquear', icon: <Unlock className="h-5 w-5" /> },
        { title: 'Etiqueta', icon: <Tag className="h-5 w-5" /> },
    ];

    return (
        <div
            className="fixed inset-0 z-50 flex justify-end"
            role="dialog"
            aria-modal="true"
            aria-label={`Ficha de ${nombre}`}
        >
            <div className="absolute inset-0 bg-black/40" onClick={onClose} />
            <aside className="relative flex h-full w-full flex-col bg-white shadow-2xl md:max-w-xl lg:max-w-2xl">
                <div className="flex items-start justify-between gap-3 border-b border-gray-100 px-4 py-4 sm:px-5">
                    <div className="min-w-0">
                        <h2 className="truncate text-lg font-bold text-gray-900">{nombre}</h2>
                        <p className={`${muted} mt-0.5`}>
                            {textoCampo(e.ip)} · {textoCampo(e.mac)} · {textoCampo(e.tipo)}
                        </p>
                        <p className="mt-1">
                            <span className={pillTonoClass(energia.tono)}>{energia.texto}</span>
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-xl p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-800"
                        aria-label="Cerrar"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <div className="flex flex-wrap gap-2 px-4 pt-3 sm:px-5">
                    {iconos.map((b) =>
                        b.aislar ? (
                            <button
                                key={b.title}
                                type="button"
                                className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border ${
                                    aislamiento
                                        ? 'border-red-200 bg-red-50 text-red-700'
                                        : 'border-gray-200 bg-white text-gray-700'
                                } enabled:hover:bg-gray-50 disabled:opacity-50`}
                                disabled={Boolean(bloqueoCandado)}
                                title={bloqueoCandado || (aislamiento ? 'Quitar aislamiento' : b.title)}
                                aria-label={b.title}
                                onClick={() => setAbierta('aislar')}
                            >
                                {b.icon}
                            </button>
                        ) : b.title === 'Mensaje en pantalla' ? (
                            <button
                                key={b.title}
                                type="button"
                                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 enabled:hover:bg-gray-50"
                                title={b.title}
                                aria-label={b.title}
                                onClick={() => irA('msg')}
                            >
                                {b.icon}
                            </button>
                        ) : b.title === 'Etiqueta' ? (
                            <button
                                key={b.title}
                                type="button"
                                className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-700 enabled:hover:bg-gray-50 disabled:opacity-50"
                                disabled={!w}
                                title={!w ? 'Esta PC no tiene agente Wazuh.' : 'Renombrar el equipo'}
                                aria-label={b.title}
                                onClick={() => irA('datos', true)}
                            >
                                {b.icon}
                            </button>
                        ) : (
                        <button
                            key={b.title}
                            type="button"
                            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-500"
                            disabled
                            title={PROXIMA_ETAPA}
                            aria-label={b.title}
                        >
                            {b.icon}
                        </button>
                        )
                    )}
                </div>

                <div className="mt-3 flex gap-1 overflow-x-auto border-b border-gray-100 px-4 sm:px-5">
                    {TABS.map((t) => (
                        <button
                            key={t.id}
                            type="button"
                            onClick={() => setTab(t.id)}
                            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${
                                tab === t.id
                                    ? 'border-red-600 text-gray-900'
                                    : 'border-transparent text-gray-500 hover:text-gray-800'
                            }`}
                        >
                            {t.label}
                            {t.id === 'msg' && msgNuevos ? <span className="ml-1 text-red-600">●</span> : null}
                        </button>
                    ))}
                </div>

                <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5">
                    {tab === 'datos' ? (
                        <KvList>
                            <KvDt>Nombre</KvDt>
                            <KvDd>{textoCampo(e.nombre)}</KvDd>
                            <KvDt>IP</KvDt>
                            <KvDd>{textoCampo(e.ip)}</KvDd>
                            <KvDt>MAC</KvDt>
                            <KvDd className="font-mono">{textoCampo(e.mac)}</KvDd>
                            <KvDt>Tipo</KvDt>
                            <KvDd>{textoCampo(e.tipo)}</KvDd>
                            <KvDt>Sitio</KvDt>
                            <KvDd>{textoCampo(e.sitio)}</KvDd>
                            <KvDt>Nombre en Omada</KvDt>
                            <KvDd>{textoCampo(e.nombre_omada)}</KvDd>
                            <KvDt>Nombre sugerido</KvDt>
                            <KvDd>{textoCampo(e.sugerido)}</KvDd>
                            <KvDt>Conectado</KvDt>
                            <KvDd>{e.conectado ? 'Sí' : 'No'}</KvDd>
                            <KvDt>Tráfico</KvDt>
                            <KvDd>
                                {e.trafico_mb
                                    ? `${e.trafico_mb.toLocaleString('es-AR')} MB`
                                    : '—'}
                            </KvDd>
                            <KvDt>Energía</KvDt>
                            <KvDd>
                                <span className={pillTonoClass(energia.tono)}>{energia.texto}</span>
                            </KvDd>
                            {w ? (
                                <>
                                    <KvDt>Wazuh id</KvDt>
                                    <KvDd>{textoCampo(w.id)}</KvDd>
                                    <KvDt>Wazuh nombre</KvDt>
                                    <KvDd>{textoCampo(w.nombre)}</KvDd>
                                    <KvDt>Wazuh estado</KvDt>
                                    <KvDd>{textoCampo(w.estado)}</KvDd>
                                    <KvDt>Wazuh SO</KvDt>
                                    <KvDd>{textoCampo(w.so)}</KvDd>
                                    <KvDt>Wazuh versión</KvDt>
                                    <KvDd>{textoCampo(w.version)}</KvDd>
                                    <KvDt>Wazuh último</KvDt>
                                    <KvDd>{w.ultimo ? formatFecha(w.ultimo) : '—'}</KvDd>
                                </>
                            ) : (
                                <>
                                    <KvDt>Wazuh</KvDt>
                                    <KvDd>Sin agente</KvDd>
                                </>
                            )}
                        </KvList>
                    ) : null}

                    {tab === 'datos' ? (
                        <EquipoRenombrar
                            equipo={e}
                            servidor={ctx.servidor}
                            activo={String(w?.estado || '') === 'active'}
                        />
                    ) : null}

                    {tab === 'datos' && inv && ipSitios && equipoTieneSitios(inv.tipo) ? (
                        <div className="mt-5 space-y-3 border-t border-gray-100 pt-4">
                            <EquipoNavegacion
                                key={inv.mac || inv.id}
                                mac={inv.mac}
                                ip={ipSitios}
                                nombre={nombreSitios}
                            />
                        </div>
                    ) : null}

                    {tab === 'salud' ? (
                        e.lat ? (
                            <div>
                                {(() => {
                                    const lat = e.lat;
                                    const rb = latRb(lat.rb);
                                    const problemas: string[] = [];
                                    if (latDef(lat.def).tono === 'mal') problemas.push('Defender');
                                    if (latFd(lat.fd).tono === 'mal' || latFd(lat.fd).tono === 'aviso') {
                                        problemas.push('Firmas');
                                    }
                                    if (latBl(lat.bl).tono === 'mal') problemas.push('BitLocker');
                                    if (latPd(lat.pd).tono === 'mal' || latPd(lat.pd).tono === 'aviso') {
                                        problemas.push('Último parche');
                                    }
                                    if (latUp(lat.up).tono === 'mal' || latUp(lat.up).tono === 'aviso') {
                                        problemas.push('Encendida');
                                    }
                                    if (rb.tono === 'mal') problemas.push('Reinicio');
                                    return (
                                        <p className={`${muted} mb-3`}>
                                            {problemas.length
                                                ? `Con problemas: ${problemas.join(' · ')}`
                                                : 'Todo en orden.'}
                                        </p>
                                    );
                                })()}
                                <KvList>
                                    <KvDt>Estado</KvDt>
                                    <KvDd>
                                        <span className={pillTonoClass(energia.tono)}>
                                            {energia.texto}
                                        </span>
                                        <div className={muted}>{latMins(e.lat.mins).texto}</div>
                                        {e.lat.rb ? (
                                            <div className="mt-1">
                                                <span className={pillTonoClass(latRb(e.lat.rb).tono)}>
                                                    {latRb(e.lat.rb).texto}
                                                </span>
                                            </div>
                                        ) : null}
                                    </KvDd>
                                    <SaludFila label="Defender" lectura={latDef(e.lat.def)} />
                                    <SaludFila label="Firmas" lectura={latFd(e.lat.fd)} />
                                    <SaludFila label="BitLocker" lectura={latBl(e.lat.bl)} />
                                    <SaludFila label="Último parche" lectura={latPd(e.lat.pd)} />
                                    <SaludFila label="Encendida" lectura={latUp(e.lat.up)} />
                                    <SaludFila label="Instalador" lectura={latInst(e.lat.inst)} />
                                    <SaludFila label="Reinicio pendiente" lectura={latRb(e.lat.rb)} />
                                    <SaludFila label="AnyDesk" lectura={latAd(e.lat.ad)} />
                                </KvList>
                            </div>
                        ) : (
                            <p className={muted}>
                                Esta PC todavía no manda datos de salud. Se llenan cuando corre el
                                instalador nuevo (AgenteBacar) en el equipo.
                            </p>
                        )
                    ) : null}

                    {tab === 'herr' ? (
                        <EquipoHerramientas
                            ctx={ctx}
                            onAbrir={setAbierta}
                            onIr={(destino) => irA(destino === 'msg' ? 'msg' : 'datos', destino === 'renombrar')}
                        />
                    ) : null}

                    {tab === 'msg' ? (
                        <EquipoMensajes
                            equipo={e}
                            resumen={resumenMsg.data?.items}
                            onVisto={() => setVistoTick((n) => n + 1)}
                        />
                    ) : null}

                    {tab === 'inv' ? (
                        <EquipoProgramas
                            equipo={e}
                            servidor={ctx.servidor}
                            bloqueo={bloqueoProgramas}
                            onWinget={() => setAbierta('programas')}
                        />
                    ) : null}
                </div>
            </aside>
            {abierta ? (
                <HerramientaModal
                    key={`${abierta}|${w?.id || ''}`}
                    id={abierta}
                    ctx={ctx}
                    onClose={() => setAbierta(null)}
                    onAislamiento={onAislamiento}
                />
            ) : null}
        </div>
    );
};

export default EquipoFicha;
