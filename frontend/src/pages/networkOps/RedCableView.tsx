import React, { useMemo, useState } from 'react';
import RedEquipoCard from './RedEquipoCard';
import SwitchPuertosView from './SwitchPuertosView';
import type { InventarioItem } from './types';
import {
    CollapsibleSection,
    emptyBox,
    FiltersRow,
    muted,
    noteFooter,
    sectionTitle,
    SubCab,
} from './ui';
import { ACTIONS_FOOTER, TIPOS, VLANN } from './utils';

interface Props {
    inventario: InventarioItem[];
    vigiladosCaidos: InventarioItem[];
    openIds: Record<string, boolean>;
    onToggleOpen: (id: string, open: boolean) => void;
    onBack: () => void;
    onRefresh?: () => void;
}

const TIPO_ORD: Record<string, number> = {
    router: 0,
    switch: 1,
    ap: 2,
    servidor: 3,
    nvr: 4,
    telefono: 5,
    impresora: 6,
    camara: 7,
    equipo: 8,
    wifi: 9,
};

const RedCableView: React.FC<Props> = ({
    inventario,
    vigiladosCaidos,
    openIds,
    onToggleOpen,
    onBack,
    onRefresh,
}) => {
    const [vlan, setVlan] = useState('');
    const [tipo, setTipo] = useState('');
    const [estado, setEstado] = useState('');
    const [switchElegido, setSwitchElegido] = useState<InventarioItem | null>(null);

    const base = useMemo(
        () => inventario.filter((e) => e.conexion !== 'wifi'),
        [inventario]
    );

    const vlans = useMemo(
        () =>
            Array.from(new Set(base.map((e) => Number(e.vlan) || 0))).sort((a, b) => a - b),
        [base]
    );

    const tipos = useMemo(
        () => Array.from(new Set(base.map((e) => e.tipo))).sort(),
        [base]
    );

    const filtrados = useMemo(() => {
        let l = base;
        if (vlan !== '') l = l.filter((e) => String(e.vlan) === vlan);
        if (tipo) l = l.filter((e) => e.tipo === tipo);
        if (estado === 'on') l = l.filter((e) => e.estado === 'en línea');
        else if (estado === 'off') l = l.filter((e) => e.estado !== 'en línea');
        else if (estado === 'vig') l = l.filter((e) => e.vigilado);
        return l;
    }, [base, vlan, tipo, estado]);

    const switches = useMemo(
        () => inventario.filter((e) => e.tipo === 'switch'),
        [inventario]
    );

    const grupos = vlan !== '' ? [Number(vlan)] : vlans;

    const eqKey = (e: InventarioItem) => `eq:${e.mac || e.id}`;

    const cardProps = {
        inventario,
        onRefresh,
        onVerPuertos: (eq: InventarioItem) => setSwitchElegido(eq),
    };

    if (switchElegido) {
        return (
            <SwitchPuertosView equipo={switchElegido} onBack={() => setSwitchElegido(null)} />
        );
    }

    return (
        <div>
            <SubCab title="Cable" onBack={onBack} />

            {switches.length ? (
                <CollapsibleSection
                    open={openIds['sec:switches'] ?? false}
                    onToggle={(o) => onToggleOpen('sec:switches', o)}
                    guardNested
                    title={
                        <>
                            Switches ({switches.filter((e) => e.estado === 'en línea').length} de{' '}
                            {switches.length} en línea)
                        </>
                    }
                >
                    {switches.map((e) => (
                        <RedEquipoCard
                            key={eqKey(e)}
                            equipo={e}
                            {...cardProps}
                            open={!!openIds[eqKey(e)]}
                            onToggle={(o) => onToggleOpen(eqKey(e), o)}
                        />
                    ))}
                </CollapsibleSection>
            ) : null}

            {vigiladosCaidos.length ? (
                <>
                    <h3 className={sectionTitle}>Vigilados sin conexión</h3>
                    {vigiladosCaidos.map((e) => (
                        <RedEquipoCard
                            key={`vig:${eqKey(e)}`}
                            equipo={e}
                            {...cardProps}
                            open={!!openIds[eqKey(e)]}
                            onToggle={(o) => onToggleOpen(eqKey(e), o)}
                        />
                    ))}
                </>
            ) : null}

            <h3 className={sectionTitle}>Equipos por VLAN</h3>
            <FiltersRow>
                <select value={vlan} onChange={(e) => setVlan(e.target.value)}>
                    <option value="">Todas las VLAN</option>
                    {vlans.map((v) => (
                        <option key={v} value={v}>
                            VLAN {v} · {VLANN[v] || ''}
                        </option>
                    ))}
                </select>
                <select value={tipo} onChange={(e) => setTipo(e.target.value)}>
                    <option value="">Todos los tipos</option>
                    {tipos.map((t) => (
                        <option key={t} value={t}>
                            {TIPOS[t] || t}
                        </option>
                    ))}
                </select>
                <select value={estado} onChange={(e) => setEstado(e.target.value)}>
                    <option value="">Todos</option>
                    <option value="on">En línea</option>
                    <option value="off">Sin conexión</option>
                    <option value="vig">Vigilados</option>
                </select>
            </FiltersRow>

            {grupos.map((v) => {
                const g = filtrados
                    .filter((e) => Number(e.vlan) === v)
                    .sort(
                        (a, b) =>
                            (TIPO_ORD[a.tipo] ?? 9) - (TIPO_ORD[b.tipo] ?? 9) ||
                            String(a.nombre).localeCompare(String(b.nombre))
                    );
                if (!g.length) return null;
                const secId = `vlan:${v}`;
                const enLinea = g.filter((e) => e.estado === 'en línea').length;
                return (
                    <CollapsibleSection
                        key={secId}
                        open={openIds[secId] ?? grupos.length === 1}
                        onToggle={(o) => onToggleOpen(secId, o)}
                        guardNested
                        title={
                            <>
                                VLAN {v} · {VLANN[v] || ''} ({enLinea} en línea de {g.length})
                            </>
                        }
                    >
                        {g.map((e) => (
                            <RedEquipoCard
                                key={eqKey(e)}
                                equipo={e}
                                {...cardProps}
                                open={!!openIds[eqKey(e)]}
                                onToggle={(o) => onToggleOpen(eqKey(e), o)}
                            />
                        ))}
                    </CollapsibleSection>
                );
            })}

            {!grupos.some((v) => filtrados.some((e) => Number(e.vlan) === v)) ? (
                <div className={emptyBox}>Ningún equipo con ese filtro.</div>
            ) : null}

            <p className={`${muted} mt-3.5`}>
                Avisan si se caen: routers, switches, access points, NVR, servidores y todo equipo
                vigilado. Los teléfonos avisan si caen 3 o más juntos en horario laboral (lunes a
                viernes de 8 a 18). Un equipo nuevo en la red cableada avisa; uno que no es teléfono
                en la VLAN de telefonía avisa como Alta.
            </p>
            <p className={noteFooter}>{ACTIONS_FOOTER}</p>
        </div>
    );
};

export default RedCableView;
