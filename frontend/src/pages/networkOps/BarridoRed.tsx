import React, { useMemo, useState } from 'react';
import type { BarridoRedData, BarridoRedFila } from './types';
import {
    clInput,
    CollapsibleSection,
    emptyBox,
    muted,
    pillBase,
    sectionTitle,
    StatusDot,
} from './ui';
import { formatFecha } from './utils';

interface Props {
    barrido: BarridoRedData | null | undefined;
}

function ipNum(s: string | undefined): number {
    return String(s || '')
        .split('.')
        .reduce((a, x) => a * 256 + Number(x || 0), 0);
}

function enOmada(x: BarridoRedFila): boolean {
    return x.en_omada === true || x.en_omada === 'true';
}

function responde(x: BarridoRedFila): boolean {
    return x.responde === true || x.responde === 'si' || x.responde === 'true';
}

function sinOmadaNiCat(x: BarridoRedFila): boolean {
    return !enOmada(x) && !x.cat;
}

const BarridoRed: React.FC<Props> = ({ barrido }) => {
    const [q, setQ] = useState('');
    const [abierto, setAbierto] = useState<boolean | null>(null);

    const resumen = barrido?.resumen || {};
    const filas = useMemo(() => {
        const qq = q.toLowerCase().trim();
        let f = (barrido?.filas || []).slice();
        if (qq) {
            f = f.filter((x) =>
                [x.ip, x.mac, x.fab, x.nombre, x.cat, x.dueno].join(' ').toLowerCase().includes(qq)
            );
        }
        f.sort(
            (a, b) =>
                (sinOmadaNiCat(a) ? 0 : 1) - (sinOmadaNiCat(b) ? 0 : 1) || ipNum(a.ip) - ipNum(b.ip)
        );
        return f;
    }, [barrido, q]);

    if (!barrido) return null;
    if (barrido.error) {
        return (
            <>
                <h3 className={sectionTitle}>Barrido de red (VLAN 1)</h3>
                <div className={emptyBox}>No se pudo leer el barrido: {barrido.error}</div>
            </>
        );
    }

    const sin = resumen.sin_identificar || 0;
    const open = abierto ?? (sin > 0 || Boolean(q.trim()));

    return (
        <>
            <h3 className={sectionTitle}>Barrido de red (VLAN 1)</h3>
            <p className={`${muted} mb-3`}>
                Lo que ve SIS3 en 192.168.0.0/24 cada 10 minutos (ping y ARP), aunque el equipo no
                este en Omada ni en el DHCP. Arriba van los que no figuran en Omada ni tienen
                categoria.
            </p>
            <div className="mb-3">
                <input
                    id="qbar"
                    type="search"
                    className={`${clInput} w-full`}
                    placeholder="Buscar IP, MAC, nombre o fabricante"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    aria-label="Buscar en el barrido de red"
                />
            </div>
            <CollapsibleSection
                open={open}
                onToggle={setAbierto}
                title={`Equipos vistos por el barrido (${filas.length} de ${resumen.total || 0}) · ${
                    resumen.responden || 0
                } responden · ${sin} sin identificar`}
            >
                {!filas.length ? (
                    <div className={emptyBox}>Ningun equipo con ese filtro.</div>
                ) : (
                    filas.map((x) => {
                        let fe = '';
                        try {
                            fe = formatFecha(x.ultima);
                        } catch {
                            fe = String(x.ultima || '');
                        }
                        const marca = x.cat ? (
                            <span className={`${pillBase} bg-emerald-100 text-emerald-700`}>
                                {x.cat}
                                {x.dueno ? ` - ${x.dueno}` : ''}
                            </span>
                        ) : enOmada(x) ? (
                            <span className={muted}>en Omada</span>
                        ) : (
                            <span className={`${pillBase} bg-orange-100 text-orange-800`}>
                                no figura en Omada
                            </span>
                        );
                        return (
                            <div
                                key={`${x.mac}-${x.ip}`}
                                className="mb-2 flex flex-wrap items-center gap-3 rounded-xl border border-gray-100 bg-white px-3 py-2"
                            >
                                <StatusDot tone={responde(x) ? 'ok' : 'off'} />
                                <b className="min-w-[110px] text-sm text-gray-900">{x.ip}</b>
                                <span className="min-w-[160px] flex-1 text-sm">
                                    {x.nombre || x.fab || 'sin nombre'}
                                    {x.nombre && x.fab ? (
                                        <span className={muted}> ({x.fab})</span>
                                    ) : null}
                                </span>
                                <span className={`${muted} font-mono text-xs`}>{x.mac}</span>
                                {marca}
                                <span className={muted}>
                                    {responde(x) ? 'responde ahora' : `sin respuesta, visto ${fe}`}
                                </span>
                            </div>
                        );
                    })
                )}
            </CollapsibleSection>
        </>
    );
};

export default BarridoRed;
