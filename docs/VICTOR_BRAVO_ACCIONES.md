# Operaciones de Red: acciones del panel (Victor Bravo) y plan de réplica

Fuentes: especificación v1 del panel (28/12/2026, `docs/privado/Especificacion del panel Victor Bravo v1.md`, fuera de git), respuestas del compañero del 28/12 (abajo), catálogo del compañero (Claude Doc "Panel de Seguridad: catálogo de acciones para tickets", 2026-12-16) y la copia del diseño del panel (`docs/privado/panel-victor-bravo-diseno.html`, fuera de git). Campos de respuesta: usar solo los confirmados con una respuesta real.

## Cómo se llama
- `POST {N8N_NETWORK_OPS_BASE_URL}/accion` con `x-api-token` (token de tickets) y header `x-usuario`. Cuerpo JSON con `accion` y parámetros (Wi-Fi sigue con `op`).
- Errores: `{ ok: false, msg }` con HTTP 400 (pedido inválido), 403 (sin permiso para el token) o 429 (límite).
- Cada acción la habilita el compañero para el token de tickets, una por una.

## Decisión
Replicar en tickets todo el panel (9 pestañas, 27 acciones), credenciales incluidas. No volver a pedir el doble factor para acciones sensibles (decisión del usuario, 2026-12-17).

## Etapas
| Etapa | Acciones | Estado |
|---|---|---|
| 1. Alertas | `alerta` (id, estado: Nueva / En revisión / Resuelta / Falso positivo, notas), `detalle` (id), `alerta_reavisar` (id); Wi-Fi `codigo_nuevo` | Hecha y probada (2026-12-18, alerta 134 / ticket 2845), con auto-asignación del ticket a quien cambia la alerta. Clave de alerta resuelta (28/12): los tickets de alertas usan `alerta|<id>`; los `wazuh|EQUIPO…` son avisos por equipo sin estado que sincronizar. |
| 2. Red | `red_buscar` (q o mac), `switch` (mac, sitio), `red_equipo` (id, nombre, nota, vigilado) | Programada (28/12, rama `feat/network-ops-etapa2-red`): buscador en Red, historial en la ficha, Avisar si se cae, Nota y Ver puertos. Falta probarla en producción. |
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

## Estado al 28/12/2026 (especificación v1 y respuestas del compañero)

### Habilitado para el token de tickets
| Acción | Parámetros | Límite/min (global) |
|---|---|---|
| `alerta` | `id`, `estado`, `notas`, `silenciar` | 20 |
| `detalle` | `id` | 30 |
| `alerta_reavisar` | `id` | 3 |
| `red_buscar` | `q` (mín. 2 caracteres) o `mac` | 30 |
| `switch` | `mac`, `sitio` | 10 |
| `red_equipo` | `id` y `vigilado` (booleano) y/o `nota` (hasta 300). **No acepta `nombre`** | 10 |
| `wifi` `op: codigo_nuevo` | `ssid` | 3 |
| Lecturas sin parámetros: `equipos` | - | 6 (tarda ~2,5 s: no llamarla en cada refresco; el panel la renueva cada 10 min) |
| `telefonos_leer`, `incidentes_leer`, `autorizaciones_leer`, `mapa_leer`, `prog_bloq_leer`, `nombres_pc_leer`, `mensajes_resumen` | - | 20 c/u |
| `sitios_resumen`, `tipos_listar` | - | 10 c/u |

Cualquier otra acción: 400 `Accion no permitida desde tickets: <accion>`. 429: `Demasiados pedidos de <accion> en el ultimo minuto`. Mostrar los mensajes de error tal cual los devuelve la API.

### Respuestas
- `alerta` y `red_equipo` OK: `{"ok":true}` sin más datos; para ver el resultado se vuelve a leer.
- Errores: `{"ok":false,"code":<número>,"msg":"<texto>"}`, por ejemplo `Estado inválido`, `Nada para cambiar`.
- `red_buscar`, `switch` y las lecturas: muestras reales con `node scripts/guardar-muestras-victor-bravo.js --solo-acciones` en el servidor (quedan en `docs/victor-bravo-muestras/accion-*.json`, tapadas).

### Alertas: validación de notas y "silenciar"
- **Cerrar** (Resuelta o Falso positivo): notas de al menos 8 caracteres y que no sean solo ok, okey, revisado, listo, visto, nada, resuelto, chequeado, normal o falso positivo. Mensaje: `Antes de cerrarla, escribí en Notas qué era en concreto (por ejemplo: backup nocturno de Cobian). La IA aprende de eso.`
- **`silenciar`** es un objeto, solo con estado `Falso positivo`: `{ alcance, regla, programa, pc, titulo }`.
  - `alcance`: `equipo` (solo esa PC) o `todos` (todos los equipos). `regla`, `programa`, `pc` y `titulo` se copian de la alerta.
  - Efecto: el panel aprende el caso y no vuelve a avisar de algo igual. Vence a los 90 días; se quita desde "Lo que el sistema aprendió".
  - Notas de al menos 5 caracteres; si no: `Para no volver a avisar, escribí en Notas qué es (por ejemplo: es el backup nocturno de Cobian).` Si faltan regla o pc: `Faltan datos de la alerta para aprender el caso.`
  - En la tarjeta: al elegir Falso positivo aparece la casilla `No volver a avisar de esto` y un selector `Solo en <PC>` / `En todos los equipos`, con el texto `Vence en 90 días y se puede quitar.`
  - Mensaje al guardar: con silenciar `Listo: no se va a volver a avisar de este caso`; sin silenciar `Alerta actualizada`.
- **Autorizar puerto / Rechazar puerto**: solo en alertas con regla `INV-PUERTO`; usan `alerta`.
  - Autorizar: estado `Falso positivo`, sin silenciar, notas `Puerto autorizado por IT: <titulo sin el prefijo>.`
  - Rechazar: estado `En revisión`, notas `PUERTO RECHAZADO por IT: <titulo>. No esta autorizado: hay que cerrarlo o desinstalar el programa en el equipo.`
  - Si la alerta ya tenía notas, se agregan al final. Resuelta no autoriza el puerto: solo Falso positivo.

### Pantallas
- Pestañas del panel: Resumen, Alertas, Red (Cable, Infra, Wi-Fi, Internet, Servicios; Navegación por confirmar), VPN, Bloqueos, Equipos (tabla + ficha lateral: Datos, Salud, Herramientas, Mensajes, Inventario), Teléfonos, Incidentes (pasos + mapa de red), Historial. Refresco cada 60 s, sin redibujar si no cambió, con la pestaña oculta o mientras se escribe.
- **Usuarios y Configuración: en pausa** hasta que lo decida Mauro (administran los usuarios del panel; `usuarios_full` no llega al token). No construirlas.
- Acciones que modifican PCs, red o usuarios: **botón visible y deshabilitado** con el texto `Disponible cuando se active el doble factor`. Las pruebas de acciones que mandan órdenes a las PCs las hace Mauro.
- Diseño: copiar la estructura (ancho 1180 px, tarjetas radio 16 px y relleno 16x18, grilla `minmax(160px,1fr)` con separación 12, píldoras de estado de 11 px) con los colores Tailwind del sistema, no los del panel.

### Orden de trabajo acordado
1. Alertas: validación de notas, silenciar, Autorizar/Rechazar puerto. **Hecho (28/12, rama `feat/network-ops-roles-y-alertas`)**, junto con los dos permisos de rol y `x-rol`.
2. `red_buscar` (búsqueda e historial), `switch` (puertos), `red_equipo` (vigilar y nota). **Hecho (28/12).**
3. Subvistas de Red que faltan (Infra, Internet con `uso_internet`, Navegación), ficha del equipo, Teléfonos, Incidentes, VPN solo lectura. **Hecho (28/12, rama `feat/network-ops-lecturas-tel-inc-vpn`), solo lectura; los botones que modifican quedan deshabilitados ("Disponible en una próxima etapa").**
4. Botones deshabilitados para todo lo que modifica. **Hecho.**

### Habilitar lo que modifica (orden acordado con el usuario, 28/12)
1. Sin tocar PCs: `telefono_guardar`, `incidente_abrir`, `incidente_guardar`, `nombrar`, `conocimiento_quitar`. **Programado (rama `feat/network-ops-acciones-sin-pc`).** `telefono_guardar` manda `tip` (como el código del panel), no `tipo`. Incidentes: antes de guardar se relee el incidente y se aplica solo el cambio.
2. Wi-Fi y bloqueos: `wifi` (bloquear, desbloquear, limite, autorizar, quitar, desconectar, filtro, aprobar, rechazar), `bloqueo`, `desbloquear`. **Programado (rama `feat/network-ops-wifi-bloqueos`).** `filtro_ya` pasa a la etapa 4 (Navegación) y `prog_bloq_*` a la 5 (órdenes a PCs, nivel 3).
3. VPN (`vpn_alta`, `vpn_baja`). **Programado (rama `feat/network-ops-vpn-alta-baja`).** Solo los cuatro grupos fijos y las tres casillas de IT para recibir la configuración.
4. Navegación (`sitios`, `categoria`, `reglas`, `regla_nueva`, `regla_quitar`, `filtro_ya`). **Programado (rama `feat/network-ops-navegacion`).** Cambio de tipo en Red → Navegación; sitios y bloqueo en la tarjeta del equipo (Cable) y en la ficha (Infra y Equipos). Los campos de `sitios` y `reglas` salen del código del panel, sin muestra real todavía.
5. Órdenes a PCs (`prog_bloq_*`, aislar, reiniciar, apagar, cerrar sesión, procesos, desinstalar, cuarentena, mensajes, `autorizacion_resolver`): confirmación visible, `x-rol`, las prueba Mauro. **Tanda A programada (29/12, rama `feat/network-ops-ordenes-pc`):** aislar y liberar, reiniciar, apagar, cerrar sesión, usuario local, terminar proceso, cuarentena, programas, Windows Update e información de la PC, en la ficha del equipo. **Tanda B programada (rama `feat/network-ops-ordenes-pc-b`):** mensajes, programas en Inventario (abiertos, instalados, desinstalar, reiniciar proceso) y renombrar el equipo. **Tanda C programada (rama `feat/network-ops-ordenes-pc-c`):** programas bloqueados, autorizaciones del agente IA y mapa de equipos. Etapa 5 completa salvo el ícono Desbloquear de la ficha (el tile Desbloquear una IP lleva a Bloqueos).
6. Configuración y Usuarios (solo administradores; Usuarios a confirmar con Mauro). **Programada (rama `feat/network-ops-config-usuarios`).**

### Respuestas reales y significado de campos (28/12/2026)
Muestras tapadas: `docs/victor-bravo-muestras/accion-*.json` (en el servidor; copiar a la PC de desarrollo). Tiempo de espera por defecto: 30 s (el compañero mide < 3 s casi siempre, máximo 8,1 s).

- **`red_buscar` (q)**: `{ ok, q, total, resultados[] }`. Cada resultado: `mac, nombre, estado ("en línea"…), tipo (equipo, celular, ap, switch, router…), ip, vlan, red, switch, puerto, conexion (wifi | cable), ultimo_visto, primero_visto, historial[]`. Cada `historial[]`: `fecha, ip, switch, puerto, red, vlan, nombre, conexion` (dónde estuvo conectado; vacío en AP/switch/router).
- **`equipos`**: `{ ok, equipos[], resumen{ total, con_wazuh, sin_nombre, para_nombrar, agentes } }`. Cada equipo: `mac, sitio, ip, nombre, nombre_omada, sugerido, conectado, trafico_mb, wazuh (null | { id, nombre, estado, so, version, ultimo }), lat (solo si tiene datos), energia, tipo`.
  - `lat.mins`: minutos desde el último dato. <2 "ahora"; <90 "hace N min"; <2880 "hace N h"; si no "hace N d".
  - `lat.def` Defender: "on" activo (verde), "off" apagado (rojo, problema), otro "sin dato".
  - `lat.fd`: días de antigüedad de las firmas. <=3 verde, <=7 aviso, >7 rojo.
  - `lat.bl` BitLocker: "on" cifrado (verde), "off" sin cifrar (rojo), otro "sin dato".
  - `lat.pd`: días desde el último parche. <=30 verde, <=60 aviso, >60 rojo.
  - `lat.up`: días encendida. <=14 verde, <=30 aviso, >30 rojo.
  - `lat.inst`: versión del instalador (texto). `lat.rb`: motivo de reinicio pendiente; si viene, "reiniciar (motivo)" y cuenta como problema. `lat.ad`: ID de AnyDesk (no se informa en servidores).
  - `energia`: "encendida" (verde), "apagada" (gris), otro "sin latido".
- **`telefonos_leer`**: `{ ok, filas[] }` con `id, interno, nombre, sector, ubicacion, tip, mac, notas, actualizado, actualizado_por, ping, ping_hora, ping_ms, ping_perdida`. `ping` "ok" → "Responde - X ms - Y% perdido"; "sin respuesta" rojo; otro "sin dato". `tip` texto libre ("sin asignar" si está vacío).
- **`incidentes_leer`**: `{ ok, filas[] }` con `codigo, tipo (puerto_expuesto, internet…), gravedad, estado (Cerrado…), equipo, abierto_por, fecha_abierto, fecha_cierre, cerrado_por, pasos, notas`.
- **`autorizaciones_leer`**: `{ ok, filas[] }` con `codigo, incidente, equipo, agente_id, accion (apagar…), motivo, solicitada_por, estado (Ejecutada…), fecha, resuelta_por, fecha_resuelta, resultado`.
- **`mapa_leer`**: `{ ok, datos (texto, formato por confirmar), fecha }`.
- **`sitios_resumen`** (Navegación): `{ ok, total, total_prev, sitios_distintos, categorias[]{categoria, veces, pct, prev}, equipos[]{equipo, veces, sitios, cats{<categoría>: n}}, horas[]{t (ms), total, cats}, sitios[]{sitio, categoria, veces, equipos}, sin_clasificar[] }`.
- Pendientes de muestra: `red_buscar` (mac), `switch`, `prog_bloq_leer`, `tipos_listar`, `nombres_pc_leer`, `mensajes_resumen`.
- Por confirmar del compañero: formato de `mapa_leer.datos`; formato de `incidentes.pasos`; valores posibles de tipo/estado de incidentes y autorizaciones; grupos de categorías de Navegación; solapas de la ficha (Inventario y Mensajes dependen de `instalados_pc` y `mensajes_pc_leer` (en plural para el token; la página del panel usa `mensaje_pc_leer`), habilitadas el 30/12); campana de avisos. El código completo de la página depende de que Mauro apruebe exportarlo.

## Todo habilitado (28/12/2026, aprobado por Mauro)
- **Código de la página del panel**: `docs/privado/Panel Victor Bravo codigo de la pagina.html.txt` (fuera de git; `TOKEN=${TK}` es un marcador, no una clave). Fuente para textos exactos, íconos SVG, gráficos, celular y animaciones.
- **Acciones**: el token de tickets puede usar TODAS las del catálogo salvo `cred_ver` y `cred_borrar`. `wifi` acepta ver, bloquear, desbloquear, limite, autorizar, quitar, desconectar, filtro y codigo_nuevo. Parámetros tal cual la especificación.
- **Límites por minuto**: lecturas 20; acciones medias 15 (bloqueo, nombrar, sitios, categoria, reglas, regla_nueva, regla_quitar, mensajes, telefono_guardar, incidentes, autorizaciones, explicar_programa, analizar_programas); órdenes a PCs, VPN, usuarios y categorías 5.
- **Cabecera `x-rol`**: las acciones de nivel 3 (reiniciar, apagar, cerrar sesión, Windows Update, cuenta local, procesos, desinstalar, cuarentena, programas bloqueados, renombrar equipos) piden `x-rol: supervisor` o `administrador`; las de administrador (usuario_guardar, tipo_crear, cat_equipo_guardar, cat_equipo_borrar) piden `administrador`. Sin `x-rol` o con otro valor entra como usuario común y responden 403. Mandar siempre el rol real del usuario, nunca uno fijo.
- **Decisión del usuario (28/12)**: dos permisos nuevos, que se dan a mano por usuario y nadie recibe por defecto (igual que `monitoring.network_ops`):
  - "Operaciones de Red: supervisor" → `x-rol: supervisor`.
  - "Operaciones de Red: administrador" → `x-rol: administrador` (incluye lo de supervisor).
  - Solo "Operaciones de Red" → sin `x-rol` (usuario común). El backend calcula `x-rol` desde los permisos del usuario en la sesión; el navegador no lo puede elegir.
- **Confirmación**: las acciones que mandan órdenes a PCs (reiniciar, apagar, aislar, cuarentena, desinstalar, bloquear programas) piden confirmación visible antes de enviarse. Sigue sin pedirse el doble factor de nuevo en cada acción (decisión del 17/12).
- **Pruebas**: las acciones sobre PCs las prueba Mauro, nunca nosotros. Avisarle antes de dar por terminada cada pantalla.
- **Usuarios** (pestaña): ya habilitada `usuario_guardar` con rol administrador; confirmar con Mauro si se construye (antes estaba en pausa).
