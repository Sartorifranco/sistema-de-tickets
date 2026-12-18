# Operaciones de Red: acciones del panel (Victor Bravo) y plan de réplica

Fuente: catálogo del compañero (Claude Doc "Panel de Seguridad: catálogo de acciones para tickets", 2026-12-16) y la copia del diseño del panel (`docs/privado/panel-victor-bravo-diseno.html`, fuera de git). Campos de respuesta: usar solo los confirmados con una respuesta real.

## Cómo se llama
- `POST {N8N_NETWORK_OPS_BASE_URL}/accion` con `x-api-token` (token de tickets) y header `x-usuario`. Cuerpo JSON con `accion` y parámetros (Wi-Fi sigue con `op`).
- Errores: `{ ok: false, msg }` con HTTP 400 (pedido inválido), 403 (sin permiso para el token) o 429 (límite).
- Cada acción la habilita el compañero para el token de tickets, una por una.

## Decisión
Replicar en tickets todo el panel (9 pestañas, 27 acciones), credenciales incluidas. No volver a pedir el doble factor para acciones sensibles (decisión del usuario, 2026-12-17).

## Etapas
| Etapa | Acciones | Estado |
|---|---|---|
| 1. Alertas | `alerta` (id, estado: Nueva / En revisión / Resuelta / Falso positivo, notas), `detalle` (id), `alerta_reavisar` (id); Wi-Fi `codigo_nuevo` | Hecha y probada (2026-12-18, alerta 134 / ticket 2845), con auto-asignación del ticket a quien cambia la alerta. Falta del compañero: que las alertas reales encuentren su ticket (se abren con clave `wazuh|…` y el panel busca `alerta|…`). |
| 2. Red | `red_buscar` (q o mac), `switch` (mac, sitio), `red_equipo` (id, nombre, nota, vigilado) | Aprobada por Mauro. Falta que el compañero las habilite y mande respuestas reales. |
| 3. Wi-Fi, bloqueos, aislar | `wifi` (op: bloquear, desbloquear, limite, autorizar, quitar), `bloqueo`, `desbloquear`, `filtro_ya`, `aislar` | Pendiente |
| 4. VPN | `vpn_alta`, `vpn_baja` | Pendiente |
| 5. Navegación | `sitios`, `sitios_resumen`, `categoria`, `reglas`, `regla_nueva`, `regla_quitar`; lecturas nuevas `aislados`, `navegacion`, `conexiones` (no existen todavía) | Pendiente |
| 6. Equipos y nombres | `equipos`, `nombrar`, `cat_equipo_guardar`, `cat_equipo_borrar`, `conocimiento_quitar` | Pendiente |
| 7. Usuarios y credenciales | `usuario_guardar`, `cred_ver`, `cred_borrar` (por token, aprobado por Mauro) | Pendiente |

## Etapa 2: cómo lo usa el panel
- **Buscar equipo**: campo de búsqueda (mínimo 2 caracteres) → `{accion:'red_buscar', q}`. Respuesta: `total` y `resultados[]` con nombre, tipo, ip, estado ("en línea"), último visto e `historial` (cambios de IP, switch/AP, puerto o red: "dónde estuvo conectado").
- **Historial de un equipo**: `{accion:'red_buscar', mac}` y se toma `resultados[0].historial`. No se pide para switch, AP ni router.
- **Ver puertos**: botón solo en equipos tipo switch y en línea → `{accion:'switch', mac, sitio}` (sitio por defecto "Bacar"). Formato de respuesta: a confirmar.
- **Vigilar** ("Avisar si se cae"): casilla → `{accion:'red_equipo', id, nombre, vigilado: true|false}`.
- **Nota** (qué es, dónde está): `{accion:'red_equipo', id, nombre, nota}`.
