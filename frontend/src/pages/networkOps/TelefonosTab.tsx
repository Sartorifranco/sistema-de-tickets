import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import { clInput, clModalPanel } from '../../utils/cleanLightUi';
import type { InventarioItem, TelefonoFila, TelefonosLeerData } from './types';
import {
    btnPrimary,
    btnSecondary,
    emptyBox,
    errorBox,
    FiltersRow,
    KpiCard,
    muted,
    noteFooter,
    sectionTitle,
    Table,
    TableWrap,
    Td,
    Th,
    Thead,
    Tr,
} from './ui';
import { usePanelLectura } from './usePanelLectura';
import {
    ACTIONS_FOOTER,
    extractErrorMessage,
    horaPingTelefono,
    macConSeparadores,
    MAC_PANEL_RE,
    normalizarMac,
    textoPingTelefono,
    tieneCaracteresDeControl,
} from './utils';

interface Props {
    refreshNonce: number;
    inventario: InventarioItem[];
}

const SECTORES = ['ADM', 'IT', 'SIS', 'RRHH', 'OPER', 'DIR', 'MKT', 'SDA', 'TES', 'MAN', 'SGP', 'SP', 'FIL'];

interface FormTel {
    interno: string;
    nombre: string;
    sector: string;
    ubicacion: string;
    mac: string;
    notas: string;
}

const FORM_VACIO: FormTel = {
    interno: '',
    nombre: '',
    sector: '',
    ubicacion: '',
    mac: '',
    notas: '',
};

function telsInventario(inventario: InventarioItem[]): InventarioItem[] {
    return inventario.filter(
        (e) => /^(TIP|SIP-)/i.test(String(e.nombre || '')) || e.tipo === 'telefono'
    );
}

function tipDeMac(mac: string, inventario: InventarioItem[], filas: TelefonoFila[]): string {
    const n = normalizarMac(mac);
    if (!n) return '';
    const iv = inventario.find((e) => normalizarMac(e.mac) === n);
    if (iv && iv.nombre) return String(iv.nombre).slice(0, 80);
    const prev = filas.find((r) => normalizarMac(r.mac) === n);
    return String(prev?.tip || '').slice(0, 80);
}

function validarTelefono(form: FormTel, esNuevo: boolean, filas: TelefonoFila[]): string | null {
    const interno = form.interno.trim();
    const nombre = form.nombre.trim();
    if (!interno || !nombre) return 'Completá interno y nombre.';
    if (!/^\d{1,8}$/.test(interno)) return 'Interno invalido';
    if (nombre.length > 80) return 'nombre no puede superar 80 caracteres.';
    if (tieneCaracteresDeControl(nombre, false)) return 'nombre no puede contener caracteres de control.';
    const sector = form.sector.trim();
    if (sector.length > 80) return 'sector no puede superar 80 caracteres.';
    if (tieneCaracteresDeControl(sector, false)) return 'sector no puede contener caracteres de control.';
    const ubicacion = form.ubicacion.trim();
    if (ubicacion.length > 80) return 'ubicacion no puede superar 80 caracteres.';
    if (tieneCaracteresDeControl(ubicacion, false)) {
        return 'ubicacion no puede contener caracteres de control.';
    }
    const notas = form.notas.trim();
    if (notas.length > 300) return 'notas no puede superar 300 caracteres.';
    if (tieneCaracteresDeControl(notas, true)) return 'notas no puede contener caracteres de control.';
    const mac = form.mac.trim();
    if (mac && !MAC_PANEL_RE.test(macConSeparadores(mac))) return 'mac inválida.';
    if (esNuevo && filas.some((r) => String(r.interno) === interno)) {
        return 'Ese interno ya existe: editalo desde la lista.';
    }
    return null;
}

const TelefonosTab: React.FC<Props> = ({ refreshNonce, inventario }) => {
    const { data, loading, error, recargar } = usePanelLectura<TelefonosLeerData>('telefonos_leer', {
        auto: true,
    });
    const [q, setQ] = useState('');
    const nonceVisto = useRef(refreshNonce);
    const [form, setForm] = useState<FormTel | null>(null);
    const [esNuevo, setEsNuevo] = useState(false);
    const [guardando, setGuardando] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    useEffect(() => {
        if (refreshNonce === nonceVisto.current) return;
        nonceVisto.current = refreshNonce;
        void recargar();
    }, [refreshNonce, recargar]);

    const filas = useMemo(() => {
        const filasData = data?.filas;
        const list = Array.isArray(filasData) ? filasData.slice() : [];
        return list.sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es'));
    }, [data]);

    const sinSector = useMemo(() => filas.filter((r) => !r.sector).length, [filas]);
    const sinAparato = useMemo(() => filas.filter((r) => !r.mac).length, [filas]);

    const lista = useMemo(() => {
        const qq = q.trim().toLowerCase();
        if (!qq) return filas;
        return filas.filter((r) =>
            [r.interno, r.nombre, r.sector, r.ubicacion, r.tip].join(' ').toLowerCase().includes(qq)
        );
    }, [filas, q]);

    const aparatos = useMemo(() => telsInventario(inventario), [inventario]);

    const abrirNuevo = () => {
        setEsNuevo(true);
        setForm({ ...FORM_VACIO });
        setFormError(null);
    };

    const abrirEditar = (r: TelefonoFila) => {
        setEsNuevo(false);
        setForm({
            interno: String(r.interno || ''),
            nombre: String(r.nombre || ''),
            sector: String(r.sector || ''),
            ubicacion: String(r.ubicacion || ''),
            mac: r.mac ? macConSeparadores(r.mac) : '',
            notas: String(r.notas || ''),
        });
        setFormError(null);
    };

    const cerrarForm = () => {
        if (guardando) return;
        setForm(null);
        setFormError(null);
    };

    const guardar = async () => {
        if (!form || guardando) return;
        const errVal = validarTelefono(form, esNuevo, filas);
        if (errVal) {
            setFormError(errVal);
            return;
        }
        const mac = form.mac.trim() ? macConSeparadores(form.mac) : '';
        const tip = tipDeMac(mac, inventario, filas);
        if (tip.length > 80) {
            setFormError('tip no puede superar 80 caracteres.');
            return;
        }
        setGuardando(true);
        setFormError(null);
        try {
            await api.post('/api/network-ops/acciones/telefono-guardar', {
                interno: form.interno.trim(),
                nombre: form.nombre.trim(),
                sector: form.sector.trim(),
                ubicacion: form.ubicacion.trim(),
                notas: form.notas.trim(),
                mac,
                tip,
            });
            toast.success('Teléfono guardado');
            setForm(null);
            await recargar();
        } catch (err) {
            setFormError(extractErrorMessage(err));
        } finally {
            setGuardando(false);
        }
    };

    if (loading && !data) {
        return <div className={emptyBox}>Cargando teléfonos...</div>;
    }

    if (error && !data) {
        return (
            <div>
                <div className={errorBox}>{error}</div>
                <button type="button" className={btnSecondary} onClick={() => void recargar()}>
                    Reintentar
                </button>
            </div>
        );
    }

    const macForm = form?.mac ? normalizarMac(form.mac) : '';
    const macEnLista = aparatos.some((e) => normalizarMac(e.mac) === macForm);

    return (
        <div>
            {error ? <div className={errorBox}>{error}</div> : null}

            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3">
                <KpiCard label="Teléfonos" value={filas.length} />
                <KpiCard
                    label="Sin sector"
                    value={sinSector}
                    valueClassName={sinSector ? 'text-amber-600' : 'text-gray-900'}
                />
                <KpiCard
                    label="Sin aparato asociado"
                    value={sinAparato}
                    valueClassName={sinAparato ? 'text-amber-600' : 'text-gray-900'}
                />
            </div>

            <h3 className={`${sectionTitle} mt-0`}>Teléfonos IP</h3>
            <FiltersRow>
                <input
                    type="search"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Buscar por interno, nombre, sector o ubicación"
                    aria-label="Buscar por interno, nombre, sector o ubicación"
                />
            </FiltersRow>
            <div className="mb-4 flex flex-wrap gap-2">
                <button type="button" className={btnSecondary} onClick={abrirNuevo} disabled={guardando}>
                    Agregar teléfono
                </button>
                <button
                    type="button"
                    className={btnSecondary}
                    onClick={() => void recargar()}
                    disabled={loading}
                >
                    Recargar
                </button>
            </div>
            <p className={`${muted} mb-4`}>
                {filas.length} teléfonos · {sinSector} sin sector · {sinAparato} sin aparato asociado.
                Cada teléfono se identifica por su MAC, así que sigue asociado aunque cambie la IP.
            </p>

            <TableWrap>
                <Table>
                    <Thead>
                        <tr>
                            <Th>Interno</Th>
                            <Th>Nombre</Th>
                            <Th>Sector</Th>
                            <Th>Ubicación</Th>
                            <Th>Aparato</Th>
                            <Th>Ping</Th>
                            <Th>Notas</Th>
                            <Th> </Th>
                        </tr>
                    </Thead>
                    <tbody className="md:divide-y md:divide-gray-100">
                        {lista.length ? (
                            lista.map((r: TelefonoFila) => {
                                const ping = textoPingTelefono(r);
                                const tipPing = horaPingTelefono(r.ping_hora);
                                return (
                                    <Tr key={r.id || r.interno}>
                                        <Td label="Interno">{r.interno}</Td>
                                        <Td label="Nombre">{r.nombre}</Td>
                                        <Td label="Sector">{r.sector || '—'}</Td>
                                        <Td label="Ubicación">{r.ubicacion || '—'}</Td>
                                        <Td label="Aparato">{r.tip || 'sin asignar'}</Td>
                                        <Td label="Ping">
                                            <span className={ping.className} title={tipPing || undefined}>
                                                {ping.texto}
                                            </span>
                                        </Td>
                                        <Td label="Notas" className={muted}>
                                            {r.notas || '—'}
                                        </Td>
                                        <Td label="">
                                            <button
                                                type="button"
                                                className={btnSecondary}
                                                onClick={() => abrirEditar(r)}
                                                disabled={guardando}
                                            >
                                                Editar
                                            </button>
                                        </Td>
                                    </Tr>
                                );
                            })
                        ) : (
                            <Tr>
                                <td
                                    colSpan={8}
                                    className="block px-3 py-4 text-sm text-gray-500 md:table-cell"
                                >
                                    {q.trim()
                                        ? 'Ningún teléfono coincide con la búsqueda.'
                                        : 'No hay teléfonos cargados.'}
                                </td>
                            </Tr>
                        )}
                    </tbody>
                </Table>
            </TableWrap>

            <p className={noteFooter}>{ACTIONS_FOOTER}</p>

            {form ? (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
                    onClick={cerrarForm}
                    role="presentation"
                >
                    <div
                        className={`${clModalPanel} max-w-md p-5`}
                        onClick={(e) => e.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-label={esNuevo ? 'Agregar teléfono' : `Editar teléfono ${form.interno}`}
                    >
                        <div className="mb-4 flex items-start justify-between gap-3">
                            <h3 className="text-base font-bold text-gray-900">
                                {esNuevo ? 'Agregar teléfono' : `Editar teléfono ${form.interno}`}
                            </h3>
                            <button
                                type="button"
                                onClick={cerrarForm}
                                disabled={guardando}
                                className="text-gray-400 hover:text-gray-700 disabled:opacity-60"
                                aria-label="Cerrar"
                            >
                                <X className="h-5 w-5" />
                            </button>
                        </div>
                        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Interno
                        </label>
                        <input
                            className={`${clInput} mb-3`}
                            value={form.interno}
                            readOnly={!esNuevo}
                            onChange={(e) => setForm({ ...form, interno: e.target.value })}
                            disabled={guardando}
                        />
                        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Nombre (persona o puesto)
                        </label>
                        <input
                            className={`${clInput} mb-3`}
                            value={form.nombre}
                            maxLength={80}
                            onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                            disabled={guardando}
                        />
                        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Sector
                        </label>
                        <input
                            className={`${clInput} mb-3`}
                            value={form.sector}
                            maxLength={80}
                            list="tel-sectores"
                            onChange={(e) => setForm({ ...form, sector: e.target.value })}
                            disabled={guardando}
                        />
                        <datalist id="tel-sectores">
                            {SECTORES.map((s) => (
                                <option key={s} value={s} />
                            ))}
                        </datalist>
                        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Ubicación
                        </label>
                        <input
                            className={`${clInput} mb-3`}
                            value={form.ubicacion}
                            maxLength={80}
                            onChange={(e) => setForm({ ...form, ubicacion: e.target.value })}
                            disabled={guardando}
                        />
                        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Aparato (se identifica por MAC; la IP puede cambiar)
                        </label>
                        <select
                            className={`${clInput} mb-3`}
                            value={form.mac}
                            onChange={(e) => setForm({ ...form, mac: e.target.value })}
                            disabled={guardando}
                        >
                            <option value="">(sin aparato)</option>
                            {aparatos.map((e) => {
                                const mac = macConSeparadores(e.mac);
                                return (
                                    <option key={mac} value={mac}>
                                        {e.nombre}
                                        {e.ip ? ` · ${e.ip}` : ''}
                                    </option>
                                );
                            })}
                            {form.mac && !macEnLista ? (
                                <option value={form.mac}>{form.mac}</option>
                            ) : null}
                        </select>
                        <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500">
                            Notas
                        </label>
                        <textarea
                            className={`${clInput} mb-3`}
                            value={form.notas}
                            maxLength={300}
                            rows={3}
                            onChange={(e) => setForm({ ...form, notas: e.target.value })}
                            disabled={guardando}
                        />
                        {formError ? <div className={errorBox}>{formError}</div> : null}
                        <div className="mt-2 flex flex-wrap gap-2">
                            <button
                                type="button"
                                className={btnPrimary}
                                onClick={() => void guardar()}
                                disabled={guardando}
                            >
                                {guardando ? 'Guardando...' : 'Guardar'}
                            </button>
                            <button
                                type="button"
                                className={btnSecondary}
                                onClick={cerrarForm}
                                disabled={guardando}
                            >
                                Cancelar
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}
        </div>
    );
};

export default TelefonosTab;
