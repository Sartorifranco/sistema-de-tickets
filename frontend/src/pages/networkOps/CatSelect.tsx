import React, { useState } from 'react';
import { toast } from 'react-toastify';
import { guardarCategoria } from './navegacionApi';
import { extractErrorMessage, NAV_CAT_LISTA } from './utils';

const SIN_CLASIFICAR = 'Sin clasificar';

interface Props {
    dominio: string;
    actual: string;
    /** Se llama después de guardar; el selector sigue deshabilitado hasta que termine. */
    onGuardado: () => Promise<void> | void;
}

/** Selector de tipo de un sitio (selCat / setCat del panel). */
const CatSelect: React.FC<Props> = ({ dominio, actual, onGuardado }) => {
    const [pendiente, setPendiente] = useState<string | null>(null);
    const valor = actual || SIN_CLASIFICAR;

    const cambiar = async (cat: string) => {
        if (pendiente !== null || cat === SIN_CLASIFICAR || cat === valor) return;
        if (!NAV_CAT_LISTA.includes(cat)) return;
        setPendiente(cat);
        try {
            toast.success(await guardarCategoria(dominio, cat));
            await onGuardado();
        } catch (err) {
            toast.error(extractErrorMessage(err));
        } finally {
            setPendiente(null);
        }
    };

    return (
        <select
            className="max-w-[12rem] rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 disabled:opacity-60"
            value={pendiente ?? valor}
            disabled={pendiente !== null}
            aria-label={`Cambiar categoría de ${dominio}`}
            onChange={(ev) => void cambiar(ev.target.value)}
        >
            {!NAV_CAT_LISTA.includes(valor) ? <option value={valor}>{valor}</option> : null}
            {NAV_CAT_LISTA.map((c) => (
                <option key={c} value={c}>
                    {c}
                </option>
            ))}
        </select>
    );
};

export default CatSelect;
