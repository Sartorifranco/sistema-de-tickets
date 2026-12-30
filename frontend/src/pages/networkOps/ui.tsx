import React from 'react';
import { ChevronDown } from 'lucide-react';
import { clCard, clInput, clThCompact, clTdCompact } from '../../utils/cleanLightUi';

export { clCard, clInput, clThCompact, clTdCompact };

/** Botón primario del sistema (rojo Bacar). */
export const btnPrimary =
    'inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-60';

/** Botón secundario con borde. */
export const btnSecondary =
    'inline-flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-700 shadow-sm hover:bg-gray-50 disabled:opacity-60';

export const pageShell = 'min-h-screen bg-gray-50 p-4 sm:p-6 lg:p-8';
export const pageInner = 'mx-auto max-w-7xl';
export const pageTitle = 'text-2xl font-bold text-gray-900 sm:text-3xl';
export const pageSubtitle = 'mt-1 text-sm text-gray-500';
export const sectionTitle = 'mt-6 mb-3 text-sm font-bold uppercase tracking-wide text-gray-500';
export const muted = 'text-sm text-gray-500';
export const emptyBox =
    'rounded-2xl border border-dashed border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-500';
export const errorBox =
    'mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700';
export const noteFooter = 'mt-6 text-xs text-gray-500';

export const pillBase =
    'inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded-full';

/** Punto de estado (conectado / caído / neutro). */
export const StatusDot: React.FC<{ tone: 'ok' | 'off' | 'gris'; className?: string }> = ({
    tone,
    className = '',
}) => {
    const color =
        tone === 'ok' ? 'bg-emerald-500' : tone === 'off' ? 'bg-red-500' : 'bg-gray-400';
    return (
        <span
            className={`inline-block h-2 w-2 shrink-0 rounded-full ${color} ${className}`}
            aria-hidden
        />
    );
};

interface CollapsibleProps {
    open: boolean;
    onToggle: (open: boolean) => void;
    title: React.ReactNode;
    children: React.ReactNode;
    id?: string;
    className?: string;
    /** Si true, ignora toggles de details anidados. */
    guardNested?: boolean;
}

/** Sección plegable: tarjeta blanca con chevron. */
export const CollapsibleSection: React.FC<CollapsibleProps> = ({
    open,
    onToggle,
    title,
    children,
    id,
    className = '',
    guardNested = false,
}) => (
    <details
        id={id}
        className={`${clCard} mb-3 overflow-hidden ${className}`}
        open={open}
        onToggle={(e) => {
            if (guardNested && e.target !== e.currentTarget) return;
            onToggle((e.currentTarget as HTMLDetailsElement).open);
        }}
    >
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold text-gray-900 [&::-webkit-details-marker]:hidden">
            <ChevronDown
                className={`h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
                aria-hidden
            />
            <span className="min-w-0 flex-1">{title}</span>
        </summary>
        <div className="border-t border-gray-100 px-4 py-3">{children}</div>
    </details>
);

/** Celda de tabla responsive: en móvil muestra la etiqueta. */
export const Td: React.FC<{
    label: string;
    className?: string;
    children: React.ReactNode;
}> = ({ label, className = '', children }) => (
    <td
        className={`block border-0 px-0 py-1.5 md:table-cell md:px-3 md:py-3 ${clTdCompact} ${className}`}
        data-l={label}
    >
        <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-2 md:block md:grid-cols-none">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500 md:hidden">
                {label}
            </span>
            <div className="min-w-0">{children}</div>
        </div>
    </td>
);

/** Fila de tabla que en móvil se ve como tarjeta. */
export const Tr: React.FC<{
    className?: string;
    warn?: boolean;
    id?: string;
    onClick?: () => void;
    children: React.ReactNode;
}> = ({ className = '', warn, id, onClick, children }) => (
    <tr
        id={id}
        className={`mb-3 block rounded-xl border border-gray-100 bg-white p-3 md:mb-0 md:table-row md:rounded-none md:border-0 md:border-b md:border-gray-100 md:p-0 ${
            warn ? 'bg-amber-50 md:bg-amber-50' : ''
        } ${onClick ? 'cursor-pointer hover:bg-red-50/40' : ''} ${className}`}
        onClick={onClick}
        onKeyDown={
            onClick
                ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onClick();
                      }
                  }
                : undefined
        }
        role={onClick ? 'button' : undefined}
        tabIndex={onClick ? 0 : undefined}
    >
        {children}
    </tr>
);

export const TableWrap: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className={`${clCard} mb-4 overflow-hidden p-3 md:p-0`}>{children}</div>
);

export const Table: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <table className="min-w-full md:divide-y md:divide-gray-100">{children}</table>
);

export const Thead: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <thead className="hidden bg-gray-50 md:table-header-group">{children}</thead>
);

export const Th: React.FC<{ children: React.ReactNode; className?: string }> = ({
    children,
    className = '',
}) => <th className={`${clThCompact} ${className}`}>{children}</th>;

export const FiltersRow: React.FC<{ children: React.ReactNode; className?: string }> = ({
    children,
    className = '',
}) => (
    <div className={`mb-4 flex flex-wrap gap-2 ${className}`}>
        {React.Children.map(children, (child) => {
            if (!React.isValidElement(child)) return child;
            const el = child as React.ReactElement<{ className?: string }>;
            return React.cloneElement(el, {
                className: `${clInput} w-full sm:w-auto sm:min-w-[10rem] ${el.props.className || ''}`,
            });
        })}
    </div>
);

export const TileButton: React.FC<{
    onClick: () => void;
    icon: React.ReactNode;
    title: string;
    value: React.ReactNode;
    valueClassName?: string;
    subtitle: string;
}> = ({ onClick, icon, title, value, valueClassName = 'text-gray-900', subtitle }) => (
    <button
        type="button"
        onClick={onClick}
        className={`${clCard} flex flex-col items-start gap-1 p-4 text-left transition-colors hover:border-red-200 hover:bg-red-50/30`}
    >
        <span className="text-red-600">{icon}</span>
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</span>
        <span className={`text-xl font-bold ${valueClassName}`}>{value}</span>
        <span className="text-xs text-gray-500">{subtitle}</span>
    </button>
);

export const KpiCard: React.FC<{
    label: string;
    value: React.ReactNode;
    valueClassName?: string;
    hint?: React.ReactNode;
    onClick?: () => void;
    onKeyDown?: (e: React.KeyboardEvent) => void;
    role?: string;
    tabIndex?: number;
    className?: string;
}> = ({
    label,
    value,
    valueClassName = 'text-gray-900',
    hint,
    onClick,
    onKeyDown,
    role,
    tabIndex,
    className = '',
}) => (
    <div
        className={`${clCard} p-4 ${onClick ? 'cursor-pointer hover:border-red-200' : ''} ${className}`}
        onClick={onClick}
        onKeyDown={onKeyDown}
        role={role}
        tabIndex={tabIndex}
    >
        <p className={`mt-0 text-2xl font-bold ${valueClassName}`}>{value}</p>
        {hint != null && hint !== '' ? (
            <p className="mt-0.5 text-xs text-gray-500">{hint}</p>
        ) : null}
        <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
    </div>
);

export const AttentionRow: React.FC<{
    name: string;
    estado: string;
    onClick: () => void;
}> = ({ name, estado, onClick }) => (
    <div
        className={`${clCard} mb-2 flex cursor-pointer items-center justify-between gap-3 px-4 py-3 hover:border-red-200`}
        onClick={onClick}
        onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') onClick();
        }}
        role="button"
        tabIndex={0}
    >
        <div className="flex items-center gap-2 min-w-0">
            <StatusDot tone="off" />
            <b className="truncate text-sm text-gray-900">{name}</b>
        </div>
        <div className={`${muted} shrink-0`}>{estado} ›</div>
    </div>
);

export const SubCab: React.FC<{ title: string; onBack: () => void }> = ({ title, onBack }) => (
    <div className="mb-4 flex items-center gap-3">
        <button type="button" className={btnSecondary} onClick={onBack}>
            ← Red
        </button>
        <h2 className="text-lg font-bold text-gray-900">{title}</h2>
    </div>
);

export const KvList: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[10rem_minmax(0,1fr)]">{children}</dl>
);

export const KvDt: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <dt className="text-xs font-semibold uppercase tracking-wide text-gray-500">{children}</dt>
);

export const KvDd: React.FC<{ children: React.ReactNode; className?: string }> = ({
    children,
    className = '',
}) => <dd className={`text-sm text-gray-900 ${className}`}>{children}</dd>;
