import React, { useEffect, useState } from 'react';
import { Lock, MessageSquare, Tag, Unlock, X } from 'lucide-react';
import EquipoNavegacion from './EquipoNavegacion';
import type { InventarioItem, PanelEquipo } from './types';
import { btnSecondary, KvDd, KvDt, KvList, muted, pillBase } from './ui';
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

const HERRAMIENTAS: { icono: string; titulo: string; nivel: string; detalle: string }[] = [
    {
        icono: '🔌',
        titulo: 'Aislar o liberar',
        nivel: '2',
        detalle: 'Corta la red del equipo y deja solo Wazuh. Si ya esta aislado, lo libera. Se confirma antes.',
    },
    {
        icono: '🔓',
        titulo: 'Desbloquear una IP',
        nivel: '2',
        detalle: 'Se hace desde la pestaña Bloqueos.',
    },
    {
        icono: '💬',
        titulo: 'Mensaje en pantalla',
        nivel: '2',
        detalle: 'Aviso al usuario. Va con la ventana de IT.',
    },
    {
        icono: '🏷️',
        titulo: 'Renombrar el equipo',
        nivel: '3',
        detalle: 'Pone el nombre guardado. Vale al reiniciar. No reinicia.',
    },
    {
        icono: '🔁',
        titulo: 'Reiniciar',
        nivel: '3',
        detalle: 'Con aviso previo y tiempo de espera.',
    },
    {
        icono: '🛑',
        titulo: 'Apagar',
        nivel: '3',
        detalle: 'Con aviso previo y tiempo de espera.',
    },
    {
        icono: '👤',
        titulo: 'Usuario local',
        nivel: '3',
        detalle: 'Deshabilitar o habilitar una cuenta.',
    },
    {
        icono: '🚪',
        titulo: 'Cerrar sesion',
        nivel: '3',
        detalle: 'Con aviso previo.',
    },
    {
        icono: '🧩',
        titulo: 'Terminar proceso',
        nivel: '3',
        detalle: 'Cierra un proceso puntual.',
    },
    {
        icono: '🗃️',
        titulo: 'Cuarentena de archivo',
        nivel: '3',
        detalle: 'Se mueve, no se borra.',
    },
    {
        icono: '📦',
        titulo: 'Programas',
        nivel: '3',
        detalle: 'Instalar o desinstalar con winget o msiexec.',
    },
    {
        icono: '⬇️',
        titulo: 'Windows Update',
        nivel: '3',
        detalle: 'Fuerza la busqueda e instalacion.',
    },
    {
        icono: '🛠️',
        titulo: 'Configuracion',
        nivel: '3',
        detalle: 'Politicas, servicios y tareas programadas.',
    },
];

interface Props {
    equipo: PanelEquipo;
    /** Entrada del inventario de red; sin ella no se muestran sitios ni bloqueos. */
    inv?: InventarioItem | null;
    onClose: () => void;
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

const EquipoFicha: React.FC<Props> = ({ equipo: e, inv, onClose }) => {
    const [tab, setTab] = useState<FichaTab>('datos');
    const ipSitios = inv ? inv.ip || e.ip : '';
    const nombreSitios = inv ? inv.nombre || e.nombre || e.wazuh?.nombre || '' : '';
    const energia = textoEnergia(e.energia);
    const w = e.wazuh;
    const nombre = e.nombre || e.nombre_omada || 'Sin nombre';

    useEffect(() => {
        const onKey = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.removeEventListener('keydown', onKey);
            document.body.style.overflow = prev;
        };
    }, [onClose]);

    const iconos = [
        { title: 'Mensaje en pantalla', icon: <MessageSquare className="h-5 w-5" /> },
        { title: 'Aislar o liberar', icon: <Lock className="h-5 w-5" /> },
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
                    {iconos.map((b) => (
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
                    ))}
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
                        <div>
                            {!w ? (
                                <p className={muted}>
                                    Este equipo no tiene agente Wazuh, así que no hay herramientas
                                    para usar.
                                </p>
                            ) : (
                                <p className={`${muted} mb-3`}>
                                    Nivel 2: automática y reversible. Nivel 3: pide confirmar.
                                </p>
                            )}
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                {HERRAMIENTAS.map((t) => (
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
                                        <button
                                            type="button"
                                            className={btnSecondary}
                                            disabled
                                            title={PROXIMA_ETAPA}
                                        >
                                            Usar
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : null}

                    {tab === 'msg' || tab === 'inv' ? (
                        <p className={muted}>Todavía no disponible desde tickets.</p>
                    ) : null}
                </div>
            </aside>
        </div>
    );
};

export default EquipoFicha;
