# Doble factor (TOTP) — Operaciones de Red

Solo quien tiene el permiso `monitoring.network_ops` (y los super admin, que lo tienen automáticamente) necesita una sesión verificada con TOTP para usar `/api/network-ops/*` (excepto `GET /access`).

El resto del sistema no cambia. La app del celular puede iniciar sesión sin `mfaCapable`: recibe tokens con `mfa: false` y **no** entra a Operaciones de Red.

## Cómo funciona

1. Login con contraseña. Si el cliente manda `mfaCapable: true`, el usuario requiere MFA y ya lo tiene activado → respuesta `200 { mfaRequired: true, mfaToken }` (sin tokens).
2. El cliente pide el código de la app autenticadora (o un código de respaldo) y llama a `POST /api/auth/mfa/verify`.
3. Los JWT llevan `mfa: true` solo si esa sesión se verificó. El refresh copia el flag al nuevo access token.
4. Alta: `POST /api/auth/mfa/setup` (pide contraseña) → QR / secreto → `POST /api/auth/mfa/enable` con un código válido → códigos de respaldo (solo esa vez) y tokens con `mfa: true`.

## Rutas

| Método | Ruta | Auth | Descripción |
|--------|------|------|-------------|
| POST | `/api/auth/mfa/verify` | no (mfaToken) | Cierra el login pendiente |
| GET | `/api/auth/mfa/status` | sesión | `{ required, enabled, sessionVerified, recoveryCodesLeft }` |
| POST | `/api/auth/mfa/setup` | sesión + password | Alta pendiente + QR |
| POST | `/api/auth/mfa/enable` | sesión + code | Activa MFA |
| POST | `/api/users/:id/mfa/reset` | solo super admin | Borra el MFA de otro usuario |
| GET | `/api/network-ops/access` | permiso | Incluye `{ mfa: { required, enabled, sessionVerified } }` sin exigir MFA |

Códigos útiles: `MFA_REQUIRED`, `MFA_SETUP_REQUIRED`, `MFA_LOCKED` (429), `MFA_NOT_CONFIGURED` (503), `MFA_ALREADY_ENABLED` (409).

## Resetear a alguien

Un **super admin** hace `POST /api/users/:id/mfa/reset` (no puede resetearse a sí mismo). Se borra la fila de `user_mfa`; esa persona vuelve a hacer setup.

## Configuración

En `backend/.env`:

```env
MFA_ENCRYPTION_KEY=   # 32 bytes en base64; ver comentario en .env.example
```

Migración: `node scripts/run-user-mfa-migration.js`

## App del celular

Si no envía `mfaCapable: true`, el login es el de siempre (`mfa: false`). Puede usar tickets y el resto; Operaciones de Red responde `403 MFA_REQUIRED` o `MFA_SETUP_REQUIRED` hasta que inicie sesión desde un cliente que complete el doble factor.
