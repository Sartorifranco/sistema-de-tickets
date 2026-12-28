import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import api from '../../config/axiosConfig';
import HistorialConexiones from './HistorialConexiones';
import type { RedBuscarData, RedBuscarResultado } from './types';
import {
    btnPrimary,
    btnSecondary,
    clCard,
    clInput,
    errorBox,
    KvDd,
    KvDt,
    KvList,
    muted,
    StatusDot,
} from './ui';
import { extractErrorMessage, formatFecha, TIPOS } from './utils';

function lugarActual(r: RedBuscarResultado): string {
    const puerto = r.puerto ? `puerto ${r.puerto}` : '';
    return [r.switch, puerto, r.red].filter(Boolean).join(' · ') || '—';
}

const ResultadoCard: React.FC<{ resultado: RedBuscarResultado; abierto: boolean }> = ({
    resultado: r,
    abierto,
}) => {
    const online = r.estado === 'en línea';
    const [open, setOpen] = useState(abierto);

    return (
        <details
            className={`${clCard} mb-3 overflow-hidden`}
            open={open}
            onToggle={(ev) => {
                if (ev.target !== ev.currentTarget) return;
                setOpen((ev.currentTarget as HTMLDetailsElement).open);
            }}
        >
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3 [&::-webkit-details-marker]:hidden">
                <ChevronDown
                    className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
                    aria-hidden
                />
                <StatusDot tone={online ? 'ok' : 'off'} />
                <span className="min-w-0 flex-1 text-sm text-gray-900">
                    <b>{r.nombre || 'sin nombre'}</b>{' '}
                    <span className={muted}>{TIPOS[r.tipo] || r.tipo}</span>
                </span>
                <span className="font-mono text-sm font-semibold text-red-700">{r.ip || '—'}</span>
            </summary>
            <div className="space-y-3 border-t border-gray-100 px-4 py-3">
                <KvList>
                    <KvDt>Estado</KvDt>
                    <KvDd>{r.estado || '—'}</KvDd>
                    <KvDt>MAC</KvDt>
                    <KvDd className="font-mono text-red-700">{r.mac || '—'}</KvDd>
                    <KvDt>Ahora / último lugar</KvDt>
                    <KvDd>{lugarActual(r)}</KvDd>
                    <KvDt>Visto por última vez</KvDt>
                    <KvDd>{formatFecha(r.ultimo_visto) || '—'}</KvDd>
                </KvList>
                <HistorialConexiones historial={r.historial} />
            </div>
        </details>
    );
};

const RedBusqueda: React.FC = () => {
    const [q, setQ] = useState('');
    const [buscado, setBuscado] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [aviso, setAviso] = useState<string | null>(null);
    const [resultados, setResultados] = useState<RedBuscarResultado[] | null>(null);
    const [total, setTotal] = useState(0);

    const hayBusqueda = Boolean(buscado || resultados || error || aviso);

    const limpiar = () => {
        setQ('');
        setBuscado('');
        setLoading(false);
        setError(null);
        setAviso(null);
        setResultados(null);
        setTotal(0);
    };

    const buscar = async () => {
        const texto = q.trim();
        if (texto.length < 2) {
            setAviso('Escribí al menos 2 caracteres');
            setError(null);
            setResultados(null);
            setBuscado('');
            return;
        }
        setLoading(true);
        setAviso(null);
        setError(null);
        setResultados(null);
        setBuscado(texto);
        try {
            const res = await api.post<{ ok?: boolean; data?: RedBuscarData }>(
                '/api/network-ops/acciones/red-buscar',
                { q: texto }
            );
            const data = res.data?.data;
            const lista = data && Array.isArray(data.resultados) ? data.resultados : [];
            setResultados(lista);
            setTotal(data && typeof data.total === 'number' ? data.total : lista.length);
        } catch (err) {
            setError(extractErrorMessage(err));
            setResultados(null);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="mb-4">
            <div className="flex flex-col gap-2 sm:flex-row">
                <input
                    type="search"
                    className={`${clInput} w-full`}
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            void buscar();
                        }
                    }}
                    placeholder="Buscar PC, IP o MAC: dónde está y dónde estuvo conectada"
                    aria-label="Buscar PC, IP o MAC: dónde está y dónde estuvo conectada"
                />
                <button type="button" className={btnPrimary} onClick={() => void buscar()} disabled={loading}>
                    Buscar
                </button>
                {hayBusqueda ? (
                    <button type="button" className={btnSecondary} onClick={limpiar}>
                        Limpiar
                    </button>
                ) : null}
            </div>

            {aviso ? <p className={`${muted} mt-2`}>{aviso}</p> : null}
            {loading ? <p className={`${muted} mt-2`}>Buscando…</p> : null}
            {error ? <div className={`${errorBox} mt-2 mb-0`}>{error}</div> : null}

            {!loading && !error && resultados && resultados.length === 0 ? (
                <p className={`${muted} mt-3`}>
                    No encontré ningún equipo con &quot;{buscado}&quot; ni ahora ni en el historial.
                </p>
            ) : null}

            {!loading && resultados && resultados.length > 0 ? (
                <div className="mt-3">
                    <h3 className="mb-3 text-sm font-bold text-gray-900">
                        Resultados para &quot;{buscado}&quot; ({total})
                    </h3>
                    {resultados.map((r, i) => (
                        <ResultadoCard
                            key={r.mac || `${r.nombre}-${i}`}
                            resultado={r}
                            abierto={resultados.length === 1}
                        />
                    ))}
                </div>
            ) : null}
        </div>
    );
};

export default RedBusqueda;
