import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { clInput } from '../../utils/cleanLightUi';
import { leerPanelForzado } from './usePanelLectura';
import {
    enviarOrdenPc,
    leerOrdenPc,
    type NombrePcFila,
    type NombrePcGuardarData,
    type NombresPcLeerData,
} from './ordenesPcApi';
import type { PanelEquipo } from './types';
import { btnPrimary, btnSecondary, muted } from './ui';
import { extractErrorMessage } from './utils';

const SECTORES = ['ADM', 'IT', 'SIS', 'RRHH', 'OPER', 'DIR', 'MKT', 'SDA', 'TES', 'MAN', 'SGP', 'SP', 'FIL'];

function limpia(s: string): string {
    return String(s || '')
        .normalize('NFD')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
}

function calcNombre(tipo: string, sector: string, apellido: string): string {
    const s = limpia(sector);
    const a = limpia(apellido);
    if (tipo === 'SRV') {
        if (s) return `SRV-${s}${a ? `-${a}` : ''}`;
        return '';
    }
    if (tipo && s && a) return `${tipo}-${s}-${a}`;
    return '';
}

interface Props {
    equipo: PanelEquipo;
    servidor: boolean;
    activo: boolean;
}

const EquipoRenombrar: React.FC<Props> = ({ equipo: e, servidor, activo }) => {
    const w = e.wazuh;
    const agenteId = String(w?.id ?? '');
    const [tipo, setTipo] = useState(servidor ? 'SRV' : '');
    const [sector, setSector] = useState('');
    const [apellido, setApellido] = useState('');
    const [fila, setFila] = useState<NombrePcFila | null>(null);
    const [dirty, setDirty] = useState(false);
    const [conf, setConf] = useState(false);
    const [msg, setMsg] = useState('Cargando...');
    const [renMsg, setRenMsg] = useState('');
    const [guardando, setGuardando] = useState(false);
    const [renombrando, setRenombrando] = useState(false);

    const nombreNuevo = useMemo(() => calcNombre(tipo, sector, apellido), [tipo, sector, apellido]);

    useEffect(() => {
        if (!w?.id) return undefined;
        let vivo = true;
        setMsg('Cargando...');
        void leerPanelForzado<NombresPcLeerData>('nombres_pc_leer')
            .then((r) => {
                if (!vivo) return;
                const found = (r.nombres || []).find((x) => String(x.agente_id) === String(w.id)) || null;
                setFila(found);
                if (found) {
                    if (found.tipo) setTipo(found.tipo);
                    setSector(found.sector || '');
                    setApellido(found.apellido || '');
                    setMsg(
                        `Guardado${found.actualizado_por ? ` por ${found.actualizado_por}` : ''}. Estado: ${found.estado || '-'}${
                            found.estado === 'ordenado' ? ' (orden enviada; vale al reiniciar la PC)' : ''
                        }.`
                    );
                } else {
                    if (servidor) setTipo('SRV');
                    setMsg('Todavía no tiene nombre cargado.');
                }
                setDirty(false);
                setConf(false);
            })
            .catch((err) => {
                if (vivo) setMsg(`No se pudo leer: ${extractErrorMessage(err)}`);
            });
        return () => {
            vivo = false;
        };
    }, [w?.id, servidor]);

    if (!w) return null;

    const marcarCambio = () => {
        setDirty(true);
        setConf(false);
    };

    const guardar = async () => {
        if (nombreNuevo.length > 15) {
            setMsg('El nombre supera las 15 letras.');
            return;
        }
        setGuardando(true);
        setMsg('Guardando...');
        try {
            const r = await leerOrdenPc<NombrePcGuardarData>('nombre_pc_guardar', {
                agente_id: agenteId,
                nombre_actual: e.nombre || '',
                tipo,
                sector,
                apellido,
                estado: 'listo',
            });
            setFila({
                agente_id: agenteId,
                tipo,
                sector: limpia(sector),
                apellido: limpia(apellido),
                nombre_nuevo: r.nombre_nuevo || '',
                estado: r.estado || '',
            });
            setDirty(false);
            setConf(false);
            setMsg(r.nombre_nuevo ? `Guardado: ${r.nombre_nuevo}.` : 'Guardado, pero falta completar tipo, sector o apellido.');
        } catch (err) {
            const t = extractErrorMessage(err);
            setMsg(`No se pudo guardar: ${t}`);
            toast.error(t);
        } finally {
            setGuardando(false);
        }
    };

    const puedeRenombrar =
        Boolean(fila?.nombre_nuevo) && (fila?.tipo === 'PC' || fila?.tipo === 'NTB') && !dirty && !servidor;
    let etiquetaRen = 'Renombrar';
    if (!fila?.nombre_nuevo || (fila.tipo !== 'PC' && fila.tipo !== 'NTB')) etiquetaRen = 'Guardá el nombre';
    else if (dirty) etiquetaRen = 'Guardá los cambios';
    else if (conf) etiquetaRen = `Confirmar: ${fila.nombre_nuevo}`;

    const renombrar = async () => {
        if (!puedeRenombrar || !fila) return;
        if (!activo) {
            setRenMsg(`La PC no está conectada ahora (agente ${w.estado}).`);
            return;
        }
        if (!conf) {
            setConf(true);
            setRenMsg(
                `Se va a cambiar el nombre de la PC a ${fila.nombre_nuevo}. Vale después de reiniciarla. Apretá de nuevo para confirmar.`
            );
            return;
        }
        setRenombrando(true);
        setRenMsg('Enviando la orden a la PC...');
        try {
            await enviarOrdenPc('nombre_pc_renombrar', {
                agente_id: agenteId,
                nombre_actual: e.nombre || '',
                tipo: fila.tipo || '',
                sector: fila.sector || '',
                apellido: fila.apellido || '',
            });
            setRenMsg(
                'Orden enviada a Wazuh. Cuando la PC la ejecute cambia el nombre, y vale después de reiniciarla.'
            );
            setConf(false);
            await leerOrdenPc('nombre_pc_guardar', {
                agente_id: agenteId,
                nombre_actual: e.nombre || '',
                tipo: fila.tipo || '',
                sector: fila.sector || '',
                apellido: fila.apellido || '',
                estado: 'ordenado',
            });
            setFila({ ...fila, estado: 'ordenado' });
            setMsg('Estado: ordenado (vale al reiniciar la PC).');
        } catch (err) {
            const t = extractErrorMessage(err);
            setRenMsg(`No se pudo: ${t}`);
            toast.error(t);
            setConf(false);
        } finally {
            setRenombrando(false);
        }
    };

    return (
        <div id="renombrar-equipo" className="mt-5 space-y-3 border-t border-gray-100 pt-4">
            <h3 className="text-sm font-bold uppercase tracking-wide text-gray-500">Nombre del equipo</h3>
            <p className={muted}>
                PC-Sector-Apellido, NTB-Sector-Apellido o SRV-Nombre. Máximo 15 letras (límite de Windows). Sectores: IT
                o SIS (sistemas), RRHH, OPER, ADM, DIR, MKT, SDA, TES, MAN, SGP, SP, FIL.
            </p>
            <div className="flex flex-wrap items-center gap-2">
                <select
                    className={clInput}
                    style={{ width: 'auto' }}
                    value={tipo}
                    onChange={(ev) => {
                        setTipo(ev.target.value);
                        marcarCambio();
                    }}
                    aria-label="Tipo"
                >
                    <option value="">Tipo</option>
                    <option value="PC">PC</option>
                    <option value="NTB">Notebook</option>
                    <option value="SRV">Servidor</option>
                </select>
                <input
                    className={clInput}
                    style={{ width: 120 }}
                    list="fnSecL"
                    maxLength={10}
                    placeholder="Sector"
                    value={sector}
                    onChange={(ev) => {
                        setSector(ev.target.value);
                        marcarCambio();
                    }}
                    aria-label="Sector"
                />
                <datalist id="fnSecL">
                    {SECTORES.map((s) => (
                        <option key={s} value={s} />
                    ))}
                </datalist>
                <input
                    className={clInput}
                    style={{ width: 160 }}
                    maxLength={20}
                    placeholder="Apellido"
                    value={apellido}
                    onChange={(ev) => {
                        setApellido(ev.target.value);
                        marcarCambio();
                    }}
                    aria-label="Apellido"
                />
                <button type="button" className={btnSecondary} onClick={() => void guardar()} disabled={guardando}>
                    Guardar nombre
                </button>
            </div>
            <p className="text-sm">
                {!nombreNuevo ? (
                    <span className={muted}>Nombre nuevo: completá tipo, sector y apellido.</span>
                ) : (
                    <>
                        Nombre nuevo:{' '}
                        <b className={nombreNuevo.length > 15 ? 'text-red-600' : 'text-emerald-600'}>{nombreNuevo}</b>{' '}
                        <span className={muted}>
                            ({nombreNuevo.length} de 15 letras
                            {nombreNuevo.length > 15 ? ' - abreviá el sector o el apellido' : ''})
                        </span>
                    </>
                )}
            </p>
            <p className={muted}>{msg}</p>
            {!servidor ? (
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        className={conf ? btnPrimary : btnSecondary}
                        onClick={() => void renombrar()}
                        disabled={!puedeRenombrar || renombrando || !activo}
                    >
                        {etiquetaRen}
                    </button>
                    {renMsg ? <p className={muted}>{renMsg}</p> : null}
                </div>
            ) : (
                <p className={muted}>Es un servidor: se guarda el nombre y no se renombra desde acá.</p>
            )}
        </div>
    );
};

export default EquipoRenombrar;
