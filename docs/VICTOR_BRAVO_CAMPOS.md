# API Victor Bravo: campos que pueden venir vacíos o en null

Lo confirmó el equipo de n8n el 2026-12-14. Complementa las muestras tapadas que genera
`backend/scripts/guardar-muestras-victor-bravo.js` (en el servidor, `docs/victor-bravo-muestras/`).
Todos los valores de abajo son de ejemplo.

## Recursos
- `resumen` y `red` devuelven exactamente lo mismo, a propósito: el panel usa ese conjunto para
  las pestañas Resumen y Red. Basta con pedir `resumen` una vez y usarlo para las dos.
- `wifi` y `seguridad` son distintos.

## Listas que pueden venir vacías
Vienen vacías cuando no hay casos.

`wifi.redes[].sin_autorizar[]`
```json
{ "mac": "AA-BB-CC-DD-EE-FF", "nombre": "Cámara depósito", "host": "android-1a2b", "sin_nombre": false, "ip": "192.0.2.45", "privada": true, "ap": "AP-ejemplo" }
```

`wifi.pendientes[]`
```json
{ "id": 123, "mac": "AA-BB-CC-DD-EE-FF", "ssid": "red-visitas", "nombre": "Nombre Apellido", "equipo": "Notebook", "detalle": "", "fecha": "2026-12-14T15:30:00.000Z" }
```

Las MAC pueden venir con guiones (`AA-BB-...`).

## Campos que pueden venir en null

| Campo | Cuando trae dato | null significa |
|---|---|---|
| `alertas[].ticket_id` | número entero: id del ticket que abrió n8n | la alerta no tiene ticket |
| `vpn[].vence` | texto ISO (`2026-12-31T00:00:00.000Z`) | el acceso VPN no vence |
| `wifi.consumo[].top[].reg` | objeto (ver abajo) | el equipo nunca se registró |
| `seguridad.equipos[].wazuh` | objeto (ver abajo) | el equipo no tiene agente Wazuh |
| `usuarios_full` | — | siempre null para tickets: solo se llena para administradores del panel |

`reg`: `{ nombre, fecha, estado, equipo, detalle, vigente }`
- `estado`: `pendiente` | `visita` | `vencido` | `activo`
- `detalle`: solo viene lleno si `estado` es `visita` o `vencido`
- `vigente`: boolean, si el equipo sigue con acceso hoy

`wazuh`: `{ id, nombre, estado, so, version, ultimo }`
- `estado`: `active` | `disconnected` | `never_connected`
- `ultimo`: fecha del último latido
