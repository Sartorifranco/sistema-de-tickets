import React, { useMemo, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import type {
    BarridoRedFila,
    CategoriaEquipo,
    InventarioItem,
    NombreDistinto,
    ResumenData,
} from './types';
import {
    btnPrimary,
    btnSecondary,
    clCard,
    clInput,
    CollapsibleSection,
    emptyBox,
    muted,
    pillBase,
    sectionTitle,
} from './ui';
import { extractErrorMessage, macConSeparadores } from './utils';

interface Props {
    resumen: ResumenData;
    onRefresh?: () => void;
}

interface FormCat {
    mac: string;
    ip_fija: string;
    categoria: string;
    nombre: string;
    tipo: string;
    dueno: string;
    nota: string;
    revisar_el: string;
}

const FORM_VACIO: FormCat = {
    mac: '',
    ip_fija: '',
    categoria: 'propio_sin_wazuh',
    nombre: '',
    tipo: '',
    dueno: '',
    nota: '',
    revisar_el: '',
};

const CATN: Record<string, string> = {
    propio_con_wazuh: 'Propio con Wazuh',
    propio_sin_wazuh: 'Propio sin Wazuh',
    tercero: 'De terceros',
};

const TIPOS_C = [
    'PC',
    'Notebook',
    'Servidor',
    'Router',
    'Switch',
    'Punto de acceso',
    'Impresora',
    'Camara',
    'NVR',
    'Telefono IP',
    'Celular/Tablet',
    'Alarma',
    'Otro',
];

const labelCls = 'mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500';

function cfK(m: string | undefined): string {
    return String(m || '')
        .toUpperCase()
        .replace(/[^0-9A-F]/g, '');
}

function ipNum(s: string | undefined): number {
    return String(s || '')
        .split('.')
        .reduce((a, x) => a * 256 + Number(x || 0), 0);
}

function enOmada(x: BarridoRedFila): boolean {
    return x.en_omada === true || x.en_omada === 'true';
}

function hoyIso(): string {
    return new Date().toISOString().slice(0, 10);
}

const ConfigTab: React.FC<Props> = ({ resumen, onRefresh }) => {
    const [form, setForm] = useState<FormCat>(FORM_VACIO);
    const [filtroTipo, setFiltroTipo] = useState('');
    const [busy, setBusy] = useState(false);
    const [abiertos, setAbiertos] = useState<Record<string, boolean>>({
        cats: true,
        nombres: true,
        barrido: false,
        viejos: false,
    });
    const formRef = useRef<HTMLDivElement | null>(null);

    const categorias = useMemo(
        () => (Array.isArray(resumen.categorias_equipos) ? resumen.categorias_equipos : []),
        [resumen.categorias_equipos]
    );
    const barridoFilas = useMemo(
        () => resumen.barrido_red?.filas || [],
        [resumen.barrido_red]
    );
    const inventario = resumen.inventario || [];

    const lista = useMemo(() => {
        return categorias
            .filter((x) => {
                if (!filtroTipo) return true;
                if (filtroTipo === '_sin') return !x.tipo;
                return x.tipo === filtroTipo;
            })
            .slice()
            .sort((a, b) => String(a.nombre || a.mac).localeCompare(String(b.nombre || b.mac)));
    }, [categorias, filtroTipo]);

    const catKeys = useMemo(() => new Set(categorias.map((x) => cfK(x.mac))), [categorias]);
    const sinCat = useMemo(() => {
        return barridoFilas
            .filter((x) => !catKeys.has(cfK(x.mac)))
            .slice()
            .sort(
                (a, b) => (enOmada(a) ? 1 : 0) - (enOmada(b) ? 1 : 0) || ipNum(a.ip) - ipNum(b.ip)
            );
    }, [barridoFilas, catKeys]);

    if (!Array.isArray(resumen.usuarios_full)) {
        return <div className={emptyBox}>Esta solapa es solo para administradores.</div>;
    }

    const setCampo = (k: keyof FormCat, value: string) => setForm((p) => ({ ...p, [k]: value }));

    const fill = (mac: string) => {
        const c = categorias.find((x) => cfK(x.mac) === cfK(mac));
        const b = barridoFilas.find((x) => cfK(x.mac) === cfK(mac));
        if (c) {
            setForm({
                mac: c.mac || '',
                tipo: c.tipo || '',
                ip_fija: c.ip_fija || '',
                categoria: c.categoria || 'propio_sin_wazuh',
                nombre: c.nombre || '',
                dueno: c.dueno || '',
                nota: c.nota || '',
                revisar_el: c.revisar_el || '',
            });
        } else {
            setForm({
                mac,
                tipo: (b && b.tipo) || '',
                ip_fija: b ? b.ip : '',
                categoria: 'propio_sin_wazuh',
                nombre: b ? b.nombre || '' : '',
                dueno: '',
                nota: '',
                revisar_el: '',
            });
        }
        formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    const nombrarOmada = async (cf0: FormCat, invList: InventarioItem[]) => {
        const nm = String(cf0.nombre || '').trim();
        if (!nm) return;
        const inv = invList.find((e) => cfK(e.mac) === cfK(cf0.mac));
        if (!inv) return;
        const act = String(inv.nombre || '');
        if (act === nm && cfK(act) !== cfK(inv.mac)) return;
        try {
            const { data } = await api.post<{ ok?: boolean; data?: { cambiados?: number } }>(
                '/api/network-ops/acciones/nombrar',
                { nombres: [{ mac: macConSeparadores(inv.mac), nombre: nm, sitio: inv.sitio }] }
            );
            toast.success(
                data?.data?.cambiados
                    ? 'Nombre cargado en Omada'
                    : 'Omada no cambio el nombre (ya estaba o no se pudo)'
            );
        } catch (err) {
            toast.error(`No se pudo cambiar en Omada: ${extractErrorMessage(err)}`);
        }
    };

    const guardar = async () => {
        if (busy) return;
        const cf0 = { ...form };
        setBusy(true);
        try {
            await api.post('/api/network-ops/acciones/cat-equipo-guardar', cf0);
            toast.success('Categoria guardada');
            setForm(FORM_VACIO);
            onRefresh?.();
            await nombrarOmada(cf0, inventario);
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    const borrar = async (mac: string) => {
        if (!window.confirm(`Quitar la categoria de ${mac}?`)) return;
        if (busy) return;
        setBusy(true);
        try {
            await api.post('/api/network-ops/acciones/cat-equipo-borrar', { mac });
            toast.success('Categoria quitada');
            onRefresh?.();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    const aplicarNombre = async (x: NombreDistinto) => {
        if (!window.confirm(`Cambiar en Omada el nombre de "${x.omada}" a "${x.wazuh}"?`)) return;
        if (busy) return;
        setBusy(true);
        try {
            const { data } = await api.post<{ ok?: boolean; data?: { cambiados?: number }; msg?: string }>(
                '/api/network-ops/acciones/nombrar',
                { nombres: [{ mac: x.mac, nombre: x.wazuh, sitio: x.sitio }] }
            );
            toast.success(
                data?.data?.cambiados
                    ? 'Nombre cambiado en Omada'
                    : data?.msg || 'Omada no aplico el cambio'
            );
            onRefresh?.();
        } catch {
            toast.error('Error al cambiar el nombre');
        } finally {
            setBusy(false);
        }
    };

    const hoy = hoyIso();
    const nombres = Array.isArray(resumen.nombres_distintos) ? resumen.nombres_distintos : null;
    const dupM: Record<string, number> = {};
    if (nombres) {
        nombres.filter((x) => x.seguro).forEach((x) => {
            dupM[x.mac] = (dupM[x.mac] || 0) + 1;
        });
    }

    const filaCat = (x: CategoriaEquipo) => {
        const venc = Boolean(x.revisar_el && x.revisar_el < hoy);
        return (
            <div
                key={x.mac}
                className="mb-2 flex flex-wrap items-center gap-3 rounded-xl border border-gray-100 bg-white px-3 py-2"
            >
                <b className="min-w-[150px] text-sm">{x.nombre || 'sin nombre'}</b>
                <span className={`${pillBase} bg-emerald-100 text-emerald-700`}>
                    {CATN[x.categoria] || x.categoria}
                </span>
                {x.tipo ? <span className={`${pillBase} bg-gray-100 text-gray-700`}>{x.tipo}</span> : null}
                <span className={`${muted} font-mono text-xs`}>{x.mac}</span>
                {x.ip_fija ? <span className={`${muted} font-mono text-xs`}>{x.ip_fija}</span> : null}
                {x.dueno ? <span className={muted}>dueno: {x.dueno}</span> : null}
                {x.revisar_el ? (
                    <span className={venc ? `${pillBase} bg-orange-100 text-orange-800` : muted}>
                        {venc ? 'revision vencida ' : 'revisar '}
                        {x.revisar_el}
                    </span>
                ) : null}
                {x.nota ? <span className={muted}>{x.nota}</span> : null}
                <span className="flex-1" />
                <button type="button" className={btnSecondary} disabled={busy} onClick={() => fill(x.mac)}>
                    Editar
                </button>
                <button
                    type="button"
                    className={btnSecondary}
                    disabled={busy}
                    onClick={() => void borrar(x.mac)}
                >
                    Quitar
                </button>
            </div>
        );
    };

    const filaNombre = (x: NombreDistinto) => (
        <div
            key={`${x.mac}-${x.ip}-${x.wazuh}`}
            className="mb-2 flex flex-wrap items-center gap-3 rounded-xl border border-gray-100 bg-white px-3 py-2"
        >
            <b className="min-w-[110px] font-mono text-sm">{x.ip}</b>
            <span>
                Wazuh: <b>{x.wazuh}</b>
            </span>
            <span>
                Omada: <b>{x.omada || 'sin nombre'}</b>
            </span>
            <span className={`${muted} font-mono text-xs`}>{x.mac}</span>
            {x.seguro && dupM[x.mac] > 1 ? (
                <span className={muted}>dos agentes activos con esta MAC: revisar antes de cambiar</span>
            ) : x.seguro ? (
                <button
                    type="button"
                    className={btnSecondary}
                    disabled={busy}
                    onClick={() => void aplicarNombre(x)}
                >
                    Actualizar en Omada
                </button>
            ) : (
                <span className={muted}>agente desconectado: nombre anterior, no usar</span>
            )}
        </div>
    );

    return (
        <div>
            <h3 className={`${sectionTitle} mt-0`}>Categorias de equipos</h3>
            <p className={`${muted} mb-3`}>
                Marca cada equipo como propio con Wazuh, propio sin Wazuh (impresoras, camaras,
                telefonos IP) o de terceros (por ejemplo la tablet del depositario). Los de terceros
                llevan dueno y una fecha de revision. Lo que cargues aca evita que se avise como
                desconocido y se usa como nombre real.
            </p>
            <div ref={formRef} id="cfform" className={`${clCard} mb-4 p-4`}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                        <label htmlFor="cf-mac" className={labelCls}>
                            MAC
                        </label>
                        <input
                            id="cf-mac"
                            className={clInput}
                            value={form.mac}
                            placeholder="AA:BB:CC:DD:EE:FF"
                            disabled={busy}
                            onChange={(e) => setCampo('mac', e.target.value)}
                        />
                    </div>
                    <div>
                        <label htmlFor="cf-cat" className={labelCls}>
                            Categoria
                        </label>
                        <select
                            id="cf-cat"
                            className={clInput}
                            value={form.categoria}
                            disabled={busy}
                            onChange={(e) => setCampo('categoria', e.target.value)}
                        >
                            {Object.keys(CATN).map((k) => (
                                <option key={k} value={k}>
                                    {CATN[k]}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label htmlFor="cf-tipo" className={labelCls}>
                            Tipo
                        </label>
                        <select
                            id="cf-tipo"
                            className={clInput}
                            value={form.tipo}
                            disabled={busy}
                            onChange={(e) => setCampo('tipo', e.target.value)}
                        >
                            <option value="">(sin tipo)</option>
                            {TIPOS_C.map((t) => (
                                <option key={t} value={t}>
                                    {t}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label htmlFor="cf-nombre" className={labelCls}>
                            Nombre
                        </label>
                        <input
                            id="cf-nombre"
                            className={clInput}
                            value={form.nombre}
                            placeholder="Ej: Tablet deposito"
                            disabled={busy}
                            maxLength={60}
                            onChange={(e) => setCampo('nombre', e.target.value)}
                        />
                    </div>
                    <div>
                        <label htmlFor="cf-dueno" className={labelCls}>
                            Dueno (obligatorio si es de terceros)
                        </label>
                        <input
                            id="cf-dueno"
                            className={clInput}
                            value={form.dueno}
                            placeholder="Ej: Depositario"
                            disabled={busy}
                            maxLength={60}
                            onChange={(e) => setCampo('dueno', e.target.value)}
                        />
                    </div>
                    <div>
                        <label htmlFor="cf-ip" className={labelCls}>
                            IP fija (si tiene)
                        </label>
                        <input
                            id="cf-ip"
                            className={clInput}
                            value={form.ip_fija}
                            placeholder="192.168.0.59"
                            disabled={busy}
                            onChange={(e) => setCampo('ip_fija', e.target.value)}
                        />
                    </div>
                    <div>
                        <label htmlFor="cf-rev" className={labelCls}>
                            Revisar el
                        </label>
                        <input
                            id="cf-rev"
                            type="date"
                            className={clInput}
                            value={form.revisar_el}
                            disabled={busy}
                            onChange={(e) => setCampo('revisar_el', e.target.value)}
                        />
                    </div>
                </div>
                <div className="mt-3">
                    <label htmlFor="cf-nota" className={labelCls}>
                        Nota
                    </label>
                    <input
                        id="cf-nota"
                        className={clInput}
                        value={form.nota}
                        placeholder="Opcional"
                        disabled={busy}
                        maxLength={200}
                        onChange={(e) => setCampo('nota', e.target.value)}
                    />
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                    <button type="button" className={btnPrimary} disabled={busy} onClick={() => void guardar()}>
                        {busy ? 'Enviando…' : 'Guardar'}
                    </button>
                    <button
                        type="button"
                        className={btnSecondary}
                        disabled={busy}
                        onClick={() => setForm(FORM_VACIO)}
                    >
                        Limpiar
                    </button>
                </div>
            </div>

            <div className="mb-3">
                <select
                    className={clInput}
                    value={filtroTipo}
                    onChange={(e) => setFiltroTipo(e.target.value)}
                    aria-label="Filtrar por tipo"
                >
                    <option value="">Todos los tipos</option>
                    {TIPOS_C.map((t) => (
                        <option key={t} value={t}>
                            {t}
                        </option>
                    ))}
                    <option value="_sin">Sin tipo</option>
                </select>
            </div>

            <CollapsibleSection
                open={abiertos.cats}
                onToggle={(open) => setAbiertos((p) => ({ ...p, cats: open }))}
                title={`Equipos con categoria (${lista.length})`}
            >
                {!lista.length ? (
                    <div className={emptyBox}>Todavia no cargaste ninguna categoria.</div>
                ) : (
                    lista.map(filaCat)
                )}
            </CollapsibleSection>

            {nombres ? (
                <CollapsibleSection
                    open={abiertos.nombres}
                    onToggle={(open) => setAbiertos((p) => ({ ...p, nombres: open }))}
                    title={`Nombres distintos entre Omada y Wazuh (${nombres.length})`}
                >
                    <p className={`${muted} mb-3`}>
                        Equipos con agente cuyo nombre en Omada no coincide con el que informa Wazuh
                        (se cruzan por IP). Solo se ofrece corregir los equipos con agente activo;
                        los agentes desconectados van aparte.
                    </p>
                    {!nombres.length ? (
                        <div className={emptyBox}>No hay diferencias.</div>
                    ) : (
                        <>
                            {nombres.filter((x) => x.seguro).map(filaNombre)}
                            {nombres.some((x) => !x.seguro) ? (
                                <CollapsibleSection
                                    open={abiertos.viejos}
                                    onToggle={(open) => setAbiertos((p) => ({ ...p, viejos: open }))}
                                    title={`Agentes viejos de Wazuh, desconectados (${
                                        nombres.filter((x) => !x.seguro).length
                                    })`}
                                >
                                    <p className={`${muted} mb-3`}>
                                        Son nombres anteriores de PCs que se reinstalaron o se
                                        renombraron: el agente quedo desconectado y comparte IP con
                                        el equipo actual. No hay que cargarlos en Omada. Se pueden
                                        quitar de Wazuh cuando lo decidas.
                                    </p>
                                    {nombres.filter((x) => !x.seguro).map(filaNombre)}
                                </CollapsibleSection>
                            ) : null}
                        </>
                    )}
                </CollapsibleSection>
            ) : null}

            <CollapsibleSection
                open={abiertos.barrido}
                onToggle={(open) => setAbiertos((p) => ({ ...p, barrido: open }))}
                title={`Equipos del barrido sin categoria (${sinCat.length})`}
            >
                {sinCat.slice(0, 80).map((x) => (
                    <div
                        key={`${x.mac}-${x.ip}`}
                        className="mb-2 flex flex-wrap items-center gap-3 rounded-xl border border-gray-100 bg-white px-3 py-2"
                    >
                        <b className="min-w-[110px] font-mono text-sm">{x.ip}</b>
                        <span className="min-w-[150px] flex-1">{x.nombre || x.fab || 'sin nombre'}</span>
                        <span className={`${muted} font-mono text-xs`}>{x.mac}</span>
                        {enOmada(x) ? (
                            <span className={muted}>en Omada</span>
                        ) : (
                            <span className={`${pillBase} bg-orange-100 text-orange-800`}>
                                no figura en Omada
                            </span>
                        )}
                        <button
                            type="button"
                            className={btnSecondary}
                            disabled={busy}
                            onClick={() => fill(x.mac)}
                        >
                            Categorizar
                        </button>
                    </div>
                ))}
                {sinCat.length > 80 ? <p className={muted}>Se muestran los primeros 80.</p> : null}
            </CollapsibleSection>
        </div>
    );
};

export default ConfigTab;
