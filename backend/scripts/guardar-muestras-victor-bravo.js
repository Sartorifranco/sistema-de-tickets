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
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const fs = require('fs');
const path = require('path');
const { ALLOWED_RECURSOS, fetchNetworkOpsResource } = require('../src/services/networkOpsService');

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

function maskString(key, value) {
    if (value.trim() === '') return value;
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

async function main() {
    fs.mkdirSync(RAW_DIR, { recursive: true });
    fs.mkdirSync(DOC_DIR, { recursive: true });
    const lines = [];
    const warnings = [];
    let failed = 0;

    for (const recurso of ALLOWED_RECURSOS) {
        try {
            const { data } = await fetchNetworkOpsResource(recurso, 'muestras-sistema-tickets');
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

    if (warnings.length) lines.push('AVISOS:', ...warnings.map((w) => `- ${w}`));
    fs.writeFileSync(path.join(DOC_DIR, 'estructura.txt'), '\ufeff' + lines.join('\n'));
    console.log(`\nCrudos: ${RAW_DIR}\nTapados: ${DOC_DIR}`);
    if (warnings.length) console.log(`Listas vacías (pedir otra muestra): ${warnings.length}`);
    process.exit(failed ? 1 : 0);
}

main();
