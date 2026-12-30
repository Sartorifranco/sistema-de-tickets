/**
 * Tests de doble factor (TOTP) sin base de datos.
 * Uso: npm run test:mfa
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { authenticator } = require('otplib');

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function section(name) {
    console.log(`\n--- ${name} ---`);
}

async function main() {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-mfa-unit-tests';

    const keyA = crypto.randomBytes(32);
    const keyB = crypto.randomBytes(32);
    const keyAB64 = keyA.toString('base64');
    process.env.MFA_ENCRYPTION_KEY = keyAB64;

    // mfaCore: funciones puras sin tocar MySQL
    const mfa = require('../src/services/mfaCore');
    const tokens = require('../src/utils/authTokens');

    // --- Cifrado ---
    section('Cifrado AES-256-GCM');
    assert(mfa.isMfaEncryptionConfigured(keyAB64), 'clave válida detectada');
    assert(!mfa.isMfaEncryptionConfigured(''), 'clave vacía inválida');
    assert(!mfa.isMfaEncryptionConfigured(crypto.randomBytes(16).toString('base64')), 'clave de 16 bytes inválida');

    const plain = 'JBSWY3DPEHPK3PXP';
    const enc = mfa.encryptSecret(plain, keyA);
    const dec = mfa.decryptSecret(enc, keyA);
    assert(dec === plain, 'descifrado OK');

    let failedOtherKey = false;
    try {
        mfa.decryptSecret(enc, keyB);
    } catch {
        failedOtherKey = true;
    }
    assert(failedOtherKey, 'descifrado con otra clave debe fallar');
    console.log('OK cifrado/descifrado');

    // --- TOTP ---
    section('TOTP');
    const secret = mfa.generateTotpSecret();
    const now = Date.now();
    const step = mfa.TOTP_STEP;
    const currentStep = Math.floor(now / 1000 / step);

    const saved = { ...authenticator.options };
    authenticator.options = { ...saved, epoch: currentStep * step * 1000, window: 0, step, digits: 6, algorithm: 'sha1' };
    const validCode = authenticator.generate(secret);
    authenticator.options = saved;

    const ok = mfa.verifyTotpCode(secret, validCode, { now, window: 1 });
    assert(ok.valid === true && ok.step === currentStep, 'TOTP válido aceptado');

    const bad = mfa.verifyTotpCode(secret, '000000', { now, window: 1 });
    assert(bad.valid === false, 'TOTP inválido rechazado');

    const replay = mfa.verifyTotpCode(secret, validCode, { now, lastStep: currentStep, window: 1 });
    assert(replay.valid === false && replay.reason === 'REPLAY', 'paso repetido rechazado');

    // ±1 paso
    authenticator.options = { ...saved, epoch: (currentStep - 1) * step * 1000, window: 0, step, digits: 6, algorithm: 'sha1' };
    const codeMinus1 = authenticator.generate(secret);
    authenticator.options = { ...saved, epoch: (currentStep + 1) * step * 1000, window: 0, step, digits: 6, algorithm: 'sha1' };
    const codePlus1 = authenticator.generate(secret);
    authenticator.options = { ...saved, epoch: (currentStep - 2) * step * 1000, window: 0, step, digits: 6, algorithm: 'sha1' };
    const codeMinus2 = authenticator.generate(secret);
    authenticator.options = { ...saved, epoch: (currentStep + 2) * step * 1000, window: 0, step, digits: 6, algorithm: 'sha1' };
    const codePlus2 = authenticator.generate(secret);
    authenticator.options = saved;

    assert(mfa.verifyTotpCode(secret, codeMinus1, { now, window: 1 }).valid, '−1 paso aceptado');
    assert(mfa.verifyTotpCode(secret, codePlus1, { now, window: 1 }).valid, '+1 paso aceptado');
    assert(!mfa.verifyTotpCode(secret, codeMinus2, { now, window: 1 }).valid, '−2 pasos rechazado');
    assert(!mfa.verifyTotpCode(secret, codePlus2, { now, window: 1 }).valid, '+2 pasos rechazado');
    console.log('OK TOTP');

    // --- Códigos de respaldo ---
    section('Códigos de respaldo');
    const codes = mfa.generateRecoveryCodes(10);
    assert(codes.length === 10, '10 códigos');
    for (const c of codes) {
        assert(mfa.isValidRecoveryCodeFormat(c), `formato ${c}`);
    }
    const hashes = mfa.hashRecoveryCodes(codes);
    const first = mfa.findAndConsumeRecoveryCode(codes[0], hashes);
    assert(first.ok === true, 'código propio aceptado');
    assert(first.remaining.length === 9, 'queda uno menos');
    const again = mfa.findAndConsumeRecoveryCode(codes[0], first.remaining);
    assert(again.ok === false, 'mismo código no sirve dos veces');
    const alien = mfa.findAndConsumeRecoveryCode('AAAAA-BBBBB', hashes);
    assert(alien.ok === false, 'código ajeno rechazado');
    console.log('OK recovery codes');

    // --- Bloqueo ---
    section('Bloqueo');
    let attempts = 0;
    let lockedUntil = null;
    let justLocked = false;
    for (let i = 0; i < mfa.MAX_FAILED_ATTEMPTS; i += 1) {
        const r = mfa.applyFailedAttempt(attempts, lockedUntil);
        attempts = r.failedAttempts;
        lockedUntil = r.lockedUntil;
        justLocked = r.justLocked;
    }
    assert(justLocked === true, 'bloquea al 5.º error');
    assert(mfa.isMfaLocked(lockedUntil), 'queda locked');
    const whileLocked = mfa.applyFailedAttempt(attempts, lockedUntil);
    assert(whileLocked.alreadyLocked === true, 'sigue bloqueado');
    const cleared = mfa.clearFailedAttempts();
    assert(cleared.failedAttempts === 0 && cleared.lockedUntil === null, 'éxito limpia intentos');
    console.log('OK bloqueo');

    // --- userRequiresMfa ---
    section('userRequiresMfa');
    assert(
        mfa.userRequiresMfa({ is_super_admin: true, role: 'admin', permissions: [] }) === true,
        'super admin requiere MFA'
    );
    assert(
        mfa.userRequiresMfa({
            is_super_admin: false,
            role: 'admin',
            permissions: ['monitoring.network_ops'],
        }) === true,
        'admin con permiso requiere MFA'
    );
    assert(
        mfa.userRequiresMfa({
            is_super_admin: false,
            role: 'admin',
            permissions: ['tickets.view'],
        }) === false,
        'admin sin permiso no requiere MFA'
    );
    assert(
        mfa.userRequiresMfa({
            is_super_admin: false,
            role: 'client',
            permissions: ['monitoring.network_ops'],
        }) === false,
        'cliente no requiere MFA aunque liste el permiso'
    );
    console.log('OK userRequiresMfa');

    // --- Refresh copia mfa ---
    section('Refresh copia mfa');
    const user = { id: 42, role: 'admin', company_id: 1, department_id: 2 };
    const refreshTrue = tokens.signRefreshToken(user, true);
    const decodedTrue = jwt.verify(refreshTrue, process.env.JWT_SECRET);
    assert(tokens.mfaFromRefreshDecoded(decodedTrue) === true, 'mfa true desde refresh');
    const accessTrue = tokens.signAccessToken(user, tokens.mfaFromRefreshDecoded(decodedTrue));
    assert(jwt.verify(accessTrue, process.env.JWT_SECRET).mfa === true, 'access hereda mfa true');

    const refreshFalse = tokens.signRefreshToken(user, false);
    const decodedFalse = jwt.verify(refreshFalse, process.env.JWT_SECRET);
    assert(tokens.mfaFromRefreshDecoded(decodedFalse) === false, 'mfa false desde refresh');
    const accessFalse = tokens.signAccessToken(user, tokens.mfaFromRefreshDecoded(decodedFalse));
    assert(jwt.verify(accessFalse, process.env.JWT_SECRET).mfa === false, 'access hereda mfa false');
    console.log('OK refresh mfa');

    console.log('\nTodos los tests MFA pasaron.\n');
    process.exit(0);
}

main().catch((err) => {
    console.error('\nFAIL:', err.message);
    process.exit(1);
});
