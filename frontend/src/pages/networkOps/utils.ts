import type { Alerta, Bloqueo, BloqueoAgrupado } from './types';

export const GRAVEDAD_ORDEN: Record<string, number> = {
    CRÍTICA: 0,
    ALTA: 1,
    MEDIA: 2,
    BAJA: 3,
};

export function formatFecha(s: string | null | undefined): string {
    if (!s) return '';
    return new Date(s).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
}

export function formatFechaCorta(s: string | null | undefined): string {
    if (!s) return '—';
    return String(s).slice(0, 10);
}

export function alertaAbierta(a: Alerta): boolean {
    return a.estado === 'Nueva' || a.estado === 'En revisión';
}

export function ordenarAlertas(list: Alerta[]): Alerta[] {
    return list.slice().sort((a, b) => {
        const ga = GRAVEDAD_ORDEN[a.gravedad] ?? 99;
        const gb = GRAVEDAD_ORDEN[b.gravedad] ?? 99;
        if (ga !== gb) return ga - gb;
        return String(b.fecha).localeCompare(String(a.fecha));
    });
}

export function estadoPillClass(estado: string): string {
    const first = String(estado || '').split(' ')[0];
    if (first === 'Nueva') return 'vb-pill vb-e-Nueva';
    if (first === 'En') return 'vb-pill vb-e-En';
    if (first === 'Resuelta') return 'vb-pill vb-e-Resuelta';
    if (first === 'Falso') return 'vb-pill vb-e-Falso';
    return 'vb-pill vb-e-Falso';
}

export function gravedadPillClass(gravedad: string): string {
    const map: Record<string, string> = {
        CRÍTICA: 'vb-pill vb-g-CRITICA',
        ALTA: 'vb-pill vb-g-ALTA',
        MEDIA: 'vb-pill vb-g-MEDIA',
        BAJA: 'vb-pill vb-g-BAJA',
    };
    return map[gravedad] || 'vb-pill';
}

export function formatMbps(v: number): string {
    return v >= 100 ? `${Math.round(v)} Mbps` : `${Math.round(v * 10) / 10} Mbps`;
}

/** Agrupa eventos de bloqueo/desbloqueo por agente+IP (como grupoBloqueos del panel). */
export function grupoBloqueos(bloqueos: Bloqueo[]): BloqueoAgrupado[] {
    const g: Record<string, BloqueoAgrupado> = {};
    bloqueos
        .slice()
        .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))
        .forEach((b) => {
            const k = `${b.agente}|${b.ip}`;
            if (b.evento === 'bloqueo') {
                g[k] = {
                    ...b,
                    hasta: b.estado === 'desbloqueado' ? b.updatedAt : null,
                    por: b.actualizado_por,
                };
            } else if (g[k]) {
                g[k] = {
                    ...g[k],
                    estado: 'desbloqueado',
                    hasta: b.fecha,
                    por: b.actualizado_por,
                };
            }
        });
    return Object.values(g).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
}

export function vpnVenceEn7Dias(vence: string | null | undefined): boolean {
    if (!vence) return false;
    return new Date(vence).getTime() - Date.now() < 7 * 864e5;
}

export function extractErrorMessage(err: unknown): string {
    if (err && typeof err === 'object' && 'response' in err) {
        const response = (err as { response?: { data?: { message?: string }; status?: number } }).response;
        if (response?.data?.message) return response.data.message;
        if (response?.status) return `Error del servidor (HTTP ${response.status}).`;
    }
    if (err instanceof Error) return err.message;
    return 'Error desconocido al obtener datos.';
}

export const ACTIONS_FOOTER =
    'Las acciones se habilitan cuando las cuentas de IT tengan doble factor.';

export const TIPOS: Record<string, string> = {
    router: 'Router',
    switch: 'Switch',
    ap: 'Access point',
    nvr: 'NVR',
    servidor: 'Servidor',
    telefono: 'Teléfono IP',
    camara: 'Cámara',
    impresora: 'Impresora',
    wifi: 'Wi-Fi',
    celular: 'Celular (MAC privada)',
    equipo: 'Equipo',
};

export const VLANN: Record<number, string> = {
    1: 'Red cableada y Wi-Fi general',
    10: 'Telefonía IP',
    20: 'Wi-Fi personal e invitados',
};

export const EST_RED: Record<string, [string, string]> = {
    ok: ['vb-e-Resuelta', 'funciona'],
    caído: ['vb-e-Nueva', 'caído'],
    'sin acceso': ['vb-e-Falso', 'sin acceso desde SIS3'],
    'sin datos': ['vb-e-En', 'sin datos'],
    'sin enlace': ['vb-e-Falso', 'sin enlace'],
};

export function pillEstRed(estado: string): { className: string; label: string } {
    const x = EST_RED[estado] || ['vb-e-Falso', estado];
    return { className: `vb-pill ${x[0]}`, label: x[1] };
}

export function limTxt(l: { propio: boolean; bajada: number; subida: number } | null | undefined): string {
    if (!l || !l.propio) return 'sin límite';
    return `${l.bajada ? `${l.bajada} ↓` : 'libre ↓'} / ${l.subida ? `${l.subida} ↑` : 'libre ↑'} Mbps`;
}

export type RedSubview = '' | 'internet' | 'servicios' | 'cable' | 'wifi';

export function redSubviewFromHash(): RedSubview {
    const h = (window.location.hash || '').replace(/^#/, '').toLowerCase();
    if (!h.startsWith('red')) return '';
    const parts = h.split('/');
    const sub = (parts[1] || '') as RedSubview;
    if (sub === 'internet' || sub === 'servicios' || sub === 'cable' || sub === 'wifi') return sub;
    return '';
}
