import React, { useMemo } from 'react';
import type { ResumenData, VpnSesion } from './types';
import {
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
import {
    ACTIONS_FOOTER,
    formatFechaCorta,
    vpnFechaSesion,
    vpnMinutosLegible,
    vpnNombreSesion,
    vpnVenceEn7Dias,
} from './utils';

interface Props {
    resumen: ResumenData;
}

const VpnTab: React.FC<Props> = ({ resumen }) => {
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
                                </Tr>
                            ))
                        ) : (
                            <Tr>
                                <td colSpan={5} className="block px-3 py-4 text-sm text-gray-500 md:table-cell">
                                    Sin usuarios activos.
                                </td>
                            </Tr>
                        )}
                    </tbody>
                </Table>
            </TableWrap>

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

            <p className={noteFooter}>{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default VpnTab;
