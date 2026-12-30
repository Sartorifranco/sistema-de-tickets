import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { toast } from 'react-toastify';
import { clInput, clModalPanel } from '../../utils/cleanLightUi';
import { enviarOrdenPc } from './ordenesPcApi';
import type { ProgBloqFila, ProgBloqLeerData } from './types';
import { btnPrimary, btnSecondary, emptyBox, errorBox, muted } from './ui';
import { usePanelLectura } from './usePanelLectura';
import { extractErrorMessage } from './utils';

const NOTA_PANEL =
    'Se bloquean en todas las PCs y notebooks (no en servidores). Cada PC lo aplica en unos 3 minutos: si el programa esta abierto se cierra, y al intentar abrirlo el usuario ve un aviso. Los intentos quedan en Alertas.';

interface Props {
    open: boolean;
    precarga?: string;
    onClose: () => void;
}

const ProgramasBloqueadosModal: React.FC<Props> = ({ open, precarga = '', onClose }) => {
    const lista = usePanelLectura<ProgBloqLeerData>('prog_bloq_leer', { auto: open });
    const [programa, setPrograma] = useState(precarga);
    const [nota, setNota] = useState('');
    const [busy, setBusy] = useState(false);
    const recargar = lista.recargar;

    useEffect(() => {
        if (!open) return;
        setPrograma(precarga);
        setNota('');
        void recargar();
    }, [open, precarga, recargar]);

    if (!open) return null;

    const filas: ProgBloqFila[] = Array.isArray(lista.data?.filas) ? lista.data?.filas || [] : [];

    const bloquear = async () => {
        const pg = programa.trim();
        if (!pg || busy) return;
        if (
            !window.confirm(
                `Bloquear ${pg} en todas las PCs? Si esta abierto se cierra y no se podra volver a abrir. Los servidores no se tocan.`
            )
        ) {
            return;
        }
        setBusy(true);
        try {
            await enviarOrdenPc('prog_bloq_agregar', { programa: pg, nota });
            setPrograma('');
            setNota('');
            toast.success(`${pg} quedó bloqueado.`);
            await recargar();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    const desbloquear = async (fila: ProgBloqFila) => {
        if (busy) return;
        if (!window.confirm(`Desbloquear ${fila.programa} en todas las PCs?`)) return;
        setBusy(true);
        try {
            await enviarOrdenPc('prog_bloq_quitar', { programa: fila.programa });
            toast.success(`${fila.programa} quedó desbloqueado.`);
            await recargar();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
            onClick={onClose}
            role="presentation"
        >
            <div
                className={`${clModalPanel} max-w-xl p-5`}
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label="Programas bloqueados"
            >
                <div className="mb-3 flex items-start justify-between gap-3">
                    <h3 className="text-base font-bold text-gray-900">Programas bloqueados</h3>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={busy}
                        className="text-gray-400 hover:text-gray-700 disabled:opacity-60"
                        aria-label="Cerrar"
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>
                <p className={`${muted} mb-3`}>{NOTA_PANEL}</p>
                <div className="mb-4 flex flex-wrap gap-2">
                    <input
                        className={`${clInput} min-w-[11rem] flex-1`}
                        placeholder="Programa (ej: brave.exe)"
                        value={programa}
                        disabled={busy}
                        onChange={(e) => setPrograma(e.target.value)}
                        aria-label="Programa"
                    />
                    <input
                        className={`${clInput} min-w-[10rem] flex-1`}
                        placeholder="Motivo (opcional)"
                        value={nota}
                        disabled={busy}
                        onChange={(e) => setNota(e.target.value)}
                        aria-label="Motivo"
                    />
                    <button type="button" className={btnPrimary} disabled={busy} onClick={() => void bloquear()}>
                        {busy ? 'Enviando…' : 'Bloquear'}
                    </button>
                </div>
                {lista.error ? <div className={errorBox}>{lista.error}</div> : null}
                {lista.loading && !lista.data ? (
                    <p className={muted}>Cargando...</p>
                ) : filas.length === 0 ? (
                    <div className={emptyBox}>No hay programas bloqueados.</div>
                ) : (
                    <div>
                        {filas.map((x) => (
                            <div
                                key={x.programa}
                                className="flex items-center gap-2 border-b border-gray-100 py-2"
                            >
                                <div className="min-w-0 flex-1">
                                    <b className="text-sm text-gray-900">{x.programa}</b>
                                    <p className={muted}>
                                        {x.nota ? `${x.nota} - ` : ''}
                                        por {x.creado_por || '?'}, {String(x.fecha || '').slice(0, 10)}
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    className={btnSecondary}
                                    disabled={busy}
                                    onClick={() => void desbloquear(x)}
                                >
                                    Desbloquear
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};

export default ProgramasBloqueadosModal;
