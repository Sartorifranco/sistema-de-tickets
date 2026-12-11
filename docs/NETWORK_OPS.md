# Operaciones de red IT (Victor Bravo / n8n etapa 1)

Módulo de **solo lectura** para el área IT. El frontend nunca habla con n8n: el backend en `192.168.0.9` hace de proxy.

## Flujo

```
[Usuario IT en red interna/VPN]
        │  JWT + permiso monitoring.network_ops
        ▼
[Backend tickets :5040]  ──x-api-token + x-usuario──►  [n8n 192.168.0.8:5678/webhook/api/v1?recurso=…]
```

## Endpoints del backend

| Método | Ruta | Red interna | Descripción |
|--------|------|-------------|-------------|
| GET | `/api/network-ops/access` | no (informa) | ¿Puede ver el módulo? Devuelve IP y CIDR |
| GET | `/api/network-ops` | sí | Lista recursos |
| GET | `/api/network-ops/:recurso` | sí | `resumen` \| `red` \| `wifi` \| `seguridad` |

## Variables de entorno (`backend/.env`)

```env
N8N_NETWORK_OPS_BASE_URL=http://192.168.0.8:5678/webhook/api/v1
N8N_NETWORK_OPS_API_TOKEN=  # valor del archivo "API Victor Bravo - token tickets.txt"
# N8N_NETWORK_OPS_TIMEOUT_MS=12000
# NETWORK_OPS_ALLOWED_CIDRS=192.168.0.0/16,10.0.0.0/8,10.8.0.0/24,172.16.0.0/12
```

## Permiso y menú

- Permiso: `monitoring.network_ops` (asignable a admin/agente IT).
- Menú: **Operaciones de Red** (`/admin/red` o `/agent/red`), módulo `monitoring` habilitado.
- Super admin tiene acceso automático; al resto hay que otorgar el permiso.
- Desde fuera de la red interna/VPN la API responde `403 EXTERNAL_NETWORK` y la pantalla muestra el aviso.

## Avisos que abren tickets (etapa 2)

Pendiente del lado n8n. El contrato de alta ya existe:

`POST /api/integrations/bacarnet/tickets` con header `X-Api-Key` (ver mensaje de integración Bacarnet).
