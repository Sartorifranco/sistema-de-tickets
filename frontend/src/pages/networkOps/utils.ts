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

const PILL =
    'inline-flex items-center text-[11px] font-semibold px-2 py-0.5 rounded-full';

export function estadoPillClass(estado: string): string {
    const first = String(estado || '').split(' ')[0];
    if (first === 'Nueva') return `${PILL} bg-red-100 text-red-700`;
    if (first === 'En') return `${PILL} bg-amber-100 text-amber-700`;
    if (first === 'Resuelta') return `${PILL} bg-emerald-100 text-emerald-700`;
    if (first === 'Falso') return `${PILL} bg-gray-100 text-gray-600`;
    return `${PILL} bg-gray-100 text-gray-600`;
}

export function gravedadPillClass(gravedad: string): string {
    const map: Record<string, string> = {
        CRÍTICA: `${PILL} bg-red-100 text-red-700`,
        ALTA: `${PILL} bg-orange-100 text-orange-700`,
        MEDIA: `${PILL} bg-amber-100 text-amber-700`,
        BAJA: `${PILL} bg-blue-100 text-blue-700`,
    };
    return map[gravedad] || PILL;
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
    nvr: 'NVR/DVR',
    dvr: 'NVR/DVR',
    servidor: 'Servidor',
    telefono: 'Teléfono IP',
    camara: 'Cámara',
    impresora: 'Impresora',
    wifi: 'Wi-Fi',
    celular: 'Celular (MAC privada)',
    equipo: 'PCs y notebooks',
};

/** Orden fijo de tipos en la pestaña Equipos (desconocidos al final). */
export const TIPO_EQUIPO_ORDEN: Record<string, number> = {
    servidor: 0,
    equipo: 1,
    celular: 2,
    nvr: 3,
    dvr: 3,
    camara: 4,
    telefono: 5,
    switch: 6,
    ap: 7,
    router: 8,
};

export function labelTipoEquipo(tipo: string): string {
    return TIPOS[tipo] || tipo || 'Otros';
}

export function ordenTipoEquipo(tipo: string): number {
    return TIPO_EQUIPO_ORDEN[tipo] ?? 100;
}

export function normalizarMac(mac: string | null | undefined): string {
    return String(mac || '')
        .toLowerCase()
        .replace(/[^a-f0-9]/g, '');
}

export const VLANN: Record<number, string> = {
    1: 'Red cableada y Wi-Fi general',
    10: 'Telefonía IP',
    20: 'Wi-Fi personal e invitados',
};

export const EST_RED: Record<string, [string, string]> = {
    ok: ['bg-emerald-100 text-emerald-700', 'funciona'],
    caído: ['bg-red-100 text-red-700', 'caído'],
    'sin acceso': ['bg-gray-100 text-gray-600', 'sin acceso desde SIS3'],
    'sin datos': ['bg-amber-100 text-amber-700', 'sin datos'],
    'sin enlace': ['bg-gray-100 text-gray-600', 'sin enlace'],
};

export function pillEstRed(estado: string): { className: string; label: string } {
    const x = EST_RED[estado] || ['bg-gray-100 text-gray-600', estado];
    return { className: `${PILL} ${x[0]}`, label: x[1] };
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

/* ---- Alertas: mismas reglas que el panel y el backend ---- */

export const MSG_NOTAS_CIERRE =
    'Antes de cerrarla, escribí en Notas qué era en concreto (por ejemplo: backup nocturno de Cobian). La IA aprende de eso.';
export const MSG_SILENCIAR_NOTAS =
    'Para no volver a avisar, escribí en Notas qué es (por ejemplo: es el backup nocturno de Cobian).';
export const MSG_SILENCIAR_DATOS = 'Faltan datos de la alerta para aprender el caso.';

const NOTAS_GENERICAS_RE =
    /^(ok|okey|revisado|listo|visto|nada|resuelto|chequeado|normal|falso positivo)[.!]*$/i;

/** Devuelve el mensaje de error o null si se puede guardar. */
export function validarGuardarAlerta(
    estado: string,
    notas: string,
    silenciar: boolean,
    regla: string,
    pc: string
): string | null {
    const t = notas.trim();
    if ((estado === 'Resuelta' || estado === 'Falso positivo') && (t.length < 8 || NOTAS_GENERICAS_RE.test(t))) {
        return MSG_NOTAS_CIERRE;
    }
    if (silenciar && estado === 'Falso positivo') {
        if (!String(regla || '').trim() || !String(pc || '').trim()) return MSG_SILENCIAR_DATOS;
        if (t.length < 5) return MSG_SILENCIAR_NOTAS;
    }
    return null;
}

/** Notas de Autorizar / Rechazar puerto (alertas INV-PUERTO); las notas previas van al final. */
export function notasPuerto(autorizar: boolean, titulo: string, notasPrevias: string): string {
    const p = String(titulo || '').replace('Puerto nuevo en escucha en ', '');
    const tx = autorizar
        ? `Puerto autorizado por IT: ${p}.`
        : `PUERTO RECHAZADO por IT: ${p}. No esta autorizado: hay que cerrarlo o desinstalar el programa en el equipo.`;
    const ant = notasPrevias.trim();
    return ant ? `${tx} ${ant}` : tx;
}
