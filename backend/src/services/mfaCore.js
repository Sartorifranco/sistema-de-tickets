/**
 * Lógica pura de doble factor TOTP (sin base de datos).
 * Usada por mfaService y por scripts/test-mfa.js.
 */

const crypto = require('crypto');
const { authenticator } = require('otplib');
const { PERMISSION_KEYS } = require('../constants/permissions');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const TOTP_STEP = 30;
const TOTP_DIGITS = 6;
const TOTP_WINDOW = 1;
const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const RECOVERY_CODE_COUNT = 10;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MFA_ISSUER = 'Sistema de Tickets Bacar';

authenticator.options = {
    algorithm: 'sha1',
    digits: TOTP_DIGITS,
    step: TOTP_STEP,
    window: 0,
};

function parseMfaEncryptionKey(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === '') {
        return null;
    }
    let buf;
    try {
        buf = Buffer.from(String(raw).trim(), 'base64');
    } catch {
        return null;
    }
    if (buf.length !== 32) return null;
    return buf;
}

function isMfaEncryptionConfigured(envValue = process.env.MFA_ENCRYPTION_KEY) {
    return parseMfaEncryptionKey(envValue) !== null;
}

function getMfaEncryptionKeyOrThrow(envValue = process.env.MFA_ENCRYPTION_KEY) {
    const key = parseMfaEncryptionKey(envValue);
    if (!key) {
        const err = new Error('El doble factor no está configurado en el servidor.');
        err.statusCode = 503;
        err.code = 'MFA_NOT_CONFIGURED';
        throw err;
    }
    return key;
}

function mfaNotConfiguredError() {
    const err = new Error('El doble factor no está configurado en el servidor.');
    err.statusCode = 503;
    err.code = 'MFA_NOT_CONFIGURED';
    return err;
}

function encryptSecret(plaintext, keyBuffer) {
    const key = Buffer.isBuffer(keyBuffer) ? keyBuffer : getMfaEncryptionKeyOrThrow(keyBuffer);
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
    const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, enc]).toString('base64');
}

function decryptSecret(ciphertextB64, keyBuffer) {
    const key = Buffer.isBuffer(keyBuffer) ? keyBuffer : getMfaEncryptionKeyOrThrow(keyBuffer);
    const buf = Buffer.from(String(ciphertextB64), 'base64');
    if (buf.length < IV_LENGTH + AUTH_TAG_LENGTH + 1) {
        throw new Error('Secreto MFA cifrado inválido.');
    }
    const iv = buf.subarray(0, IV_LENGTH);
    const tag = buf.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
    const data = buf.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function generateTotpSecret() {
    return authenticator.generateSecret();
}

function buildOtpauthUrl(email, secret, issuer = MFA_ISSUER) {
    return authenticator.keyuri(String(email || '').trim(), issuer, secret);
}

/**
 * Verifica un código TOTP con tolerancia ±1 paso.
 * Rechaza replay del mismo paso (lastStep).
 */
function verifyTotpCode(secret, code, { lastStep = null, now = Date.now(), window = TOTP_WINDOW } = {}) {
    const token = String(code || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(token)) {
        return { valid: false, reason: 'FORMAT' };
    }

    const currentStep = Math.floor(now / 1000 / TOTP_STEP);
    const savedOptions = { ...authenticator.options };

    try {
        for (let delta = -window; delta <= window; delta += 1) {
            const candidateStep = currentStep + delta;
            const epochMs = candidateStep * TOTP_STEP * 1000;
            authenticator.options = {
                ...savedOptions,
                epoch: epochMs,
                window: 0,
                step: TOTP_STEP,
                digits: TOTP_DIGITS,
                algorithm: 'sha1',
            };
            const expected = authenticator.generate(secret);
            const expBuf = Buffer.from(String(expected));
            const tokBuf = Buffer.from(token);
            if (expBuf.length !== tokBuf.length) continue;
            if (!crypto.timingSafeEqual(expBuf, tokBuf)) continue;

            // Un código de un paso igual o anterior al último usado no vale (anti-replay).
            if (lastStep != null && candidateStep <= Number(lastStep)) {
                return { valid: false, reason: 'REPLAY' };
            }
            return { valid: true, step: candidateStep };
        }
    } finally {
        authenticator.options = savedOptions;
    }

    return { valid: false, reason: 'INVALID' };
}

function generateRecoveryCode() {
    const pick = (n) => {
        let out = '';
        const bytes = crypto.randomBytes(n);
        for (let i = 0; i < n; i += 1) {
            out += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
        }
        return out;
    };
    return `${pick(5)}-${pick(5)}`;
}

function generateRecoveryCodes(count = RECOVERY_CODE_COUNT) {
    const codes = [];
    const seen = new Set();
    while (codes.length < count) {
        const code = generateRecoveryCode();
        if (seen.has(code)) continue;
        seen.add(code);
        codes.push(code);
    }
    return codes;
}

function normalizeRecoveryCode(code) {
    return String(code || '')
        .trim()
        .toUpperCase()
        .replace(/\s+/g, '');
}

function isValidRecoveryCodeFormat(code) {
    return /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}$/.test(
        normalizeRecoveryCode(code)
    );
}

function hashRecoveryCode(code) {
    return crypto.createHash('sha256').update(normalizeRecoveryCode(code), 'utf8').digest('hex');
}

function hashRecoveryCodes(codes) {
    return codes.map((c) => hashRecoveryCode(c));
}

function findAndConsumeRecoveryCode(code, hashes) {
    if (!Array.isArray(hashes) || hashes.length === 0) return { ok: false, remaining: hashes || [] };
    const candidate = hashRecoveryCode(code);
    const candidateBuf = Buffer.from(candidate, 'hex');
    let matchIndex = -1;
    for (let i = 0; i < hashes.length; i += 1) {
        const h = String(hashes[i] || '');
        if (h.length !== candidateBuf.length * 2) continue;
        const hb = Buffer.from(h, 'hex');
        if (hb.length !== candidateBuf.length) continue;
        if (crypto.timingSafeEqual(hb, candidateBuf)) {
            matchIndex = i;
            break;
        }
    }
    if (matchIndex < 0) {
        return { ok: false, remaining: hashes };
    }
    const remaining = hashes.filter((_, i) => i !== matchIndex);
    return { ok: true, remaining };
}

function isMfaLocked(lockedUntil, now = new Date()) {
    if (!lockedUntil) return false;
    const until = lockedUntil instanceof Date ? lockedUntil : new Date(lockedUntil);
    if (Number.isNaN(until.getTime())) return false;
    return until.getTime() > now.getTime();
}

function applyFailedAttempt(failedAttempts, lockedUntil, now = new Date()) {
    if (isMfaLocked(lockedUntil, now)) {
        return {
            failedAttempts: failedAttempts || 0,
            lockedUntil: lockedUntil instanceof Date ? lockedUntil : new Date(lockedUntil),
            justLocked: false,
            alreadyLocked: true,
        };
    }
    const next = (Number(failedAttempts) || 0) + 1;
    if (next >= MAX_FAILED_ATTEMPTS) {
        const until = new Date(now.getTime() + LOCK_MINUTES * 60 * 1000);
        return { failedAttempts: next, lockedUntil: until, justLocked: true, alreadyLocked: false };
    }
    return { failedAttempts: next, lockedUntil: null, justLocked: false, alreadyLocked: false };
}

function clearFailedAttempts() {
    return { failedAttempts: 0, lockedUntil: null };
}

/**
 * Misma regla que userHasPermission(..., MONITORING_NETWORK_OPS), sin tocar la BD.
 */
function userRequiresMfa(user) {
    if (!user) return false;
    if (user.is_super_admin) return true;
    if (user.role !== 'admin' && user.role !== 'agent') return false;
    const list = user.permissions || [];
    return list.includes(PERMISSION_KEYS.MONITORING_NETWORK_OPS);
}

function parseRecoveryCodesJson(value) {
    if (value == null) return [];
    if (Array.isArray(value)) return value.map(String);
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value);
            return Array.isArray(parsed) ? parsed.map(String) : [];
        } catch {
            return [];
        }
    }
    return [];
}

function isMfaEnabledRow(row) {
    return Boolean(row && row.enabled_at);
}

module.exports = {
    TOTP_STEP,
    TOTP_WINDOW,
    MAX_FAILED_ATTEMPTS,
    LOCK_MINUTES,
    RECOVERY_CODE_COUNT,
    MFA_ISSUER,
    RECOVERY_ALPHABET,
    parseMfaEncryptionKey,
    isMfaEncryptionConfigured,
    getMfaEncryptionKeyOrThrow,
    mfaNotConfiguredError,
    encryptSecret,
    decryptSecret,
    generateTotpSecret,
    buildOtpauthUrl,
    verifyTotpCode,
    generateRecoveryCode,
    generateRecoveryCodes,
    normalizeRecoveryCode,
    isValidRecoveryCodeFormat,
    hashRecoveryCode,
    hashRecoveryCodes,
    findAndConsumeRecoveryCode,
    isMfaLocked,
    applyFailedAttempt,
    clearFailedAttempts,
    userRequiresMfa,
    parseRecoveryCodesJson,
    isMfaEnabledRow,
};
