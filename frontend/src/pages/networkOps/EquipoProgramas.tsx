import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { clInput } from '../../utils/cleanLightUi';
import {
    base64Utf8,
    enviarOrdenPc,
    leerListaPc,
    leerOrdenPc,
    nombrePc,
    type AnalizarProgramaItem,
    type AnalizarProgramasData,
    type ExplicarProgramaData,
    type InstaladosPcData,
    type ListaPcItem,
    type VeredictoPrograma,
} from './ordenesPcApi';
import ProgramasBloqueadosModal from './ProgramasBloqueadosModal';
import type { PanelEquipo } from './types';
import { btnSecondary, muted } from './ui';
import { extractErrorMessage } from './utils';

const SONDEO_MS = 3000;
const SONDEO_MAX = 30;
const LOTE = 150;
const REINTENTOS = 8;

const PROT = [
    'wazuh',
    'ossec',
    'anydesk',
    'sysmon',
    'bacarit',
    'mysql',
    'defender',
    'microsoft visual c',
    '.net',
    'microsoft windows',
    'windows driver',
    'webview2',
    'microsoft edge',
];

const VCOL: Record<string, string> = {
    Sospechoso: 'bg-red-100 text-red-700',
    Revisar: 'bg-amber-100 text-amber-800',
    Normal: 'bg-emerald-100 text-emerald-700',
    Pendiente: 'bg-gray-100 text-gray-600',
};
const VORD: Record<string, number> = { Sospechoso: 0, Revisar: 1, Pendiente: 2, Normal: 3 };

function limpiaRuta(r: string | undefined): string {
    const p = String(r || '')
        .split('\\')
        .join('/')
        .split('/');
    for (let i = 0; i < p.length - 1; i += 1) {
        if (p[i].toLowerCase() === 'users') {
            p[i + 1] = 'u';
            break;
        }
    }
    return p.join('/');
}

function Insignia({ v, texto }: { v: string; texto?: string }) {
    return (
        <span className={`mr-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${VCOL[v] || VCOL.Pendiente}`}>
            {texto || v}
        </span>
    );
}

async function analizarLote(
    items: AnalizarProgramaItem[],
    vivo: () => boolean,
    prog: (d: number, t: number) => void
): Promise<(VeredictoPrograma | undefined)[]> {
    const out: (VeredictoPrograma | undefined)[] = new Array(items.length);
    const pedir = async (
        sub: AnalizarProgramaItem[],
        n: number,
        largo: number,
        base: number
    ): Promise<VeredictoPrograma[]> => {
        const r = await leerOrdenPc<AnalizarProgramasData>('analizar_programas', { lista: sub });
        const rs = Array.isArray(r.res) ? r.res.slice() : [];
        const pend = rs.filter((x) => x && x.pend).length;
        if (vivo()) prog(base + largo - pend, items.length);
        if (pend > 0 && n < REINTENTOS) {
            const idx: number[] = [];
            const sb: AnalizarProgramaItem[] = [];
            rs.forEach((x, i) => {
                if (x && x.pend) {
                    idx.push(i);
                    sb.push(sub[i]);
                }
            });
            const r2 = await pedir(sb, n + 1, largo, base);
            r2.forEach((x, j) => {
                rs[idx[j]] = x;
            });
        }
        return rs;
    };
    for (let desde = 0; desde < items.length; desde += LOTE) {
        if (!vivo()) return out;
        const sub = items.slice(desde, desde + LOTE);
        const rs = await pedir(sub, 0, sub.length, desde);
        rs.forEach((r, i) => {
            out[desde + i] = r;
        });
    }
    return out;
}

interface Props {
    equipo: PanelEquipo;
    servidor: boolean;
    bloqueo: string;
    onWinget?: () => void;
}

const EquipoProgramas: React.FC<Props> = ({ equipo: e, servidor, bloqueo, onWinget }) => {
    const agenteId = String(e.wazuh?.id ?? '');
    const pc = nombrePc(e);
    const [modo, setModo] = useState<'A' | 'I'>('A');
    const [abiertos, setAbiertos] = useState<ListaPcItem[]>([]);
    const [instalados, setInstalados] = useState<ListaPcItem[]>([]);
    const [va, setVa] = useState<(VeredictoPrograma | undefined)[]>([]);
    const [vi, setVi] = useState<(VeredictoPrograma | undefined)[]>([]);
    const [estado, setEstado] = useState('');
    const [error, setError] = useState(false);
    const [filtro, setFiltro] = useState('');
    const [veredicto, setVeredicto] = useState('todos');
    const [progreso, setProgreso] = useState<{ d: number; t: number } | null>(null);
    const [explica, setExplica] = useState<Record<string, string>>({});
    const [bloqPrecarga, setBloqPrecarga] = useState<string | null>(null);
    const vivoRef = useRef(true);
    const sondeoRef = useRef<number | undefined>(undefined);
    const modoRef = useRef(modo);
    modoRef.current = modo;

    const avisar = (texto: string, esError = false) => {
        setEstado(texto);
        setError(esError);
    };

    const cargarA = useCallback(async () => {
        if (bloqueo) {
            avisar(bloqueo, true);
            return;
        }
        window.clearTimeout(sondeoRef.current);
        setModo('A');
        setAbiertos([]);
        setVa([]);
        setProgreso(null);
        avisar('Pidiendo la lista a la PC...');
        const rid = String(Date.now());
        try {
            await enviarOrdenPc('procesos_pc', { agente_id: agenteId, pc, rid });
        } catch (err) {
            if (vivoRef.current) avisar(`No se pudo: ${extractErrorMessage(err)}`, true);
            return;
        }
        let n = 0;
        const sond = async () => {
            n += 1;
            try {
                const x = await leerListaPc(rid);
                if (!vivoRef.current || modoRef.current !== 'A') return;
                if (x.listo) {
                    const lista = Array.isArray(x.lista) ? x.lista.filter(Boolean) : [];
                    setAbiertos(lista);
                    setVa(new Array(lista.length));
                    const k = lista.filter((y) => y.t).length;
                    avisar(`${k} aplicaciones con ventana, ${lista.length} programas. Analizando con IA...`);
                    if (!lista.length) {
                        avisar('0 aplicaciones con ventana, 0 programas.');
                        return;
                    }
                    setProgreso({ d: 0, t: lista.length });
                    try {
                        const V = await analizarLote(
                            lista.map((y) => ({
                                n: String(y.n || 'sin nombre').slice(0, 200),
                                f: String(y.f || '').slice(0, 200),
                                r: limpiaRuta(y.r).slice(0, 400),
                                k: String(y.k || '').slice(0, 200),
                            })),
                            () => vivoRef.current && modoRef.current === 'A',
                            (d, t) => {
                                if (vivoRef.current && modoRef.current === 'A') setProgreso({ d, t });
                            }
                        );
                        if (!vivoRef.current || modoRef.current !== 'A') return;
                        setVa(V);
                        setProgreso(null);
                        avisar(
                            `${k} aplicaciones con ventana, ${lista.length} programas. Toca Cerrar si algo se colgo; el veredicto de la IA es una guia, no una orden.`
                        );
                    } catch (err) {
                        if (vivoRef.current && modoRef.current === 'A') {
                            setProgreso(null);
                            avisar(`No se pudo analizar: ${extractErrorMessage(err)}`, true);
                        }
                    }
                } else if (n < SONDEO_MAX) {
                    sondeoRef.current = window.setTimeout(() => void sond(), SONDEO_MS);
                } else {
                    avisar(
                        'La PC no respondio a tiempo (esta apagada o no tiene la version nueva del instalador).',
                        true
                    );
                }
            } catch (err) {
                if (vivoRef.current) avisar(`No se pudo: ${extractErrorMessage(err)}`, true);
            }
        };
        sondeoRef.current = window.setTimeout(() => void sond(), SONDEO_MS);
    }, [bloqueo, agenteId, pc]);

    const cargarI = useCallback(async () => {
        if (bloqueo) {
            avisar(bloqueo, true);
            return;
        }
        window.clearTimeout(sondeoRef.current);
        setModo('I');
        setInstalados([]);
        setVi([]);
        setProgreso(null);
        avisar('Leyendo los programas instalados (desde Wazuh)...');
        try {
            const x = await leerOrdenPc<InstaladosPcData>('instalados_pc', { agente_id: agenteId });
            if (!vivoRef.current || modoRef.current !== 'I') return;
            const lista = Array.isArray(x.lista) ? x.lista.filter(Boolean) : [];
            setInstalados(lista);
            setVi(new Array(lista.length));
            avisar(`${lista.length} programas instalados. Analizando con IA...`);
            if (!lista.length) return;
            setProgreso({ d: 0, t: lista.length });
            const V = await analizarLote(
                lista.map((y) => ({
                    n: String(y.n || 'sin nombre').slice(0, 200),
                    f: String(y.e || '').slice(0, 200),
                    r: '',
                    k: '',
                })),
                () => vivoRef.current && modoRef.current === 'I',
                (d, t) => {
                    if (vivoRef.current && modoRef.current === 'I') setProgreso({ d, t });
                }
            );
            if (!vivoRef.current || modoRef.current !== 'I') return;
            setVi(V);
            setProgreso(null);
            avisar(
                `${lista.length} programas instalados (segun el ultimo inventario de Wazuh, puede tener unas horas de atraso). El veredicto de la IA es una guia, no una orden.`
            );
        } catch (err) {
            if (vivoRef.current && modoRef.current === 'I') {
                setProgreso(null);
                avisar(`No se pudo: ${extractErrorMessage(err)}`, true);
            }
        }
    }, [bloqueo, agenteId]);

    const cargarARef = useRef(cargarA);
    cargarARef.current = cargarA;
    useEffect(() => {
        vivoRef.current = true;
        const t = window.setTimeout(() => void cargarARef.current(), 50);
        return () => {
            vivoRef.current = false;
            window.clearTimeout(t);
            window.clearTimeout(sondeoRef.current);
        };
    }, []);

    const pedirExplicacion = async (it: ListaPcItem, tipo: 'abierto' | 'instalado', clave: string) => {
        if (explica[clave] && explica[clave] !== '...') {
            setExplica((prev) => {
                const next = { ...prev };
                delete next[clave];
                return next;
            });
            return;
        }
        setExplica((prev) => ({ ...prev, [clave]: '...' }));
        try {
            const vend = tipo === 'abierto' ? it.f || '' : it.e || '';
            const x = await leerOrdenPc<ExplicarProgramaData>('explicar_programa', {
                n: String(it.n || ''),
                f: vend,
                v: String(it.v || ''),
                r: limpiaRuta(it.r),
                k: String(it.k || ''),
                tipo,
            });
            if (!vivoRef.current) return;
            const lineas = [
                `Que es: ${x.que_es || ''}`,
                `Fabricante: ${x.fabricante || ''}`,
                `De donde viene: ${x.origen || ''}`,
                `Que hace: ${x.que_hace || ''}`,
                `Riesgo: ${x.riesgo || ''} ${x.riesgo_motivo || ''}`.trim(),
                `Recomendacion de la IA: ${x.recomendacion || ''} ${x.razon || ''}`.trim(),
                'Explicacion generada por IA: puede equivocarse. Verifica antes de desinstalar.',
            ];
            setExplica((prev) => ({ ...prev, [clave]: lineas.join('\n') }));
        } catch (err) {
            if (vivoRef.current) {
                setExplica((prev) => {
                    const next = { ...prev };
                    delete next[clave];
                    return next;
                });
                toast.error(extractErrorMessage(err));
            }
        }
    };

    const cerrarProg = async (x: ListaPcItem) => {
        const n = String(x.n || '');
        const m = x.w
            ? `ATENCION: ${n} es un programa delicado; cortarlo puede dejar la PC sin sesion o sin un servicio. Cerrarlo igual en ${pc}?`
            : `Cerrar ${n} en ${pc}? Se cierra a la fuerza y se puede perder lo que no este guardado.`;
        if (!window.confirm(m)) return;
        try {
            await enviarOrdenPc('terminar_proceso_pc', {
                agente_id: agenteId,
                pc,
                modo: 'terminar',
                valor: n,
            });
            avisar(`Orden enviada a ${pc} para cerrar ${n}. El resultado queda en el Historial.`);
            toast.success(`Orden enviada a ${pc}.`);
        } catch (err) {
            const t = extractErrorMessage(err);
            avisar(`No se pudo: ${t}`, true);
            toast.error(t);
        }
    };

    const desinstalar = async (x: ListaPcItem, v?: VeredictoPrograma) => {
        const n = String(x.n || '');
        if (
            !window.confirm(
                `Desinstalar ${n} de ${pc}?${v?.v === 'Normal' ? ' (parece un programa normal)' : ''} Se desinstala en segundo plano, sin preguntarle al usuario, y no se puede deshacer desde el panel.`
            )
        ) {
            return;
        }
        try {
            await enviarOrdenPc('desinstalar_pc', {
                agente_id: agenteId,
                pc,
                valor: base64Utf8(n),
            });
            avisar(
                `Orden enviada a ${pc} para desinstalar ${n}. Puede tardar varios minutos; el resultado queda en el Historial. Si el programa no tiene desinstalacion silenciosa, queda anotado y hay que hacerlo a mano.`
            );
            toast.success(`Orden enviada a ${pc}.`);
        } catch (err) {
            const t = extractErrorMessage(err);
            avisar(`No se pudo: ${t}`, true);
            toast.error(t);
        }
    };

    const lista = modo === 'A' ? abiertos : instalados;
    const vers = modo === 'A' ? va : vi;
    const conteo = { Sospechoso: 0, Revisar: 0, Normal: 0, Pendiente: 0 };
    vers.forEach((v) => {
        const k = (v?.v || 'Pendiente') as keyof typeof conteo;
        if (conteo[k] !== undefined) conteo[k] += 1;
        else conteo.Pendiente += 1;
    });

    const filtrados = lista
        .map((it, i) => ({ it, v: vers[i] || { v: 'Pendiente', c: 'Sin analizar' } }))
        .filter(({ it, v }) => {
            const q = filtro.trim().toLowerCase();
            const t = `${it.n || ''} ${it.t || ''} ${it.e || ''}`.toLowerCase();
            if (q && t.indexOf(q) < 0) return false;
            const vv = v.v || 'Pendiente';
            if (veredicto === 'sosp' && vv !== 'Sospechoso') return false;
            if (veredicto === 'alerta' && vv !== 'Sospechoso' && vv !== 'Revisar') return false;
            return true;
        });

    const grupos: Record<string, { it: ListaPcItem; v: VeredictoPrograma }[]> = {};
    filtrados.forEach((o) => {
        const c = o.v.c || 'Otros';
        (grupos[c] = grupos[c] || []).push(o);
    });
    const peor = (L: { v: VeredictoPrograma }[]) => {
        let m = 9;
        L.forEach((o) => {
            const k = VORD[o.v.v || ''] ?? 2;
            if (k < m) m = k;
        });
        return m;
    };
    const cats = Object.keys(grupos).sort((a, b) => {
        const d = peor(grupos[a]) - peor(grupos[b]);
        return d !== 0 ? d : a < b ? -1 : 1;
    });
    cats.forEach((c) => {
        grupos[c].sort((a, b) => {
            const d = (VORD[a.v.v || ''] || 0) - (VORD[b.v.v || ''] || 0);
            return d !== 0 ? d : String(a.it.n || '').toLowerCase() < String(b.it.n || '').toLowerCase() ? -1 : 1;
        });
    });

    return (
        <div className="space-y-3">
            {bloqueo ? <p className="text-sm text-red-700">{bloqueo}</p> : null}
            <div className="flex flex-wrap gap-2">
                <button
                    type="button"
                    className={`${btnSecondary} ${modo === 'A' ? 'font-bold' : ''}`}
                    onClick={() => void cargarA()}
                    disabled={Boolean(bloqueo)}
                >
                    Abiertos ahora
                </button>
                <button
                    type="button"
                    className={`${btnSecondary} ${modo === 'I' ? 'font-bold' : ''}`}
                    onClick={() => void cargarI()}
                    disabled={Boolean(bloqueo)}
                >
                    Instalados
                </button>
                {onWinget ? (
                    <button
                        type="button"
                        className={btnSecondary}
                        onClick={onWinget}
                        disabled={Boolean(bloqueo) || servidor}
                    >
                        Actualizar con winget...
                    </button>
                ) : null}
            </div>
            <p role="status" className={`text-sm ${error ? 'text-red-700' : muted}`}>
                {estado}
            </p>
            {progreso ? (
                <div>
                    <p className={muted}>
                        Analizando con IA: {progreso.d} de {progreso.t} programas (
                        {progreso.t ? Math.round((progreso.d * 100) / progreso.t) : 0}%)
                    </p>
                    <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-gray-200">
                        <div
                            className="h-full rounded-full bg-blue-500 transition-all"
                            style={{ width: `${progreso.t ? Math.round((progreso.d * 100) / progreso.t) : 0}%` }}
                        />
                    </div>
                </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
                {(['Sospechoso', 'Revisar', 'Normal', 'Pendiente'] as const).map((k) =>
                    conteo[k] ? <Insignia key={k} v={k} texto={`${k}: ${conteo[k]}`} /> : null
                )}
            </div>
            <div className="flex gap-2">
                <input
                    className={clInput}
                    placeholder="Filtrar por nombre..."
                    value={filtro}
                    onChange={(ev) => setFiltro(ev.target.value)}
                    aria-label="Filtrar por nombre"
                />
                <select
                    className={clInput}
                    style={{ width: 'auto' }}
                    value={veredicto}
                    onChange={(ev) => setVeredicto(ev.target.value)}
                    aria-label="Filtrar por veredicto"
                >
                    <option value="todos">Todos</option>
                    <option value="alerta">Solo sospechosos y a revisar</option>
                    <option value="sosp">Solo sospechosos</option>
                </select>
            </div>
            <div className="max-h-[56vh] space-y-1 overflow-auto">
                {!cats.length ? <p className={muted}>Sin resultados.</p> : null}
                {cats.map((c) => (
                    <div key={c}>
                        <p className="mt-3 text-sm font-bold text-gray-900">
                            {c} ({grupos[c].length})
                        </p>
                        {grupos[c].map((o, i) => {
                            const n = String(o.it.n || '');
                            const clave = `${modo}|${n}|${i}`;
                            const subA = `${o.it.t ? `${o.it.t} - ` : ''}${o.it.u ? `${o.it.u} - ` : ''}${o.it.c ?? ''} x - ${o.it.mb ?? ''} MB${o.it.f ? ` - ${o.it.f}` : ''}`;
                            const subI = `${o.it.v ? `version ${o.it.v}` : ''}${o.it.e ? ` - ${o.it.e}` : ''}${o.it.f ? ` - instalado ${o.it.f}` : ''}`;
                            const protInst = PROT.some((k) => n.toLowerCase().indexOf(k) >= 0);
                            return (
                                <div
                                    key={clave}
                                    className="flex flex-wrap items-start gap-2 border-b border-gray-100 py-2"
                                >
                                    <div className="min-w-0 flex-1 break-words">
                                        <div>
                                            <Insignia v={o.v.v || 'Pendiente'} />
                                            <b className="text-sm text-gray-900">{n}</b>
                                        </div>
                                        <p className={muted}>{modo === 'A' ? subA : subI}</p>
                                        {o.v.m && o.v.v !== 'Pendiente' ? (
                                            <p className={muted}>
                                                IA: {o.v.m}
                                                {o.v.s && o.v.s !== 'Nada' ? ` - sugiere: ${o.v.s.toLowerCase()}` : ''}
                                            </p>
                                        ) : null}
                                        {explica[clave] ? (
                                            <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-gray-50 p-2 text-xs text-gray-700">
                                                {explica[clave] === '...'
                                                    ? 'Consultando a la IA (puede tardar unos segundos)...'
                                                    : explica[clave]}
                                            </pre>
                                        ) : null}
                                    </div>
                                    <button
                                        type="button"
                                        className={btnSecondary}
                                        onClick={() =>
                                            void pedirExplicacion(o.it, modo === 'A' ? 'abierto' : 'instalado', clave)
                                        }
                                    >
                                        ¿Qué es?
                                    </button>
                                    {modo === 'A' ? (
                                        o.it.p ? (
                                            <span className={muted}>protegido</span>
                                        ) : (
                                            <>
                                                <button
                                                    type="button"
                                                    className={btnSecondary}
                                                    onClick={() => void cerrarProg(o.it)}
                                                >
                                                    Cerrar
                                                </button>
                                                {!o.it.w ? (
                                                    <button
                                                        type="button"
                                                        className={btnSecondary}
                                                        onClick={() =>
                                                            setBloqPrecarga(
                                                                `${String(o.it.n || '').toLowerCase()}.exe`
                                                            )
                                                        }
                                                    >
                                                        Bloquear
                                                    </button>
                                                ) : null}
                                            </>
                                        )
                                    ) : protInst ? (
                                        <span className={muted}>protegido</span>
                                    ) : servidor ? null : (
                                        <button
                                            type="button"
                                            className={btnSecondary}
                                            onClick={() => void desinstalar(o.it, o.v)}
                                        >
                                            Desinstalar
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                ))}
            </div>
            <ProgramasBloqueadosModal
                open={bloqPrecarga !== null}
                precarga={bloqPrecarga || ''}
                onClose={() => setBloqPrecarga(null)}
            />
        </div>
    );
};

export default EquipoProgramas;
