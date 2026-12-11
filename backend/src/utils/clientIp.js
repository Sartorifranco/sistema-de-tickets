/**
 * Resolución de IP del cliente detrás de Caddy/proxy y chequeo de red interna/VPN.
 */

function normalizeIp(raw) {
    if (!raw) return null;
    let ip = String(raw).trim();
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    if (ip === '::1') ip = '127.0.0.1';
    return ip || null;
}

function getClientIp(req) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
        const first = forwarded.split(',')[0];
        const normalized = normalizeIp(first);
        if (normalized) return normalized;
    }
    if (Array.isArray(forwarded) && forwarded[0]) {
        const normalized = normalizeIp(forwarded[0]);
        if (normalized) return normalized;
    }
    return normalizeIp(req.ip || req.socket?.remoteAddress);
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

function isInternalNetworkRequest(req) {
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
