import React, { useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import type { ResumenData, TiposListarData, VpnSesion, VpnUsuario } from './types';
import {
    btnPrimary,
    clCard,
    clInput,
    CollapsibleSection,
    muted,
    sectionTitle,
    Table,
    TableWrap,
    Td,
    Th,
    Thead,
    Tr,
} from './ui';
import { invalidarPanelLectura, usePanelLectura } from './usePanelLectura';
import {
    extractErrorMessage,
    formatFechaCorta,
    tieneCaracteresDeControl,
    vpnFechaSesion,
    vpnMinutosLegible,
    vpnNombreSesion,
    vpnVenceEn7Dias,
} from './utils';

interface Props {
    resumen: ResumenData;
    onRefresh?: () => void;
    esAdmin?: boolean;
}

// Mismas listas y reglas que validateVpnAlta / validateVpnBaja del backend.
const GRUPOS = ['IT', 'Proveedor Salario', 'Proveedor Vientri', 'Personal Bacar'];
const DESTINATARIOS = [
    'admin@bacarsa.com.ar',
    'sistemas.ti@bacarsa.com.ar',
    'hardware.ti@bacarsa.com.ar',
];
const EMAIL_RE =
    /^[^\s@,;:<>()[\]"\\]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;

const labelCls = 'mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500';
const btnBaja =
    'inline-flex items-center justify-center whitespace-nowrap rounded-xl border border-red-200 bg-white px-3 py-2 text-sm font-semibold text-red-700 shadow-sm hover:bg-red-50 disabled:opacity-60';

interface FormVpn {
    nombre: string;
    grupo: string;
    email: string;
    vence: string;
    enviar_a: string;
    notas: string;
}

interface AltaRespuesta {
    ok: boolean;
    msg?: string;
    data?: { ip?: string; para?: string };
}

/**
 * Errores de nuestra validación o del límite propio: no llegaron al panel, no crearon nada.
 * Cualquier otro error del alta vino del panel y el acceso puede haber quedado a medias.
 */
const ERRORES_LOCALES = /^(INVALID_|RATE_LIMIT|USUARIO_MISSING|TOKEN_MISSING)/;

function esErrorDelPanel(err: unknown): boolean {
    const e = err as { response?: { status?: number; data?: { error?: unknown } } };
    if (!e || !e.response) return true; // sin respuesta: no sabemos si llegó al panel
    const code = e.response.data?.error;
    if (typeof code === 'string' && ERRORES_LOCALES.test(code)) return false;
    return true;
}

const FORM_VACIO: FormVpn = {
    nombre: '',
    grupo: GRUPOS[0],
    email: '',
    vence: '',
    enviar_a: DESTINATARIOS[0],
    notas: '',
};

/** Fecha de hoy en Argentina, YYYY-MM-DD. */
function hoyArgentina(): string {
    const partes = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Argentina/Buenos_Aires',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());
    const parte = (tipo: string) => partes.find((p) => p.type === tipo)?.value || '';
    return `${parte('year')}-${parte('month')}-${parte('day')}`;
}

function validarAlta(form: FormVpn, grupos: string[]): string | null {
    if (tieneCaracteresDeControl(form.nombre, false)) {
        return 'El nombre no puede contener caracteres de control.';
    }
    const nombre = form.nombre.trim();
    if (nombre.length < 2 || nombre.length > 80) {
        return 'El nombre debe tener entre 2 y 80 caracteres.';
    }
    if (!grupos.includes(form.grupo)) return 'Grupo inválido.';
    const email = form.email.trim();
    if (email.length > 120) return 'El email no puede superar 120 caracteres.';
    if (!EMAIL_RE.test(email) || tieneCaracteresDeControl(email, false)) return 'Email inválido.';
    const vence = form.vence.trim();
    if (vence) {
        const d = new Date(`${vence}T00:00:00Z`);
        if (
            !/^\d{4}-\d{2}-\d{2}$/.test(vence) ||
            Number.isNaN(d.getTime()) ||
            d.toISOString().slice(0, 10) !== vence
        ) {
            return 'Fecha de vencimiento inválida.';
        }
        if (vence < hoyArgentina()) return 'La fecha de vencimiento no puede ser anterior a hoy.';
    }
    if (!DESTINATARIOS.includes(form.enviar_a)) return 'Destinatario no permitido';
    const notas = form.notas.trim();
    if (notas.length > 300) return 'notas no puede superar 300 caracteres.';
    if (tieneCaracteresDeControl(notas, true)) return 'notas no puede contener caracteres de control.';
    return null;
}

function validarBaja(id: unknown, motivo: string): string | null {
    const n = typeof id === 'string' && /^\d+$/.test(id.trim()) ? Number(id.trim()) : id;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) {
        return 'id debe ser un entero positivo.';
    }
    if (motivo.length > 200) return 'motivo no puede superar 200 caracteres.';
    if (tieneCaracteresDeControl(motivo, true)) return 'motivo no puede contener caracteres de control.';
    return null;
}

const VpnTab: React.FC<Props> = ({ resumen, onRefresh, esAdmin }) => {
    const [form, setForm] = useState<FormVpn>(FORM_VACIO);
    const [busyKey, setBusyKey] = useState<string | null>(null);
    const [tipoOpen, setTipoOpen] = useState(false);
    const [tipoForm, setTipoForm] = useState({ nombre: '', rutas: '', destino: '' });
    const [tipoMsg, setTipoMsg] = useState('');
    const { data: tiposData, recargar: recargarTipos } = usePanelLectura<TiposListarData>(
        'tipos_listar',
        { auto: true }
    );
    const tipos = useMemo(
        () => (tiposData && Array.isArray(tiposData.tipos) ? tiposData.tipos : []),
        [tiposData]
    );
    const grupos = useMemo(() => {
        const extra = tipos.map((t) => t.nombre).filter((n) => n && !GRUPOS.includes(n));
        return [...GRUPOS, ...extra];
    }, [tipos]);
    const tiposNuevos = tipos.filter((t) => !t.fijo);
    /** Alta que falló del lado del panel: puede haber quedado creada a medias. */
    const [altaFallida, setAltaFallida] = useState<{ nombre: string; mensaje: string } | null>(null);
    const activos = useMemo(
        () => (resumen.vpn || []).filter((v) => v.estado === 'activo'),
        [resumen.vpn]
    );
    const bajas = useMemo(
        () => (resumen.vpn || []).filter((v) => v.estado !== 'activo'),
        [resumen.vpn]
    );
    const sesiones = Array.isArray(resumen.vpn_sesiones) ? resumen.vpn_sesiones : null;
    const conectados = useMemo(
        () => (sesiones || []).filter((s) => s.estado === 'activa'),
        [sesiones]
    );
    const historialSes = useMemo(() => {
        if (!sesiones) return [];
        return sesiones
            .filter((s) => s.estado !== 'activa')
            .slice()
            .sort((a, b) => String(b.inicio).localeCompare(String(a.inicio)))
            .slice(0, 100);
    }, [sesiones]);

    const minutosLleva = (s: VpnSesion) => {
        const t = Date.parse(s.inicio);
        if (Number.isNaN(t)) return 0;
        return Math.max(0, Math.round((Date.now() - t) / 60000));
    };

    const campo = (k: keyof FormVpn) => ({
        id: `vpn-${k}`,
        className: clInput,
        value: form[k],
        disabled: !!busyKey,
        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
            const { value } = e.target;
            setForm((prev) => ({ ...prev, [k]: value }));
        },
    });

    const darDeBaja = async (v: VpnUsuario) => {
        if (busyKey) return;
        const m = window.prompt(`Motivo de la baja de ${v.nombre}:`, '');
        if (m === null) return;
        const motivo = m.trim();
        const errVal = validarBaja(v.id, motivo);
        if (errVal) {
            toast.error(errVal);
            return;
        }
        setBusyKey(`baja:${v.id}`);
        try {
            await api.post('/api/network-ops/acciones/vpn-baja', {
                id: v.id,
                motivo: motivo || 'baja desde el panel',
            });
            toast.success(`Acceso de ${v.nombre} desactivado`);
            onRefresh?.();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusyKey(null);
        }
    };

    const crearAcceso = async () => {
        if (busyKey) return;
        const errVal = validarAlta(form, grupos);
        if (errVal) {
            toast.error(errVal);
            return;
        }
        const body: FormVpn = {
            nombre: form.nombre.trim(),
            grupo: form.grupo,
            email: form.email.trim(),
            vence: form.vence.trim(),
            enviar_a: form.enviar_a,
            notas: form.notas.trim(),
        };
        if (
            !window.confirm(
                `¿Crear el acceso VPN de ${body.nombre} (${body.grupo})? La configuración se envía a ${body.enviar_a}.`
            )
        ) {
            return;
        }
        if (
            altaFallida &&
            !window.confirm(
                `La última alta (${altaFallida.nombre}) falló y puede haber quedado creada a medias. ¿Seguro que querés intentar otra alta ahora?`
            )
        ) {
            return;
        }
        setBusyKey('alta');
        try {
            const { data } = await api.post<AltaRespuesta>(
                '/api/network-ops/acciones/vpn-alta',
                body
            );
            const ip = data?.data?.ip;
            const para = data?.data?.para || body.enviar_a;
            toast.success(`Acceso creado${ip ? `: ${ip}` : ''}. Configuración enviada a ${para}`);
            setForm(FORM_VACIO);
            setAltaFallida(null);
            onRefresh?.();
        } catch (err) {
            const mensaje = extractErrorMessage(err);
            toast.error(mensaje);
            if (esErrorDelPanel(err)) {
                setAltaFallida({ nombre: body.nombre, mensaje });
            }
            onRefresh?.();
        } finally {
            setBusyKey(null);
        }
    };

    const crearTipo = async () => {
        if (busyKey) return;
        setBusyKey('tipo');
        setTipoMsg('Creando...');
        try {
            const { data } = await api.post<{ ok?: boolean; msg?: string }>(
                '/api/network-ops/acciones/tipo-crear',
                {
                    nombre: tipoForm.nombre,
                    rutas: tipoForm.rutas,
                    destino: tipoForm.destino,
                }
            );
            const msg = data?.msg || 'Tipo creado.';
            setTipoMsg(msg);
            toast.success(msg);
            setTipoForm({ nombre: '', rutas: '', destino: '' });
            invalidarPanelLectura('tipos_listar');
            await recargarTipos();
            onRefresh?.();
        } catch (err) {
            const mensaje = extractErrorMessage(err);
            setTipoMsg(mensaje);
            toast.error(mensaje);
        } finally {
            setBusyKey(null);
        }
    };

    return (
        <div>
            {sesiones ? (
                <>
                    <h3 className={`${sectionTitle} mt-0`}>
                        Conectados ahora ({conectados.length})
                    </h3>
                    {!conectados.length ? (
                        <p className={`${muted} mb-4`}>
                            Nadie esta conectado por VPN en este momento.
                        </p>
                    ) : (
                        <TableWrap>
                            <Table>
                                <Thead>
                                    <tr>
                                        <Th>Usuario</Th>
                                        <Th>Conectado desde</Th>
                                        <Th>Lleva conectado</Th>
                                        <Th>IP de origen</Th>
                                        <Th>Subida / bajada</Th>
                                    </tr>
                                </Thead>
                                <tbody className="md:divide-y md:divide-gray-100">
                                    {conectados.map((s, i) => (
                                        <Tr key={`${s.nombre}-${s.inicio}-${i}`}>
                                            <Td label="Usuario">{vpnNombreSesion(s.nombre)}</Td>
                                            <Td label="Conectado desde">{vpnFechaSesion(s.inicio)}</Td>
                                            <Td label="Lleva conectado">
                                                {vpnMinutosLegible(minutosLleva(s))}
                                            </Td>
                                            <Td label="IP de origen">{s.ip_remota}</Td>
                                            <Td label="Subida / bajada">
                                                {s.subida_mb} / {s.bajada_mb} MB
                                            </Td>
                                        </Tr>
                                    ))}
                                </tbody>
                            </Table>
                        </TableWrap>
                    )}
                    <h3 className={sectionTitle}>Historial de conexiones</h3>
                    {!historialSes.length ? (
                        <p className={`${muted} mb-2`}>
                            Todavia no hay conexiones cerradas. Se registran desde hoy, revisando cada
                            minuto.
                        </p>
                    ) : (
                        <TableWrap>
                            <Table>
                                <Thead>
                                    <tr>
                                        <Th>Usuario</Th>
                                        <Th>Inicio</Th>
                                        <Th>Fin</Th>
                                        <Th>Duracion</Th>
                                        <Th>IP de origen</Th>
                                        <Th>Subida / bajada</Th>
                                    </tr>
                                </Thead>
                                <tbody className="md:divide-y md:divide-gray-100">
                                    {historialSes.map((s, i) => (
                                        <Tr key={`${s.nombre}-${s.inicio}-${s.fin}-${i}`}>
                                            <Td label="Usuario">{vpnNombreSesion(s.nombre)}</Td>
                                            <Td label="Inicio">{vpnFechaSesion(s.inicio)}</Td>
                                            <Td label="Fin">{vpnFechaSesion(s.fin)}</Td>
                                            <Td label="Duracion">
                                                {vpnMinutosLegible(s.duracion_min)}
                                            </Td>
                                            <Td label="IP de origen">{s.ip_remota}</Td>
                                            <Td label="Subida / bajada">
                                                {s.subida_mb} / {s.bajada_mb} MB
                                            </Td>
                                        </Tr>
                                    ))}
                                </tbody>
                            </Table>
                        </TableWrap>
                    )}
                    <p className={`${muted} mb-4`}>
                        Los tiempos son aproximados: salen del ultimo contacto de la VPN, revisado
                        cada minuto.
                    </p>
                </>
            ) : null}

            <h3 className={sectionTitle}>Usuarios activos ({activos.length})</h3>
            <TableWrap>
                <Table>
                    <Thead>
                        <tr>
                            <Th>Nombre</Th>
                            <Th>Grupo</Th>
                            <Th>IP</Th>
                            <Th>Vence</Th>
                            <Th>Alta</Th>
                            <Th> </Th>
                        </tr>
                    </Thead>
                    <tbody className="md:divide-y md:divide-gray-100">
                        {activos.length ? (
                            activos.map((v) => (
                                <Tr key={v.id} warn={vpnVenceEn7Dias(v.vence)}>
                                    <Td label="Nombre">
                                        {v.nombre}
                                        <div className={muted}>{v.email}</div>
                                    </Td>
                                    <Td label="Grupo">{v.grupo}</Td>
                                    <Td label="IP">{v.ip}</Td>
                                    <Td label="Vence">{formatFechaCorta(v.vence)}</Td>
                                    <Td label="Alta">
                                        {formatFechaCorta(v.alta)}
                                        <div className={muted}>{v.creado_por}</div>
                                    </Td>
                                    <Td label="">
                                        <button
                                            type="button"
                                            className={btnBaja}
                                            disabled={!!busyKey}
                                            onClick={() => void darDeBaja(v)}
                                        >
                                            {busyKey === `baja:${v.id}` ? 'Enviando…' : 'Dar de baja'}
                                        </button>
                                    </Td>
                                </Tr>
                            ))
                        ) : (
                            <Tr>
                                <td colSpan={6} className="block px-3 py-4 text-sm text-gray-500 md:table-cell">
                                    Sin usuarios activos.
                                </td>
                            </Tr>
                        )}
                    </tbody>
                </Table>
            </TableWrap>

            <h3 className={sectionTitle}>Nuevo acceso</h3>
            <div className={`${clCard} mb-4 p-4`}>
                <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                        <label htmlFor="vpn-nombre" className={labelCls}>
                            Nombre y apellido
                        </label>
                        <input {...campo('nombre')} maxLength={80} autoComplete="off" />
                    </div>
                    <div>
                        <label htmlFor="vpn-grupo" className={labelCls}>
                            Grupo
                        </label>
                        <select {...campo('grupo')}>
                            {grupos.map((g) => (
                                <option key={g} value={g}>
                                    {g}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label htmlFor="vpn-email" className={labelCls}>
                            Email de la persona
                        </label>
                        <input {...campo('email')} type="email" maxLength={120} autoComplete="off" />
                    </div>
                    <div>
                        <label htmlFor="vpn-vence" className={labelCls}>
                            Vence
                        </label>
                        <input {...campo('vence')} type="date" min={hoyArgentina()} />
                    </div>
                    <div className="sm:col-span-2">
                        <label htmlFor="vpn-enviar_a" className={labelCls}>
                            Enviar configuración a
                        </label>
                        <select {...campo('enviar_a')}>
                            {DESTINATARIOS.map((d) => (
                                <option key={d} value={d}>
                                    {d}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>
                <label htmlFor="vpn-notas" className={labelCls}>
                    Notas
                </label>
                <input {...campo('notas')} maxLength={300} autoComplete="off" />
                <div className="mt-4">
                    <button
                        type="button"
                        className={btnPrimary}
                        disabled={!!busyKey}
                        onClick={() => void crearAcceso()}
                    >
                        {busyKey === 'alta' ? 'Creando…' : 'Crear acceso'}
                    </button>
                </div>
                {altaFallida ? (
                    <div
                        role="alert"
                        className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
                    >
                        <p className="font-semibold">
                            El alta de {altaFallida.nombre} falló: no la reintentes.
                        </p>
                        <p className="mt-1">
                            Avisale al responsable del panel el nombre del usuario (
                            <b>{altaFallida.nombre}</b>): el acceso puede haber quedado creado a
                            medias en uno de los routers y el correo pudo haber salido igual. Él
                            verifica si quedó y lo corrige.
                        </p>
                        <p className="mt-1 text-xs text-amber-800">Error del panel: {altaFallida.mensaje}</p>
                        <button
                            type="button"
                            className="mt-2 text-xs font-medium text-amber-900 underline"
                            onClick={() => setAltaFallida(null)}
                        >
                            Ya avisé, cerrar este aviso
                        </button>
                    </div>
                ) : null}
            </div>

            {esAdmin ? (
                <CollapsibleSection
                    open={tipoOpen}
                    onToggle={setTipoOpen}
                    title="Nuevo tipo de acceso"
                >
                    <p className={`${muted} mb-3`}>
                        Crea un tipo nuevo de usuario VPN (por ejemplo otro proveedor). El sistema le
                        asigna un bloque de IP, arma su manual en PDF y lo agrega a la lista de
                        Grupo.
                    </p>
                    <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <div>
                            <label htmlFor="tpN" className={labelCls}>
                                Nombre del tipo
                            </label>
                            <input
                                id="tpN"
                                className={clInput}
                                placeholder="Proveedor Contabilidad"
                                value={tipoForm.nombre}
                                disabled={!!busyKey}
                                onChange={(e) =>
                                    setTipoForm((p) => ({ ...p, nombre: e.target.value }))
                                }
                            />
                        </div>
                        <div>
                            <label htmlFor="tpR" className={labelCls}>
                                Rutas permitidas
                            </label>
                            <input
                                id="tpR"
                                className={clInput}
                                placeholder="192.168.0.50/32"
                                value={tipoForm.rutas}
                                disabled={!!busyKey}
                                onChange={(e) =>
                                    setTipoForm((p) => ({ ...p, rutas: e.target.value }))
                                }
                            />
                        </div>
                        <div>
                            <label htmlFor="tpD" className={labelCls}>
                                Destino (texto del manual)
                            </label>
                            <input
                                id="tpD"
                                className={clInput}
                                placeholder="contasrv (192.168.0.50) por Escritorio remoto"
                                value={tipoForm.destino}
                                disabled={!!busyKey}
                                onChange={(e) =>
                                    setTipoForm((p) => ({ ...p, destino: e.target.value }))
                                }
                            />
                        </div>
                    </div>
                    <button
                        type="button"
                        className={btnPrimary}
                        disabled={!!busyKey}
                        onClick={() => void crearTipo()}
                    >
                        {busyKey === 'tipo' ? 'Creando…' : 'Crear tipo'}
                    </button>
                    {tipoMsg ? <p className={`${muted} mt-2`}>{tipoMsg}</p> : null}
                    <div className="mt-3">
                        {tiposNuevos.length ? (
                            tiposNuevos.map((x) => (
                                <div key={x.nombre} className={`${muted} my-1`}>
                                    {x.nombre} - prefijo {x.pref} - IP 10.10.10.{x.desde} a {x.hasta}{' '}
                                    - {x.destino}
                                </div>
                            ))
                        ) : (
                            <div className={muted}>Todavia no hay tipos nuevos.</div>
                        )}
                    </div>
                </CollapsibleSection>
            ) : null}

            <h3 className={sectionTitle}>Bajas y vencidos</h3>
            <TableWrap>
                <Table>
                    <Thead>
                        <tr>
                            <Th>Nombre</Th>
                            <Th>Grupo</Th>
                            <Th>IP</Th>
                            <Th>Estado</Th>
                            <Th>Notas</Th>
                        </tr>
                    </Thead>
                    <tbody className="md:divide-y md:divide-gray-100">
                        {bajas.length ? (
                            bajas.map((v) => (
                                <Tr key={v.id}>
                                    <Td label="Nombre">{v.nombre}</Td>
                                    <Td label="Grupo">{v.grupo}</Td>
                                    <Td label="IP">{v.ip}</Td>
                                    <Td label="Estado">{v.estado}</Td>
                                    <Td label="Notas" className={muted}>
                                        {v.notas}
                                    </Td>
                                </Tr>
                            ))
                        ) : (
                            <Tr>
                                <td colSpan={5} className="block px-3 py-4 text-sm text-gray-500 md:table-cell">
                                    —
                                </td>
                            </Tr>
                        )}
                    </tbody>
                </Table>
            </TableWrap>
        </div>
    );
};

export default VpnTab;
