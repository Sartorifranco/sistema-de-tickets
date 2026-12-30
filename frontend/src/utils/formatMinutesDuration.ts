/** Formatea minutos como "45 min", "2 h 15 min" o "3 d 4 h". */
export function formatMinutesDuration(minutes: number | null | undefined): string {
    if (minutes == null || !Number.isFinite(Number(minutes))) return '—';
    const total = Math.max(0, Math.round(Number(minutes)));
    if (total < 60) return `${total} min`;

    const days = Math.floor(total / (60 * 24));
    const hours = Math.floor((total % (60 * 24)) / 60);
    const mins = total % 60;

    if (days > 0) {
        if (hours > 0) return `${days} d ${hours} h`;
        if (mins > 0 && days < 2) return `${days} d ${mins} min`;
        return `${days} d`;
    }

    if (mins > 0) return `${hours} h ${mins} min`;
    return `${hours} h`;
}

/** Fecha local (no UTC) en formato AAAA-MM-DD. */
function toLocalIso(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function daysAgoIso(days: number): string {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return toLocalIso(d);
}

export function todayIso(): string {
    return toLocalIso(new Date());
}
