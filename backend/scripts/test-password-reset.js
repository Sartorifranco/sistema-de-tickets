/**
 * Tests de restablecimiento de contraseña sin base de datos.
 * Uso: npm run test:password-reset
 */
const {
    hashResetToken,
    generateResetToken,
    isPasswordStrongEnough,
    getResetTokenExpiresAt,
    isResetTokenExpired,
    isTokenIssuedBeforePasswordChange,
    createPasswordResetRateLimiter,
    RESET_TOKEN_BYTES,
    MIN_PASSWORD_LENGTH,
    RATE_LIMIT_MAX_PER_EMAIL,
    RATE_LIMIT_MAX_PER_IP,
} = require('../src/services/passwordResetCore');

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

function section(name) {
    console.log(`\n--- ${name} ---`);
}

function main() {
    section('Generación y hash del token');
    const a = generateResetToken();
    assert(typeof a.token === 'string' && a.token.length === RESET_TOKEN_BYTES * 2, 'token hex de 32 bytes');
    assert(/^[0-9a-f]+$/i.test(a.token), 'token es hex');
    assert(a.tokenHash === hashResetToken(a.token), 'hash coincide con SHA-256 del token');
    assert(a.tokenHash.length === 64, 'hash CHAR(64)');
    assert(a.tokenHash !== a.token, 'solo se guarda el hash, no el token en claro');

    const b = generateResetToken();
    assert(a.token !== b.token, 'tokens distintos');
    assert(hashResetToken(a.token) !== hashResetToken(b.token), 'hashes distintos');
    console.log('OK generación/hash');

    section('Vencimiento');
    const now = Date.now();
    const expires = getResetTokenExpiresAt(now);
    assert(expires instanceof Date, 'expiresAt es Date');
    assert(!isResetTokenExpired(expires, now + 1000), 'aún válido un segundo después');
    assert(isResetTokenExpired(expires, expires.getTime()), 'vencido en el instante exacto');
    assert(isResetTokenExpired(expires, now + 31 * 60 * 1000), 'vencido a los 31 min');
    assert(isResetTokenExpired(null, now), 'sin expires_at → vencido');
    assert(isResetTokenExpired('fecha-invalida', now), 'fecha inválida → vencido');
    console.log('OK vencimiento');

    section('Regla de contraseña');
    assert(!isPasswordStrongEnough(''), 'vacía rechazada');
    assert(!isPasswordStrongEnough('1234567'), '7 caracteres rechazados');
    assert(isPasswordStrongEnough('12345678'), '8 caracteres OK');
    assert(isPasswordStrongEnough('abcdefgh'), '8 letras OK');
    assert(!isPasswordStrongEnough(null), 'null rechazado');
    assert(MIN_PASSWORD_LENGTH === 8, 'mínimo documentado = 8');
    console.log('OK regla de contraseña');

    section('Límite por correo / IP');
    const limiter = createPasswordResetRateLimiter({
        windowMs: 60 * 60 * 1000,
        maxPerEmail: RATE_LIMIT_MAX_PER_EMAIL,
        maxPerIp: RATE_LIMIT_MAX_PER_IP,
    });

    for (let i = 0; i < RATE_LIMIT_MAX_PER_EMAIL; i += 1) {
        const r = limiter.checkAndConsume('user@example.com', '10.0.0.1');
        assert(r.allowed === true, `pedido email #${i + 1} permitido`);
    }
    const blockedEmail = limiter.checkAndConsume('user@example.com', '10.0.0.1');
    assert(blockedEmail.allowed === false && blockedEmail.reason === 'email', '4.º pedido mismo correo bloqueado');

    const otherEmail = limiter.checkAndConsume('otro@example.com', '10.0.0.2');
    assert(otherEmail.allowed === true, 'otro correo sigue permitido');

    limiter.reset();
    for (let i = 0; i < RATE_LIMIT_MAX_PER_IP; i += 1) {
        const r = limiter.checkAndConsume(`u${i}@example.com`, '203.0.113.9');
        assert(r.allowed === true, `pedido IP #${i + 1} permitido`);
    }
    const blockedIp = limiter.checkAndConsume('extra@example.com', '203.0.113.9');
    assert(blockedIp.allowed === false && blockedIp.reason === 'ip', '11.º pedido misma IP bloqueado');
    console.log('OK rate limit');

    section('iat vs password_changed_at');
    const changedAt = new Date('2026-06-01T12:00:00.000Z');
    const changedSec = Math.floor(changedAt.getTime() / 1000);

    assert(
        isTokenIssuedBeforePasswordChange(changedSec - 10, changedAt) === true,
        'token 10 s antes del cambio → inválido'
    );
    assert(
        isTokenIssuedBeforePasswordChange(changedSec - 3, changedAt) === true,
        'token 3 s antes (fuera del margen de 2 s) → inválido'
    );
    assert(
        isTokenIssuedBeforePasswordChange(changedSec - 1, changedAt) === false,
        'token 1 s antes (dentro del margen de 2 s) → válido'
    );
    assert(
        isTokenIssuedBeforePasswordChange(changedSec, changedAt) === false,
        'token en el mismo segundo → válido'
    );
    assert(
        isTokenIssuedBeforePasswordChange(changedSec + 5, changedAt) === false,
        'token después del cambio → válido'
    );
    assert(
        isTokenIssuedBeforePasswordChange(changedSec - 100, null) === false,
        'sin password_changed_at → no invalida'
    );
    assert(
        isTokenIssuedBeforePasswordChange(changedSec - 100, undefined) === false,
        'undefined password_changed_at → no invalida'
    );
    console.log('OK iat vs password_changed_at');

    console.log('\nTodos los tests de password-reset pasaron.');
}

try {
    main();
} catch (err) {
    console.error('\nFALLÓ:', err.message);
    process.exit(1);
}
