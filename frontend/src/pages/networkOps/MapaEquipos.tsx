import React, { useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import {
    agenteIdDe,
    ejecutarAccionAutorizada,
    enviarOrdenPc,
    nombreEquipoMapa,
    nombreParaOrden,
} from './ordenesPcApi';
import type { Alerta, AutorizacionFila, IncidenteFila, PanelEquipo } from './types';
import { btnSecondary, muted } from './ui';
import { alertaAbierta, extractErrorMessage, incidenteAbierto } from './utils';

const LAB: Record<EstadoMapa, string> = {
    aislado: 'Aislado',
    incidente: 'Con incidente',
    alerta: 'Con alerta',
    offline: 'Sin conexion',
    online: 'Normal',
};

const COL: Record<EstadoMapa, string> = {
    aislado: 'border-violet-400',
    incidente: 'border-red-400',
    alerta: 'border-orange-400',
    offline: 'border-gray-500',
    online: 'border-green-400',
};

const DOT: Record<EstadoMapa, string> = {
    aislado: 'bg-violet-400',
    incidente: 'bg-red-400',
    alerta: 'bg-orange-400',
    offline: 'bg-gray-500',
    online: 'bg-green-400',
};

const ORD: Record<EstadoMapa, number> = {
    aislado: 0,
    incidente: 1,
    alerta: 2,
    online: 3,
    offline: 4,
};

const GORD = [
    'Servidores',
    'PCs y notebooks',
    'Camaras, NVR y alarmas',
    'Telefonos IP',
    'Red',
    'Celulares y otros',
];

type EstadoMapa = 'aislado' | 'incidente' | 'alerta' | 'offline' | 'online';

interface FichaMapa {
    e: PanelEquipo;
    n: string;
    st: EstadoMapa;
    inc: IncidenteFila[];
    al: number;
}

interface Props {
    equipos: PanelEquipo[];
    autorizaciones: AutorizacionFila[];
    incidentes: IncidenteFila[];
    alertas?: Alerta[];
    loading?: boolean;
    onAbrirFicha: (e: PanelEquipo) => void;
    onReload: () => Promise<void>;
}

function grupoDe(e: PanelEquipo): string {
    const t = e.tipo || '';
    if (t === 'Servidor') return 'Servidores';
    if (t === 'PC' || t === 'Notebook') return 'PCs y notebooks';
    if (t === 'NVR' || t === 'Camara' || t === 'Alarma') return 'Camaras, NVR y alarmas';
    if (t === 'Telefono IP') return 'Telefonos IP';
    if (t === 'Punto de acceso') return 'Red';
    return 'Celulares y otros';
}

function enLinea(e: PanelEquipo): boolean {
    const c = e.conectado as unknown;
    return c === true || c === 'true' || c === 1 || e.wazuh?.estado === 'active';
}

function estadosMapa(
    eqs: PanelEquipo[],
    au: AutorizacionFila[],
    incs: IncidenteFila[],
    alertas: Alerta[]
): FichaMapa[] {
    const aisl: Record<string, AutorizacionFila> = {};
    au.slice()
        .sort((a, b) =>
            String(a.fecha_resuelta || a.fecha).localeCompare(String(b.fecha_resuelta || b.fecha))
        )
        .forEach((r) => {
            if (r.estado !== 'Ejecutada') return;
            const k = String(r.equipo || '').toLowerCase();
            if (r.accion === 'aislar') aisl[k] = r;
            else if (r.accion === 'desaislar') delete aisl[k];
        });
    const al: Record<string, number> = {};
    alertas.forEach((a) => {
        if (!alertaAbierta(a)) return;
        if (/conocido/i.test(String(a.titulo || ''))) return;
        const k = String(a.pc || '').toLowerCase();
        al[k] = (al[k] || 0) + 1;
    });
    return eqs.map((e) => {
        const n = nombreEquipoMapa(e);
        const k = n.toLowerCase();
        let st: EstadoMapa = enLinea(e) ? 'online' : 'offline';
        const ic = incs.filter(
            (i) => incidenteAbierto(i.estado) && String(i.equipo || '').toLowerCase() === k
        );
        if (al[k]) st = 'alerta';
        if (ic.length) st = 'incidente';
        if (aisl[k]) st = 'aislado';
        return { e, n, st, inc: ic, al: al[k] || 0 };
    });
}

async function registrarMapa(
    accion: string,
    x: FichaMapa,
    incidente: string
): Promise<void> {
    const inc = /^[A-Za-z0-9_-]{1,40}$/.test(incidente) ? incidente : '';
    await enviarOrdenPc('autorizacion_resolver', {
        nuevo: true,
        estado: 'Ejecutada',
        accion_pedida: accion,
        agente_id: agenteIdDe(x.e),
        equipo: nombreParaOrden(x.e, x.n) || x.n,
        motivo: 'Desde el mapa de equipos',
        resultado: 'Orden enviada',
        incidente: inc,
    });
}

const MapaEquipos: React.FC<Props> = ({
    equipos,
    autorizaciones,
    incidentes,
    alertas = [],
    loading,
    onAbrirFicha,
    onReload,
}) => {
    const [sel, setSel] = useState<string | null>(null);
    const [abiertos, setAbiertos] = useState<Record<string, boolean>>({});
    const [busy, setBusy] = useState(false);

    const xs = useMemo(
        () => estadosMapa(equipos, autorizaciones, incidentes, alertas),
        [equipos, autorizaciones, incidentes, alertas]
    );

    const grupos = useMemo(() => {
        const g: Record<string, FichaMapa[]> = {};
        xs.forEach((x) => {
            const nom = grupoDe(x.e);
            (g[nom] = g[nom] || []).push(x);
        });
        GORD.forEach((nom) => {
            g[nom]?.sort((a, b) => {
                const d = ORD[a.st] - ORD[b.st];
                return d !== 0 ? d : a.n.toLowerCase() < b.n.toLowerCase() ? -1 : 1;
            });
        });
        return g;
    }, [xs]);

    const sx = xs.find((x) => x.n === sel) || null;

    const correr = async (accion: string, x: FichaMapa, incidente: string) => {
        const nombre = nombreParaOrden(x.e, x.n);
        if (!nombre || !agenteIdDe(x.e)) {
            toast.error('No se puede enviar la orden: faltan el nombre o el agente del equipo.');
            return;
        }
        setBusy(true);
        try {
            await ejecutarAccionAutorizada(accion, x.e, nombre, '');
            await registrarMapa(accion, x, incidente);
            toast.success(`Orden enviada a ${x.n}`);
            await onReload();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    const aislar = (x: FichaMapa) => {
        const yaA = x.st === 'aislado';
        const srv = x.e.tipo === 'Servidor';
        const ac = yaA ? 'desaislar' : 'aislar';
        if (
            !window.confirm(
                `${yaA ? 'Quitar el aislamiento de ' : 'Aislar de la red a '}${x.n}?${
                    srv && !yaA ? ' ATENCION: es un SERVIDOR, puede cortar un servicio.' : ''
                }`
            )
        ) {
            return;
        }
        if (srv && !yaA && !window.confirm(`Confirmacion final: aislar el servidor ${x.n}?`)) return;
        void correr(ac, x, (x.inc[0] && x.inc[0].codigo) || '');
    };

    const cerrarSesion = (x: FichaMapa) => {
        if (!window.confirm(`Cerrar la sesion de Windows en ${x.n} con aviso de 10 minutos?`)) return;
        void correr('cerrar_sesion', x, '');
    };

    const apagar = (x: FichaMapa) => {
        if (
            !window.confirm(
                `Apagar ${x.n} con aviso de 10 minutos? Si esta apagada, no se puede volver a prender desde aca.`
            )
        ) {
            return;
        }
        void correr('apagar', x, '');
    };

    return (
        <div className="mb-4 mt-2">
            <div className="mb-2 flex flex-wrap items-center gap-2">
                <b className="mr-2 text-sm text-gray-900">Mapa de equipos ({xs.length})</b>
                {(Object.keys(LAB) as EstadoMapa[]).map((k) => (
                    <span key={k} className={`${muted} inline-flex items-center gap-1`}>
                        <span className={`inline-block h-2.5 w-2.5 rounded-sm ${DOT[k]}`} />
                        {LAB[k]} {xs.filter((x) => x.st === k).length}
                    </span>
                ))}
                <button
                    type="button"
                    className={btnSecondary}
                    disabled={busy || loading}
                    onClick={() => void onReload()}
                >
                    Actualizar
                </button>
            </div>
            {loading && !equipos.length ? <p className={muted}>Cargando mapa...</p> : null}
            {GORD.map((g) => {
                const L = grupos[g];
                if (!L) return null;
                const bad = L.filter(
                    (x) => x.st === 'incidente' || x.st === 'alerta' || x.st === 'aislado'
                ).length;
                const abierto =
                    abiertos[g] !== undefined
                        ? abiertos[g]
                        : (g !== 'Celulares y otros' && g !== 'Telefonos IP') || bad > 0;
                return (
                    <div key={g}>
                        <button
                            type="button"
                            className="mb-1 mt-2 block text-left text-sm font-bold text-gray-900"
                            onClick={() => setAbiertos((prev) => ({ ...prev, [g]: !abierto }))}
                        >
                            {abierto ? 'v ' : '> '}
                            {g} ({L.length})
                            {bad ? ` - ${bad} con novedades` : ''}
                        </button>
                        {abierto ? (
                            <div className="flex flex-wrap gap-1.5">
                                {L.map((x) => (
                                    <button
                                        key={`${x.e.mac}|${x.n}`}
                                        type="button"
                                        title={`${x.n} - ${x.e.ip || ''} - ${LAB[x.st]}`}
                                        className={`h-11 w-24 overflow-hidden rounded-lg border-l-4 bg-gray-100 px-1.5 py-1 text-left text-[11px] leading-tight ${COL[x.st]} ${
                                            sel === x.n ? 'outline outline-2 outline-offset-0' : ''
                                        }`}
                                        onClick={() => setSel(x.n)}
                                    >
                                        <div className="truncate font-bold text-gray-900">{x.n}</div>
                                        <div className="truncate text-gray-500">{x.e.ip || ''}</div>
                                    </button>
                                ))}
                            </div>
                        ) : null}
                    </div>
                );
            })}
            {sx ? (
                <div className={`mt-3 rounded-xl border-l-4 bg-gray-50 p-3 ${COL[sx.st]}`}>
                    <div>
                        <b className="text-[15px] text-gray-900">{sx.n}</b>
                        <span className={`${muted} ml-2`}>{LAB[sx.st]}</span>
                    </div>
                    <p className={muted}>
                        {[sx.e.tipo || 'Sin clasificar', sx.e.ip, sx.e.mac, sx.e.sitio]
                            .filter(Boolean)
                            .join(' - ')}
                    </p>
                    {sx.inc.length ? (
                        <p className="text-sm text-gray-800">
                            Incidentes abiertos: {sx.inc.map((i) => i.codigo).join(', ')}
                        </p>
                    ) : null}
                    {sx.al ? <p className="text-sm text-gray-800">Alertas abiertas: {sx.al}</p> : null}
                    <div className="mt-2 flex flex-wrap gap-1">
                        <button
                            type="button"
                            className={btnSecondary}
                            disabled={busy}
                            onClick={() => onAbrirFicha(sx.e)}
                        >
                            Abrir ficha
                        </button>
                        {!agenteIdDe(sx.e) ? (
                            <span className={muted}>
                                Sin agente Wazuh: no se puede aislar ni apagar desde aca.
                            </span>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    className={btnSecondary}
                                    disabled={busy}
                                    onClick={() => aislar(sx)}
                                >
                                    {sx.st === 'aislado' ? 'Quitar aislamiento' : 'Aislar de la red'}
                                </button>
                                <button
                                    type="button"
                                    className={btnSecondary}
                                    disabled={busy}
                                    onClick={() => cerrarSesion(sx)}
                                >
                                    Cerrar sesion con aviso (10 min)
                                </button>
                                {sx.e.tipo !== 'Servidor' ? (
                                    <button
                                        type="button"
                                        className={btnSecondary}
                                        disabled={busy}
                                        onClick={() => apagar(sx)}
                                    >
                                        Apagar con aviso (10 min)
                                    </button>
                                ) : null}
                            </>
                        )}
                    </div>
                </div>
            ) : null}
        </div>
    );
};

export default MapaEquipos;
