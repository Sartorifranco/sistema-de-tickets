/** Tipos de la API Victor Bravo (recursos resumen, wifi, seguridad). */

export type NetworkOpsTab =
    | 'resumen'
    | 'alertas'
    | 'red'
    | 'vpn'
    | 'bloqueos'
    | 'equipos'
    | 'telefonos'
    | 'incidentes'
    | 'historial'
    | 'usuarios'
    | 'config';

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

/** Sesión VPN (campo vpn_sesiones de resumen; vista vVpnSes del panel). */
export interface VpnSesion {
    nombre: string;
    inicio: string;
    fin: string | null;
    duracion_min: number;
    ip_remota: string;
    subida_mb: number | string;
    bajada_mb: number | string;
    estado: string;
}

/** Punto de serie de uso: [minuto epoch, bajada Mbps, subida Mbps]. */
export type UsoInternetPunto = [number, number, number];

/** Consumo de un día de una salida a internet. */
export interface UsoInternetDia {
    gd: number;
    gu: number;
}

/** Medición de una salida a internet (campo uso_internet de resumen). */
export interface UsoInternet {
    salida: string;
    sitio: string;
    ts: string;
    down: number;
    up: number;
    lat: number;
    perdida: number;
    estado: string;
    ip: string;
    serie: UsoInternetPunto[] | unknown;
    dias: Record<string, UsoInternetDia> | unknown;
}

/** Usuario del panel (usuarios_full; solo administradores). */
export interface UsuarioPanel {
    id: number;
    usuario: string;
    nombre: string;
    email: string;
    activo: boolean;
    admin: boolean;
    rol: string;
    ultimo_ingreso: string | null;
    clave?: boolean;
}

export interface ChatPanel {
    conectado: boolean;
    aviso: boolean;
    estado: string;
}

/** Categoría de un equipo (categorias_equipos; solo administradores). */
export interface CategoriaEquipo {
    mac: string;
    ip_fija: string;
    categoria: string;
    tipo: string;
    nombre: string;
    dueno: string;
    nota: string;
    revisar_el: string;
}

export interface BarridoRedFila {
    ip: string;
    mac: string;
    fab?: string;
    nombre?: string;
    cat?: string;
    dueno?: string;
    tipo?: string;
    en_omada?: boolean | string;
    responde?: boolean | string;
    ultima?: string;
}

export interface BarridoRedData {
    error?: string;
    resumen?: {
        total?: number;
        responden?: number;
        sin_identificar?: number;
    };
    filas?: BarridoRedFila[];
}

export interface NombreDistinto {
    ip: string;
    wazuh: string;
    omada: string;
    mac: string;
    sitio: string;
    seguro?: boolean;
}

export interface ResumenData {
    ok: boolean;
    conocimiento: Conocimiento[];
    inventario: InventarioItem[];
    estados_red: EstadoRed[];
    alertas: Alerta[];
    vpn: VpnUsuario[];
    vpn_sesiones?: VpnSesion[];
    uso_internet?: UsoInternet[];
    historial: HistorialItem[];
    usuarios: string[];
    bloqueos: Bloqueo[];
    yo: { usuario: string; admin: boolean };
    chat?: ChatPanel | null;
    usuarios_full: UsuarioPanel[] | null;
    categorias_equipos?: CategoriaEquipo[] | null;
    barrido_red?: BarridoRedData | null;
    nombres_distintos?: NombreDistinto[] | null;
}

/** Tipo de acceso VPN (tipos_listar). */
export interface TipoVpn {
    nombre: string;
    fijo?: boolean;
    pref?: string;
    desde?: number | string;
    hasta?: number | string;
    destino?: string;
}

export interface TiposListarData {
    tipos?: TipoVpn[];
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

/** Fila de telefonos_leer. */
export interface TelefonoFila {
    id: number;
    interno: string;
    nombre: string;
    sector: string;
    ubicacion: string;
    tip: string;
    mac: string;
    notas: string;
    actualizado: string;
    actualizado_por: string;
    ping: string;
    ping_hora: string;
    ping_ms: number | null;
    ping_perdida: string | number;
}

export interface TelefonosLeerData {
    filas?: TelefonoFila[];
}

/** Fila de incidentes_leer. */
export interface IncidenteFila {
    codigo: string;
    tipo: string;
    gravedad: string;
    estado: string;
    equipo: string;
    abierto_por: string;
    fecha_abierto: string;
    fecha_cierre: string;
    cerrado_por: string;
    pasos: string;
    notas: string;
}

export interface IncidentesLeerData {
    filas?: IncidenteFila[];
}

/** Fila de autorizaciones_leer. */
export interface AutorizacionFila {
    codigo: string;
    incidente: string;
    equipo: string;
    agente_id: string;
    accion: string;
    motivo: string;
    solicitada_por: string;
    estado: string;
    fecha: string;
    resuelta_por: string;
    fecha_resuelta: string;
    resultado: string;
}

export interface AutorizacionesLeerData {
    filas?: AutorizacionFila[];
}

/** Fila de prog_bloq_leer. */
export interface ProgBloqFila {
    programa: string;
    nota?: string;
    creado_por?: string;
    fecha?: string;
}

export interface ProgBloqLeerData {
    filas?: ProgBloqFila[];
}

/** Respuesta de mapa_leer (datos: formato por confirmar). */
export interface MapaLeer {
    datos?: string;
    fecha?: string;
}

/** Latido / salud de una PC (campo lat de equipos; solo si hay datos). */
export interface PanelEquipoLat {
    mins?: number | null;
    def?: string;
    fd?: number | null;
    bl?: string;
    pd?: number | null;
    up?: number | null;
    inst?: string;
    ad?: string;
    rb?: string;
}

/** Equipo de la acción equipos (Omada + Wazuh + latido). */
export interface PanelEquipo {
    mac: string;
    sitio: string;
    ip: string;
    nombre: string;
    nombre_omada: string;
    sugerido: string;
    conectado: boolean;
    trafico_mb: number;
    wazuh: WazuhInfo | null;
    lat?: PanelEquipoLat | null;
    energia: string;
    tipo: string;
}

export interface EquiposLeerResumen {
    total: number;
    con_wazuh: number;
    sin_nombre: number;
    para_nombrar: number;
    agentes: number;
}

export interface EquiposLeerData {
    ok?: boolean;
    equipos?: PanelEquipo[];
    resumen?: EquiposLeerResumen;
}

export interface SitiosResumenCategoria {
    categoria: string;
    veces: number;
    pct: number;
    prev: number;
}

export interface SitiosResumenEquipo {
    equipo: string;
    veces: number;
    sitios: number;
    cats: Record<string, number>;
}

export interface SitiosResumenHora {
    t: number;
    total: number;
    cats: Record<string, number>;
}

export interface SitiosResumenSitio {
    sitio: string;
    categoria: string;
    veces: number;
    equipos: number;
}

export interface SitiosResumenData {
    ok?: boolean;
    total?: number;
    total_prev?: number;
    sitios_distintos?: number;
    categorias?: SitiosResumenCategoria[];
    equipos?: SitiosResumenEquipo[];
    horas?: SitiosResumenHora[];
    sitios?: SitiosResumenSitio[];
    sin_clasificar?: SitiosResumenSitio[];
}

/** Campos de la acción sitios, tomados de sitiosEquipo del panel. */
export interface SitiosEquipoSitio {
    sitio: string;
    sub?: string[];
    veces: number;
    categoria: string;
    programa?: string;
    ultimo?: string;
}

export interface SitiosEquipoData {
    sitios?: SitiosEquipoSitio[];
    categorias?: { categoria: string; veces: number; pct: number }[];
    usuarios?: { usuario: string }[];
    total?: number;
    agente?: string;
}

export type ReglaSitioTipo = 'categoria' | 'sitio';
export type ReglaSitioAccion = 'bloquear' | 'permitir';

/** Campos de la acción reglas, tomados de pintarReglas del panel. */
export interface ReglaSitio {
    id: number;
    usuario?: string | null;
    accion: string;
    tipo: string;
    valor: string;
    nota?: string | null;
    creado_por?: string;
    fecha?: string;
}

export interface ReglasSitiosData {
    reglas?: ReglaSitio[];
    usuarios_pc?: string[];
    ultima_consulta?: string | null;
}

/** Acciones de lectura del panel (POST /acciones/lectura). */
export type PanelLecturaAccion =
    | 'equipos'
    | 'telefonos_leer'
    | 'incidentes_leer'
    | 'autorizaciones_leer'
    | 'mapa_leer'
    | 'sitios_resumen'
    | 'prog_bloq_leer'
    | 'tipos_listar'
    | 'nombres_pc_leer'
    | 'mensajes_resumen';
