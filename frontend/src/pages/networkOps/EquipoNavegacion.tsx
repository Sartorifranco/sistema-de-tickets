import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { toast } from 'react-toastify';
import CatSelect from './CatSelect';
import { enviarNavegacion, leerNavegacion, leerSitiosEquipo, type EquipoSitios } from './navegacionApi';
import type {
    EquiposLeerData,
    ReglaSitio,
    ReglaSitioAccion,
    ReglaSitioTipo,
    ReglasSitiosData,
    SitiosEquipoData,
    SitiosEquipoSitio,
} from './types';
import { btnPrimary, btnSecondary, muted, Table, TableWrap, Td, Th, Thead, Tr } from './ui';
import { leerPanelConCache } from './usePanelLectura';
import {
    estadoPillClass,
    extractErrorMessage,
    formatFecha,
    NAV_BLOQ_LISTA,
    NAV_CATG,
    navCatColor,
    navGrupo,
} from './utils';

const SITIOS_VISIBLES = 25;
const EQUIPOS_CACHE_MS = 10 * 60_000;
const RECARGA_TRAS_APLICAR_MS = 15_000;
const OTRO_USUARIO = '__otro';

const campo =
    'w-full rounded-lg border border-gray-200 bg-white px-2.5 py-2 text-sm text-gray-800 shadow-sm focus:border-red-400 focus:outline-none focus:ring-2 focus:ring-red-100 disabled:opacity-60 sm:w-auto';

function lista<T>(v: T[] | null | undefined): T[] {
    return Array.isArray(v) ? v : [];
}

/** Sección plegable: el contenido se monta (y se carga) recién al abrirla. */
const Seccion: React.FC<{ titulo: string; children: React.ReactNode }> = ({ titulo, children }) => {
    const [open, setOpen] = useState(false);
    return (
        <details
            open={open}
            onToggle={(ev) => {
                if (ev.target !== ev.currentTarget) return;
                setOpen(ev.currentTarget.open);
            }}
        >
            <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-semibold text-gray-600 hover:text-gray-900 [&::-webkit-details-marker]:hidden">
                <ChevronDown
                    className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
                    aria-hidden
                />
                {titulo}
            </summary>
            {open ? <div className="mt-2">{children}</div> : null}
        </details>
    );
};

const TablaSitios: React.FC<{ sitios: SitiosEquipoSitio[]; onGuardado: () => Promise<void> }> = ({
    sitios,
    onGuardado,
}) => (
    <TableWrap>
        <Table>
            <Thead>
                <tr>
                    <Th>Sitio</Th>
                    <Th>Veces</Th>
                    <Th>Tipo</Th>
                    <Th>Programa</Th>
                    <Th>Última vez</Th>
                </tr>
            </Thead>
            <tbody>
                {sitios.map((x, i) => {
                    const sub = lista(x.sub);
                    return (
                        <Tr key={`${x.sitio}-${i}`}>
                            <Td label="Sitio">
                                <b>{x.sitio}</b>
                                {sub.length ? (
                                    <>
                                        <br />
                                        <span className={muted}>{sub.join(' · ')}</span>
                                    </>
                                ) : null}
                            </Td>
                            <Td label="Veces">{x.veces}</Td>
                            <Td label="Tipo">
                                <CatSelect
                                    dominio={x.sitio}
                                    actual={x.categoria}
                                    onGuardado={onGuardado}
                                />
                            </Td>
                            <Td label="Programa">{x.programa || '—'}</Td>
                            <Td label="Última vez">
                                <span className={muted}>{formatFecha(x.ultimo)}</span>
                            </Td>
                        </Tr>
                    );
                })}
            </tbody>
        </Table>
    </TableWrap>
);

const SitiosEquipo: React.FC<EquipoSitios> = ({ mac, ip, nombre }) => {
    const [data, setData] = useState<SitiosEquipoData | null>(null);
    const [error, setError] = useState<string | null>(null);
    const vivo = useRef(true);

    const cargar = useCallback(async () => {
        try {
            const r = await leerSitiosEquipo({ mac, ip, nombre });
            if (vivo.current) {
                setData(r);
                setError(null);
            }
        } catch (err) {
            if (vivo.current) setError(extractErrorMessage(err));
        }
    }, [mac, ip, nombre]);

    useEffect(() => {
        vivo.current = true;
        void cargar();
        return () => {
            vivo.current = false;
        };
    }, [cargar]);

    if (error) return <p className={muted}>{error}</p>;
    if (!data) return <p className={muted}>Consultando Wazuh…</p>;

    const sitios = lista(data.sitios);
    if (!sitios.length) {
        return (
            <p className={muted}>
                Sin datos en las últimas 24 horas. Puede que este equipo no tenga Wazuh con Sysmon,
                o que no se haya conectado a ningún sitio. Se registra desde el 11/12 a las 16:49.
            </p>
        );
    }

    const cats = lista(data.categorias);
    const usuarios = lista(data.usuarios).filter((u) => u.usuario !== 'Sistema');
    const grupos: Record<string, number> = {};
    let total = 0;
    for (const c of cats) {
        const g = navGrupo(c.categoria);
        const v = Number(c.veces) || 0;
        grupos[g] = (grupos[g] || 0) + v;
        total += v;
    }

    return (
        <div className="space-y-3">
            <p className={muted}>
                {sitios.length} sitios · {data.total} consultas
                {data.agente ? ` · agente Wazuh ${data.agente}` : ''}
                {usuarios.length ? ` · usuarios: ${usuarios.map((u) => u.usuario).join(', ')}` : ''}.
                Solo se ve a qué sitio se conectó, no la página ni el contenido.
            </p>
            {cats.length ? (
                <div>
                    <div className="flex h-3.5 overflow-hidden rounded-md bg-gray-100">
                        {NAV_CATG.filter((k) => grupos[k]).map((k) => (
                            <span
                                key={k}
                                title={`${k} · ${Math.round((grupos[k] * 1000) / total) / 10}%`}
                                style={{
                                    width: `${(grupos[k] * 100) / total}%`,
                                    background: navCatColor(k),
                                }}
                            />
                        ))}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500">
                        {cats.slice(0, 10).map((c) => (
                            <span key={c.categoria}>
                                <i
                                    className="mr-1 inline-block h-2 w-2 rounded-sm"
                                    style={{ background: navCatColor(c.categoria) }}
                                />
                                {c.categoria} <b>{c.pct}%</b>
                            </span>
                        ))}
                    </div>
                </div>
            ) : null}
            <TablaSitios sitios={sitios.slice(0, SITIOS_VISIBLES)} onGuardado={cargar} />
            {sitios.length > SITIOS_VISIBLES ? (
                <Seccion titulo={`Ver los otros ${sitios.length - SITIOS_VISIBLES}`}>
                    <TablaSitios sitios={sitios.slice(SITIOS_VISIBLES)} onGuardado={cargar} />
                </Seccion>
            ) : null}
        </div>
    );
};

interface ReglasCargadas {
    eq: string;
    rr: ReglasSitiosData;
    us: string[];
}

const ReglasEquipo: React.FC<EquipoSitios> = ({ mac, ip, nombre }) => {
    const [R, setR] = useState<ReglasCargadas | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [aviso, setAviso] = useState('');

    const [quien, setQuien] = useState('');
    const [regla, setRegla] = useState<ReglaSitioAccion>('bloquear');
    const [tipo, setTipo] = useState<ReglaSitioTipo>('categoria');
    const [valor, setValor] = useState(NAV_BLOQ_LISTA[0]);

    const vivo = useRef(true);
    const sitiosRef = useRef<SitiosEquipoData | null>(null);
    const timerRef = useRef<number | null>(null);

    const limpiarTimer = () => {
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = null;
    };

    const cargar = useCallback(
        async (reiniciarForm: boolean) => {
            limpiarTimer();
            try {
                let sr = sitiosRef.current;
                if (!sr) {
                    try {
                        sr = await leerSitiosEquipo({ mac, ip, nombre });
                        sitiosRef.current = sr;
                    } catch {
                        sr = {};
                    }
                }
                const eq = String(sr.agente || nombre || '').toUpperCase();
                const rr = await leerNavegacion<ReglasSitiosData>('reglas', { equipo: eq });
                const vistos = lista(sr.usuarios)
                    .map((u) => u.usuario)
                    .filter((u) => u && u !== 'Sistema' && u !== '—');
                const us = Array.from(new Set([...lista(rr.usuarios_pc), ...vistos])).filter(
                    (u) => typeof u === 'string' && u
                );
                if (!vivo.current) return;
                setR({ eq, rr, us });
                setError(null);
                setAviso('');
                if (reiniciarForm) {
                    setQuien('');
                    setRegla('bloquear');
                    setTipo('categoria');
                    setValor(NAV_BLOQ_LISTA[0]);
                }
            } catch (err) {
                if (vivo.current) setError(extractErrorMessage(err));
            }
        },
        [mac, ip, nombre]
    );

    useEffect(() => {
        vivo.current = true;
        void cargar(false);
        return () => {
            vivo.current = false;
            limpiarTimer();
        };
    }, [cargar]);

    if (error) return <p className={muted}>{error}</p>;
    if (!R) return <p className={muted}>Cargando reglas…</p>;

    const { eq, rr, us } = R;
    const reglas = lista(rr.reglas);

    const cambiarTipo = (t: ReglaSitioTipo) => {
        setTipo(t);
        setValor(t === 'categoria' ? NAV_BLOQ_LISTA[0] : '');
    };

    const enviarYRecargar = async (
        ruta: 'regla-nueva' | 'regla-quitar',
        body: object,
        porDefecto: string
    ) => {
        setBusy(true);
        try {
            toast.success(await enviarNavegacion(ruta, body, porDefecto));
            await cargar(true);
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            if (vivo.current) setBusy(false);
        }
    };

    const nuevaRegla = () => {
        if (busy) return;
        let u = quien;
        if (u === OTRO_USUARIO) {
            u = (
                window.prompt(`Usuario de Windows de ${eq} (solo el nombre, sin la PC):`) || ''
            ).trim();
            if (!u) return;
        }
        const v = valor.trim();
        if (!v) {
            toast.error('Falta el sitio');
            return;
        }
        const pregunta =
            (regla === 'bloquear' ? '¿Bloquear ' : '¿Permitir ') +
            (tipo === 'categoria' ? `el tipo "${v}"` : v) +
            ' para ' +
            (u ? `el usuario ${u} de ${eq}` : `toda la PC ${eq}`) +
            '?';
        if (!window.confirm(pregunta)) return;
        void enviarYRecargar(
            'regla-nueva',
            { equipo: eq, usuario: u, tipo, valor: v, regla },
            'Regla agregada'
        );
    };

    const quitarRegla = (r: ReglaSitio) => {
        if (busy) return;
        if (!window.confirm(`¿Quitar la regla "${r.accion} ${r.valor}" de ${r.usuario || 'toda la PC'}?`)) {
            return;
        }
        void enviarYRecargar(
            'regla-quitar',
            { id: r.id, objeto: eq + (r.usuario ? `\\${r.usuario}` : ''), valor: r.valor },
            'Regla quitada'
        );
    };

    const aplicarYa = async () => {
        if (busy) return;
        setBusy(true);
        setAviso('Buscando el agente de Wazuh…');
        try {
            const EQ = await leerPanelConCache<EquiposLeerData>('equipos', EQUIPOS_CACHE_MS);
            const e = lista(EQ.equipos).find(
                (x) => x.wazuh && String(x.wazuh.nombre).toUpperCase() === eq
            );
            if (!e || !e.wazuh) throw new Error(`${eq} no tiene agente de Wazuh`);
            if (e.wazuh.estado !== 'active') throw new Error(`El agente de ${eq} no está conectado`);
            const msg = 'Orden enviada. En unos segundos la PC aplica las reglas.';
            await enviarNavegacion(
                'filtro-ya',
                { agente_id: String(e.wazuh.id), agente: eq },
                msg
            );
            toast.success(msg);
            if (vivo.current) {
                setAviso(msg);
                limpiarTimer();
                timerRef.current = window.setTimeout(() => {
                    timerRef.current = null;
                    void cargar(false);
                }, RECARGA_TRAS_APLICAR_MS);
            }
        } catch (err) {
            const msg = extractErrorMessage(err);
            toast.error(msg);
            if (vivo.current) setAviso(msg);
        } finally {
            if (vivo.current) setBusy(false);
        }
    };

    return (
        <div className="space-y-3">
            <p className={muted}>
                {rr.ultima_consulta ? (
                    <>
                        La PC <b>{eq}</b> pidió sus reglas por última vez:{' '}
                        {formatFecha(rr.ultima_consulta)}. Se aplican en Chrome y Edge a los 10
                        minutos como máximo (o al iniciar sesión).
                    </>
                ) : (
                    <span className="text-amber-600">
                        {eq} todavía no pidió reglas: le falta el instalador nuevo (2026-12-12.2 o
                        posterior) o no está prendida.
                    </span>
                )}
            </p>

            {reglas.length ? (
                <TableWrap>
                    <Table>
                        <Thead>
                            <tr>
                                <Th>A quién</Th>
                                <Th>Regla</Th>
                                <Th>Qué</Th>
                                <Th>Puesta por</Th>
                                <Th> </Th>
                            </tr>
                        </Thead>
                        <tbody>
                            {reglas.map((r) => (
                                <Tr key={r.id}>
                                    <Td label="A quién">
                                        {r.usuario ? <b>{r.usuario}</b> : 'Toda la PC'}
                                    </Td>
                                    <Td label="Regla">
                                        {r.accion === 'permitir' ? (
                                            <span className={estadoPillClass('Resuelta')}>permitir</span>
                                        ) : (
                                            <span className={estadoPillClass('Nueva')}>bloquear</span>
                                        )}
                                    </Td>
                                    <Td label="Qué">
                                        {r.tipo === 'categoria' ? (
                                            <>
                                                <span
                                                    className="mr-1.5 inline-block h-2 w-2 rounded-sm"
                                                    style={{ background: navCatColor(r.valor) }}
                                                />
                                                tipo: {r.valor}
                                            </>
                                        ) : (
                                            r.valor
                                        )}
                                        {r.nota ? (
                                            <>
                                                <br />
                                                <span className={muted}>{r.nota}</span>
                                            </>
                                        ) : null}
                                    </Td>
                                    <Td label="Puesta por">
                                        <span className={muted}>
                                            {r.creado_por || ''}
                                            <br />
                                            {formatFecha(r.fecha)}
                                        </span>
                                    </Td>
                                    <Td label="">
                                        <button
                                            type="button"
                                            className={btnSecondary}
                                            disabled={busy}
                                            onClick={() => quitarRegla(r)}
                                        >
                                            Quitar
                                        </button>
                                    </Td>
                                </Tr>
                            ))}
                        </tbody>
                    </Table>
                </TableWrap>
            ) : (
                <p className={muted}>No hay reglas: se puede navegar a cualquier sitio.</p>
            )}

            <div className="flex flex-wrap items-center gap-2">
                <select
                    className={campo}
                    aria-label="A quién"
                    value={quien}
                    disabled={busy}
                    onChange={(ev) => setQuien(ev.target.value)}
                >
                    <option value="">Toda la PC</option>
                    {us.map((u) => (
                        <option key={u} value={u}>
                            {u}
                        </option>
                    ))}
                    <option value={OTRO_USUARIO}>Otro usuario…</option>
                </select>
                <select
                    className={campo}
                    aria-label="Regla"
                    value={regla}
                    disabled={busy}
                    onChange={(ev) => setRegla(ev.target.value as ReglaSitioAccion)}
                >
                    <option value="bloquear">Bloquear</option>
                    <option value="permitir">Permitir (excepción)</option>
                </select>
                <select
                    className={campo}
                    aria-label="Qué"
                    value={tipo}
                    disabled={busy}
                    onChange={(ev) => cambiarTipo(ev.target.value as ReglaSitioTipo)}
                >
                    <option value="categoria">un tipo de sitio</option>
                    <option value="sitio">un sitio</option>
                </select>
                {tipo === 'categoria' ? (
                    <select
                        className={campo}
                        aria-label="Tipo de sitio"
                        value={valor}
                        disabled={busy}
                        onChange={(ev) => setValor(ev.target.value)}
                    >
                        {NAV_BLOQ_LISTA.map((c) => (
                            <option key={c} value={c}>
                                {c}
                            </option>
                        ))}
                    </select>
                ) : (
                    <input
                        className={campo}
                        aria-label="Sitio"
                        placeholder="ej. facebook.com"
                        value={valor}
                        disabled={busy}
                        onChange={(ev) => setValor(ev.target.value)}
                    />
                )}
                <button type="button" className={btnPrimary} disabled={busy} onClick={nuevaRegla}>
                    Agregar
                </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <button
                    type="button"
                    className={btnSecondary}
                    disabled={busy}
                    onClick={() => void aplicarYa()}
                >
                    Aplicar ahora en {eq}
                </button>
                <span className={muted} role="status">
                    {aviso}
                </span>
            </div>

            <p className={muted}>
                Una excepción "permitir" le gana al bloqueo: por ejemplo, bloquear Redes sociales y
                permitir linkedin.com. Solo aplica a Chrome, Edge y Firefox (Firefox, solo las
                reglas de toda la PC).
            </p>
        </div>
    );
};

/** Secciones de sitios y bloqueo de un equipo (fEquipo del panel). */
const EquipoNavegacion: React.FC<EquipoSitios> = ({ mac, ip, nombre }) => (
    <>
        <Seccion titulo="Sitios a los que se conectó (24 h)">
            <SitiosEquipo mac={mac} ip={ip} nombre={nombre} />
        </Seccion>
        <Seccion titulo="Bloqueo de sitios">
            <ReglasEquipo mac={mac} ip={ip} nombre={nombre} />
        </Seccion>
    </>
);

export default EquipoNavegacion;
