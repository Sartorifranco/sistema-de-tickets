import React, { useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import type { ResumenData, UsuarioPanel } from './types';
import {
    btnPrimary,
    btnSecondary,
    clCard,
    clInput,
    emptyBox,
    muted,
    pillBase,
    sectionTitle,
    Table,
    TableWrap,
    Td,
    Th,
    Thead,
    Tr,
} from './ui';
import { extractErrorMessage, formatFecha } from './utils';

interface Props {
    resumen: ResumenData;
    onRefresh?: () => void;
}

interface FormUsuario {
    id: number | null;
    nombre: string;
    email: string;
    usuario: string;
    permiso: '0' | 's' | '1';
    activo: boolean;
}

const FORM_VACIO: FormUsuario = {
    id: null,
    nombre: '',
    email: '',
    usuario: '',
    permiso: '0',
    activo: true,
};

const labelCls = 'mb-1.5 block text-xs font-semibold uppercase tracking-wide text-gray-500';

function permisoDe(u: UsuarioPanel): FormUsuario['permiso'] {
    if (u.admin) return '1';
    if (u.rol === 'supervisor') return 's';
    return '0';
}

function etiquetaPermiso(u: UsuarioPanel): string {
    if (u.admin) return 'Administrador';
    if (u.rol === 'supervisor') return 'Supervisor';
    return 'Operador';
}

const UsuariosTab: React.FC<Props> = ({ resumen, onRefresh }) => {
    const [form, setForm] = useState<FormUsuario>(FORM_VACIO);
    const [busy, setBusy] = useState(false);

    const lista = useMemo(() => {
        const src = Array.isArray(resumen.usuarios_full) ? resumen.usuarios_full.slice() : [];
        return src.sort(
            (a, b) => Number(b.activo) - Number(a.activo) || String(a.nombre).localeCompare(String(b.nombre))
        );
    }, [resumen.usuarios_full]);

    if (!Array.isArray(resumen.usuarios_full)) {
        return (
            <div className={emptyBox}>Solo los administradores del panel pueden ver esta sección.</div>
        );
    }

    const yoUsuario = resumen.yo?.usuario || '';
    const chat = resumen.chat || { conectado: false, aviso: false, estado: '' };

    const esYo = (u: UsuarioPanel) => Boolean(yoUsuario && u.usuario === yoUsuario);

    const guardar = async (payload: {
        id: number | null;
        nombre: string;
        email: string;
        usuario: string;
        admin: boolean;
        rol: string;
        activo: boolean;
    }) => {
        if (busy) return;
        setBusy(true);
        try {
            await api.post('/api/network-ops/acciones/usuario-guardar', payload);
            toast.success(
                payload.id ? 'Usuario actualizado' : 'Usuario agregado: ya puede entrar con su cuenta de Google'
            );
            setForm(FORM_VACIO);
            onRefresh?.();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    const enviarForm = async () => {
        await guardar({
            id: form.id,
            nombre: form.nombre,
            email: form.email,
            usuario: form.usuario,
            admin: form.permiso === '1',
            rol: form.permiso === 's' ? 'supervisor' : '',
            activo: form.id ? form.activo : true,
        });
    };

    const cambiar = async (u: UsuarioPanel, campo: 'activo' | 'admin') => {
        const txt =
            campo === 'activo'
                ? u.activo
                    ? 'Quitarle el acceso al panel a '
                    : 'Darle acceso al panel a '
                : u.admin
                  ? 'Pasar a operador a '
                  : 'Hacer administrador a ';
        if (!window.confirm(`${txt}${u.nombre}?`)) return;
        if (busy) return;
        setBusy(true);
        try {
            await api.post('/api/network-ops/acciones/usuario-guardar', {
                id: u.id,
                nombre: u.nombre,
                email: u.email,
                usuario: u.usuario,
                admin: campo === 'admin' ? !u.admin : u.admin,
                rol: u.rol || '',
                activo: campo === 'activo' ? !u.activo : u.activo,
            });
            toast.success('Listo');
            onRefresh?.();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    const editar = (u: UsuarioPanel) => {
        setForm({
            id: u.id,
            nombre: u.nombre || '',
            email: u.email || '',
            usuario: u.usuario || '',
            permiso: permisoDe(u),
            activo: Boolean(u.activo),
        });
        window.scrollTo(0, document.body.scrollHeight);
    };

    return (
        <div>
            <div className={`${clCard} mb-4 p-4`}>
                <b>Espacio de Google Chat &quot;Alertas IT&quot;</b>
                <p className={`${muted} mt-2`}>
                    {chat.conectado
                        ? `Conectado: los usuarios activos de esta lista se agregan solos al espacio y los que pierden el acceso se quitan.${
                              chat.estado ? ` Última sincronización: ${chat.estado}` : ''
                          }`
                        : 'Todavía no conectado. Un administrador tiene que dar permiso una sola vez con su cuenta de Google.'}
                    {chat.aviso ? '' : ' Falta cargar el webhook del espacio para que lleguen las alertas.'}
                </p>
            </div>
            <p className={`${muted} mb-4`}>
                Solo pueden entrar al panel las cuentas de Google de @bacarsa.com.ar que estén acá y
                activas. Los administradores además pueden gestionar esta lista.
            </p>

            <TableWrap>
                <Table>
                    <Thead>
                        <tr>
                            <Th>Nombre</Th>
                            <Th>Cuenta de Google</Th>
                            <Th>Estado</Th>
                            <Th>Permiso</Th>
                            <Th>Último ingreso</Th>
                            <Th> </Th>
                        </tr>
                    </Thead>
                    <tbody className="md:divide-y md:divide-gray-100">
                        {lista.map((u) => (
                            <Tr key={u.id}>
                                <Td label="Nombre">
                                    <b>{u.nombre}</b>
                                    <div className={muted}>
                                        {u.usuario}
                                        {esYo(u) ? ' · vos' : ''}
                                    </div>
                                </Td>
                                <Td label="Cuenta de Google">{u.email}</Td>
                                <Td label="Estado">
                                    {u.activo ? (
                                        <span className={`${pillBase} bg-emerald-100 text-emerald-700`}>
                                            activo
                                        </span>
                                    ) : (
                                        <span className={`${pillBase} bg-gray-100 text-gray-600`}>
                                            sin acceso
                                        </span>
                                    )}
                                </Td>
                                <Td label="Permiso">{etiquetaPermiso(u)}</Td>
                                <Td label="Último ingreso" className={muted}>
                                    {u.ultimo_ingreso ? formatFecha(u.ultimo_ingreso) : 'nunca'}
                                </Td>
                                <Td label="">
                                    <div className="flex flex-wrap gap-2">
                                        {!esYo(u) ? (
                                            <>
                                                <button
                                                    type="button"
                                                    className={btnSecondary}
                                                    disabled={busy}
                                                    onClick={() => void cambiar(u, 'activo')}
                                                >
                                                    {u.activo ? 'Quitar acceso' : 'Dar acceso'}
                                                </button>
                                                <button
                                                    type="button"
                                                    className={btnSecondary}
                                                    disabled={busy}
                                                    onClick={() => void cambiar(u, 'admin')}
                                                >
                                                    {u.admin ? 'Hacer operador' : 'Hacer administrador'}
                                                </button>
                                            </>
                                        ) : null}
                                        <button
                                            type="button"
                                            className={btnSecondary}
                                            disabled={busy}
                                            onClick={() => editar(u)}
                                        >
                                            Editar
                                        </button>
                                    </div>
                                </Td>
                            </Tr>
                        ))}
                    </tbody>
                </Table>
            </TableWrap>

            <h3 className={sectionTitle}>{form.id ? 'Editar usuario' : 'Agregar usuario'}</h3>
            <div className={`${clCard} p-4`}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                        <label htmlFor="un" className={labelCls}>
                            Nombre y apellido
                        </label>
                        <input
                            id="un"
                            className={clInput}
                            value={form.nombre}
                            disabled={busy}
                            onChange={(e) => setForm((p) => ({ ...p, nombre: e.target.value }))}
                        />
                    </div>
                    <div>
                        <label htmlFor="ue" className={labelCls}>
                            Cuenta de Google (@bacarsa.com.ar)
                        </label>
                        <input
                            id="ue"
                            type="email"
                            className={clInput}
                            value={form.email}
                            placeholder="nombre@bacarsa.com.ar"
                            disabled={busy}
                            onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                        />
                    </div>
                    <div>
                        <label htmlFor="uu" className={labelCls}>
                            Usuario (corto, para el historial)
                        </label>
                        <input
                            id="uu"
                            className={clInput}
                            value={form.usuario}
                            placeholder="por ejemplo cristian"
                            disabled={busy}
                            onChange={(e) => setForm((p) => ({ ...p, usuario: e.target.value }))}
                        />
                    </div>
                    <div>
                        <label htmlFor="ua" className={labelCls}>
                            Permiso
                        </label>
                        <select
                            id="ua"
                            className={clInput}
                            value={form.permiso}
                            disabled={busy}
                            onChange={(e) =>
                                setForm((p) => ({
                                    ...p,
                                    permiso: e.target.value as FormUsuario['permiso'],
                                }))
                            }
                        >
                            <option value="0">Operador: usa el panel</option>
                            <option value="s">Supervisor - usa todo salvo Configuración y Usuarios</option>
                            <option value="1">Administrador: además gestiona usuarios</option>
                        </select>
                    </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                    <button
                        type="button"
                        className={btnPrimary}
                        disabled={busy}
                        onClick={() => void enviarForm()}
                    >
                        {busy ? 'Enviando…' : form.id ? 'Guardar cambios' : 'Agregar'}
                    </button>
                    {form.id ? (
                        <button
                            type="button"
                            className={btnSecondary}
                            disabled={busy}
                            onClick={() => setForm(FORM_VACIO)}
                        >
                            Cancelar
                        </button>
                    ) : null}
                </div>
            </div>
        </div>
    );
};

export default UsuariosTab;
