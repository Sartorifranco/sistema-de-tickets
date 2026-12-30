/**
 * Guarda UNA respuesta real de cada recurso de la API Victor Bravo (n8n).
 * Correr en el servidor 192.168.0.9 (n8n solo responde a esa IP):
 *   cd backend; node scripts/guardar-muestras-victor-bravo.js
 *
 * Deja:
 *  - backend/private/victor-bravo-muestras/<recurso>.json  → crudo, con datos reales (NO se versiona)
 *  - docs/victor-bravo-muestras/<recurso>.json              → misma estructura con valores tapados
 *  - docs/victor-bravo-muestras/estructura.txt              → rutas y tipos, sin valores
 * Revisar los archivos de docs antes de commitearlos.
 *
 * Además consulta las acciones de SOLO LECTURA habilitadas para tickets (no cambian nada en la red):
 *  - red_buscar con q (texto) y con mac, y switch (puertos de un switch).
 *  - equipos, telefonos_leer, incidentes_leer, autorizaciones_leer, mapa_leer, sitios_resumen,
 *    prog_bloq_leer, tipos_listar, nombres_pc_leer y mensajes_resumen (sin parámetros).
 *  Deja accion-<nombre>.json por cada una (crudos y tapados)
 *  y muestra los tapados en pantalla para poder copiarlos.
 *  Por defecto elige solos un equipo y un switch en línea del inventario. Opcional:
 *    --q "texto"  --mac AA:BB:CC:DD:EE:FF  --switch-mac AA:BB:CC:DD:EE:FF  --sitio "Bacar"
 *    --solo-acciones   → no vuelve a guardar resumen/red/wifi/seguridad
 *    --rol administrador|supervisor   → se manda en x-rol (lecturas GET y acciones de lectura)
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const fs = require('fs');
const path = require('path');
const {
    ALLOWED_RECURSOS,
    fetchNetworkOpsResource,
    getAccionUrl,
    getApiToken,
    sanitizeUsuario,
} = require('../src/services/networkOpsService');

/** Lecturas sin parámetros habilitadas para el token de tickets (28/12/2026). */
const LECTURAS_SIN_PARAMETROS = [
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
];

/** Únicas acciones que puede llamar este script: son de solo lectura. */
const ACCIONES_LECTURA = new Set(['red_buscar', 'switch', ...LECTURAS_SIN_PARAMETROS]);

const RAW_DIR = path.join(__dirname, '../private/victor-bravo-muestras');
const DOC_DIR = path.join(__dirname, '../../docs/victor-bravo-muestras');

const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const MAC = /\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b/gi;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
/**
 * Campos de valores fijos (estados, tipos): se dejan tal cual para que se vean los valores posibles.
 * Cualquier otro texto se tapa entero (nombres, notas, claves, enlaces, ids externos).
 */
/** Objetos cuyas claves son nombres reales (SSID). */
const DYNAMIC_KEY_PARENTS = new Set(['qr_red']);

const KEEP_KEYS = new Set(['estado', 'gravedad', 'tipo', 'conexion', 'grupo', 'uso', 'accion', 'clave']);
/** Campos personales o de equipos que hay que tapar aunque parezcan fechas u otros valores fijos. */
const TAPAR_SIEMPRE = new Set(['nombre', 'email', 'usuario', 'dueno', 'nota', 'fab']);

function maskString(key, value) {
    if (value.trim() === '') return value;
    if (TAPAR_SIEMPRE.has(key)) {
        EMAIL.lastIndex = 0;
        if (EMAIL.test(value) || key === 'email') return 'usuario@ejemplo.com';
        return `ejemplo-${key || 'texto'}`;
    }
    const isDate = !Number.isNaN(Date.parse(value)) && /\d{4}-\d{2}-\d{2}/.test(value);
    if (isDate) return value;
    if (KEEP_KEYS.has(key)) {
        return value
            .replace(MAC, '00:00:5E:00:53:00')
            .replace(EMAIL, 'usuario@ejemplo.com')
            .replace(IPV4, '192.0.2.10');
    }
    if (MAC.test(value)) return '00:00:5E:00:53:00';
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(value)) return '192.0.2.10';
    if (EMAIL.test(value)) return 'usuario@ejemplo.com';
    return `ejemplo-${key || 'texto'}`;
}

/** Tapa valores sin cambiar tipos. Listas de objetos: deja hasta 3 elementos; listas de números, completas. */
function sanitize(value, key = '') {
    if (Array.isArray(value)) {
        const allScalars = value.every((v) => v === null || typeof v !== 'object');
        const list = allScalars ? value : value.slice(0, 3);
        return list.map((v) => sanitize(v, key));
    }
    if (value && typeof value === 'object') {
        const out = {};
        // Mapas indexados por nombre de red (ej. qr_red): se renombran las claves.
        const byName = DYNAMIC_KEY_PARENTS.has(key);
        Object.entries(value).forEach(([k, v], i) => {
            const outKey = byName ? `red_${i + 1}` : k;
            out[outKey] = sanitize(v, outKey);
        });
        return out;
    }
    if (typeof value === 'string') {
        MAC.lastIndex = 0;
        EMAIL.lastIndex = 0;
        return maskString(key, value);
    }
    return value;
}

function describe(value, prefix, lines, warnings) {
    if (Array.isArray(value)) {
        lines.push(`${prefix}: array(${value.length})`);
        if (value.length === 0) warnings.push(`${prefix} vino vacía`);
        if (value.length > 0) describe(value[0], `${prefix}[0]`, lines, warnings);
        return;
    }
    if (value && typeof value === 'object') {
        lines.push(`${prefix}: object`);
        for (const [k, v] of Object.entries(value)) describe(v, `${prefix}.${k}`, lines, warnings);
        return;
    }
    lines.push(`${prefix}: ${value === null ? 'null' : typeof value}`);
}

function leerArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--solo-acciones') args.soloAcciones = true;
        else if (a === '--q') args.q = argv[++i];
        else if (a === '--mac') args.mac = argv[++i];
        else if (a === '--switch-mac') args.switchMac = argv[++i];
        else if (a === '--sitio') args.sitio = argv[++i];
        else if (a === '--rol') args.rol = argv[++i];
    }
    if (args.rol && args.rol !== 'administrador' && args.rol !== 'supervisor') {
        throw new Error('El --rol tiene que ser administrador o supervisor.');
    }
    return args;
}

/** POST a la API de acciones del panel. Solo acepta las acciones de ACCIONES_LECTURA. */
async function consultarAccion(cuerpo, rol) {
    if (!ACCIONES_LECTURA.has(cuerpo.accion)) throw new Error(`Acción no permitida en este script: ${cuerpo.accion}`);
    const token = getApiToken();
    if (!token) throw new Error('Falta VICTOR_BRAVO_API_TOKEN en el .env del backend.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(process.env.N8N_NETWORK_OPS_TIMEOUT_MS) || 30_000);
    try {
        const headers = {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'x-api-token': token,
            'x-usuario': sanitizeUsuario('muestras-sistema-tickets'),
        };
        if (rol === 'administrador' || rol === 'supervisor') headers['x-rol'] = rol;
        const res = await fetch(getAccionUrl(), {
            method: 'POST',
            headers,
            body: JSON.stringify(cuerpo),
            signal: controller.signal,
        });
        const text = await res.text();
        let body;
        try {
            body = JSON.parse(text);
        } catch {
            throw new Error(`Respuesta no JSON (HTTP ${res.status}): ${text.slice(0, 160)}`);
        }
        if (!res.ok || (body && body.ok === false)) {
            throw new Error(`HTTP ${res.status}: ${(body && body.msg) || 'sin mensaje'}`);
        }
        return body;
    } finally {
        clearTimeout(timer);
    }
}

/** Elige parámetros reales del inventario si no se pasaron por línea de comandos. */
function elegirParametros(args, inventario) {
    const lista = Array.isArray(inventario) ? inventario : [];
    const enLinea = (e) => String(e.estado || '').toLowerCase().startsWith('en l');
    const infra = new Set(['switch', 'ap', 'router']);
    const equipo =
        lista.find((e) => enLinea(e) && e.mac && e.nombre && !infra.has(e.tipo) && e.nombre.trim().length >= 3) ||
        lista.find((e) => e.mac && e.nombre);
    const sw = lista.find((e) => e.tipo === 'switch' && enLinea(e) && e.mac) || lista.find((e) => e.tipo === 'switch' && e.mac);
    return {
        q: args.q || (equipo ? equipo.nombre.trim().slice(0, 4) : null),
        mac: args.mac || (equipo ? equipo.mac : null),
        switchMac: args.switchMac || (sw ? sw.mac : null),
        sitio: args.sitio || (sw && sw.sitio) || 'Bacar',
    };
}

async function guardarAcciones(args, inventario, lines, warnings) {
    const rol = args.rol || null;
    const p = elegirParametros(args, inventario);
    const consultas = [
        ['red_buscar-q', p.q && { accion: 'red_buscar', q: p.q }, 'falta un texto para buscar (--q)'],
        ['red_buscar-mac', p.mac && { accion: 'red_buscar', mac: p.mac }, 'falta una MAC (--mac)'],
        ['switch', p.switchMac && { accion: 'switch', mac: p.switchMac, sitio: p.sitio }, 'no hay switch en el inventario (--switch-mac)'],
        ...LECTURAS_SIN_PARAMETROS.map((a) => [a, { accion: a }, '']),
    ];
    let fallas = 0;
    for (const [nombre, cuerpo, faltante] of consultas) {
        if (!cuerpo) {
            console.error(`SALTEADA accion ${nombre}: ${faltante}`);
            fallas += 1;
            continue;
        }
        try {
            const data = await consultarAccion(cuerpo, rol);
            const tapado = sanitize(data);
            fs.writeFileSync(path.join(RAW_DIR, `accion-${nombre}.json`), JSON.stringify({ pedido: cuerpo, respuesta: data }, null, 2));
            fs.writeFileSync(path.join(DOC_DIR, `accion-${nombre}.json`), JSON.stringify(tapado, null, 2));
            describe(data, `accion ${nombre}`, lines, warnings);
            lines.push('');
            console.log(`OK accion ${nombre}`);
            console.log(`----- accion-${nombre} (tapado) -----\n${JSON.stringify(tapado, null, 2)}\n`);
        } catch (err) {
            fallas += 1;
            console.error(`ERROR accion ${nombre}: ${err.message}`);
        }
    }
    return fallas;
}

async function main() {
    const args = leerArgs(process.argv.slice(2));
    fs.mkdirSync(RAW_DIR, { recursive: true });
    fs.mkdirSync(DOC_DIR, { recursive: true });
    const lines = [];
    const warnings = [];
    let failed = 0;
    let inventario = [];

    for (const recurso of ALLOWED_RECURSOS) {
        if (args.soloAcciones && recurso !== 'resumen') continue;
        try {
            const { data } = await fetchNetworkOpsResource(
                recurso,
                'muestras-sistema-tickets',
                args.rol || null
            );
            if (recurso === 'resumen') inventario = (data && data.inventario) || [];
            if (args.soloAcciones) continue;
            fs.writeFileSync(path.join(RAW_DIR, `${recurso}.json`), JSON.stringify(data, null, 2));
            fs.writeFileSync(path.join(DOC_DIR, `${recurso}.json`), JSON.stringify(sanitize(data), null, 2));
            describe(data, recurso, lines, warnings);
            lines.push('');
            console.log(`OK ${recurso}`);
        } catch (err) {
            failed += 1;
            console.error(`ERROR ${recurso}: ${err.code || ''} ${err.message}`);
        }
    }

    failed += await guardarAcciones(args, inventario, lines, warnings);

    if (warnings.length) lines.push('AVISOS:', ...warnings.map((w) => `- ${w}`));
    const archivoEstructura = args.soloAcciones ? 'estructura-acciones.txt' : 'estructura.txt';
    fs.writeFileSync(path.join(DOC_DIR, archivoEstructura), '\ufeff' + lines.join('\n'));
    console.log(`\nCrudos: ${RAW_DIR}\nTapados: ${DOC_DIR}`);
    if (warnings.length) console.log(`Listas vacías (pedir otra muestra): ${warnings.length}`);
    process.exit(failed ? 1 : 0);
}

main();
