import React, { useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import api from '../../config/axiosConfig';
import type { BloqueoAgrupado, ResumenData } from './types';
import {
    btnPrimary,
    btnSecondary,
    CollapsibleSection,
    emptyBox,
    KpiCard,
    muted,
    sectionTitle,
    Table,
    TableWrap,
    Td,
    Th,
    Thead,
    Tr,
} from './ui';
import { extractErrorMessage, formatFecha, grupoBloqueos } from './utils';

interface Props {
    resumen: ResumenData;
    openIds: Record<string, boolean>;
    onToggleOpen: (id: string, open: boolean) => void;
    onRefresh?: () => void;
}

function cmdBloqueo(ip: string): string {
    return `netsh advfirewall firewall delete rule name="WAZUH ACTIVE RESPONSE BLOCKED IP" remoteip=${ip}`;
}

const BloqueosTab: React.FC<Props> = ({ resumen, openIds, onToggleOpen, onRefresh }) => {
    const grupos = useMemo(() => grupoBloqueos(resumen.bloqueos || []), [resumen.bloqueos]);
    const activos = grupos.filter((b) => b.estado === 'bloqueado');
    const historial = grupos.filter((b) => b.estado !== 'bloqueado');
    const histOpen = openIds['sec:historial-bloqueos'] ?? true;
    const [busyKey, setBusyKey] = useState<string | null>(null);

    const clave = (b: BloqueoAgrupado) => `${b.agente}|${b.ip}|${b.id}`;

    const copiarCmd = async (b: BloqueoAgrupado) => {
        try {
            await navigator.clipboard.writeText(cmdBloqueo(b.ip));
            toast.success('Comando copiado');
        } catch {
            toast.error('Seleccioná el comando y copialo a mano');
        }
    };

    const desbloquear = async (b: BloqueoAgrupado) => {
        if (busyKey) return;
        if (!window.confirm(`Desbloquear ${b.ip} en ${b.agente}?`)) return;
        setBusyKey(clave(b));
        try {
            await api.post('/api/network-ops/acciones/desbloquear', {
                id: b.id,
                ip: b.ip,
                agente: b.agente,
                agente_id: b.agente_id,
            });
            toast.success(`Orden enviada: ${b.agente} desbloquea ${b.ip} en unos segundos`);
            onRefresh?.();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusyKey(null);
        }
    };

    const marcarDesbloqueo = async (b: BloqueoAgrupado) => {
        if (busyKey) return;
        const n = window.prompt(
            `Nota (opcional) sobre el desbloqueo de ${b.ip} en ${b.agente}:`,
            ''
        );
        if (n === null) return;
        setBusyKey(clave(b));
        try {
            await api.post('/api/network-ops/acciones/bloqueo', {
                id: b.id,
                ip: b.ip,
                agente: b.agente,
                notas: n || 'desbloqueado a mano',
            });
            toast.success('Marcado como desbloqueado');
            onRefresh?.();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusyKey(null);
        }
    };

    return (
        <div>
            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
                <KpiCard
                    label="Bloqueos activos"
                    value={activos.length}
                    valueClassName={activos.length ? 'text-red-600' : 'text-emerald-600'}
                />
                <KpiCard
                    label="Bloqueos en el historial"
                    value={grupos.length}
                    valueClassName="text-gray-900"
                />
            </div>

            <p className={`${muted} mb-4`}>
                Wazuh bloquea una IP en el firewall del equipo cuando ve muchos inicios de sesión
                fallidos desde afuera de la red, y la desbloquea solo a la hora. Los equipos de la
                red interna y la VPN no se bloquean.
            </p>

            <h3 className={sectionTitle}>Activos</h3>
            {activos.length ? (
                <TableWrap>
                    <Table>
                        <Thead>
                            <tr>
                                <Th>Equipo que bloqueó</Th>
                                <Th>IP bloqueada</Th>
                                <Th>Usuario que falló</Th>
                                <Th>Desde</Th>
                                <Th>Para desbloquear ya</Th>
                            </tr>
                        </Thead>
                        <tbody className="md:divide-y md:divide-gray-100">
                            {activos.map((b) => {
                                const busy = busyKey === clave(b);
                                return (
                                    <Tr key={clave(b)}>
                                        <Td label="Equipo">
                                            <b>{b.agente}</b>
                                        </Td>
                                        <Td label="IP">{b.ip}</Td>
                                        <Td label="Usuario">{b.usuario_win}</Td>
                                        <Td label="Desde" className={muted}>
                                            {formatFecha(b.fecha)}
                                        </Td>
                                        <Td label="Para desbloquear ya">
                                            <div className={muted}>
                                                Si el botón no funciona, en {b.agente} (PowerShell
                                                como administrador):
                                            </div>
                                            <code className="my-1 block break-all rounded-md bg-gray-100 px-1.5 py-1 text-xs">
                                                {cmdBloqueo(b.ip)}
                                            </code>
                                            <div className="mt-2 flex flex-wrap gap-2">
                                                <button
                                                    type="button"
                                                    className={btnPrimary}
                                                    disabled={!!busyKey}
                                                    onClick={() => void desbloquear(b)}
                                                >
                                                    {busy ? 'Enviando…' : 'Desbloquear'}
                                                </button>
                                                <button
                                                    type="button"
                                                    className={btnSecondary}
                                                    disabled={!!busyKey}
                                                    onClick={() => void copiarCmd(b)}
                                                >
                                                    Copiar
                                                </button>
                                                <button
                                                    type="button"
                                                    className={btnSecondary}
                                                    disabled={!!busyKey}
                                                    onClick={() => void marcarDesbloqueo(b)}
                                                >
                                                    Marcar como desbloqueado
                                                </button>
                                            </div>
                                        </Td>
                                    </Tr>
                                );
                            })}
                        </tbody>
                    </Table>
                </TableWrap>
            ) : (
                <div className={emptyBox}>No hay IPs bloqueadas en este momento.</div>
            )}

            <CollapsibleSection
                open={histOpen}
                onToggle={(o) => onToggleOpen('sec:historial-bloqueos', o)}
                title={`Historial de bloqueos (${historial.length})`}
            >
                <TableWrap>
                    <Table>
                        <Thead>
                            <tr>
                                <Th>Equipo</Th>
                                <Th>IP</Th>
                                <Th>Usuario</Th>
                                <Th>Bloqueado</Th>
                                <Th>Desbloqueado</Th>
                                <Th>Por</Th>
                            </tr>
                        </Thead>
                        <tbody className="md:divide-y md:divide-gray-100">
                            {historial.length ? (
                                historial.map((b) => (
                                    <Tr key={`${b.agente}|${b.ip}|${b.id}|hist`}>
                                        <Td label="Equipo">{b.agente}</Td>
                                        <Td label="IP">{b.ip}</Td>
                                        <Td label="Usuario">{b.usuario_win}</Td>
                                        <Td label="Bloqueado" className={muted}>
                                            {formatFecha(b.fecha)}
                                        </Td>
                                        <Td label="Desbloqueado" className={muted}>
                                            {formatFecha(b.hasta)}
                                        </Td>
                                        <Td label="Por" className={muted}>
                                            {b.por || ''}
                                        </Td>
                                    </Tr>
                                ))
                            ) : (
                                <Tr>
                                    <td colSpan={6} className="block px-3 py-4 text-sm text-gray-500 md:table-cell">
                                        —
                                    </td>
                                </Tr>
                            )}
                        </tbody>
                    </Table>
                </TableWrap>
            </CollapsibleSection>
        </div>
    );
};

export default BloqueosTab;
