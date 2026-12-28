import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { TelefonoFila, TelefonosLeerData } from './types';
import {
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
    horaPingTelefono,
    PROXIMA_ETAPA,
    textoPingTelefono,
} from './utils';

interface Props {
    refreshNonce: number;
}

const TelefonosTab: React.FC<Props> = ({ refreshNonce }) => {
    const { data, loading, error, recargar } = usePanelLectura<TelefonosLeerData>('telefonos_leer', {
        auto: true,
    });
    const [q, setQ] = useState('');
    const nonceVisto = useRef(refreshNonce);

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
                <button type="button" className={btnSecondary} disabled title={PROXIMA_ETAPA}>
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
                                                disabled
                                                title={PROXIMA_ETAPA}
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
        </div>
    );
};

export default TelefonosTab;
