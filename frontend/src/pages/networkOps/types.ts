/** Tipos de la API Victor Bravo (recursos resumen, wifi, seguridad). */

export type NetworkOpsTab =
    | 'resumen'
    | 'alertas'
    | 'red'
    | 'vpn'
    | 'bloqueos'
    | 'equipos'
    | 'historial';

export type AlertaGravedad = 'CRÍTICA' | 'ALTA' | 'MEDIA' | 'BAJA' | string;
export type AlertaEstado = 'Nueva' | 'En revisión' | 'Resuelta' | 'Falso positivo' | string;

export interface Conocimiento {
    id: number;
    fecha: string;
    regla: string;
    programa: string;
    equipo: string;
    motivo: string;
    creado_por: string;
    vence: string;
    activo: boolean;
    alerta_id: number;
    descripcion: string;
    createdAt: string;
    updatedAt: string;
    veces: number;
}

export interface InventarioItem {
    id: number;
    mac: string;
    nombre: string;
    ip: string;
    vlan: number;
    red: string;
    tipo: string;
    conexion: string;
    switch: string;
    puerto: string;
    estado: string;
    ultimo_visto: string;
    primero_visto: string;
    vigilado: boolean;
    nota: string;
    sitio: string;
}

export interface EstadoRed {
    clave: string;
    nombre: string;
    grupo: string;
    estado: string;
    detalle: string;
    latencia: number;
    ip: string;
    desde: string;
    actualizado: string;
}

export interface Alerta {
    id: number;
    fecha: string;
    pc: string;
    ip: string;
    usuario_equipo: string;
    regla: string;
    nivel: number;
    gravedad: AlertaGravedad;
    titulo: string;
    que_paso: string;
    por_que: string;
    pasos: string;
    wazuh_id: string;
    agente_id: string;
    enlace: string;
    estado: AlertaEstado;
    responsable: string;
    notas: string;
    actualizado: string;
    actualizado_por: string;
    repeticiones: number;
    programa: string;
    createdAt: string;
    updatedAt: string;
    tiene_detalle: boolean;
    ticket_id: number | null;
}

export interface VpnUsuario {
    id: number;
    nombre: string;
    grupo: string;
    email: string;
    ip: string;
    omada_id: string;
    clave_publica: string;
    alta: string;
    vence: string | null;
    estado: string;
    creado_por: string;
    notas: string;
    createdAt: string;
    updatedAt: string;
}

export interface HistorialItem {
    id: number;
    fecha: string;
    usuario: string;
    accion: string;
    objeto: string;
    detalle: string;
    createdAt: string;
    updatedAt: string;
}

export interface Bloqueo {
    id: number;
    fecha: string;
    agente: string;
    agente_id: string;
    ip: string;
    usuario_win: string;
    evento: string;
    regla: string;
    motivo: string;
    estado: string;
    actualizado_por: string;
    notas: string;
    createdAt: string;
    updatedAt: string;
}

export interface ResumenData {
    ok: boolean;
    conocimiento: Conocimiento[];
    inventario: InventarioItem[];
    estados_red: EstadoRed[];
    alertas: Alerta[];
    vpn: VpnUsuario[];
    historial: HistorialItem[];
    usuarios: string[];
    bloqueos: Bloqueo[];
    yo: { usuario: string; admin: boolean };
    chat: { conectado: boolean; aviso: boolean; estado: string };
    usuarios_full: null;
}

export type WifiRegEstado = 'pendiente' | 'visita' | 'vencido' | 'activo';

export interface WifiReg {
    nombre: string;
    fecha: string;
    estado: WifiRegEstado;
    equipo: string;
    detalle: string;
    vigente: boolean;
}

export interface WifiAutorizado {
    mac: string;
    nombre: string;
    conectado: boolean;
    en_otra: string;
    ip: string;
    fabricante: string;
}

export interface WifiSinAutorizar {
    mac: string;
    nombre: string;
    host: string;
    sin_nombre: boolean;
    ip: string;
    privada: boolean;
    ap: string;
}

export interface WifiRed {
    ssid: string;
    uso: string;
    filtro: boolean;
    autorizados: WifiAutorizado[];
    sin_autorizar: WifiSinAutorizar[];
}

export interface WifiOtro {
    mac: string;
    nombre: string;
    ssid: string;
    ip: string;
}

export interface WifiLimite {
    propio: boolean;
    bajada: number;
    subida: number;
}

export interface WifiConsumoTop {
    nombre: string;
    mac: string;
    ip: string;
    privada: boolean;
    mbps: number;
    gb: number;
    bajada_gb: number;
    subida_gb: number;
    horas: number;
    ap: string;
    reg: WifiReg | null;
    host: string;
    sin_acceso: boolean;
}

export interface WifiConsumo {
    ssid: string;
    oculta: boolean;
    clientes: number;
    mbps: number;
    lim_equipo: WifiLimite;
    lim_red: WifiLimite;
    top: WifiConsumoTop[];
    pico24: number;
    prom24: number;
    pico7: number;
    max_clientes7: number;
    muestras: number;
    desde: string;
    serie: (number | null)[];
}

export interface WifiBloqueado {
    mac: string;
    nombre: string;
    visto: string;
}

export interface WifiPendiente {
    id: number;
    mac: string;
    ssid: string;
    nombre: string;
    equipo: string;
    detalle: string;
    fecha: string;
}

export interface WifiData {
    ok: boolean;
    msg: string;
    redes: WifiRed[];
    otros: WifiOtro[];
    consumo: WifiConsumo[];
    bloqueados: WifiBloqueado[];
    pendientes: WifiPendiente[];
    codigo_redes: string[];
    qr_red: Record<string, { abierta: boolean; oculta: boolean }>;
}

export type WazuhEstado = 'active' | 'disconnected' | 'never_connected';

export interface WazuhInfo {
    id: string;
    nombre: string;
    estado: WazuhEstado;
    so: string;
    version: string;
    ultimo: string;
}

export interface SeguridadEquipo {
    mac: string;
    sitio: string;
    ip: string;
    nombre: string;
    nombre_omada: string;
    sugerido: string;
    conectado: boolean;
    trafico_mb: number;
    wazuh: WazuhInfo | null;
}

export interface SeguridadData {
    ok: boolean;
    equipos: SeguridadEquipo[];
    resumen: {
        total: number;
        con_wazuh: number;
        sin_nombre: number;
        para_nombrar: number;
        agentes: number;
    };
}

/** Bloqueo agrupado por agente+IP (activos e historial). */
export interface BloqueoAgrupado extends Bloqueo {
    hasta: string | null;
    por: string;
}

/** Cambio de lugar de un equipo (historial de red_buscar). */
export interface RedHistorialItem {
    fecha: string;
    ip: string;
    switch: string;
    puerto: string;
    red: string;
    vlan: number;
    nombre: string;
    conexion: string;
}

/** Un resultado de red_buscar (q o mac). */
export interface RedBuscarResultado {
    mac: string;
    nombre: string;
    estado: string;
    tipo: string;
    ip: string;
    vlan: number;
    red: string;
    switch: string;
    puerto: string;
    conexion: string;
    ultimo_visto: string;
    primero_visto: string;
    historial: RedHistorialItem[];
}

export interface RedBuscarData {
    q?: string;
    total?: number;
    resultados?: RedBuscarResultado[];
}

export interface SwitchInfo {
    nombre: string;
    modelo: string;
    ip: string;
    mac: string;
    uptime: string;
    cpu: number;
    mem: number;
    firmware: string;
    uplink: string;
}

export interface SwitchPuertoEquipo {
    nombre: string;
    ip: string;
    tipo: string;
    vlan: number;
    mac: string;
    estado: string;
}

export interface SwitchPuerto {
    sin_identificar: boolean;
    puerto: number;
    nombre: string;
    activo: boolean;
    velocidad: string;
    lenta: boolean;
    poe: boolean;
    deshabilitado: boolean;
    perfil: string;
    bloqueado_stp: boolean;
    tx_gb: number;
    rx_gb: number;
    uplink: string;
    equipos: SwitchPuertoEquipo[];
    mas: number;
}

export interface SwitchData {
    sw?: SwitchInfo;
    puertos?: SwitchPuerto[];
}
