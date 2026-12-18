/**
 * Resolución de IP del cliente detrás de Caddy/proxy y chequeo de red interna/VPN.
 *
 * X-Forwarded-For lo puede escribir cualquiera: solo se tiene en cuenta si el pedido
 * llegó desde un proxy de confianza (Caddy en este mismo servidor), y se recorre de
 * derecha a izquierda (lo que agregó el proxy, no lo que mandó el cliente).
 */
const os = require('os');

function normalizeIp(raw) {
    if (!raw) return null;
    let ip = String(raw).trim();
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    if (ip === '::1') ip = '127.0.0.1';
    return ip || null;
}

/**
 * Proxies de confianza: loopback, las IP de este servidor (Caddy corre acá y puede
 * reenviar a localhost o a la IP de la LAN) y las de NETWORK_OPS_TRUSTED_PROXIES.
 */
function getTrustedProxies() {
    const set = new Set(['127.0.0.1']);
    const ifaces = os.networkInterfaces();
    for (const list of Object.values(ifaces)) {
        for (const iface of list || []) {
            const ip = normalizeIp(iface.address);
            if (ip) set.add(ip);
        }
    }
    String(process.env.NETWORK_OPS_TRUSTED_PROXIES || '')
        .split(',')
        .map((s) => normalizeIp(s))
        .filter(Boolean)
        .forEach((ip) => set.add(ip));
    return set;
}

function getClientIp(req) {
    const socketIp = normalizeIp(req.socket?.remoteAddress || req.connection?.remoteAddress);
    const trusted = getTrustedProxies();
    if (!socketIp || !trusted.has(socketIp)) {
        // Conexión directa (sin pasar por Caddy): se ignora X-Forwarded-For.
        return socketIp;
    }

    const raw = req.headers['x-forwarded-for'];
    const header = Array.isArray(raw) ? raw.join(',') : String(raw || '');
    const hops = header
        .split(',')
        .map((s) => normalizeIp(s))
        .filter(Boolean);
    for (let i = hops.length - 1; i >= 0; i -= 1) {
        if (!trusted.has(hops[i])) return hops[i];
    }
    // Sin encabezado o todo de confianza: el pedido sale de este mismo servidor.
    return socketIp;
}

/** Convierte "192.168.0.0/16" o IP suelta a { network, maskBits }. */
function parseCidr(cidr) {
    const raw = String(cidr || '').trim();
    if (!raw) return null;
    const [ipPart, bitsPart] = raw.split('/');
    const ip = normalizeIp(ipPart);
    if (!ip || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return null;
    const bits = bitsPart == null || bitsPart === '' ? 32 : parseInt(bitsPart, 10);
    if (Number.isNaN(bits) || bits < 0 || bits > 32) return null;
    return { ip, bits };
}

function ipToInt(ip) {
    return ip.split('.').reduce((acc, oct) => (acc << 8) + (parseInt(oct, 10) & 255), 0) >>> 0;
}

function ipInCidr(ip, cidr) {
    const parsed = parseCidr(cidr);
    if (!parsed) return false;
    const client = normalizeIp(ip);
    if (!client || !/^\d+\.\d+\.\d+\.\d+$/.test(client)) return false;
    const mask = parsed.bits === 0 ? 0 : (0xffffffff << (32 - parsed.bits)) >>> 0;
    return (ipToInt(client) & mask) === (ipToInt(parsed.ip) & mask);
}

function getAllowedCidrs() {
    const raw = (process.env.NETWORK_OPS_ALLOWED_CIDRS || '192.168.0.0/16,10.0.0.0/8,10.8.0.0/24,172.16.0.0/12').trim();
    return raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

/**
 * NETWORK_OPS_ALLOWED_CIDRS=* desactiva el control de red: se acepta cualquier origen
 * (el acceso queda limitado por el permiso y el doble factor).
 */
function isInternalNetworkRequest(req) {
    if (getAllowedCidrs().includes('*')) return true;
    const ip = getClientIp(req);
    if (!ip) return false;
    if (ip === '127.0.0.1') return true;
    return getAllowedCidrs().some((cidr) => ipInCidr(ip, cidr));
}

module.exports = {
    getClientIp,
    isInternalNetworkRequest,
    getAllowedCidrs,
    ipInCidr,
};
