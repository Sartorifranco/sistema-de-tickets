/**
 * Proxy hacia la API Victor Bravo (n8n).
 * Lectura: GET {N8N_NETWORK_OPS_BASE_URL}?recurso=resumen|red|wifi|seguridad
 * Acciones: POST {base}/accion  (override: N8N_NETWORK_OPS_ACCION_URL)
 * Headers: x-api-token, x-usuario y, si corresponde, x-rol (supervisor | administrador).
 */

const { PERMISSION_KEYS } = require('../constants/permissions');

const ALLOWED_RECURSOS = Object.freeze(['resumen', 'red', 'wifi', 'seguridad']);
const ALLOWED_OPS = Object.freeze(['codigo_nuevo']);
/** Lecturas del panel sin parámetros: el cuerpo es solo `{ accion }`. */
const PANEL_LECTURAS = Object.freeze([
    'equipos',
    'telefonos_leer',
    'incidentes_leer',
    'autorizaciones_leer',
    'mapa_leer',
    'sitios_resumen',
    'prog_bloq_leer',
    'tipos_listar',
    'nombres_pc_leer',
    'mensajes_resumen',
]);
/** Órdenes a PCs (tandas A, B y C): van todas por `POST /acciones/orden-pc`. */
const ORDENES_PC = Object.freeze([
    'aislar',
    'reiniciar_pc',
    'cancelar_reinicio_pc',
    'apagar_pc',
    'cerrar_sesion_pc',
    'cancelar_cierre_pc',
    'windows_update_pc',
    'programas_pc',
    'usuario_local_pc',
    'terminar_proceso_pc',
    'cuarentena_pc',
    'cuarentena_restaurar_pc',
    'info_pc',
    'procesos_pc',
    'archivos_pc',
    'lista_leer',
    'mensaje_pc_enviar',
    'mensajes_pc_leer',
    'mensajes_cerrar',
    'mensajes_visto',
    'instalados_pc',
    'analizar_programas',
    'explicar_programa',
    'desinstalar_pc',
    'reiniciar_proceso_pc',
    'nombre_pc_guardar',
    'nombre_pc_renombrar',
    'prog_bloq_agregar',
    'prog_bloq_quitar',
    'autorizacion_resolver',
]);
/** Órdenes cuya respuesta al navegador es `{ ok, data }` (el resto, `{ ok, msg }`). */
const ORDENES_PC_CON_DATA = Object.freeze([
    'lista_leer',
    'mensajes_pc_leer',
    'instalados_pc',
    'analizar_programas',
    'explicar_programa',
    'nombre_pc_guardar',
]);
const ALLOWED_PANEL_ACCIONES = Object.freeze([
    'alerta',
    'detalle',
    'alerta_reavisar',
    'red_buscar',
    'switch',
    'red_equipo',
    'telefono_guardar',
    'incidente_abrir',
    'incidente_guardar',
    'nombrar',
    'conocimiento_quitar',
    'wifi',
    'bloqueo',
    'desbloquear',
    'vpn_alta',
    'vpn_baja',
    'sitios',
    'reglas',
    'categoria',
    'regla_nueva',
    'regla_quitar',
    'filtro_ya',
    'usuario_guardar',
    'tipo_crear',
    'cat_equipo_guardar',
    'cat_equipo_borrar',
    ...ORDENES_PC,
    ...PANEL_LECTURAS,
]);
const ACCIONES_CON_ID = Object.freeze(['alerta', 'detalle', 'alerta_reavisar', 'red_equipo']);
/** Ops de `wifi` habilitadas en esta ruta. `codigo_nuevo` sigue por `/acciones/wifi-codigo`. */
const WIFI_OPS = Object.freeze([
    'bloquear',
    'desbloquear',
    'limite',
    'autorizar',
    'quitar',
    'desconectar',
    'filtro',
    'aprobar',
    'rechazar',
]);
const MSG_OPERACION_INVALIDA = 'Operación inválida';
const ALERTA_ESTADOS = Object.freeze(['Nueva', 'En revisión', 'Resuelta', 'Falso positivo']);

const USUARIO_MAX = 60;
const USUARIO_SAFE_RE = /[^A-Za-z0-9.@_-]/g;
const SSID_MAX = 64;
const NOTAS_MAX = 500;
const NOTAS_CIERRE_MIN = 8;
const NOTAS_SILENCIAR_MIN = 5;
const SILENCIAR_CAMPO_MAX = 200;
const SILENCIAR_ALCANCES = Object.freeze(['equipo', 'todos']);
const ESTADOS_CIERRE = Object.freeze(['Resuelta', 'Falso positivo']);
const NOTAS_GENERICAS_RE =
    /^(ok|okey|revisado|listo|visto|nada|resuelto|chequeado|normal|falso positivo)[.!]*$/i;
const MSG_NOTAS_CIERRE =
    'Antes de cerrarla, escribí en Notas qué era en concreto (por ejemplo: backup nocturno de Cobian). La IA aprende de eso.';
const MSG_SILENCIAR_NOTAS =
    'Para no volver a avisar, escribí en Notas qué es (por ejemplo: es el backup nocturno de Cobian).';
const MSG_SILENCIAR_DATOS = 'Faltan datos de la alerta para aprender el caso.';
const MSG_SILENCIAR_ESTADO = '"No volver a avisar" solo se puede con Falso positivo.';
const MSG_Q_CORTA = 'Escribí al menos 2 caracteres';
const MSG_NADA_PARA_CAMBIAR = 'Nada para cambiar';
const Q_MIN = 2;
const Q_MAX = 100;
const SITIO_MAX = 60;
const SITIO_DEFAULT = 'Bacar';
const NOTA_EQUIPO_MAX = 300;
const MAC_RE = /^[0-9A-Fa-f]{2}([:-][0-9A-Fa-f]{2}){5}$/;
const TELEFONO_INTERNO_RE = /^\d{1,8}$/;
const MSG_INTERNO_INVALIDO = 'Interno invalido';
const TELEFONO_NOMBRE_MAX = 80;
const TELEFONO_CAMPO_MAX = 80;
const TELEFONO_NOTAS_MAX = 300;
const INCIDENTE_TIPOS = Object.freeze([
    'ransomware',
    'malware',
    'cuenta_google',
    'vpn',
    'fuga',
    'servidor',
    'internet',
    'otro',
]);
const MSG_TIPO_INCIDENTE = 'Tipo de incidente invalido';
const INCIDENTE_GRAVEDADES = Object.freeze(['ALTA', 'MEDIA', 'BAJA']);
const MSG_GRAVEDAD_INCIDENTE = 'Gravedad de incidente invalida';
const INCIDENTE_EQUIPO_MAX = 120;
const INCIDENTE_NOTA_MAX = 1000;
const INCIDENTE_CODIGO_RE = /^[A-Za-z0-9_-]{1,40}$/;
const MSG_CODIGO_INCIDENTE = 'Codigo de incidente invalido';
const INCIDENTE_ESTADOS = Object.freeze(['Abierto', 'Contenido', 'Cerrado']);
const INCIDENTE_JSON_MAX = 20000;
const INCIDENTE_EVENTO_MAX = 60;
const INCIDENTE_DETALLE_MAX = 300;
const NOMBRAR_MIN = 1;
const NOMBRAR_MAX = 200;
const NOMBRAR_NOMBRE_MAX = 60;
const CONOCIMIENTO_TEXTO_MAX = 300;
const WIFI_NOMBRE_MAX = 80;
const WIFI_LIMITE_MAX = 10000;
const WIFI_TIPOS_LIMITE = Object.freeze(['cliente', 'red']);
const AGENTE_MAX = 80;
const AGENTE_ID_RE = /^[A-Za-z0-9_-]{1,20}$/;
const BLOQUEO_NOTAS_MAX = 300;
const VPN_GRUPOS = Object.freeze(['IT', 'Proveedor Salario', 'Proveedor Vientri', 'Personal Bacar']);
/** Lista cerrada: la configuración VPN solo se envía a estas casillas. */
const VPN_DESTINATARIOS = Object.freeze([
    'admin@bacarsa.com.ar',
    'sistemas.ti@bacarsa.com.ar',
    'hardware.ti@bacarsa.com.ar',
]);
const MSG_VPN_DESTINATARIO = 'Destinatario no permitido';
const VPN_NOMBRE_MIN = 2;
const VPN_NOMBRE_MAX = 80;
const VPN_EMAIL_MAX = 120;
const VPN_EMAIL_RE =
    /^[^\s@,;:<>()[\]"\\]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;
const VPN_FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const VPN_NOTAS_MAX = 300;
const VPN_MOTIVO_MAX = 200;
const VPN_MOTIVO_DEFAULT = 'baja desde el panel';
const TIPOS_VPN_CACHE_MS = 60_000;
const MSG_SOLO_ADMIN_NETWORK_OPS =
    'Solo los administradores de Operaciones de Red pueden hacer esto.';
const USUARIO_PANEL_NOMBRE_RE = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ .'’-]+$/;
const USUARIO_PANEL_CORTO_RE = /^[a-z0-9._-]{2,30}$/;
const USUARIO_PANEL_EMAIL_MAX = 120;
const USUARIO_PANEL_NOMBRE_MAX = 80;
const TIPO_VPN_NOMBRE_RE = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9 ]{3,40}$/;
const TIPO_VPN_RUTAS_MAX = 10;
const TIPO_VPN_DESTINO_MAX = 200;
const CAT_EQUIPO_CATEGORIAS = Object.freeze(['propio_con_wazuh', 'propio_sin_wazuh', 'tercero']);
/** Tipos de categoría de equipo: copia exacta de TIPOS_C del panel. */
const TIPOS_C = Object.freeze([
    'PC',
    'Notebook',
    'Servidor',
    'Router',
    'Switch',
    'Punto de acceso',
    'Impresora',
    'Camara',
    'NVR',
    'Telefono IP',
    'Celular/Tablet',
    'Alarma',
    'Otro',
]);
const CAT_EQUIPO_NOMBRE_MAX = 60;
const CAT_EQUIPO_DUENO_MAX = 60;
const CAT_EQUIPO_NOTA_MAX = 200;
const MSG_FALTA_DUENO = 'Falta el dueño (es de terceros).';
const MSG_NO_QUITARTE_ACCESO = 'No podés quitarte el acceso a vos mismo.';
const MSG_NO_QUITARTE_ADMIN = 'No podés quitarte el permiso de administrador a vos mismo.';
const ACCIONES_CONFIG_ADMIN = Object.freeze([
    'usuario_guardar',
    'tipo_crear',
    'cat_equipo_guardar',
    'cat_equipo_borrar',
]);
/** Categorías de sitios: copia exacta de CATL del panel. */
const NAV_CATEGORIAS = Object.freeze([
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
]);
/** Categorías que admiten reglas de bloqueo: copia exacta de BLOQL del panel. */
const NAV_CATEGORIAS_BLOQUEO = Object.freeze([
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
]);
const MSG_DOMINIO_INVALIDO = 'Dominio inválido';
const MSG_EQUIPO_INVALIDO = 'Equipo inválido';
const NAV_NOMBRE_MAX = 80;
const NAV_DOMINIO_MAX = 253;
const NAV_DOMINIO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const NAV_EQUIPO_RE = /^[A-Za-z0-9._-]{1,60}$/;
const NAV_USUARIO_RE = /^[A-Za-z0-9._ -]{1,40}$/;
const NAV_REGLA_TIPOS = Object.freeze(['categoria', 'sitio']);
const NAV_REGLA_ACCIONES = Object.freeze(['bloquear', 'permitir']);
const NAV_NOTA_MAX = 200;
const NAV_AGENTE_MAX = 60;
const NETWORK_OPS_ROLES = Object.freeze(['supervisor', 'administrador']);
const ACTION_RATE_LIMIT = 3;
const ACTION_RATE_WINDOW_MS = 60_000;
const WIFI_RATE_LIMIT_MSG = 'Ya se generaron 3 códigos en este minuto. Esperá un momento.';

/** Límites por acción de panel, por usuario y minuto. */
const PANEL_ACCION_RATE_LIMITS = Object.freeze({
    alerta: 20,
    detalle: 30,
    alerta_reavisar: 3,
    red_buscar: 30,
    switch: 10,
    red_equipo: 10,
    telefono_guardar: 15,
    incidente_abrir: 15,
    incidente_guardar: 15,
    nombrar: 15,
    conocimiento_quitar: 15,
    wifi: 15,
    bloqueo: 15,
    desbloquear: 15,
    vpn_alta: 5,
    vpn_baja: 5,
    usuario_guardar: 5,
    tipo_crear: 5,
    cat_equipo_guardar: 5,
    cat_equipo_borrar: 5,
    sitios: 15,
    reglas: 15,
    categoria: 15,
    regla_nueva: 15,
    regla_quitar: 15,
    filtro_ya: 5,
    aislar: 5,
    reiniciar_pc: 5,
    cancelar_reinicio_pc: 5,
    apagar_pc: 5,
    cerrar_sesion_pc: 5,
    cancelar_cierre_pc: 5,
    windows_update_pc: 5,
    programas_pc: 5,
    usuario_local_pc: 5,
    terminar_proceso_pc: 5,
    cuarentena_pc: 5,
    cuarentena_restaurar_pc: 5,
    info_pc: 10,
    procesos_pc: 10,
    archivos_pc: 10,
    lista_leer: 40,
    mensaje_pc_enviar: 15,
    mensajes_pc_leer: 20,
    mensajes_visto: 20,
    mensajes_cerrar: 5,
    instalados_pc: 10,
    analizar_programas: 20,
    explicar_programa: 15,
    desinstalar_pc: 5,
    reiniciar_proceso_pc: 5,
    nombre_pc_guardar: 15,
    nombre_pc_renombrar: 5,
    prog_bloq_agregar: 5,
    prog_bloq_quitar: 5,
    autorizacion_resolver: 15,
    equipos: 6,
    telefonos_leer: 20,
    incidentes_leer: 20,
    autorizaciones_leer: 20,
    mapa_leer: 20,
    sitios_resumen: 20,
    prog_bloq_leer: 20,
    tipos_listar: 20,
    nombres_pc_leer: 20,
    mensajes_resumen: 20,
});

/** @type {Map<string, number[]>} */
const actionTimestampsByUsuario = new Map();

/** @type {Map<string, number[]>} clave = `${usuario}\0${accion}` */
const panelAccionTimestampsByKey = new Map();

/** @type {Map<string, { t: number, grupos: string[] }>} clave = `${usuario}\0${rol}` */
const tiposVpnCacheByKey = new Map();

function getBaseUrl() {
    return (
        process.env.N8N_NETWORK_OPS_BASE_URL ||
        'http://192.168.0.8:5678/webhook/api/v1'
    ).trim();
}

/** URL del endpoint de acciones. Override con N8N_NETWORK_OPS_ACCION_URL. */
function getAccionUrl() {
    const override = (process.env.N8N_NETWORK_OPS_ACCION_URL || '').trim();
    if (override) return override.replace(/\/$/, '');
    return `${getBaseUrl().replace(/\/$/, '')}/accion`;
}

/** VICTOR_BRAVO_API_TOKEN (nombre nuevo) o N8N_NETWORK_OPS_API_TOKEN (anterior). */
function getApiToken() {
    return (process.env.VICTOR_BRAVO_API_TOKEN || process.env.N8N_NETWORK_OPS_API_TOKEN || '').trim();
}

function getTimeoutMs() {
    return Number(process.env.N8N_NETWORK_OPS_TIMEOUT_MS) || 30_000; // resumen y equipos pueden tardar varios segundos
}

function isAllowedRecurso(recurso) {
    return ALLOWED_RECURSOS.includes(String(recurso || '').toLowerCase());
}

function isAllowedOp(op) {
    return ALLOWED_OPS.includes(String(op || ''));
}

function isAllowedPanelAccion(accion) {
    return ALLOWED_PANEL_ACCIONES.includes(String(accion || ''));
}

function isPanelLectura(accion) {
    return PANEL_LECTURAS.includes(String(accion || ''));
}

function panelAccionRateLimitMessage(accion) {
    const limit = PANEL_ACCION_RATE_LIMITS[accion];
    const n = limit != null ? limit : '?';
    return `Llegaste al límite de ${n} por minuto para esta acción. Esperá un momento.`;
}

/**
 * Rol del usuario en el panel, calculado SOLO desde los permisos de la sesión
 * (misma regla que userHasPermission, sin tocar la BD). El navegador no lo elige.
 * @param {{ is_super_admin?: boolean, role?: string, permissions?: string[] } | null | undefined} user
 * @returns {'administrador' | 'supervisor' | null}
 */
function resolveNetworkOpsRol(user) {
    if (!user) return null;
    if (user.is_super_admin) return 'administrador';
    if (user.role !== 'admin' && user.role !== 'agent') return null;
    const list = Array.isArray(user.permissions) ? user.permissions : [];
    if (list.includes(PERMISSION_KEYS.MONITORING_NETWORK_OPS_ADMIN)) return 'administrador';
    if (list.includes(PERMISSION_KEYS.MONITORING_NETWORK_OPS_SUPERVISOR)) return 'supervisor';
    return null;
}

/**
 * Agrega x-rol solo si es uno de los valores exactos permitidos.
 * @param {Record<string, string>} headers
 * @param {unknown} rol
 */
function withRolHeader(headers, rol) {
    if (typeof rol === 'string' && NETWORK_OPS_ROLES.includes(rol)) {
        return { ...headers, 'x-rol': rol };
    }
    return headers;
}

/**
 * Sanea label de usuario para header x-usuario: solo [A-Za-z0-9.@_-], máx 60.
 * @param {string} label
 * @returns {string}
 */
function sanitizeUsuario(label) {
    return String(label || '')
        .replace(USUARIO_SAFE_RE, '')
        .slice(0, USUARIO_MAX);
}

/**
 * Valida SSID: string 1–64 sin caracteres de control.
 * @param {unknown} ssid
 * @returns {{ ok: true, ssid: string } | { ok: false, message: string }}
 */
function validateSsid(ssid) {
    if (typeof ssid !== 'string') {
        return { ok: false, message: 'ssid debe ser un texto.' };
    }
    if (ssid.length < 1 || ssid.length > SSID_MAX) {
        return { ok: false, message: `ssid debe tener entre 1 y ${SSID_MAX} caracteres.` };
    }
    for (let i = 0; i < ssid.length; i += 1) {
        const code = ssid.charCodeAt(i);
        if (code < 32 || code === 127) {
            return { ok: false, message: 'ssid no puede contener caracteres de control.' };
        }
    }
    return { ok: true, ssid };
}

/**
 * Límite propio: máx 3 acciones por minuto por usuario (código Wi-Fi).
 * @param {string} usuario
 */
function checkAndRecordActionRate(usuario) {
    const key = String(usuario || '');
    const now = Date.now();
    let times = actionTimestampsByUsuario.get(key) || [];
    times = times.filter((t) => now - t < ACTION_RATE_WINDOW_MS);
    if (times.length >= ACTION_RATE_LIMIT) {
        const err = new Error(WIFI_RATE_LIMIT_MSG);
        err.code = 'RATE_LIMIT';
        err.statusCode = 429;
        throw err;
    }
    times.push(now);
    actionTimestampsByUsuario.set(key, times);
}

/**
 * Límite propio por usuario y por acción de panel.
 * @param {string} usuario
 * @param {string} accion
 */
function checkAndRecordPanelAccionRate(usuario, accion) {
    const limit = PANEL_ACCION_RATE_LIMITS[accion];
    if (limit == null) return;
    const key = `${String(usuario || '')}\0${accion}`;
    const now = Date.now();
    let times = panelAccionTimestampsByKey.get(key) || [];
    times = times.filter((t) => now - t < ACTION_RATE_WINDOW_MS);
    if (times.length >= limit) {
        const err = new Error(panelAccionRateLimitMessage(accion));
        err.code = 'RATE_LIMIT';
        err.statusCode = 429;
        throw err;
    }
    times.push(now);
    panelAccionTimestampsByKey.set(key, times);
}

function resetActionRateLimitForTests() {
    actionTimestampsByUsuario.clear();
    panelAccionTimestampsByKey.clear();
    tiposVpnCacheByKey.clear();
}

/**
 * Valida id de alerta: entero positivo (acepta string numérica).
 * @param {unknown} id
 * @returns {{ ok: true, id: number } | { ok: false, message: string }}
 */
function validateAlertaId(id) {
    if (typeof id === 'number') {
        if (!Number.isInteger(id) || id < 1) {
            return { ok: false, message: 'id debe ser un entero positivo.' };
        }
        return { ok: true, id };
    }
    if (typeof id === 'string' && /^\d+$/.test(id.trim())) {
        const n = Number(id.trim());
        if (!Number.isInteger(n) || n < 1) {
            return { ok: false, message: 'id debe ser un entero positivo.' };
        }
        return { ok: true, id: n };
    }
    return { ok: false, message: 'id debe ser un entero positivo.' };
}

function hasControlChars(text, allowNewline) {
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (allowNewline && code === 10) continue;
        if (code < 32 || code === 127) return true;
    }
    return false;
}

/**
 * Valida MAC: XX:XX:XX:XX:XX:XX o XX-XX-XX-XX-XX-XX.
 * @param {unknown} mac
 * @returns {{ ok: true, mac: string } | { ok: false, message: string }}
 */
function validateMac(mac) {
    if (typeof mac !== 'string') {
        return { ok: false, message: 'mac debe ser un texto.' };
    }
    const t = mac.trim();
    if (!MAC_RE.test(t)) {
        return { ok: false, message: 'mac inválida.' };
    }
    return { ok: true, mac: t };
}

/**
 * Buscar en la red: exactamente uno de q o mac.
 * @param {{ q?: unknown, mac?: unknown }} payload
 * @returns {{ ok: true, q?: string, mac?: string } | { ok: false, message: string }}
 */
function validateRedBuscar(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const hasQ = src.q !== undefined && src.q !== null;
    const hasMac = src.mac !== undefined && src.mac !== null;
    if (hasQ === hasMac) {
        return {
            ok: false,
            message: hasQ ? 'Indicá q o mac, no los dos.' : 'Indicá q o mac.',
        };
    }
    if (hasQ) {
        if (typeof src.q !== 'string') {
            return { ok: false, message: 'q debe ser un texto.' };
        }
        const q = src.q.trim();
        if (q.length < Q_MIN) {
            return { ok: false, message: MSG_Q_CORTA };
        }
        if (q.length > Q_MAX) {
            return { ok: false, message: `La búsqueda no puede superar ${Q_MAX} caracteres.` };
        }
        if (hasControlChars(q, false)) {
            return { ok: false, message: 'q no puede contener caracteres de control.' };
        }
        return { ok: true, q };
    }
    const macCheck = validateMac(src.mac);
    if (!macCheck.ok) return macCheck;
    return { ok: true, mac: macCheck.mac };
}

/**
 * Consultar puertos de un switch. sitio opcional, por defecto Bacar.
 * @param {{ mac?: unknown, sitio?: unknown }} payload
 * @returns {{ ok: true, mac: string, sitio: string } | { ok: false, message: string }}
 */
function validateSwitch(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const macCheck = validateMac(src.mac);
    if (!macCheck.ok) return macCheck;
    if (src.sitio === undefined || src.sitio === null) {
        return { ok: true, mac: macCheck.mac, sitio: SITIO_DEFAULT };
    }
    if (typeof src.sitio !== 'string') {
        return { ok: false, message: 'sitio debe ser un texto.' };
    }
    const sitio = src.sitio.trim();
    if (sitio.length < 1 || sitio.length > SITIO_MAX) {
        return { ok: false, message: `sitio debe tener entre 1 y ${SITIO_MAX} caracteres.` };
    }
    if (hasControlChars(sitio, false)) {
        return { ok: false, message: 'sitio no puede contener caracteres de control.' };
    }
    return { ok: true, mac: macCheck.mac, sitio };
}

/**
 * Texto recortado. Vacío permitido salvo `required`.
 * Controles: ninguno, salvo salto de línea si `allowNewline`.
 * @param {unknown} value
 * @param {{ campo: string, max: number, required?: boolean, allowNewline?: boolean }} opts
 * @returns {{ ok: true, value: string } | { ok: false, message: string }}
 */
function validateTextoCampo(value, opts) {
    const campo = opts.campo;
    const max = opts.max;
    const required = Boolean(opts.required);
    const allowNewline = Boolean(opts.allowNewline);
    if (value === undefined || value === null) {
        if (required) return { ok: false, message: `${campo} es obligatorio.` };
        return { ok: true, value: '' };
    }
    if (typeof value !== 'string') {
        return { ok: false, message: `${campo} debe ser un texto.` };
    }
    const t = value.trim();
    if (required && t.length < 1) {
        return { ok: false, message: `${campo} es obligatorio.` };
    }
    if (t.length > max) {
        return { ok: false, message: `${campo} no puede superar ${max} caracteres.` };
    }
    if (hasControlChars(t, allowNewline)) {
        return { ok: false, message: `${campo} no puede contener caracteres de control.` };
    }
    return { ok: true, value: t };
}

/**
 * MAC vacía o válida.
 * @param {unknown} mac
 * @returns {{ ok: true, mac: string } | { ok: false, message: string }}
 */
function validateMacOpcional(mac) {
    if (mac === undefined || mac === null) return { ok: true, mac: '' };
    if (typeof mac !== 'string') {
        return { ok: false, message: 'mac debe ser un texto.' };
    }
    if (mac.trim() === '') return { ok: true, mac: '' };
    return validateMac(mac);
}

/**
 * Alta o edición de un teléfono IP.
 * @param {object} payload
 * @returns {{ ok: true, interno: string, nombre: string, sector: string, ubicacion: string, notas: string, mac: string, tip: string } | { ok: false, message: string }}
 */
function validateTelefonoGuardar(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    let internoRaw = src.interno;
    if (typeof internoRaw === 'number' && Number.isInteger(internoRaw)) {
        internoRaw = String(internoRaw);
    }
    if (typeof internoRaw !== 'string' || !TELEFONO_INTERNO_RE.test(internoRaw.trim())) {
        return { ok: false, message: MSG_INTERNO_INVALIDO };
    }
    const interno = internoRaw.trim();

    const nombreCheck = validateTextoCampo(src.nombre, {
        campo: 'nombre',
        max: TELEFONO_NOMBRE_MAX,
        required: true,
    });
    if (!nombreCheck.ok) return nombreCheck;

    const sectorCheck = validateTextoCampo(src.sector, { campo: 'sector', max: TELEFONO_CAMPO_MAX });
    if (!sectorCheck.ok) return sectorCheck;
    const ubicacionCheck = validateTextoCampo(src.ubicacion, {
        campo: 'ubicacion',
        max: TELEFONO_CAMPO_MAX,
    });
    if (!ubicacionCheck.ok) return ubicacionCheck;
    const tipCheck = validateTextoCampo(src.tip, { campo: 'tip', max: TELEFONO_CAMPO_MAX });
    if (!tipCheck.ok) return tipCheck;
    const notasCheck = validateTextoCampo(src.notas, {
        campo: 'notas',
        max: TELEFONO_NOTAS_MAX,
        allowNewline: true,
    });
    if (!notasCheck.ok) return notasCheck;
    const macCheck = validateMacOpcional(src.mac);
    if (!macCheck.ok) return macCheck;

    return {
        ok: true,
        interno,
        nombre: nombreCheck.value,
        sector: sectorCheck.value,
        ubicacion: ubicacionCheck.value,
        notas: notasCheck.value,
        mac: macCheck.mac,
        tip: tipCheck.value,
    };
}

/**
 * Abrir un incidente.
 * @param {object} payload
 * @returns {{ ok: true, tipo: string, gravedad: string, equipo: string, nota: string } | { ok: false, message: string }}
 */
function validateIncidenteAbrir(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    if (typeof src.tipo !== 'string' || !INCIDENTE_TIPOS.includes(src.tipo)) {
        return { ok: false, message: MSG_TIPO_INCIDENTE };
    }
    if (typeof src.gravedad !== 'string' || !INCIDENTE_GRAVEDADES.includes(src.gravedad)) {
        return { ok: false, message: MSG_GRAVEDAD_INCIDENTE };
    }
    const equipoCheck = validateTextoCampo(src.equipo, {
        campo: 'equipo',
        max: INCIDENTE_EQUIPO_MAX,
    });
    if (!equipoCheck.ok) return equipoCheck;
    const notaCheck = validateTextoCampo(src.nota, {
        campo: 'nota',
        max: INCIDENTE_NOTA_MAX,
        allowNewline: true,
    });
    if (!notaCheck.ok) return notaCheck;
    return {
        ok: true,
        tipo: src.tipo,
        gravedad: src.gravedad,
        equipo: equipoCheck.value,
        nota: notaCheck.value,
    };
}

/**
 * JSON de objeto o de array, como texto.
 * @param {unknown} value
 * @param {string} campo
 * @param {'objeto'|'array'} tipo
 * @returns {{ ok: true, value: string } | { ok: false, message: string }}
 */
function validateJsonTexto(value, campo, tipo) {
    if (typeof value !== 'string') {
        return { ok: false, message: `${campo} debe ser un texto JSON.` };
    }
    if (value.length > INCIDENTE_JSON_MAX) {
        return { ok: false, message: `${campo} no puede superar ${INCIDENTE_JSON_MAX} caracteres.` };
    }
    if (hasControlChars(value, true)) {
        return { ok: false, message: `${campo} no puede contener caracteres de control.` };
    }
    let parsed;
    try {
        parsed = JSON.parse(value);
    } catch {
        return { ok: false, message: `${campo} no es JSON válido.` };
    }
    if (tipo === 'objeto') {
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { ok: false, message: `${campo} debe ser un objeto JSON.` };
        }
    } else if (!Array.isArray(parsed)) {
        return { ok: false, message: `${campo} debe ser un array JSON.` };
    }
    return { ok: true, value };
}

/**
 * Guardar pasos, notas o estado de un incidente.
 * @param {object} payload
 * @returns {{ ok: true, codigo: string, estado: string, pasos: string, notas: string, evento: string, detalle: string } | { ok: false, message: string }}
 */
function validateIncidenteGuardar(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    if (typeof src.codigo !== 'string' || !INCIDENTE_CODIGO_RE.test(src.codigo.trim())) {
        return { ok: false, message: MSG_CODIGO_INCIDENTE };
    }
    const codigo = src.codigo.trim();
    if (typeof src.estado !== 'string' || !INCIDENTE_ESTADOS.includes(src.estado)) {
        return { ok: false, message: 'Estado de incidente invalido' };
    }
    const pasosCheck = validateJsonTexto(src.pasos, 'pasos', 'objeto');
    if (!pasosCheck.ok) return pasosCheck;
    const notasCheck = validateJsonTexto(src.notas, 'notas', 'array');
    if (!notasCheck.ok) return notasCheck;
    const eventoCheck = validateTextoCampo(src.evento, {
        campo: 'evento',
        max: INCIDENTE_EVENTO_MAX,
    });
    if (!eventoCheck.ok) return eventoCheck;
    const detalleCheck = validateTextoCampo(src.detalle, {
        campo: 'detalle',
        max: INCIDENTE_DETALLE_MAX,
        allowNewline: true,
    });
    if (!detalleCheck.ok) return detalleCheck;
    return {
        ok: true,
        codigo,
        estado: src.estado,
        pasos: pasosCheck.value,
        notas: notasCheck.value,
        evento: eventoCheck.value,
        detalle: detalleCheck.value,
    };
}

/**
 * Cargar nombres sugeridos en Omada.
 * @param {object} payload
 * @returns {{ ok: true, nombres: { mac: string, nombre: string, sitio: string }[] } | { ok: false, message: string }}
 */
function validateNombrar(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    if (!Array.isArray(src.nombres)) {
        return { ok: false, message: 'nombres debe ser una lista.' };
    }
    if (src.nombres.length < NOMBRAR_MIN || src.nombres.length > NOMBRAR_MAX) {
        return {
            ok: false,
            message: `nombres debe tener entre ${NOMBRAR_MIN} y ${NOMBRAR_MAX} equipos.`,
        };
    }
    /** @type {{ mac: string, nombre: string, sitio: string }[]} */
    const nombres = [];
    for (let i = 0; i < src.nombres.length; i += 1) {
        const item = src.nombres[i];
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            return { ok: false, message: 'Cada nombre debe tener mac y nombre.' };
        }
        const macCheck = validateMac(item.mac);
        if (!macCheck.ok) return macCheck;
        const nombreCheck = validateTextoCampo(item.nombre, {
            campo: 'nombre',
            max: NOMBRAR_NOMBRE_MAX,
            required: true,
        });
        if (!nombreCheck.ok) return nombreCheck;
        let sitio = SITIO_DEFAULT;
        if (item.sitio !== undefined && item.sitio !== null && String(item.sitio).trim() !== '') {
            const sitioCheck = validateTextoCampo(item.sitio, {
                campo: 'sitio',
                max: SITIO_MAX,
                required: true,
            });
            if (!sitioCheck.ok) return sitioCheck;
            sitio = sitioCheck.value;
        }
        nombres.push({ mac: macCheck.mac, nombre: nombreCheck.value, sitio });
    }
    return { ok: true, nombres };
}

/**
 * Quitar un caso aprendido para volver a avisar.
 * @param {object} payload
 * @returns {{ ok: true, id: number, texto: string } | { ok: false, message: string }}
 */
function validateConocimientoQuitar(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const idCheck = validateAlertaId(src.id);
    if (!idCheck.ok) return idCheck;
    const textoCheck = validateTextoCampo(src.texto, {
        campo: 'texto',
        max: CONOCIMIENTO_TEXTO_MAX,
        allowNewline: true,
    });
    if (!textoCheck.ok) return textoCheck;
    return { ok: true, id: idCheck.id, texto: textoCheck.value };
}

/**
 * Entero en rango. Acepta número o texto numérico.
 * @param {unknown} value
 * @param {string} campo
 * @param {number} min
 * @param {number} max
 * @returns {{ ok: true, value: number } | { ok: false, message: string }}
 */
function validateEnteroRango(value, campo, min, max) {
    let n = value;
    if (typeof n === 'string' && /^-?\d+$/.test(n.trim())) {
        n = Number(n.trim());
    }
    if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
        return { ok: false, message: `${campo} debe ser un entero entre ${min} y ${max}.` };
    }
    return { ok: true, value: n };
}

/**
 * IPv4: cuatro octetos 0–255.
 * @param {unknown} ip
 * @returns {{ ok: true, ip: string } | { ok: false, message: string }}
 */
function validateIpv4(ip) {
    if (typeof ip !== 'string') {
        return { ok: false, message: 'IP inválida.' };
    }
    const t = ip.trim();
    const partes = t.split('.');
    if (partes.length !== 4) {
        return { ok: false, message: 'IP inválida.' };
    }
    for (let i = 0; i < partes.length; i += 1) {
        const p = partes[i];
        if (!/^\d{1,3}$/.test(p)) {
            return { ok: false, message: 'IP inválida.' };
        }
        const n = Number(p);
        if (n > 255) {
            return { ok: false, message: 'IP inválida.' };
        }
    }
    return { ok: true, ip: t };
}

/**
 * Nombre libre de Wi-Fi: opcional, hasta 80, sin controles.
 * @param {unknown} nombre
 * @returns {{ ok: true, nombre: string } | { ok: false, message: string }}
 */
function validateWifiNombre(nombre) {
    const check = validateTextoCampo(nombre, { campo: 'nombre', max: WIFI_NOMBRE_MAX });
    if (!check.ok) return check;
    return { ok: true, nombre: check.value };
}

/**
 * Acción wifi. Valida solo los campos que usa el panel en cada op.
 * @param {object} payload
 * @returns {{ ok: true, op: string, campos: Record<string, unknown> } | { ok: false, message: string }}
 */
function validateWifiAccion(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const op = src.op;
    if (typeof op !== 'string' || !WIFI_OPS.includes(op)) {
        return { ok: false, message: MSG_OPERACION_INVALIDA };
    }

    /** @type {Record<string, unknown>} */
    const campos = {};

    if (op === 'bloquear' || op === 'autorizar' || op === 'quitar' || op === 'desconectar') {
        const ssidCheck = validateSsid(src.ssid);
        if (!ssidCheck.ok) return ssidCheck;
        const macCheck = validateMac(src.mac);
        if (!macCheck.ok) return macCheck;
        const nomCheck = validateWifiNombre(src.nombre);
        if (!nomCheck.ok) return nomCheck;
        campos.ssid = ssidCheck.ssid;
        campos.mac = macCheck.mac;
        campos.nombre = nomCheck.nombre;
        return { ok: true, op, campos };
    }

    if (op === 'desbloquear') {
        const macCheck = validateMac(src.mac);
        if (!macCheck.ok) return macCheck;
        const nomCheck = validateWifiNombre(src.nombre);
        if (!nomCheck.ok) return nomCheck;
        campos.mac = macCheck.mac;
        campos.nombre = nomCheck.nombre;
        return { ok: true, op, campos };
    }

    if (op === 'limite') {
        const ssidCheck = validateSsid(src.ssid);
        if (!ssidCheck.ok) return ssidCheck;
        if (typeof src.tipo !== 'string' || !WIFI_TIPOS_LIMITE.includes(src.tipo)) {
            return { ok: false, message: 'tipo debe ser cliente o red.' };
        }
        const bajadaCheck = validateEnteroRango(src.bajada, 'bajada', 0, WIFI_LIMITE_MAX);
        if (!bajadaCheck.ok) return bajadaCheck;
        const subidaCheck = validateEnteroRango(src.subida, 'subida', 0, WIFI_LIMITE_MAX);
        if (!subidaCheck.ok) return subidaCheck;
        campos.ssid = ssidCheck.ssid;
        campos.tipo = src.tipo;
        campos.bajada = bajadaCheck.value;
        campos.subida = subidaCheck.value;
        return { ok: true, op, campos };
    }

    if (op === 'filtro') {
        const ssidCheck = validateSsid(src.ssid);
        if (!ssidCheck.ok) return ssidCheck;
        if (typeof src.on !== 'boolean') {
            return { ok: false, message: 'on debe ser verdadero o falso.' };
        }
        campos.ssid = ssidCheck.ssid;
        campos.on = src.on;
        return { ok: true, op, campos };
    }

    // aprobar / rechazar
    const idCheck = validateAlertaId(src.id);
    if (!idCheck.ok) return idCheck;
    const ssidCheck = validateSsid(src.ssid);
    if (!ssidCheck.ok) return ssidCheck;
    const macCheck = validateMac(src.mac);
    if (!macCheck.ok) return macCheck;
    const nomCheck = validateWifiNombre(src.nombre);
    if (!nomCheck.ok) return nomCheck;
    campos.id = idCheck.id;
    campos.ssid = ssidCheck.ssid;
    campos.mac = macCheck.mac;
    campos.nombre = nomCheck.nombre;
    return { ok: true, op, campos };
}

/**
 * Desbloquear una IP en el firewall de un equipo.
 * @param {object} payload
 * @returns {{ ok: true, id: number, ip: string, agente: string, agente_id: string } | { ok: false, message: string }}
 */
function validateDesbloquear(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const idCheck = validateAlertaId(src.id);
    if (!idCheck.ok) return idCheck;
    const ipCheck = validateIpv4(src.ip);
    if (!ipCheck.ok) return ipCheck;
    const agenteCheck = validateTextoCampo(src.agente, { campo: 'agente', max: AGENTE_MAX });
    if (!agenteCheck.ok) return agenteCheck;
    if (typeof src.agente_id !== 'string' || !AGENTE_ID_RE.test(src.agente_id.trim())) {
        return { ok: false, message: 'agente_id inválido.' };
    }
    return {
        ok: true,
        id: idCheck.id,
        ip: ipCheck.ip,
        agente: agenteCheck.value,
        agente_id: src.agente_id.trim(),
    };
}

/**
 * Marcar un bloqueo como desbloqueado a mano.
 * @param {object} payload
 * @returns {{ ok: true, id: number, ip: string, agente: string, notas: string } | { ok: false, message: string }}
 */
function validateBloqueo(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const idCheck = validateAlertaId(src.id);
    if (!idCheck.ok) return idCheck;
    const ipCheck = validateIpv4(src.ip);
    if (!ipCheck.ok) return ipCheck;
    const agenteCheck = validateTextoCampo(src.agente, { campo: 'agente', max: AGENTE_MAX });
    if (!agenteCheck.ok) return agenteCheck;
    const notasCheck = validateTextoCampo(src.notas, {
        campo: 'notas',
        max: BLOQUEO_NOTAS_MAX,
        allowNewline: true,
    });
    if (!notasCheck.ok) return notasCheck;
    return {
        ok: true,
        id: idCheck.id,
        ip: ipCheck.ip,
        agente: agenteCheck.value,
        notas: notasCheck.value,
    };
}

/**
 * Fecha de hoy en Argentina, YYYY-MM-DD (igual que en VpnTab.tsx).
 * @param {Date} [ahora]
 * @returns {string}
 */
function hoyArgentina(ahora = new Date()) {
    const partes = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Argentina/Buenos_Aires',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(ahora);
    const parte = (tipo) => partes.find((p) => p.type === tipo).value;
    return `${parte('year')}-${parte('month')}-${parte('day')}`;
}

/**
 * Vencimiento de un acceso VPN: vacío o YYYY-MM-DD real, de hoy en adelante.
 * @param {unknown} vence
 * @returns {{ ok: true, vence: string } | { ok: false, message: string }}
 */
function validateVpnVence(vence) {
    if (vence === undefined || vence === null) return { ok: true, vence: '' };
    if (typeof vence !== 'string') {
        return { ok: false, message: 'Fecha de vencimiento inválida.' };
    }
    const t = vence.trim();
    if (t === '') return { ok: true, vence: '' };
    if (!VPN_FECHA_RE.test(t)) {
        return { ok: false, message: 'Fecha de vencimiento inválida.' };
    }
    const d = new Date(`${t}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) {
        return { ok: false, message: 'Fecha de vencimiento inválida.' };
    }
    if (t < hoyArgentina()) {
        return { ok: false, message: 'La fecha de vencimiento no puede ser anterior a hoy.' };
    }
    return { ok: true, vence: t };
}

/**
 * Crear un acceso VPN.
 * @param {object} payload
 * @returns {{ ok: true, campos: { nombre: string, grupo: string, email: string, vence: string, enviar_a: string, notas: string } } | { ok: false, message: string }}
 */
function validateVpnAlta(payload, gruposPermitidos) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const grupos =
        Array.isArray(gruposPermitidos) && gruposPermitidos.length ? gruposPermitidos : VPN_GRUPOS;

    const nombre = typeof src.nombre === 'string' ? src.nombre.trim() : '';
    if (typeof src.nombre === 'string' && hasControlChars(src.nombre, false)) {
        return { ok: false, message: 'El nombre no puede contener caracteres de control.' };
    }
    if (nombre.length < VPN_NOMBRE_MIN || nombre.length > VPN_NOMBRE_MAX) {
        return {
            ok: false,
            message: `El nombre debe tener entre ${VPN_NOMBRE_MIN} y ${VPN_NOMBRE_MAX} caracteres.`,
        };
    }

    if (typeof src.grupo !== 'string' || !grupos.includes(src.grupo)) {
        return { ok: false, message: 'Grupo inválido.' };
    }

    const email = typeof src.email === 'string' ? src.email.trim() : '';
    if (email.length > VPN_EMAIL_MAX) {
        return { ok: false, message: `El email no puede superar ${VPN_EMAIL_MAX} caracteres.` };
    }
    if (!VPN_EMAIL_RE.test(email) || hasControlChars(email, false)) {
        return { ok: false, message: 'Email inválido.' };
    }

    const venceCheck = validateVpnVence(src.vence);
    if (!venceCheck.ok) return venceCheck;

    if (typeof src.enviar_a !== 'string' || !VPN_DESTINATARIOS.includes(src.enviar_a)) {
        return { ok: false, message: MSG_VPN_DESTINATARIO };
    }

    const notasCheck = validateTextoCampo(src.notas, {
        campo: 'notas',
        max: VPN_NOTAS_MAX,
        allowNewline: true,
    });
    if (!notasCheck.ok) return notasCheck;

    return {
        ok: true,
        campos: {
            nombre,
            grupo: src.grupo,
            email,
            vence: venceCheck.vence,
            enviar_a: src.enviar_a,
            notas: notasCheck.value,
        },
    };
}

/**
 * Dar de baja un acceso VPN.
 * @param {object} payload
 * @returns {{ ok: true, id: number, motivo: string } | { ok: false, message: string }}
 */
function validateVpnBaja(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const idCheck = validateAlertaId(src.id);
    if (!idCheck.ok) return idCheck;
    const motivoCheck = validateTextoCampo(src.motivo, {
        campo: 'motivo',
        max: VPN_MOTIVO_MAX,
        allowNewline: true,
    });
    if (!motivoCheck.ok) return motivoCheck;
    return { ok: true, id: idCheck.id, motivo: motivoCheck.value || VPN_MOTIVO_DEFAULT };
}

/**
 * Quita de resumen/red los campos de administrador si el rol no es administrador.
 * Defensa en profundidad: aunque el panel los mande, no llegan al navegador.
 * @param {unknown} data
 * @param {'supervisor'|'administrador'|null} rol
 * @returns {unknown}
 */
function recortarCamposAdminNetworkOps(data, rol) {
    if (rol === 'administrador') return data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
    const out = { ...data };
    if ('usuarios_full' in out) out.usuarios_full = null;
    delete out.chat;
    delete out.categorias_equipos;
    return out;
}

/**
 * MAC de categoría: válida y normalizada a AA:BB:CC:DD:EE:FF.
 * @param {unknown} mac
 * @returns {{ ok: true, mac: string } | { ok: false, message: string }}
 */
function validateMacCatEquipo(mac) {
    if (typeof mac !== 'string') {
        return { ok: false, message: 'mac debe ser un texto.' };
    }
    const hex = mac.trim().toUpperCase().replace(/[^0-9A-F]/g, '');
    if (hex.length !== 12) {
        return { ok: false, message: 'mac inválida.' };
    }
    const t = mac.trim();
    if (t && !/^([0-9A-Fa-f]{2}[:-]?){5}[0-9A-Fa-f]{2}$/.test(t) && !/^[0-9A-Fa-f]{12}$/.test(t)) {
        return { ok: false, message: 'mac inválida.' };
    }
    return { ok: true, mac: hex.match(/.{2}/g).join(':') };
}

/**
 * CIDR IPv4 a.b.c.d/n con n 8–32.
 * @param {string} cidr
 * @returns {boolean}
 */
function esCidrIpv4(cidr) {
    const m = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(String(cidr || '').trim());
    if (!m) return false;
    const ipCheck = validateIpv4(m[1]);
    if (!ipCheck.ok) return false;
    const n = Number(m[2]);
    return Number.isInteger(n) && n >= 8 && n <= 32 && String(n) === m[2];
}

/**
 * Fecha YYYY-MM-DD real, o vacío.
 * @param {unknown} value
 * @returns {{ ok: true, value: string } | { ok: false, message: string }}
 */
function validateFechaIsoOpcional(value) {
    if (value === undefined || value === null) return { ok: true, value: '' };
    if (typeof value !== 'string') {
        return { ok: false, message: 'revisar_el debe ser una fecha YYYY-MM-DD.' };
    }
    const t = value.trim();
    if (t === '') return { ok: true, value: '' };
    if (!VPN_FECHA_RE.test(t)) {
        return { ok: false, message: 'revisar_el debe ser una fecha YYYY-MM-DD.' };
    }
    const d = new Date(`${t}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t) {
        return { ok: false, message: 'revisar_el debe ser una fecha YYYY-MM-DD.' };
    }
    return { ok: true, value: t };
}

/**
 * Alta o edición de un usuario del panel.
 * @param {object} payload
 * @param {string} [usuarioHeader] — x-usuario que mandamos; si no se puede comparar, se omite el autocontrol
 * @returns {{ ok: true, campos: object } | { ok: false, message: string }}
 */
function validateUsuarioGuardar(payload, usuarioHeader) {
    const src = payload && typeof payload === 'object' ? payload : {};

    let id = null;
    if (src.id !== undefined && src.id !== null && src.id !== '') {
        const idCheck = validateAlertaId(src.id);
        if (!idCheck.ok) return { ok: false, message: 'id debe ser un entero positivo o null.' };
        id = idCheck.id;
    }

    if (typeof src.nombre !== 'string') {
        return { ok: false, message: 'El nombre debe tener entre 1 y 80 caracteres.' };
    }
    const nombre = src.nombre.trim();
    if (
        nombre.length < 1 ||
        nombre.length > USUARIO_PANEL_NOMBRE_MAX ||
        !USUARIO_PANEL_NOMBRE_RE.test(nombre)
    ) {
        return { ok: false, message: 'El nombre debe tener entre 1 y 80 caracteres.' };
    }

    if (typeof src.email !== 'string') {
        return { ok: false, message: 'El email tiene que ser una cuenta @bacarsa.com.ar.' };
    }
    const email = src.email.trim();
    if (
        email.length < 1 ||
        email.length > USUARIO_PANEL_EMAIL_MAX ||
        hasControlChars(email, false) ||
        !/^[^@\s]+@bacarsa\.com\.ar$/i.test(email)
    ) {
        return { ok: false, message: 'El email tiene que ser una cuenta @bacarsa.com.ar.' };
    }

    if (typeof src.usuario !== 'string') {
        return { ok: false, message: 'Usuario inválido.' };
    }
    const usuario = src.usuario.trim().toLowerCase();
    if (!USUARIO_PANEL_CORTO_RE.test(usuario)) {
        return { ok: false, message: 'Usuario inválido.' };
    }

    if (typeof src.admin !== 'boolean') {
        return { ok: false, message: 'admin debe ser verdadero o falso.' };
    }
    if (src.rol !== 'supervisor' && src.rol !== '') {
        return { ok: false, message: 'rol debe ser supervisor o vacío.' };
    }
    if (typeof src.activo !== 'boolean') {
        return { ok: false, message: 'activo debe ser verdadero o falso.' };
    }

    const yo = String(usuarioHeader || '')
        .trim()
        .toLowerCase();
    if (yo && usuario === yo) {
        if (src.activo === false) {
            return { ok: false, message: MSG_NO_QUITARTE_ACCESO };
        }
        if (src.admin === false) {
            return { ok: false, message: MSG_NO_QUITARTE_ADMIN };
        }
    }

    return {
        ok: true,
        campos: {
            id,
            nombre,
            email,
            usuario,
            admin: src.admin,
            rol: src.rol,
            activo: src.activo,
        },
    };
}

/**
 * Crear un tipo de acceso VPN.
 * @param {object} payload
 * @returns {{ ok: true, campos: { nombre: string, rutas: string, destino: string } } | { ok: false, message: string }}
 */
function validateTipoCrear(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};

    if (typeof src.nombre !== 'string') {
        return { ok: false, message: 'El nombre del tipo debe tener entre 3 y 40 caracteres.' };
    }
    const nombre = src.nombre.trim();
    if (!TIPO_VPN_NOMBRE_RE.test(nombre) || hasControlChars(nombre, false)) {
        return { ok: false, message: 'El nombre del tipo debe tener entre 3 y 40 caracteres.' };
    }

    if (typeof src.rutas !== 'string') {
        return { ok: false, message: 'Rutas inválidas.' };
    }
    if (hasControlChars(src.rutas, false)) {
        return { ok: false, message: 'Rutas inválidas.' };
    }
    const partes = src.rutas
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
    if (partes.length < 1 || partes.length > TIPO_VPN_RUTAS_MAX) {
        return { ok: false, message: 'Indicá entre 1 y 10 rutas IPv4 (CIDR).' };
    }
    for (const p of partes) {
        if (!esCidrIpv4(p)) {
            return { ok: false, message: 'Rutas inválidas.' };
        }
    }

    const destinoCheck = validateTextoCampo(src.destino, {
        campo: 'destino',
        max: TIPO_VPN_DESTINO_MAX,
        required: true,
    });
    if (!destinoCheck.ok) return destinoCheck;
    if (destinoCheck.value.length < 1) {
        return { ok: false, message: 'destino es obligatorio.' };
    }

    return {
        ok: true,
        campos: { nombre, rutas: partes.join(', '), destino: destinoCheck.value },
    };
}

/**
 * Guardar la categoría de un equipo.
 * @param {object} payload
 * @returns {{ ok: true, campos: object } | { ok: false, message: string }}
 */
function validateCatEquipoGuardar(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};

    const macCheck = validateMacCatEquipo(src.mac);
    if (!macCheck.ok) return macCheck;

    if (typeof src.categoria !== 'string' || !CAT_EQUIPO_CATEGORIAS.includes(src.categoria)) {
        return { ok: false, message: 'Categoría inválida.' };
    }

    const tipo = src.tipo === undefined || src.tipo === null ? '' : src.tipo;
    if (typeof tipo !== 'string' || (tipo !== '' && !TIPOS_C.includes(tipo))) {
        return { ok: false, message: 'Tipo inválido.' };
    }

    const nombreCheck = validateTextoCampo(src.nombre, {
        campo: 'nombre',
        max: CAT_EQUIPO_NOMBRE_MAX,
    });
    if (!nombreCheck.ok) return nombreCheck;

    const duenoCheck = validateTextoCampo(src.dueno, {
        campo: 'dueno',
        max: CAT_EQUIPO_DUENO_MAX,
    });
    if (!duenoCheck.ok) return duenoCheck;
    if (src.categoria === 'tercero' && !duenoCheck.value) {
        return { ok: false, message: MSG_FALTA_DUENO };
    }

    let ipFija = '';
    if (src.ip_fija !== undefined && src.ip_fija !== null && String(src.ip_fija).trim() !== '') {
        const ipCheck = validateIpv4(src.ip_fija);
        if (!ipCheck.ok) return { ok: false, message: 'IP fija inválida.' };
        ipFija = ipCheck.ip;
    }

    const notaCheck = validateTextoCampo(src.nota, {
        campo: 'nota',
        max: CAT_EQUIPO_NOTA_MAX,
    });
    if (!notaCheck.ok) return notaCheck;

    const fechaCheck = validateFechaIsoOpcional(src.revisar_el);
    if (!fechaCheck.ok) return fechaCheck;

    return {
        ok: true,
        campos: {
            mac: macCheck.mac,
            ip_fija: ipFija,
            categoria: src.categoria,
            tipo,
            nombre: nombreCheck.value,
            dueno: duenoCheck.value,
            nota: notaCheck.value,
            revisar_el: fechaCheck.value,
        },
    };
}

/**
 * Quitar la categoría de un equipo.
 * @param {object} payload
 * @returns {{ ok: true, campos: { mac: string } } | { ok: false, message: string }}
 */
function validateCatEquipoBorrar(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const macCheck = validateMacCatEquipo(src.mac);
    if (!macCheck.ok) return macCheck;
    return { ok: true, campos: { mac: macCheck.mac } };
}

/**
 * Dominio sin esquema, puerto ni ruta. Admite nombres de una sola parte (red local).
 * @param {unknown} dominio
 * @returns {{ ok: true, dominio: string } | { ok: false, message: string }}
 */
function validateDominio(dominio) {
    const t = typeof dominio === 'string' ? dominio.trim() : '';
    if (!t || t.length > NAV_DOMINIO_MAX || !NAV_DOMINIO_RE.test(t)) {
        return { ok: false, message: MSG_DOMINIO_INVALIDO };
    }
    return { ok: true, dominio: t };
}

/**
 * Nombre de equipo para reglas de sitios; se manda en mayúsculas.
 * @param {unknown} equipo
 * @returns {{ ok: true, equipo: string } | { ok: false, message: string }}
 */
function validateEquipoReglas(equipo) {
    const t = typeof equipo === 'string' ? equipo.trim() : '';
    if (!NAV_EQUIPO_RE.test(t)) return { ok: false, message: MSG_EQUIPO_INVALIDO };
    return { ok: true, equipo: t.toUpperCase() };
}

/**
 * Sitios a los que se conectó un equipo (lectura).
 * @param {object} payload
 * @returns {{ ok: true, campos: { ip: string, nombre: string } } | { ok: false, message: string }}
 */
function validateSitios(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const ipCheck = validateIpv4(src.ip);
    if (!ipCheck.ok) return ipCheck;
    const nombreCheck = validateTextoCampo(src.nombre, {
        campo: 'nombre',
        max: NAV_NOMBRE_MAX,
        required: true,
    });
    if (!nombreCheck.ok) return nombreCheck;
    return { ok: true, campos: { ip: ipCheck.ip, nombre: nombreCheck.value } };
}

/**
 * Reglas de sitios de un equipo (lectura).
 * @param {object} payload
 * @returns {{ ok: true, campos: { equipo: string } } | { ok: false, message: string }}
 */
function validateReglas(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const equipoCheck = validateEquipoReglas(src.equipo);
    if (!equipoCheck.ok) return equipoCheck;
    return { ok: true, campos: { equipo: equipoCheck.equipo } };
}

/**
 * Cambiar la categoría de un dominio.
 * @param {object} payload
 * @returns {{ ok: true, campos: { dominio: string, categoria: string } } | { ok: false, message: string }}
 */
function validateCategoria(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const domCheck = validateDominio(src.dominio);
    if (!domCheck.ok) return domCheck;
    if (typeof src.categoria !== 'string' || !NAV_CATEGORIAS.includes(src.categoria)) {
        return { ok: false, message: 'Categoría inválida' };
    }
    return { ok: true, campos: { dominio: domCheck.dominio, categoria: src.categoria } };
}

/**
 * Agregar una regla de bloqueo o permiso. usuario vacío = toda la PC.
 * `nota` solo se manda si viene (el panel no la envía).
 * @param {object} payload
 * @returns {{ ok: true, campos: { equipo: string, usuario: string, tipo: string, valor: string, regla: string, nota?: string } } | { ok: false, message: string }}
 */
function validateReglaNueva(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const equipoCheck = validateEquipoReglas(src.equipo);
    if (!equipoCheck.ok) return equipoCheck;

    let usuario = '';
    if (src.usuario !== undefined && src.usuario !== null) {
        if (typeof src.usuario !== 'string') return { ok: false, message: 'Usuario inválido' };
        usuario = src.usuario.trim();
        if (usuario !== '' && !NAV_USUARIO_RE.test(usuario)) {
            return { ok: false, message: 'Usuario inválido' };
        }
    }

    if (typeof src.tipo !== 'string' || !NAV_REGLA_TIPOS.includes(src.tipo)) {
        return { ok: false, message: 'tipo debe ser categoria o sitio.' };
    }
    if (typeof src.regla !== 'string' || !NAV_REGLA_ACCIONES.includes(src.regla)) {
        return { ok: false, message: 'regla debe ser bloquear o permitir.' };
    }

    let valor;
    if (src.tipo === 'categoria') {
        if (typeof src.valor !== 'string' || !NAV_CATEGORIAS_BLOQUEO.includes(src.valor)) {
            return { ok: false, message: 'Ese tipo de sitio no admite reglas.' };
        }
        valor = src.valor;
    } else {
        const domCheck = validateDominio(src.valor);
        if (!domCheck.ok) return domCheck;
        valor = domCheck.dominio;
    }

    const notaCheck = validateTextoCampo(src.nota, {
        campo: 'nota',
        max: NAV_NOTA_MAX,
        allowNewline: true,
    });
    if (!notaCheck.ok) return notaCheck;

    /** @type {{ equipo: string, usuario: string, tipo: string, valor: string, regla: string, nota?: string }} */
    const campos = {
        equipo: equipoCheck.equipo,
        usuario,
        tipo: src.tipo,
        valor,
        regla: src.regla,
    };
    if (notaCheck.value) campos.nota = notaCheck.value;
    return { ok: true, campos };
}

/**
 * Quitar una regla. objeto: EQUIPO o EQUIPO\usuario.
 * @param {object} payload
 * @returns {{ ok: true, equipo: string, campos: { id: number, objeto: string, valor: string } } | { ok: false, message: string }}
 */
function validateReglaQuitar(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const idCheck = validateAlertaId(src.id);
    if (!idCheck.ok) return idCheck;

    if (typeof src.objeto !== 'string') return { ok: false, message: MSG_EQUIPO_INVALIDO };
    const corte = src.objeto.indexOf('\\');
    const equipoCheck = validateEquipoReglas(corte < 0 ? src.objeto : src.objeto.slice(0, corte));
    if (!equipoCheck.ok) return equipoCheck;
    let objeto = equipoCheck.equipo;
    if (corte >= 0) {
        const usuario = src.objeto.slice(corte + 1).trim();
        if (!NAV_USUARIO_RE.test(usuario)) return { ok: false, message: 'Usuario inválido' };
        objeto = `${equipoCheck.equipo}\\${usuario}`;
    }

    const valorCheck = validateTextoCampo(src.valor, { campo: 'valor', max: NAV_DOMINIO_MAX });
    if (!valorCheck.ok) return valorCheck;
    return {
        ok: true,
        equipo: equipoCheck.equipo,
        campos: { id: idCheck.id, objeto, valor: valorCheck.value },
    };
}

/**
 * Pedir a una PC que aplique ya sus reglas de sitios.
 * @param {object} payload
 * @returns {{ ok: true, campos: { agente_id: string, agente: string } } | { ok: false, message: string }}
 */
function validateFiltroYa(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    if (typeof src.agente_id !== 'string' || !AGENTE_ID_RE.test(src.agente_id.trim())) {
        return { ok: false, message: 'agente_id inválido.' };
    }
    const agenteCheck = validateTextoCampo(src.agente, {
        campo: 'agente',
        max: NAV_AGENTE_MAX,
        required: true,
    });
    if (!agenteCheck.ok) return agenteCheck;
    return {
        ok: true,
        campos: { agente_id: src.agente_id.trim(), agente: agenteCheck.value },
    };
}

const NAV_VALIDADORES = new Map([
    ['sitios', validateSitios],
    ['reglas', validateReglas],
    ['categoria', validateCategoria],
    ['regla_nueva', validateReglaNueva],
    ['regla_quitar', validateReglaQuitar],
    ['filtro_ya', validateFiltroYa],
]);

const PC_AGENTE_ID_RE = /^[0-9]{1,6}$/;
const PC_NOMBRE_RE = /^[A-Za-z0-9._ -]{1,60}$/;
const PC_RID_RE = /^[0-9]{10,16}$/;
const PC_MINUTOS_MAX = 60;
const PC_MOTIVO_MAX = 200;
const PC_TEXTO_MAX = 500;
const PC_BASE64_MAX = 700;
const PC_BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const PC_NOMBRE_ACTUAL_RE = /^[A-Za-z0-9._ -]{0,60}$/;
const PC_SECTOR_APELLIDO_RE = /^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9 -]{0,30}$/;
const PC_VISTO_RE = /^[0-9TZ:.+ -]{1,40}$/;
const PC_TIPOS_NOMBRE = Object.freeze(['PC', 'NTB', 'SRV', '']);
const PC_TIPOS_RENOMBRAR = Object.freeze(['PC', 'NTB']);
const PC_ESTADOS_NOMBRE = Object.freeze(['listo', 'ordenado']);
const PROG_N_MAX = 200;
const PROG_F_MAX = 200;
const PROG_V_MAX = 200;
const PROG_R_MAX = 400;
const PROG_K_MAX = 200;
const ANALIZAR_LISTA_MAX = 150;
const EXPLICAR_TIPOS = Object.freeze(['abierto', 'instalado']);
const PROG_BLOQ_RE = /^[A-Za-z0-9._ -]{1,80}$/;
const MSG_PROG_EXE = 'Escribí el nombre del programa con .exe (ej: brave.exe).';
const PROG_BLOQ_NOTA_MAX = 200;
const AUT_CODIGO_RE = /^[A-Za-z0-9_-]{1,40}$/;
const AUT_ESTADOS_RESOLVER = Object.freeze(['Ejecutada', 'Fallida', 'Rechazada']);
const AUT_ESTADOS_NUEVO = Object.freeze(['Ejecutada', 'Fallida']);
const AUT_ACCIONES = Object.freeze(['aislar', 'desaislar', 'apagar', 'cerrar_sesion']);
const AUT_RESULTADO_MAX = 300;
const AUT_MOTIVO_MAX = 200;

/**
 * Campos que usa el panel en cada orden a una PC, además de agente_id y pc.
 * `valorOpcional`: modo en el que `valor` puede faltar.
 */
const ORDEN_PC_CAMPOS = new Map([
    ['aislar', { modos: ['aislar', 'desaislar'] }],
    ['reiniciar_pc', { minutos: true }],
    ['apagar_pc', { minutos: true }],
    ['cerrar_sesion_pc', { minutos: true }],
    ['cancelar_reinicio_pc', {}],
    ['cancelar_cierre_pc', {}],
    ['windows_update_pc', { modos: ['buscar', 'instalar'] }],
    [
        'programas_pc',
        {
            modos: ['listar', 'actualizar'],
            valor: /^[A-Za-z0-9._+-]{1,100}$/,
            valorOpcional: 'listar',
            valorMsg: 'Identificador de programa inválido.',
        },
    ],
    [
        'usuario_local_pc',
        {
            modos: ['deshabilitar', 'habilitar'],
            valor: /^[A-Za-z0-9._-]{1,40}$/,
            valorMsg: 'Nombre de cuenta inválido.',
        },
    ],
    [
        'terminar_proceso_pc',
        {
            modos: ['terminar'],
            valor: /^[A-Za-z0-9._ -]{1,80}$/,
            valorMsg: 'Nombre de proceso inválido.',
        },
    ],
    [
        'cuarentena_pc',
        { modos: ['mover'], base64: true, valorMsg: 'Ruta de archivo inválida o demasiado larga.' },
    ],
    [
        'cuarentena_restaurar_pc',
        {
            modos: ['restaurar'],
            valor: /^[A-Za-z0-9._-]{1,120}$/,
            valorMsg: 'Nombre de archivo en cuarentena inválido.',
        },
    ],
    ['info_pc', { rid: true }],
    ['procesos_pc', { rid: true }],
    ['archivos_pc', { rid: true }],
    ['lista_leer', { rid: true }],
    ['mensaje_pc_enviar', { texto: true }],
    ['mensajes_pc_leer', { soloAgente: true }],
    ['mensajes_cerrar', {}],
    ['mensajes_visto', { visto: true }],
    ['instalados_pc', { soloAgente: true }],
    ['analizar_programas', { lista: true }],
    ['explicar_programa', { explicar: true }],
    [
        'desinstalar_pc',
        { base64: true, valorMsg: 'Nombre de programa inválido o demasiado largo.' },
    ],
    [
        'reiniciar_proceso_pc',
        {
            modos: ['terminar'],
            valor: /^[A-Za-z0-9._ -]{1,80}$/,
            valorMsg: 'Nombre de proceso inválido.',
        },
    ],
    ['nombre_pc_guardar', { nombre: true, estado: true }],
    ['nombre_pc_renombrar', { nombre: true, renombrar: true }],
    ['prog_bloq_agregar', { progBloq: true }],
    ['prog_bloq_quitar', { progBloq: true }],
    ['autorizacion_resolver', { autorizacion: true }],
]);

/** Base64 estándar con relleno, en su forma canónica (la que arma btoa). */
function isBase64Valido(v) {
    if (typeof v !== 'string' || !v || v.length > PC_BASE64_MAX || !PC_BASE64_RE.test(v)) {
        return false;
    }
    return Buffer.from(v, 'base64').toString('base64') === v;
}

/**
 * agente_id de una orden a una PC (1–6 dígitos, distinto de 000).
 * @param {unknown} agenteId
 * @returns {{ ok: true, agente_id: string } | { ok: false, message: string }}
 */
function validateAgenteIdPc(agenteId) {
    if (
        typeof agenteId !== 'string' ||
        !PC_AGENTE_ID_RE.test(agenteId) ||
        Number(agenteId) === 0
    ) {
        return { ok: false, message: 'agente_id inválido.' };
    }
    return { ok: true, agente_id: agenteId };
}

/**
 * Nombre de PC para una orden (1–60, como en la tanda A).
 * @param {unknown} nombre
 * @returns {{ ok: true, pc: string } | { ok: false, message: string }}
 */
function validatePcNombre(nombre) {
    if (typeof nombre !== 'string' || !PC_NOMBRE_RE.test(nombre) || !nombre.trim()) {
        return { ok: false, message: MSG_EQUIPO_INVALIDO };
    }
    return { ok: true, pc: nombre };
}

/**
 * Texto de un programa (nombre, fabricante, ruta o clave). Vacío permitido si no es required.
 * @param {unknown} value
 * @param {string} campo
 * @param {number} max
 * @param {boolean} required
 * @returns {{ ok: true, value: string } | { ok: false, message: string }}
 */
function validateCampoPrograma(value, campo, max, required) {
    if (value === undefined || value === null) {
        if (required) return { ok: false, message: `${campo} es obligatorio.` };
        return { ok: true, value: '' };
    }
    if (typeof value !== 'string') {
        return { ok: false, message: `${campo} debe ser un texto.` };
    }
    if (required && value.length < 1) {
        return { ok: false, message: `${campo} es obligatorio.` };
    }
    if (value.length > max) {
        return { ok: false, message: `${campo} no puede superar ${max} caracteres.` };
    }
    if (hasControlChars(value, false)) {
        return { ok: false, message: `${campo} no puede contener caracteres de control.` };
    }
    return { ok: true, value };
}

/**
 * Un ítem de analizar_programas: solo n, f, r y k.
 * @param {unknown} item
 * @returns {{ ok: true, item: { n: string, f: string, r: string, k: string } } | { ok: false, message: string }}
 */
function validateItemAnalizar(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return { ok: false, message: 'Cada programa debe ser un objeto.' };
    }
    const nCheck = validateCampoPrograma(item.n, 'n', PROG_N_MAX, true);
    if (!nCheck.ok) return nCheck;
    const fCheck = validateCampoPrograma(item.f, 'f', PROG_F_MAX, false);
    if (!fCheck.ok) return fCheck;
    const rCheck = validateCampoPrograma(item.r, 'r', PROG_R_MAX, false);
    if (!rCheck.ok) return rCheck;
    const kCheck = validateCampoPrograma(item.k, 'k', PROG_K_MAX, false);
    if (!kCheck.ok) return kCheck;
    return {
        ok: true,
        item: { n: nCheck.value, f: fCheck.value, r: rCheck.value, k: kCheck.value },
    };
}

/**
 * sector / apellido de un nombre de equipo.
 * @param {unknown} value
 * @param {string} campo
 * @param {boolean} required
 * @returns {{ ok: true, value: string } | { ok: false, message: string }}
 */
function validateSectorApellido(value, campo, required) {
    const raw = value === undefined || value === null ? '' : value;
    if (typeof raw !== 'string') {
        return { ok: false, message: `${campo} debe ser un texto.` };
    }
    if (raw.length > 30 || (raw !== '' && !PC_SECTOR_APELLIDO_RE.test(raw))) {
        return { ok: false, message: `${campo} inválido.` };
    }
    if (required && !raw.trim()) {
        return { ok: false, message: `${campo} es obligatorio.` };
    }
    return { ok: true, value: raw };
}

/**
 * Nombre de un programa a bloquear o desbloquear: 1–80 y termina en .exe.
 * @param {unknown} programa
 * @returns {{ ok: true, programa: string } | { ok: false, message: string }}
 */
function validateProgramaBloq(programa) {
    if (typeof programa !== 'string') {
        return { ok: false, message: MSG_PROG_EXE };
    }
    const t = programa.trim();
    if (!t.toLowerCase().endsWith('.exe')) {
        return { ok: false, message: MSG_PROG_EXE };
    }
    if (!PROG_BLOQ_RE.test(t)) {
        return { ok: false, message: 'Nombre de programa inválido.' };
    }
    return { ok: true, programa: t };
}

/**
 * Resolver una autorización existente o registrar una orden hecha desde el mapa.
 * @param {object} src
 * @returns {{ ok: true, campos: Record<string, unknown> } | { ok: false, message: string }}
 */
function validateAutorizacionResolver(src) {
    if (src.nuevo === true) {
        if (typeof src.estado !== 'string' || !AUT_ESTADOS_NUEVO.includes(src.estado)) {
            return { ok: false, message: 'estado debe ser Ejecutada o Fallida.' };
        }
        if (typeof src.accion_pedida !== 'string' || !AUT_ACCIONES.includes(src.accion_pedida)) {
            return { ok: false, message: 'accion_pedida inválida.' };
        }
        const agenteRaw = src.agente_id === undefined || src.agente_id === null ? '' : src.agente_id;
        if (agenteRaw !== '') {
            const agenteCheck = validateAgenteIdPc(agenteRaw);
            if (!agenteCheck.ok) return agenteCheck;
        }
        const equipoCheck = validatePcNombre(src.equipo);
        if (!equipoCheck.ok) return equipoCheck;
        const motivoCheck = validateTextoCampo(src.motivo, {
            campo: 'motivo',
            max: AUT_MOTIVO_MAX,
        });
        if (!motivoCheck.ok) return motivoCheck;
        const resultadoCheck = validateTextoCampo(src.resultado, {
            campo: 'resultado',
            max: AUT_RESULTADO_MAX,
        });
        if (!resultadoCheck.ok) return resultadoCheck;
        const incidenteRaw = src.incidente === undefined || src.incidente === null ? '' : src.incidente;
        if (typeof incidenteRaw !== 'string') {
            return { ok: false, message: 'incidente inválido.' };
        }
        const incidente = incidenteRaw.trim();
        if (incidente !== '' && !AUT_CODIGO_RE.test(incidente)) {
            return { ok: false, message: 'incidente inválido.' };
        }
        return {
            ok: true,
            campos: {
                nuevo: true,
                estado: src.estado,
                accion_pedida: src.accion_pedida,
                agente_id: agenteRaw === '' ? '' : String(agenteRaw),
                equipo: equipoCheck.pc,
                motivo: motivoCheck.value,
                resultado: resultadoCheck.value,
                incidente,
            },
        };
    }

    if (typeof src.codigo !== 'string' || !AUT_CODIGO_RE.test(src.codigo)) {
        return { ok: false, message: 'codigo inválido.' };
    }
    if (typeof src.estado !== 'string' || !AUT_ESTADOS_RESOLVER.includes(src.estado)) {
        return { ok: false, message: 'estado debe ser Ejecutada, Fallida o Rechazada.' };
    }
    const resultadoCheck = validateTextoCampo(src.resultado, {
        campo: 'resultado',
        max: AUT_RESULTADO_MAX,
    });
    if (!resultadoCheck.ok) return resultadoCheck;
    return {
        ok: true,
        campos: { codigo: src.codigo, estado: src.estado, resultado: resultadoCheck.value },
    };
}

/**
 * Orden a una PC. Devuelve solo los campos que manda el panel para esa acción.
 * @param {string} accion
 * @param {object} payload
 * @returns {{ ok: true, campos: Record<string, unknown> } | { ok: false, message: string }}
 */
function validateOrdenPc(accion, payload) {
    const def = ORDEN_PC_CAMPOS.get(accion);
    if (!def) return { ok: false, message: 'Acción no permitida.' };
    const src = payload && typeof payload === 'object' ? payload : {};
    /** @type {Record<string, unknown>} */
    const campos = {};

    if (accion === 'prog_bloq_agregar' || accion === 'prog_bloq_quitar') {
        const progCheck = validateProgramaBloq(src.programa);
        if (!progCheck.ok) return progCheck;
        if (accion === 'prog_bloq_quitar') {
            return { ok: true, campos: { programa: progCheck.programa } };
        }
        const notaCheck = validateTextoCampo(src.nota, { campo: 'nota', max: PROG_BLOQ_NOTA_MAX });
        if (!notaCheck.ok) return notaCheck;
        return { ok: true, campos: { programa: progCheck.programa, nota: notaCheck.value } };
    }

    if (accion === 'autorizacion_resolver') {
        return validateAutorizacionResolver(src);
    }

    if (accion === 'lista_leer') {
        if (typeof src.rid !== 'string' || !PC_RID_RE.test(src.rid)) {
            return { ok: false, message: 'Pedido inválido.' };
        }
        return { ok: true, campos: { rid: src.rid } };
    }

    if (accion === 'mensajes_visto') {
        const pcCheck = validatePcNombre(src.pc);
        if (!pcCheck.ok) return pcCheck;
        if (typeof src.visto !== 'string' || !PC_VISTO_RE.test(src.visto)) {
            return { ok: false, message: 'visto inválido.' };
        }
        return { ok: true, campos: { pc: pcCheck.pc, visto: src.visto } };
    }

    if (accion === 'analizar_programas') {
        if (!Array.isArray(src.lista) || src.lista.length < 1 || src.lista.length > ANALIZAR_LISTA_MAX) {
            return { ok: false, message: `lista debe tener entre 1 y ${ANALIZAR_LISTA_MAX} programas.` };
        }
        /** @type {{ n: string, f: string, r: string, k: string }[]} */
        const lista = [];
        for (let i = 0; i < src.lista.length; i += 1) {
            const itemCheck = validateItemAnalizar(src.lista[i]);
            if (!itemCheck.ok) return itemCheck;
            lista.push(itemCheck.item);
        }
        return { ok: true, campos: { lista } };
    }

    if (accion === 'explicar_programa') {
        const nCheck = validateCampoPrograma(src.n, 'n', PROG_N_MAX, true);
        if (!nCheck.ok) return nCheck;
        const fCheck = validateCampoPrograma(src.f, 'f', PROG_F_MAX, false);
        if (!fCheck.ok) return fCheck;
        const vCheck = validateCampoPrograma(src.v, 'v', PROG_V_MAX, false);
        if (!vCheck.ok) return vCheck;
        const rCheck = validateCampoPrograma(src.r, 'r', PROG_R_MAX, false);
        if (!rCheck.ok) return rCheck;
        const kCheck = validateCampoPrograma(src.k, 'k', PROG_K_MAX, false);
        if (!kCheck.ok) return kCheck;
        if (typeof src.tipo !== 'string' || !EXPLICAR_TIPOS.includes(src.tipo)) {
            return { ok: false, message: 'tipo debe ser abierto o instalado.' };
        }
        return {
            ok: true,
            campos: {
                n: nCheck.value,
                f: fCheck.value,
                v: vCheck.value,
                r: rCheck.value,
                k: kCheck.value,
                tipo: src.tipo,
            },
        };
    }

    const agenteCheck = validateAgenteIdPc(src.agente_id);
    if (!agenteCheck.ok) return agenteCheck;

    if (def.soloAgente) {
        return { ok: true, campos: { agente_id: agenteCheck.agente_id } };
    }

    if (def.nombre) {
        const nombreActual =
            src.nombre_actual === undefined || src.nombre_actual === null ? '' : src.nombre_actual;
        if (typeof nombreActual !== 'string' || !PC_NOMBRE_ACTUAL_RE.test(nombreActual)) {
            return { ok: false, message: 'nombre_actual inválido.' };
        }
        const tipos = def.renombrar ? PC_TIPOS_RENOMBRAR : PC_TIPOS_NOMBRE;
        const tipo = src.tipo === undefined || src.tipo === null ? '' : src.tipo;
        if (typeof tipo !== 'string' || !tipos.includes(tipo)) {
            return {
                ok: false,
                message: def.renombrar ? 'tipo debe ser PC o NTB.' : 'tipo debe ser PC, NTB, SRV o vacío.',
            };
        }
        const sectorCheck = validateSectorApellido(src.sector, 'sector', Boolean(def.renombrar));
        if (!sectorCheck.ok) return sectorCheck;
        const apellidoCheck = validateSectorApellido(src.apellido, 'apellido', Boolean(def.renombrar));
        if (!apellidoCheck.ok) return apellidoCheck;
        /** @type {Record<string, unknown>} */
        const nombreCampos = {
            agente_id: agenteCheck.agente_id,
            nombre_actual: nombreActual,
            tipo,
            sector: sectorCheck.value,
            apellido: apellidoCheck.value,
        };
        if (def.estado) {
            if (typeof src.estado !== 'string' || !PC_ESTADOS_NOMBRE.includes(src.estado)) {
                return { ok: false, message: 'estado debe ser listo u ordenado.' };
            }
            nombreCampos.estado = src.estado;
        }
        return { ok: true, campos: nombreCampos };
    }

    const campoNombre = accion === 'aislar' ? 'agente' : 'pc';
    const nombre = src[campoNombre];
    if (typeof nombre !== 'string' || !PC_NOMBRE_RE.test(nombre) || !nombre.trim()) {
        return { ok: false, message: MSG_EQUIPO_INVALIDO };
    }

    if (def.modos && (typeof src.modo !== 'string' || !def.modos.includes(src.modo))) {
        return { ok: false, message: `modo debe ser: ${def.modos.join(' o ')}.` };
    }

    if (accion === 'aislar') {
        const motivoCheck = validateTextoCampo(src.motivo, {
            campo: 'motivo',
            max: PC_MOTIVO_MAX,
            allowNewline: true,
        });
        if (!motivoCheck.ok) return motivoCheck;
        return {
            ok: true,
            campos: { modo: src.modo, agente_id: src.agente_id, agente: nombre, motivo: motivoCheck.value },
        };
    }

    campos.agente_id = src.agente_id;
    campos.pc = nombre;
    if (def.modos) campos.modo = src.modo;

    if (def.minutos) {
        const m = src.minutos;
        if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > PC_MINUTOS_MAX) {
            return { ok: false, message: `minutos debe ser un entero entre 1 y ${PC_MINUTOS_MAX}.` };
        }
        campos.minutos = m;
    }

    if (def.base64) {
        if (!isBase64Valido(src.valor)) return { ok: false, message: def.valorMsg };
        campos.valor = src.valor;
    } else if (def.valor) {
        const vacio = src.valor === undefined || src.valor === null || src.valor === '';
        if (!(vacio && def.valorOpcional && src.modo === def.valorOpcional)) {
            if (typeof src.valor !== 'string' || !def.valor.test(src.valor) || !src.valor.trim()) {
                return { ok: false, message: def.valorMsg };
            }
            campos.valor = src.valor;
        }
    }

    if (def.rid) {
        if (typeof src.rid !== 'string' || !PC_RID_RE.test(src.rid)) {
            return { ok: false, message: 'Pedido inválido.' };
        }
        campos.rid = src.rid;
    }

    if (def.texto) {
        const textoCheck = validateTextoCampo(src.texto, {
            campo: 'texto',
            max: PC_TEXTO_MAX,
            required: true,
            allowNewline: true,
        });
        if (!textoCheck.ok) return textoCheck;
        campos.texto = textoCheck.value;
    }

    return { ok: true, campos };
}

/**
 * Cambiar vigilado y/o nota de un equipo. No acepta nombre.
 * Nota vacía (tras recortar) se manda como "" para borrarla.
 * @param {{ vigilado?: unknown, nota?: unknown }} payload
 * @returns {{ ok: true, vigilado?: boolean, nota?: string } | { ok: false, message: string }}
 */
function validateRedEquipo(payload) {
    const src = payload && typeof payload === 'object' ? payload : {};
    const hasVigilado = src.vigilado !== undefined && src.vigilado !== null;
    const hasNota = src.nota !== undefined && src.nota !== null;
    if (!hasVigilado && !hasNota) {
        return { ok: false, message: MSG_NADA_PARA_CAMBIAR };
    }
    /** @type {{ ok: true, vigilado?: boolean, nota?: string }} */
    const out = { ok: true };
    if (hasVigilado) {
        if (typeof src.vigilado !== 'boolean') {
            return { ok: false, message: 'vigilado debe ser verdadero o falso.' };
        }
        out.vigilado = src.vigilado;
    }
    if (hasNota) {
        if (typeof src.nota !== 'string') {
            return { ok: false, message: 'nota debe ser un texto.' };
        }
        const nota = src.nota.trim();
        if (nota.length > NOTA_EQUIPO_MAX) {
            return { ok: false, message: `nota no puede superar ${NOTA_EQUIPO_MAX} caracteres.` };
        }
        if (hasControlChars(nota, true)) {
            return { ok: false, message: 'nota no puede contener caracteres de control.' };
        }
        out.nota = nota;
    }
    return out;
}

/**
 * Cuerpo del panel sin ok ni code.
 * @param {unknown} body
 * @returns {Record<string, unknown>}
 */
function unwrapPanelData(body) {
    /** @type {Record<string, unknown>} */
    const data = {};
    if (body && typeof body === 'object' && !Array.isArray(body)) {
        for (const [k, v] of Object.entries(body)) {
            if (k === 'ok' || k === 'code') continue;
            data[k] = v;
        }
    }
    return data;
}

/**
 * Valida estado de alerta (valores exactos del panel).
 * @param {unknown} estado
 * @returns {{ ok: true, estado: string } | { ok: false, message: string }}
 */
function validateAlertaEstado(estado) {
    if (typeof estado !== 'string' || !ALERTA_ESTADOS.includes(estado)) {
        return {
            ok: false,
            message: `estado debe ser uno de: ${ALERTA_ESTADOS.join(', ')}.`,
        };
    }
    return { ok: true, estado };
}

/**
 * Valida notas opcionales: string, máx 500, sin controles salvo salto de línea.
 * Vacía tras recortar → no se manda (ok sin notas).
 * @param {unknown} notas
 * @returns {{ ok: true, notas?: string } | { ok: false, message: string }}
 */
function validateAlertaNotas(notas) {
    if (notas == null || notas === undefined) {
        return { ok: true };
    }
    if (typeof notas !== 'string') {
        return { ok: false, message: 'notas debe ser un texto.' };
    }
    const trimmed = notas.trim();
    if (trimmed.length === 0) {
        return { ok: true };
    }
    if (trimmed.length > NOTAS_MAX) {
        return { ok: false, message: `notas no puede superar ${NOTAS_MAX} caracteres.` };
    }
    for (let i = 0; i < trimmed.length; i += 1) {
        const code = trimmed.charCodeAt(i);
        if (code === 10) continue; // salto de línea permitido
        if (code < 32 || code === 127) {
            return { ok: false, message: 'notas no puede contener caracteres de control.' };
        }
    }
    return { ok: true, notas: trimmed };
}

/**
 * Al cerrar (Resuelta / Falso positivo) las notas deben decir qué era en concreto.
 * @param {string} estado
 * @param {string|null|undefined} notas — ya recortadas
 * @returns {{ ok: true } | { ok: false, message: string }}
 */
function validateNotasCierre(estado, notas) {
    if (!ESTADOS_CIERRE.includes(estado)) return { ok: true };
    const t = String(notas || '').trim();
    if (t.length < NOTAS_CIERRE_MIN || NOTAS_GENERICAS_RE.test(t)) {
        return { ok: false, message: MSG_NOTAS_CIERRE };
    }
    return { ok: true };
}

function cleanSilenciarCampo(value) {
    if (value == null) return { ok: true, value: '' };
    if (typeof value !== 'string') return { ok: false };
    const t = value.trim();
    if (t.length > SILENCIAR_CAMPO_MAX) return { ok: false };
    for (let i = 0; i < t.length; i += 1) {
        const code = t.charCodeAt(i);
        if (code < 32 || code === 127) return { ok: false };
    }
    return { ok: true, value: t };
}

/**
 * Valida "No volver a avisar" (silenciar). Ausente o null → no se manda.
 * @param {unknown} silenciar
 * @param {string} estado
 * @param {string|null|undefined} notas — ya recortadas
 * @returns {{ ok: true, silenciar: null | { alcance: string, regla: string, programa: string, pc: string, titulo: string } } | { ok: false, message: string }}
 */
function validateSilenciar(silenciar, estado, notas) {
    if (silenciar == null) return { ok: true, silenciar: null };
    if (typeof silenciar !== 'object' || Array.isArray(silenciar)) {
        return { ok: false, message: 'silenciar inválido.' };
    }
    if (estado !== 'Falso positivo') {
        return { ok: false, message: MSG_SILENCIAR_ESTADO };
    }
    if (typeof silenciar.alcance !== 'string' || !SILENCIAR_ALCANCES.includes(silenciar.alcance)) {
        return { ok: false, message: 'alcance debe ser "equipo" o "todos".' };
    }
    /** @type {Record<string, string>} */
    const out = { alcance: silenciar.alcance };
    for (const campo of ['regla', 'programa', 'pc', 'titulo']) {
        const c = cleanSilenciarCampo(silenciar[campo]);
        if (!c.ok) {
            return {
                ok: false,
                message: `${campo} debe ser un texto de hasta ${SILENCIAR_CAMPO_MAX} caracteres, sin caracteres de control.`,
            };
        }
        out[campo] = c.value;
    }
    if (!out.regla || !out.pc) {
        return { ok: false, message: MSG_SILENCIAR_DATOS };
    }
    if (String(notas || '').trim().length < NOTAS_SILENCIAR_MIN) {
        return { ok: false, message: MSG_SILENCIAR_NOTAS };
    }
    return {
        ok: true,
        silenciar: {
            alcance: out.alcance,
            regla: out.regla,
            programa: out.programa,
            pc: out.pc,
            titulo: out.titulo,
        },
    };
}

/**
 * Mapea respuesta de error de n8n al formato del navegador.
 * @param {number} httpStatus
 * @param {object|null} body
 * @param {string} [rateLimitMessage] — texto del 429 (por defecto el de Wi-Fi)
 * @returns {{ statusCode: number, code: string|number, message: string }}
 */
function mapAccionError(httpStatus, body, rateLimitMessage) {
    const upstreamCode = body && body.code != null ? body.code : httpStatus;
    const upstreamMsg =
        body && typeof body.msg === 'string'
            ? body.msg
            : body && typeof body.mensaje === 'string'
              ? body.mensaje
              : null;

    if (httpStatus === 401) {
        return {
            statusCode: 502,
            code: upstreamCode,
            message: 'El panel rechazó la acción (configuración).',
        };
    }
    if (httpStatus === 403) {
        // Con x-rol, 403 puede ser falta de rol: se muestra el texto del panel tal cual.
        return {
            statusCode: 403,
            code: upstreamCode,
            message: upstreamMsg || 'No tenés permiso en el panel para esta acción.',
        };
    }
    if (httpStatus === 503) {
        return {
            statusCode: 503,
            code: upstreamCode,
            message: 'Las acciones están deshabilitadas en el panel.',
        };
    }
    if (httpStatus === 429) {
        return {
            statusCode: 429,
            code: upstreamCode,
            message: rateLimitMessage || WIFI_RATE_LIMIT_MSG,
        };
    }
    if (httpStatus === 400) {
        return {
            statusCode: 400,
            code: upstreamCode,
            message: upstreamMsg || 'Solicitud inválida.',
        };
    }
    if (httpStatus === 404) {
        return {
            statusCode: 404,
            code: upstreamCode,
            message: upstreamMsg || 'No encontrado.',
        };
    }
    return {
        statusCode: httpStatus >= 400 && httpStatus < 500 ? httpStatus : 502,
        code: upstreamCode,
        message: upstreamMsg || `Error del panel (HTTP ${httpStatus}).`,
    };
}

/**
 * @param {string} recurso
 * @param {string} usuarioLabel — email o username del usuario de tickets
 * @param {'supervisor'|'administrador'|null} [rol] — de resolveNetworkOpsRol(req.user)
 */
async function fetchNetworkOpsResource(recurso, usuarioLabel, rol = null) {
    const key = String(recurso || '').toLowerCase();
    if (!isAllowedRecurso(key)) {
        const err = new Error(`Recurso no permitido: ${recurso}`);
        err.code = 'INVALID_RECURSO';
        err.statusCode = 400;
        throw err;
    }

    const token = getApiToken();
    if (!token) {
        const err = new Error(
            'Falta VICTOR_BRAVO_API_TOKEN en el .env del backend (token de tickets para Victor Bravo).'
        );
        err.code = 'TOKEN_MISSING';
        err.statusCode = 503;
        throw err;
    }

    const usuario = String(usuarioLabel || '').trim();
    if (!usuario) {
        const err = new Error('No se pudo determinar el usuario para x-usuario.');
        err.code = 'USUARIO_MISSING';
        err.statusCode = 400;
        throw err;
    }

    const base = getBaseUrl().replace(/\/$/, '');
    const url = `${base}?recurso=${encodeURIComponent(key)}`;
    const timeoutMs = getTimeoutMs();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: withRolHeader(
                {
                    Accept: 'application/json',
                    'x-api-token': token,
                    'x-usuario': usuario,
                },
                rol
            ),
            signal: controller.signal,
        });

        const contentType = response.headers.get('content-type') || '';
        let body;
        if (contentType.includes('application/json')) {
            body = await response.json();
        } else {
            const text = await response.text();
            try {
                body = JSON.parse(text);
            } catch {
                const err = new Error(
                    `Respuesta no JSON desde n8n (HTTP ${response.status}): ${text.slice(0, 160)}`
                );
                err.code = 'INVALID_JSON';
                err.statusCode = 502;
                throw err;
            }
        }

        if (!response.ok) {
            const detail =
                (body && (body.msg || body.message || body.error || body.detail)) || `HTTP ${response.status}`;
            const err = new Error(`n8n respondió error: ${detail}`);
            err.code = 'N8N_HTTP_ERROR';
            err.statusCode = response.status >= 400 && response.status < 500 ? response.status : 502;
            err.upstreamStatus = response.status;
            err.upstreamBody = body;
            throw err;
        }

        return {
            recurso: key,
            source: 'n8n-network-ops',
            upstreamUrl: url,
            data: recortarCamposAdminNetworkOps(body, rol),
        };
    } catch (err) {
        if (err.code && err.statusCode) throw err;
        const code = err.cause?.code || err.code || err.name;
        const wrapped = new Error(
            `No se pudo consultar la API de red (Victor Bravo / n8n): ${code || err.message}`
        );
        wrapped.code = 'N8N_UNREACHABLE';
        wrapped.statusCode = 502;
        wrapped.cause = err;
        throw wrapped;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Ejecuta una acción en el panel (POST /accion).
 * Whitelist de ops: codigo_nuevo.
 * NUNCA loguear el código ni la respuesta completa.
 *
 * @param {string} op
 * @param {{ ssid?: string }} payload
 * @param {string} usuario — ya saneado para x-usuario
 * @param {'supervisor'|'administrador'|null} [rol]
 * @returns {Promise<{ ok: true, msg: string, codigo: string, ssid: string, vence: string }>}
 */
async function runNetworkOpsAction(op, payload, usuario, rol = null) {
    const opKey = String(op || '');
    if (!isAllowedOp(opKey)) {
        const err = new Error(`Operación no permitida: ${op}`);
        err.code = 'INVALID_OP';
        err.statusCode = 400;
        throw err;
    }

    const usuarioHeader = sanitizeUsuario(usuario);
    if (!usuarioHeader) {
        const err = new Error('No se pudo determinar el usuario para x-usuario.');
        err.code = 'USUARIO_MISSING';
        err.statusCode = 400;
        throw err;
    }

    const ssidCheck = validateSsid(payload && payload.ssid);
    if (!ssidCheck.ok) {
        const err = new Error(ssidCheck.message);
        err.code = 'INVALID_SSID';
        err.statusCode = 400;
        throw err;
    }

    const token = getApiToken();
    if (!token) {
        const err = new Error(
            'Falta VICTOR_BRAVO_API_TOKEN en el .env del backend (token de tickets para Victor Bravo).'
        );
        err.code = 'TOKEN_MISSING';
        err.statusCode = 503;
        throw err;
    }

    checkAndRecordActionRate(usuarioHeader);

    const url = getAccionUrl();
    const timeoutMs = getTimeoutMs();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: withRolHeader(
                {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'x-api-token': token,
                    'x-usuario': usuarioHeader,
                },
                rol
            ),
            body: JSON.stringify({ op: opKey, ssid: ssidCheck.ssid }),
            signal: controller.signal,
        });

        const contentType = response.headers.get('content-type') || '';
        let body;
        if (contentType.includes('application/json')) {
            body = await response.json();
        } else {
            const text = await response.text();
            try {
                body = JSON.parse(text);
            } catch {
                const err = new Error(
                    `Respuesta no JSON desde n8n (HTTP ${response.status}): ${text.slice(0, 160)}`
                );
                err.code = 'INVALID_JSON';
                err.statusCode = 502;
                throw err;
            }
        }

        if (!response.ok || (body && body.ok === false)) {
            const mapped = mapAccionError(response.status, body);
            const err = new Error(mapped.message);
            err.code = mapped.code;
            err.statusCode = mapped.statusCode;
            err.upstreamStatus = response.status;
            throw err;
        }

        const mostrar = (body && body.codigo_mostrar) || {};
        if (mostrar.codigo == null || String(mostrar.codigo).trim() === '') {
            const err = new Error('El panel respondió sin código. Probá de nuevo o avisá a quien administra el panel.');
            err.code = 'NO_CODIGO';
            err.statusCode = 502;
            throw err;
        }
        return {
            ok: true,
            msg: (body && body.msg) || 'Código generado.',
            codigo: mostrar.codigo != null ? String(mostrar.codigo) : '',
            ssid: mostrar.ssid != null ? String(mostrar.ssid) : ssidCheck.ssid,
            vence: mostrar.vence != null ? String(mostrar.vence) : '',
        };
    } catch (err) {
        if (err.statusCode) throw err;
        const code = err.cause?.code || err.code || err.name;
        const wrapped = new Error(
            `No se pudo ejecutar la acción en el panel (Victor Bravo / n8n): ${code || err.message}`
        );
        wrapped.code = 'N8N_UNREACHABLE';
        wrapped.statusCode = 502;
        wrapped.cause = err;
        throw wrapped;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Nombres de tipos VPN: los 4 fijos más los que devuelve tipos_listar.
 * Cache 60 s. Si el panel falla, solo los fijos.
 * @param {string} usuario
 * @param {'supervisor'|'administrador'|null} [rol]
 * @returns {Promise<string[]>}
 */
async function gruposVpnPermitidos(usuario, rol = null) {
    const usuarioHeader = sanitizeUsuario(usuario);
    const key = `${usuarioHeader}\0${rol || ''}`;
    const hit = tiposVpnCacheByKey.get(key);
    if (hit && Date.now() - hit.t < TIPOS_VPN_CACHE_MS) {
        return hit.grupos;
    }
    const grupos = VPN_GRUPOS.slice();
    try {
        const result = await runPanelAccion('tipos_listar', {}, usuario, rol);
        const data = result && result.data && typeof result.data === 'object' ? result.data : {};
        const lista = Array.isArray(data.tipos)
            ? data.tipos
            : Array.isArray(data)
              ? data
              : [];
        for (const item of lista) {
            const nombre =
                item && typeof item === 'object' && typeof item.nombre === 'string'
                    ? item.nombre.trim()
                    : '';
            if (nombre && !grupos.includes(nombre)) grupos.push(nombre);
        }
    } catch {
        // Si tipos_listar falla, vpn_alta solo acepta los grupos fijos.
    }
    tiposVpnCacheByKey.set(key, { t: Date.now(), grupos });
    return grupos;
}

/**
 * Ejecuta una acción de panel con campo `accion`.
 * NUNCA loguear el token ni la respuesta completa.
 *
 * @param {string} accion
 * @param {{ id?: unknown, estado?: unknown, notas?: unknown, silenciar?: unknown, q?: unknown, mac?: unknown, sitio?: unknown, vigilado?: unknown, nota?: unknown }} payload
 * @param {string} usuario — ya saneado o label crudo (se sanea acá)
 * @param {'supervisor'|'administrador'|null} [rol]
 * @returns {Promise<{ ok: true, msg?: string, detalle?: object, data?: object }>}
 */
async function runPanelAccion(accion, payload, usuario, rol = null) {
    const accionKey = String(accion || '');
    if (!isAllowedPanelAccion(accionKey)) {
        const err = new Error(`Acción no permitida: ${accion}`);
        err.code = 'INVALID_ACCION';
        err.statusCode = 400;
        throw err;
    }

    const usuarioHeader = sanitizeUsuario(usuario);
    if (!usuarioHeader) {
        const err = new Error('No se pudo determinar el usuario para x-usuario.');
        err.code = 'USUARIO_MISSING';
        err.statusCode = 400;
        throw err;
    }

    /** @type {Record<string, unknown>} */
    const bodyOut = { accion: accionKey };

    if (ACCIONES_CON_ID.includes(accionKey)) {
        const idCheck = validateAlertaId(payload && payload.id);
        if (!idCheck.ok) {
            const err = new Error(idCheck.message);
            err.code = 'INVALID_ID';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.id = idCheck.id;
    }

    if (accionKey === 'alerta') {
        const estadoCheck = validateAlertaEstado(payload && payload.estado);
        if (!estadoCheck.ok) {
            const err = new Error(estadoCheck.message);
            err.code = 'INVALID_ESTADO';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.estado = estadoCheck.estado;

        const notasCheck = validateAlertaNotas(payload && payload.notas);
        if (!notasCheck.ok) {
            const err = new Error(notasCheck.message);
            err.code = 'INVALID_NOTAS';
            err.statusCode = 400;
            throw err;
        }
        if (notasCheck.notas != null) {
            bodyOut.notas = notasCheck.notas;
        }

        const cierreCheck = validateNotasCierre(estadoCheck.estado, notasCheck.notas);
        if (!cierreCheck.ok) {
            const err = new Error(cierreCheck.message);
            err.code = 'INVALID_NOTAS';
            err.statusCode = 400;
            throw err;
        }

        const silCheck = validateSilenciar(payload && payload.silenciar, estadoCheck.estado, notasCheck.notas);
        if (!silCheck.ok) {
            const err = new Error(silCheck.message);
            err.code = 'INVALID_SILENCIAR';
            err.statusCode = 400;
            throw err;
        }
        if (silCheck.silenciar) {
            bodyOut.silenciar = silCheck.silenciar;
        }
    }

    if (accionKey === 'red_buscar') {
        const buscarCheck = validateRedBuscar(payload);
        if (!buscarCheck.ok) {
            const err = new Error(buscarCheck.message);
            err.code = 'INVALID_RED_BUSCAR';
            err.statusCode = 400;
            throw err;
        }
        if (buscarCheck.q != null) bodyOut.q = buscarCheck.q;
        if (buscarCheck.mac != null) bodyOut.mac = buscarCheck.mac;
    }

    if (accionKey === 'switch') {
        const switchCheck = validateSwitch(payload);
        if (!switchCheck.ok) {
            const err = new Error(switchCheck.message);
            err.code = 'INVALID_SWITCH';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.mac = switchCheck.mac;
        bodyOut.sitio = switchCheck.sitio;
    }

    if (accionKey === 'red_equipo') {
        const equipoCheck = validateRedEquipo(payload);
        if (!equipoCheck.ok) {
            const err = new Error(equipoCheck.message);
            err.code = 'INVALID_RED_EQUIPO';
            err.statusCode = 400;
            throw err;
        }
        if (equipoCheck.vigilado != null) bodyOut.vigilado = equipoCheck.vigilado;
        if (equipoCheck.nota != null) bodyOut.nota = equipoCheck.nota;
    }

    if (accionKey === 'telefono_guardar') {
        const telCheck = validateTelefonoGuardar(payload);
        if (!telCheck.ok) {
            const err = new Error(telCheck.message);
            err.code = 'INVALID_TELEFONO';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.interno = telCheck.interno;
        bodyOut.nombre = telCheck.nombre;
        bodyOut.sector = telCheck.sector;
        bodyOut.ubicacion = telCheck.ubicacion;
        bodyOut.notas = telCheck.notas;
        bodyOut.mac = telCheck.mac;
        bodyOut.tip = telCheck.tip;
    }

    if (accionKey === 'incidente_abrir') {
        const abrirCheck = validateIncidenteAbrir(payload);
        if (!abrirCheck.ok) {
            const err = new Error(abrirCheck.message);
            err.code = 'INVALID_INCIDENTE_ABRIR';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.tipo = abrirCheck.tipo;
        bodyOut.gravedad = abrirCheck.gravedad;
        bodyOut.equipo = abrirCheck.equipo;
        bodyOut.nota = abrirCheck.nota;
    }

    if (accionKey === 'incidente_guardar') {
        const guardarCheck = validateIncidenteGuardar(payload);
        if (!guardarCheck.ok) {
            const err = new Error(guardarCheck.message);
            err.code = 'INVALID_INCIDENTE_GUARDAR';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.codigo = guardarCheck.codigo;
        bodyOut.estado = guardarCheck.estado;
        bodyOut.pasos = guardarCheck.pasos;
        bodyOut.notas = guardarCheck.notas;
        bodyOut.evento = guardarCheck.evento;
        bodyOut.detalle = guardarCheck.detalle;
    }

    if (accionKey === 'nombrar') {
        const nombrarCheck = validateNombrar(payload);
        if (!nombrarCheck.ok) {
            const err = new Error(nombrarCheck.message);
            err.code = 'INVALID_NOMBRAR';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.nombres = nombrarCheck.nombres;
    }

    if (accionKey === 'conocimiento_quitar') {
        const conCheck = validateConocimientoQuitar(payload);
        if (!conCheck.ok) {
            const err = new Error(conCheck.message);
            err.code = 'INVALID_CONOCIMIENTO';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.id = conCheck.id;
        bodyOut.texto = conCheck.texto;
    }

    if (accionKey === 'wifi') {
        const wifiCheck = validateWifiAccion(payload);
        if (!wifiCheck.ok) {
            const err = new Error(wifiCheck.message);
            err.code = 'INVALID_WIFI';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.op = wifiCheck.op;
        Object.assign(bodyOut, wifiCheck.campos);
    }

    if (accionKey === 'desbloquear') {
        const desCheck = validateDesbloquear(payload);
        if (!desCheck.ok) {
            const err = new Error(desCheck.message);
            err.code = 'INVALID_DESBLOQUEAR';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.id = desCheck.id;
        bodyOut.ip = desCheck.ip;
        bodyOut.agente = desCheck.agente;
        bodyOut.agente_id = desCheck.agente_id;
    }

    if (accionKey === 'bloqueo') {
        const bloqCheck = validateBloqueo(payload);
        if (!bloqCheck.ok) {
            const err = new Error(bloqCheck.message);
            err.code = 'INVALID_BLOQUEO';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.id = bloqCheck.id;
        bodyOut.ip = bloqCheck.ip;
        bodyOut.agente = bloqCheck.agente;
        bodyOut.notas = bloqCheck.notas;
    }

    if (accionKey === 'vpn_alta') {
        const grupos = await gruposVpnPermitidos(usuario, rol);
        const altaCheck = validateVpnAlta(payload, grupos);
        if (!altaCheck.ok) {
            const err = new Error(altaCheck.message);
            err.code = 'INVALID_VPN_ALTA';
            err.statusCode = 400;
            throw err;
        }
        Object.assign(bodyOut, altaCheck.campos);
    }

    if (accionKey === 'vpn_baja') {
        const bajaCheck = validateVpnBaja(payload);
        if (!bajaCheck.ok) {
            const err = new Error(bajaCheck.message);
            err.code = 'INVALID_VPN_BAJA';
            err.statusCode = 400;
            throw err;
        }
        bodyOut.id = bajaCheck.id;
        bodyOut.motivo = bajaCheck.motivo;
    }

    if (accionKey === 'usuario_guardar') {
        const userCheck = validateUsuarioGuardar(payload, usuarioHeader);
        if (!userCheck.ok) {
            const err = new Error(userCheck.message);
            err.code = 'INVALID_USUARIO_GUARDAR';
            err.statusCode = 400;
            throw err;
        }
        Object.assign(bodyOut, userCheck.campos);
    }

    if (accionKey === 'tipo_crear') {
        const tipoCheck = validateTipoCrear(payload);
        if (!tipoCheck.ok) {
            const err = new Error(tipoCheck.message);
            err.code = 'INVALID_TIPO_CREAR';
            err.statusCode = 400;
            throw err;
        }
        Object.assign(bodyOut, tipoCheck.campos);
    }

    if (accionKey === 'cat_equipo_guardar') {
        const catCheck = validateCatEquipoGuardar(payload);
        if (!catCheck.ok) {
            const err = new Error(catCheck.message);
            err.code = 'INVALID_CAT_EQUIPO_GUARDAR';
            err.statusCode = 400;
            throw err;
        }
        Object.assign(bodyOut, catCheck.campos);
    }

    if (accionKey === 'cat_equipo_borrar') {
        const catDelCheck = validateCatEquipoBorrar(payload);
        if (!catDelCheck.ok) {
            const err = new Error(catDelCheck.message);
            err.code = 'INVALID_CAT_EQUIPO_BORRAR';
            err.statusCode = 400;
            throw err;
        }
        Object.assign(bodyOut, catDelCheck.campos);
    }

    const esVpn = accionKey === 'vpn_alta' || accionKey === 'vpn_baja';
    const esConfigAdmin = ACCIONES_CONFIG_ADMIN.includes(accionKey);

    const navValidador = ORDEN_PC_CAMPOS.has(accionKey)
        ? (p) => validateOrdenPc(accionKey, p)
        : NAV_VALIDADORES.get(accionKey);
    if (navValidador) {
        const navCheck = navValidador(payload);
        if (!navCheck.ok) {
            const err = new Error(navCheck.message);
            err.code = `INVALID_${accionKey.toUpperCase()}`;
            err.statusCode = 400;
            throw err;
        }
        Object.assign(bodyOut, navCheck.campos);
    }

    const token = getApiToken();
    if (!token) {
        const err = new Error(
            'Falta VICTOR_BRAVO_API_TOKEN en el .env del backend (token de tickets para Victor Bravo).'
        );
        err.code = 'TOKEN_MISSING';
        err.statusCode = 503;
        throw err;
    }

    checkAndRecordPanelAccionRate(usuarioHeader, accionKey);

    const url = getAccionUrl();
    const timeoutMs = getTimeoutMs();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const rateLimitMsg = panelAccionRateLimitMessage(accionKey);

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: withRolHeader(
                {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'x-api-token': token,
                    'x-usuario': usuarioHeader,
                },
                rol
            ),
            body: JSON.stringify(bodyOut),
            signal: controller.signal,
        });

        const contentType = response.headers.get('content-type') || '';
        let body;
        if (contentType.includes('application/json')) {
            body = await response.json();
        } else {
            const text = await response.text();
            try {
                body = JSON.parse(text);
            } catch {
                // En VPN, navegación y órdenes a PCs no se reenvía el cuerpo crudo: puede traer datos privados.
                const err = new Error(
                    esVpn || navValidador || esConfigAdmin
                        ? `Respuesta no JSON desde n8n (HTTP ${response.status}).`
                        : `Respuesta no JSON desde n8n (HTTP ${response.status}): ${text.slice(0, 160)}`
                );
                err.code = 'INVALID_JSON';
                err.statusCode = 502;
                throw err;
            }
        }

        if (!response.ok || (body && body.ok === false)) {
            const mapped = mapAccionError(response.status, body, rateLimitMsg);
            const err = new Error(mapped.message);
            err.code = mapped.code;
            err.statusCode = mapped.statusCode;
            err.upstreamStatus = response.status;
            throw err;
        }

        if (accionKey === 'detalle') {
            /** @type {Record<string, unknown>} */
            const detalle = {};
            // El panel responde { ok, detalle: {...} }: se desenvuelve ese objeto.
            const inner =
                body &&
                typeof body === 'object' &&
                body.detalle &&
                typeof body.detalle === 'object' &&
                !Array.isArray(body.detalle)
                    ? body.detalle
                    : body;
            if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
                for (const [k, v] of Object.entries(inner)) {
                    if (k === 'ok' || k === 'code') continue;
                    detalle[k] = v;
                }
            } else if (body != null) {
                detalle.valor = body;
            }
            return { ok: true, detalle };
        }

        if (
            accionKey === 'red_buscar' ||
            accionKey === 'switch' ||
            accionKey === 'incidente_abrir' ||
            accionKey === 'nombrar' ||
            accionKey === 'sitios' ||
            accionKey === 'reglas' ||
            ORDENES_PC_CON_DATA.includes(accionKey) ||
            isPanelLectura(accionKey)
        ) {
            return { ok: true, data: unwrapPanelData(body) };
        }

        if (accionKey === 'wifi') {
            return {
                ok: true,
                msg: (body && typeof body.msg === 'string' && body.msg) || 'Listo',
                data: unwrapPanelData(body),
            };
        }

        if (accionKey === 'vpn_alta') {
            // Solo ip y para: la configuración VPN viaja por correo, no al navegador.
            /** @type {Record<string, string>} */
            const data = {};
            for (const k of ['ip', 'para']) {
                const v = body && typeof body === 'object' ? body[k] : undefined;
                if (typeof v === 'string' && v.trim()) data[k] = v.trim();
            }
            return {
                ok: true,
                msg: (body && typeof body.msg === 'string' && body.msg) || 'Listo',
                data,
            };
        }

        if (accionKey === 'tipo_crear') {
            const msgTipo =
                (body && typeof body.mensaje === 'string' && body.mensaje) ||
                (body && typeof body.msg === 'string' && body.msg) ||
                'Tipo creado.';
            return { ok: true, msg: msgTipo };
        }

        return {
            ok: true,
            msg: (body && typeof body.msg === 'string' && body.msg) || 'Listo',
        };
    } catch (err) {
        if (err.statusCode) throw err;
        const code = err.cause?.code || err.code || err.name;
        const wrapped = new Error(
            `No se pudo ejecutar la acción en el panel (Victor Bravo / n8n): ${code || err.message}`
        );
        wrapped.code = 'N8N_UNREACHABLE';
        wrapped.statusCode = 502;
        wrapped.cause = err;
        throw wrapped;
    } finally {
        clearTimeout(timer);
    }
}

module.exports = {
    ALLOWED_RECURSOS,
    ALLOWED_OPS,
    PANEL_LECTURAS,
    ALLOWED_PANEL_ACCIONES,
    ALERTA_ESTADOS,
    PANEL_ACCION_RATE_LIMITS,
    getBaseUrl,
    getAccionUrl,
    getApiToken,
    isAllowedRecurso,
    isAllowedOp,
    isAllowedPanelAccion,
    isPanelLectura,
    sanitizeUsuario,
    validateSsid,
    validateAlertaId,
    validateAlertaEstado,
    validateAlertaNotas,
    validateNotasCierre,
    validateSilenciar,
    validateRedBuscar,
    validateSwitch,
    validateRedEquipo,
    validateMac,
    validateTelefonoGuardar,
    validateIncidenteAbrir,
    validateIncidenteGuardar,
    validateNombrar,
    validateConocimientoQuitar,
    validateWifiAccion,
    validateDesbloquear,
    validateBloqueo,
    validateIpv4,
    validateVpnAlta,
    validateVpnBaja,
    gruposVpnPermitidos,
    validateUsuarioGuardar,
    validateTipoCrear,
    validateCatEquipoGuardar,
    validateCatEquipoBorrar,
    recortarCamposAdminNetworkOps,
    hoyArgentina,
    VPN_GRUPOS,
    TIPOS_C,
    CAT_EQUIPO_CATEGORIAS,
    MSG_SOLO_ADMIN_NETWORK_OPS,
    MSG_FALTA_DUENO,
    ACCIONES_CONFIG_ADMIN,
    VPN_DESTINATARIOS,
    MSG_VPN_DESTINATARIO,
    validateDominio,
    validateSitios,
    validateReglas,
    validateCategoria,
    validateReglaNueva,
    validateReglaQuitar,
    validateFiltroYa,
    ORDENES_PC,
    ORDENES_PC_CON_DATA,
    validateOrdenPc,
    NAV_CATEGORIAS,
    NAV_CATEGORIAS_BLOQUEO,
    MSG_DOMINIO_INVALIDO,
    MSG_EQUIPO_INVALIDO,
    WIFI_OPS,
    MSG_OPERACION_INVALIDA,
    resolveNetworkOpsRol,
    MSG_NOTAS_CIERRE,
    MSG_SILENCIAR_NOTAS,
    MSG_SILENCIAR_DATOS,
    MSG_Q_CORTA,
    MSG_NADA_PARA_CAMBIAR,
    MSG_INTERNO_INVALIDO,
    MSG_TIPO_INCIDENTE,
    MSG_CODIGO_INCIDENTE,
    mapAccionError,
    checkAndRecordActionRate,
    checkAndRecordPanelAccionRate,
    resetActionRateLimitForTests,
    fetchNetworkOpsResource,
    runNetworkOpsAction,
    runPanelAccion,
};
