import type {
    Alerta,
    Bloqueo,
    BloqueoAgrupado,
    InventarioItem,
    PanelEquipo,
    UsoInternetDia,
    UsoInternetPunto,
} from './types';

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

/** Tooltip de botones que modifican: esta etapa es solo lectura. */
export const PROXIMA_ETAPA = 'Disponible en una próxima etapa';

export const INCIDENTE_TIPO_LABEL: Record<string, string> = {
    ransomware: 'Ransomware',
    malware: 'PC con malware o programa sospechoso',
    cuenta_google: 'Cuenta de Google comprometida o phishing',
    vpn: 'Acceso indebido o VPN',
    fuga: 'Fuga de datos',
    servidor: 'Servidor crítico caído o comprometido',
    internet: 'Internet o routers caídos',
    puerto_expuesto: 'Puerto expuesto',
    otro: 'Otro',
};

export function labelTipoIncidente(tipo: string): string {
    return INCIDENTE_TIPO_LABEL[tipo] || tipo || '—';
}

export function incidenteAbierto(estado: string): boolean {
    return estado !== 'Cerrado';
}

export function estadoIncidentePillClass(estado: string): string {
    if (estado === 'Abierto') return `${PILL} bg-red-100 text-red-700`;
    if (estado === 'Contenido') return `${PILL} bg-amber-100 text-amber-700`;
    if (estado === 'Cerrado') return `${PILL} bg-emerald-100 text-emerald-700`;
    return `${PILL} bg-gray-100 text-gray-600`;
}

/** pasos: si viene texto con ` | `, lista numerada; si no, tal cual. */
export function textoPingTelefono(fila: {
    ping?: string;
    ping_ms?: number | null;
    ping_perdida?: string | number | null;
}): { texto: string; className: string } {
    if (fila.ping === 'ok') {
        const partes = ['Responde'];
        if (fila.ping_ms !== undefined && fila.ping_ms !== null && String(fila.ping_ms) !== '') {
            partes.push(`${fila.ping_ms} ms`);
            if (Number(fila.ping_perdida) > 0) {
                partes.push(`${fila.ping_perdida}% perdido`);
            }
        }
        return { texto: partes.join(' · '), className: 'text-emerald-600' };
    }
    if (fila.ping === 'sin respuesta') {
        return { texto: 'sin respuesta', className: 'text-red-600' };
    }
    return { texto: 'sin dato', className: 'text-gray-500' };
}

export function horaPingTelefono(pingHora: string | null | undefined): string {
    if (!pingHora) return '';
    const d = new Date(pingHora);
    if (Number.isNaN(d.getTime())) return '';
    return `Última prueba: ${d.toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'America/Argentina/Buenos_Aires',
    })}`;
}

/** Duración de sesión VPN, como vpnMin del panel. */
export function vpnMinutosLegible(m: number): string {
    const n = Math.round(Number(m) || 0);
    if (n < 60) return `${n} min`;
    return `${Math.floor(n / 60)} h ${n % 60} min`;
}

/** Fecha corta de sesión VPN (DD/MM HH:mm), como vpnFecha del panel. */
export function vpnFechaSesion(s: string | null | undefined): string {
    if (!s) return '';
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return '';
    const p = (n: number) => (n < 10 ? `0${n}` : String(n));
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Nombre visible de sesión VPN, como vpnNom del panel. */
export function vpnNombreSesion(n: string | null | undefined): string {
    const p = String(n || '').split('_');
    while (p.length > 1 && (p[0] === 'IT' || p[0] === 'PROV' || p[0] === 'SAL')) p.shift();
    if (p.length > 1 && !Number.isNaN(Number(p[p.length - 1]))) p.pop();
    return p.join(' ');
}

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

export type RedSubview = '' | 'internet' | 'servicios' | 'cable' | 'wifi' | 'infra' | 'navegacion';

export function redSubviewFromHash(): RedSubview {
    const h = (window.location.hash || '').replace(/^#/, '').toLowerCase();
    if (!h.startsWith('red')) return '';
    const parts = h.split('/');
    const sub = (parts[1] || '') as RedSubview;
    if (
        sub === 'internet' ||
        sub === 'servicios' ||
        sub === 'cable' ||
        sub === 'wifi' ||
        sub === 'infra' ||
        sub === 'navegacion'
    ) {
        return sub;
    }
    return '';
}

/* ---- Salud de PCs (lat / energía), mismas reglas que el panel ---- */

export type LatTono = 'ok' | 'aviso' | 'mal' | 'gris';

export interface LatLectura {
    texto: string;
    tono: LatTono;
}

export function pillTonoClass(tono: LatTono): string {
    if (tono === 'ok') return `${PILL} bg-emerald-100 text-emerald-700`;
    if (tono === 'aviso') return `${PILL} bg-amber-100 text-amber-700`;
    if (tono === 'mal') return `${PILL} bg-red-100 text-red-700`;
    return `${PILL} bg-gray-100 text-gray-600`;
}

function numeroLat(v: unknown): number | null {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isNaN(n) ? null : n;
}

/** Minutos desde el último dato: ahora / hace N min / hace N h / hace N d. */
export function latMins(mins: unknown): LatLectura {
    const m = numeroLat(mins);
    if (m === null) return { texto: '—', tono: 'gris' };
    if (m < 2) return { texto: 'ahora', tono: 'ok' };
    if (m < 90) return { texto: `hace ${m} min`, tono: 'gris' };
    if (m < 2880) return { texto: `hace ${Math.round(m / 60)} h`, tono: 'gris' };
    return { texto: `hace ${Math.round(m / 1440)} d`, tono: 'gris' };
}

/** Defender: on activo, off apagado, otro sin dato. */
export function latDef(def: unknown): LatLectura {
    if (def === 'on') return { texto: 'activo', tono: 'ok' };
    if (def === 'off') return { texto: 'apagado', tono: 'mal' };
    return { texto: 'sin dato', tono: 'gris' };
}

/** Días de antigüedad de las firmas: <=3 ok, <=7 aviso, >7 mal. */
export function latFd(fd: unknown): LatLectura {
    const n = numeroLat(fd);
    if (n === null) return { texto: '—', tono: 'gris' };
    if (n <= 3) return { texto: `${n} d`, tono: 'ok' };
    if (n <= 7) return { texto: `${n} d`, tono: 'aviso' };
    return { texto: `${n} d`, tono: 'mal' };
}

/** BitLocker: on cifrado, off sin cifrar, otro sin dato. */
export function latBl(bl: unknown): LatLectura {
    if (bl === 'on') return { texto: 'cifrado', tono: 'ok' };
    if (bl === 'off') return { texto: 'sin cifrar', tono: 'mal' };
    return { texto: 'sin dato', tono: 'gris' };
}

/** Días desde el último parche: <=30 ok, <=60 aviso, >60 mal. */
export function latPd(pd: unknown): LatLectura {
    const n = numeroLat(pd);
    if (n === null) return { texto: '—', tono: 'gris' };
    if (n <= 30) return { texto: `${n} d`, tono: 'ok' };
    if (n <= 60) return { texto: `${n} d`, tono: 'aviso' };
    return { texto: `${n} d`, tono: 'mal' };
}

/** Días encendida: <=14 ok, <=30 aviso, >30 mal. */
export function latUp(up: unknown): LatLectura {
    const n = numeroLat(up);
    if (n === null) return { texto: '—', tono: 'gris' };
    if (n <= 14) return { texto: `${n} d`, tono: 'ok' };
    if (n <= 30) return { texto: `${n} d`, tono: 'aviso' };
    return { texto: `${n} d`, tono: 'mal' };
}

/** Reinicio pendiente: si hay motivo, "reiniciar (motivo)" y cuenta como problema. */
export function latRb(rb: unknown): LatLectura {
    const t = String(rb || '').trim();
    if (t) return { texto: `reiniciar (${t})`, tono: 'mal' };
    return { texto: 'no', tono: 'ok' };
}

/** Versión del instalador. */
export function latInst(inst: unknown): LatLectura {
    const t = String(inst || '').trim();
    if (t) return { texto: t, tono: 'ok' };
    return { texto: '—', tono: 'gris' };
}

/** ID de AnyDesk (no se informa en servidores). */
export function latAd(ad: unknown): LatLectura {
    const t = String(ad || '').trim();
    if (t) return { texto: t, tono: 'ok' };
    return { texto: '—', tono: 'gris' };
}

/** Energía: encendida verde, apagada gris, otro sin latido. */
export function textoEnergia(energia: unknown): LatLectura {
    if (energia === 'encendida') return { texto: 'encendida', tono: 'ok' };
    if (energia === 'apagada') return { texto: 'apagada', tono: 'gris' };
    return { texto: 'sin latido', tono: 'aviso' };
}

/* ---- Red > Infra (mismas reglas que vInfra del panel) ---- */

export const INFRA_GRUPOS = [
    'Otros y sin clasificar',
    'Servidores',
    'PCs',
    'Notebooks',
    'NVR',
    'Impresoras',
    'Alarmas',
    'Cámaras',
    'Celulares y tablets',
] as const;

const INFRA_ORDEN_TIPO = ['servidor', 'pc', 'notebook', 'nvr'];

export function infraEsInventario(e: { conexion?: string; tipo?: string }): boolean {
    const tipo = String(e.tipo || '');
    return (
        e.conexion !== 'wifi' &&
        tipo !== 'switch' &&
        tipo !== 'router' &&
        tipo !== 'ap' &&
        tipo !== 'telefono' &&
        tipo !== 'celular'
    );
}

export function infraGrupo(cls: string | null | undefined): number {
    const c = String(cls || '').toLowerCase();
    if (c === 'servidor' || c === 'ilo') return 1;
    if (c === 'pc') return 2;
    if (c === 'notebook') return 3;
    if (c === 'nvr') return 4;
    if (c === 'impresora') return 5;
    if (c === 'alarma') return 6;
    if (c === 'camara' || c === 'cámara') return 7;
    if (c.indexOf('celular') === 0) return 8;
    return 0;
}

export function infraResumen(inventario: InventarioItem[]): { n: number; sub: string } {
    let n = 0;
    for (const e of inventario || []) {
        if (infraEsInventario(e) && e.estado === 'en línea') n += 1;
    }
    return { n, sub: 'servidores, PCs, NVR, impresoras y mas' };
}

export function infraNombreEsMac(s: string | null | undefined): boolean {
    return /^[0-9a-f][0-9a-f]-[0-9a-f][0-9a-f]-/i.test(String(s || ''));
}

export function infraOrdenTipo(cls: string | null | undefined): number {
    const i = INFRA_ORDEN_TIPO.indexOf(String(cls || '').toLowerCase());
    return i < 0 ? 9 : i;
}

export function mapaEquiposPorMac(equipos: PanelEquipo[] | undefined): Map<string, PanelEquipo> {
    const m = new Map<string, PanelEquipo>();
    for (const z of equipos || []) {
        const k = normalizarMac(z.mac);
        if (k) m.set(k, z);
    }
    return m;
}

export function buscarEquipoPorMac(
    equipos: PanelEquipo[] | undefined,
    mac: string | null | undefined
): PanelEquipo | undefined {
    const k = normalizarMac(mac);
    if (!k) return undefined;
    return mapaEquiposPorMac(equipos).get(k);
}

export interface InfraFila {
    inv: InventarioItem | null;
    equipo: PanelEquipo | null;
    nom: string;
    on: boolean;
    cls: string;
    extra: boolean;
}

export interface InfraFiltros {
    q: string;
    estado: 'on' | 'off' | 'all' | 'vig';
    wazuh: '' | 'con' | 'sin';
    grupo: string;
}

/** Filas de Infra: inventario cableado que no es de red, más PCs Wazuh sin MAC. */
export function infraFilas(
    inventario: InventarioItem[],
    equipos: PanelEquipo[] | undefined,
    filtros: InfraFiltros,
    sinGrupo = false
): InfraFila[] {
    const mp = equipos ? mapaEquiposPorMac(equipos) : null;
    const q = String(filtros.q || '')
        .toLowerCase()
        .trim();
    const qm = normalizarMac(q);
    const out: InfraFila[] = [];

    const poner = (e: InventarioItem | null, z: PanelEquipo | null, extra: boolean) => {
        const on = extra ? false : e?.estado === 'en línea';
        if (filtros.estado === 'on' && !on) return;
        if (filtros.estado === 'off' && on) return;
        if (filtros.estado === 'vig' && (extra || !e?.vigilado)) return;
        const wz = z?.wazuh || null;
        const cls = (z && z.tipo) || e?.tipo || '';
        if (infraGrupo(cls) === 8) return;
        if (!sinGrupo && filtros.grupo !== '' && String(infraGrupo(cls)) !== filtros.grupo) return;
        if (filtros.wazuh === 'con' && !wz) return;
        if (filtros.wazuh === 'sin' && wz) return;
        const nom = (wz && wz.nombre) || (z && z.nombre) || e?.nombre || '';
        if (q) {
            const hay = [nom, e?.nombre, e?.ip || z?.ip, e?.mac || z?.mac, e?.switch, e?.vlan, cls]
                .map((x) => String(x || '').toLowerCase())
                .join(' ');
            const mac = e?.mac || z?.mac || '';
            if (hay.indexOf(q) < 0 && !(qm.length >= 4 && mac && normalizarMac(mac).indexOf(qm) >= 0)) {
                return;
            }
        }
        out.push({ inv: e, equipo: z, nom, on, cls, extra });
    };

    for (const e of inventario || []) {
        if (!infraEsInventario(e)) continue;
        poner(e, mp ? mp.get(normalizarMac(e.mac)) || null : null, false);
    }
    if (equipos) {
        for (const z of equipos) {
            if (z.wazuh && !z.mac) {
                poner(
                    {
                        id: 0,
                        mac: '',
                        nombre: z.nombre,
                        ip: z.ip,
                        vlan: 0,
                        red: '',
                        tipo: 'equipo',
                        conexion: '',
                        switch: '',
                        puerto: '',
                        estado: '',
                        ultimo_visto: '',
                        primero_visto: '',
                        vigilado: false,
                        nota: '',
                        sitio: z.sitio,
                    },
                    z,
                    true
                );
            }
        }
    }

    out.sort((a, b) => {
        if (a.on !== b.on) return a.on ? -1 : 1;
        const ca = infraOrdenTipo(a.cls);
        const cb = infraOrdenTipo(b.cls);
        if (ca !== cb) return ca - cb;
        const wa = Boolean(a.equipo?.wazuh);
        const wb = Boolean(b.equipo?.wazuh);
        if (wa !== wb) return wa ? -1 : 1;
        const ma = infraNombreEsMac(a.nom);
        const mb = infraNombreEsMac(b.nom);
        if (ma !== mb) return ma ? 1 : -1;
        return String(a.nom).localeCompare(String(b.nom), 'es');
    });
    return out;
}

/* ---- Uso de internet (vInternet del panel) ---- */

export const USO_INTERNET_CONTRATO: Record<string, number> = {
    IPLAN: 500,
    Starlink: 100,
    Personal: 1000,
};

export function usoInternetIsp(salida: string): string {
    const p = String(salida || '').split(' · ');
    return p[1] || String(salida || '');
}

export function usoInternetRouter(salida: string): string {
    return String(salida || '').split(' · ')[0];
}

export function formatMbUso(n: number): string {
    const v = Number(n) || 0;
    const t = v >= 100 ? String(Math.round(v)) : v.toFixed(1);
    return t.replace('.', ',');
}

export function horaMinUso(tMin: number): string {
    return new Date(tMin * 60000).toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'America/Argentina/Buenos_Aires',
    });
}

export function parseUsoSerie(serie: unknown): UsoInternetPunto[] {
    if (!Array.isArray(serie)) return [];
    const out: UsoInternetPunto[] = [];
    for (const x of serie) {
        if (!Array.isArray(x) || x.length < 3) continue;
        const t = Number(x[0]);
        const d = Number(x[1]);
        const u = Number(x[2]);
        if (Number.isNaN(t) || Number.isNaN(d) || Number.isNaN(u)) continue;
        out.push([t, d, u]);
    }
    return out;
}

export function parseUsoDias(dias: unknown): Record<string, UsoInternetDia> {
    if (!dias || typeof dias !== 'object' || Array.isArray(dias)) return {};
    const out: Record<string, UsoInternetDia> = {};
    for (const [k, v] of Object.entries(dias as Record<string, unknown>)) {
        if (!v || typeof v !== 'object') continue;
        const row = v as { gd?: unknown; gu?: unknown };
        out[k] = { gd: Number(row.gd) || 0, gu: Number(row.gu) || 0 };
    }
    return out;
}

export function statsUsoInternet(serie: UsoInternetPunto[]): {
    ad: number;
    au: number;
    pd: number;
    pu: number;
    tp: number;
    gd: number;
    gu: number;
    n: number;
} {
    let sd = 0;
    let su = 0;
    let pd = 0;
    let pu = 0;
    let tp = 0;
    for (const x of serie) {
        sd += x[1];
        su += x[2];
        if (x[1] > pd) {
            pd = x[1];
            tp = x[0];
        }
        if (x[2] > pu) pu = x[2];
    }
    const n = serie.length || 1;
    return {
        ad: sd / n,
        au: su / n,
        pd,
        pu,
        tp,
        gd: (sd * 300) / 8000,
        gu: (su * 300) / 8000,
        n: serie.length,
    };
}

/* ---- Navegación (vNavRV) ---- */

export const NAV_CAT_COLOR: Record<string, string> = {
    'Trabajo y oficina': '#338ced',
    'Redes sociales': '#e76624',
    'Nube y archivos': '#00a888',
    Compras: '#d28e05',
    'Video y streaming': '#e24d8b',
    'Correo y mensajería': '#0aac23',
    'Inteligencia artificial': '#9887ef',
    Juegos: '#eb6263',
};

export const NAV_RESTO = 'Otros tipos';
export const NAV_CATG = Object.keys(NAV_CAT_COLOR).concat([NAV_RESTO]);
export const NAV_EXC = [
    'Nube y archivos',
    'Sistema y actualizaciones',
    'Red local',
    'Publicidad y rastreo',
];
export const NAV_OCIO = [
    'Redes sociales',
    'Video y streaming',
    'Música',
    'Juegos',
    'Apuestas',
    'Compras',
];

export const NAV_CAT_LISTA = [
    'Redes sociales',
    'Video y streaming',
    'Música',
    'Noticias',
    'Compras',
    'Bancos y pagos',
    'Correo y mensajería',
    'Trabajo y oficina',
    'Búsqueda',
    'Inteligencia artificial',
    'Nube y archivos',
    'Desarrollo e IT',
    'Gobierno',
    'Juegos',
    'Apuestas',
    'Adultos',
    'Publicidad y rastreo',
    'Sistema y actualizaciones',
    'Seguridad',
    'Bacar (interno)',
    'Red local',
    'Otros',
];

/** Tipos de sitio que admiten reglas (BLOQL del panel). */
export const NAV_BLOQ_LISTA = [
    'Redes sociales',
    'Video y streaming',
    'Música',
    'Noticias',
    'Compras',
    'Bancos y pagos',
    'Correo y mensajería',
    'Inteligencia artificial',
    'Desarrollo e IT',
    'Gobierno',
    'Juegos',
    'Apuestas',
    'Adultos',
    'Publicidad y rastreo',
    'Otros',
];

/** Tipos de equipo sin secciones de sitios (fEquipo del panel). */
const TIPOS_SIN_SITIOS = new Set([
    'switch',
    'ap',
    'router',
    'telefono',
    'camara',
    'impresora',
    'nvr',
    'ilo',
]);

export function equipoTieneSitios(tipo: string | null | undefined): boolean {
    return !TIPOS_SIN_SITIOS.has(String(tipo || ''));
}

export function navGrupo(c: string): string {
    return NAV_CAT_COLOR[c] ? c : NAV_RESTO;
}

export function navCatColor(c: string): string {
    return NAV_CAT_COLOR[c] || NAV_CAT_COLOR[navGrupo(c)] || '#6b7686';
}

export function nfmtNav(n: number): string {
    return Number(n).toLocaleString('es-AR');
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

export const MAC_PANEL_RE = /^[0-9A-Fa-f]{2}([:-][0-9A-Fa-f]{2}){5}$/;

export function macConSeparadores(mac: string | null | undefined): string {
    const n = normalizarMac(mac);
    if (n.length !== 12) return String(mac || '').trim();
    return (n.match(/.{2}/g) || []).join(':').toUpperCase();
}

export function tieneCaracteresDeControl(text: string, allowNewline: boolean): boolean {
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (allowNewline && code === 10) continue;
        if (code < 32 || code === 127) return true;
    }
    return false;
}

export const INCIDENTE_TIPOS_ABRIR = [
    'ransomware',
    'malware',
    'cuenta_google',
    'vpn',
    'fuga',
    'servidor',
    'internet',
    'otro',
] as const;

export const INCIDENTE_GRAVEDAD_DEFECTO: Record<string, 'ALTA' | 'MEDIA' | 'BAJA'> = {
    ransomware: 'ALTA',
    malware: 'MEDIA',
    cuenta_google: 'MEDIA',
    vpn: 'MEDIA',
    fuga: 'ALTA',
    servidor: 'ALTA',
    internet: 'MEDIA',
    otro: 'BAJA',
};

/** Notas de Autorizar / Rechazar puerto (alertas INV-PUERTO); las notas previas van al final. */
export function notasPuerto(autorizar: boolean, titulo: string, notasPrevias: string): string {
    const p = String(titulo || '').replace('Puerto nuevo en escucha en ', '');
    const tx = autorizar
        ? `Puerto autorizado por IT: ${p}.`
        : `PUERTO RECHAZADO por IT: ${p}. No esta autorizado: hay que cerrarlo o desinstalar el programa en el equipo.`;
    const ant = notasPrevias.trim();
    return ant ? `${tx} ${ant}` : tx;
}
