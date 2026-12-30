/**
 * Cómo autenticarse con MySQL 8 (usuario con caching_sha2_password).
 *
 * Después de reiniciar MySQL, el primer login necesita mandar la contraseña completa:
 * eso exige una conexión cifrada (TLS) o pedirle a MySQL su clave pública.
 * mysql2 3.27 ya no pide esa clave sin permiso, así que tras un reinicio fallaba con
 * "Server requested authentication using caching_sha2_password...".
 *
 * Por defecto usamos TLS (MySQL 8 lo trae activado con certificados propios).
 * MySQL está en el mismo servidor, por eso no se valida el certificado autogenerado.
 *
 * Variables opcionales en backend/.env:
 *   DB_SSL=false                        → sin TLS (solo si ese MySQL no tiene TLS)
 *   DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true  → con DB_SSL=false, permite pedir la clave pública
 */
function mysqlSecurityOptions() {
    const ssl = String(process.env.DB_SSL || 'true').trim().toLowerCase();
    if (ssl === 'false' || ssl === '0') {
        const allow = String(process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL || '').trim().toLowerCase();
        return allow === 'true' || allow === '1' ? { allowPublicKeyRetrieval: true } : {};
    }
    return { ssl: { rejectUnauthorized: false } };
}

module.exports = { mysqlSecurityOptions };
