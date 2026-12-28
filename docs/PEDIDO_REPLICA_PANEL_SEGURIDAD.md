# Pedido: especificación completa del Panel de Seguridad para replicarlo en el Sistema de Tickets

**De:** Área de Sistemas de Bacar (equipo del Sistema de Tickets)
**Para:** la IA que desarrolla el Panel de Seguridad "Victor Bravo Custodio IA" (`https://autbacar.dnsalias.com/webhook/seguridad`, n8n en 192.168.0.8)
**Fecha:** 28/12/2026

---

## 1. Objetivo

Queremos que el módulo **Operaciones de Red** del Sistema de Tickets sea una **copia completa del Panel de Seguridad**:

- **Todas** las pestañas, subvistas, modales, búsquedas, filtros, gráficos y acciones del panel.
- **El mismo aspecto**: misma distribución, componentes, textos, íconos, estados (cargando, vacío, error) y comportamiento.
- **Solo cambian los colores**, que pasan a ser los del Sistema de Tickets (ver sección 7).

Para eso necesitamos que nos mandes la especificación de **todo** lo que tiene hoy el panel, con el detalle que pedimos en la sección 5. Este documento cuenta qué tenemos hecho, qué nos falta y qué te pedimos.

---

## 2. Cómo está armado nuestro lado

- **Tecnología:** frontend en React + TypeScript + Tailwind; backend en Node/Express (servidor 192.168.0.9, puerto 5040).
- **El navegador nunca habla con n8n.** Nuestro backend hace de intermediario:
  - Lectura: `GET {N8N}/webhook/api/v1?recurso=<nombre>`
  - Acciones: `POST {N8N}/webhook/api/v1/accion`, cuerpo JSON con `accion` y sus parámetros (Wi-Fi usa `op`).
  - Headers: `x-api-token` (token de tickets que nos diste) y `x-usuario` (usuario del sistema de tickets que hace la acción, solo `[A-Za-z0-9.@_-]`, máx. 60).
- **Seguridad de nuestro lado:** el módulo lo ve solo quien tiene el permiso "Operaciones de Red", con sesión con doble factor. Cada acción tiene un límite propio por minuto y por usuario, y queda en nuestro registro de actividad, sin datos sensibles.
- **Errores que ya manejamos:** `{ ok: false, msg }` con 400, 401/403, 404, 429 y 503. Mostramos tu `msg` al usuario.

---

## 3. Lo que ya tenemos hecho

### 3.1 Lecturas que consumimos

| Recurso | Lo usamos para |
|---|---|
| `resumen` (idéntico a `red`) | conocimiento, inventario, estados_red, alertas, vpn, historial, usuarios, bloqueos, yo, chat |
| `wifi` | redes (autorizados / sin autorizar), otros, consumo (con serie de 48 puntos), bloqueados, pendientes, codigo_redes, qr_red |
| `seguridad` | equipos (con datos de Wazuh) y su resumen |

La estructura de campos que conocemos es la de tu API del 14/12/2026. Si cambió algo, necesitamos la versión actual (ver 5.3).

### 3.2 Pestañas que ya existen en tickets

Tenemos las mismas 7 pestañas que tenía el panel el 14/12: **Resumen, Alertas, Red, VPN, Bloqueos, Equipos, Historial**.

| Pestaña | Qué hace hoy en tickets |
|---|---|
| Resumen | Indicadores, últimas alertas abiertas, estado de servicios |
| Alertas | Lista y tarjetas de alerta. **Acciones:** cambiar estado (Nueva / En revisión / Resuelta / Falso positivo) con notas, ver detalle y volver a avisar. Muestra el número de alerta y de su ticket, búsqueda por número y confirmación antes de cambiar. Si quien cambia la alerta no tenía el ticket asignado, se le asigna |
| Red | Subvistas **Cable** y **Wi-Fi**, con tarjetas de equipos y de servicios y la serie de consumo Wi-Fi. **Acción:** generar código Wi-Fi (`op: codigo_nuevo`) |
| VPN | Solo lectura |
| Bloqueos | Solo lectura |
| Equipos | Solo lectura (datos de `seguridad`) |
| Historial | Solo lectura |

### 3.3 Acciones que ya usamos

| Acción | Cuerpo que mandamos | Estado |
|---|---|---|
| Wi-Fi `op: codigo_nuevo` | `{ op, ssid }` | Funciona |
| `alerta` | `{ accion, id, estado, notas? }` | Funciona (probada con alerta 134 / ticket 2845) |
| `detalle` | `{ accion, id }` | Funciona |
| `alerta_reavisar` | `{ accion, id }` | Funciona |

### 3.4 Integración de tickets (ya en producción)

- Tus avisos abren tickets por `POST /api/integrations/bacarnet/tickets`.
- Cuando cambia el estado de uno de esos tickets, te avisamos a `.../webhook/api/v1/ticket-estado` con `{ stTicketId, status, previousStatus, changedAt, title, source }`.
- Vos podés leer y cambiar el estado de tus tickets en `/api/integrations/victor-bravo/tickets/:id[/estado]`.

---

## 4. Lo que nos falta (según la copia del panel del 14/12/2026)

En la versión del 14/12 vimos estas vistas y acciones que en tickets **todavía no existen**. Puede haber más: por eso pedimos el inventario completo.

### 4.1 Vistas
- **Pestaña Usuarios** (solo admin, cuando llega `usuarios_full`): usuarios activos, agregar / editar usuario.
- **Red, subvistas que faltan:** Internet, Servicios y **Navegación** (consulta a Wazuh: por tipo de sitio, por hora, sitios más visitados, por equipo, filtros y comparación con el período anterior).
- **Búsqueda de equipos** (`red_buscar`) con resultados e historial de dónde estuvo conectado.
- **Vista de puertos de un switch** (`switch`), con salto a un puerto.
- **Equipos por VLAN**, "Requiere atención" y "Vigilados sin conexión".
- **Wi-Fi:** equipos autorizados y códigos pendientes.
- **Lo que el sistema aprendió** (conocimiento), con la opción de quitar.
- **VPN:** nuevo acceso, bajas y vencidos, activos.
- La vista que en el código se llama `vEtapa2` (no sabemos qué muestra).

### 4.2 Acciones
`red_buscar`, `switch`, `red_equipo`, `wifi` (op: `bloquear`, `desbloquear`, `limite`, `autorizar`, `quitar`, `desconectar`, `filtro`, `ver`), `bloqueo`, `desbloquear`, `filtro_ya`, `aislar`, `vpn_alta`, `vpn_baja`, `sitios`, `sitios_resumen`, `categoria`, `reglas`, `regla_nueva`, `regla_quitar`, `equipos`, `nombrar`, `cat_equipo_guardar`, `cat_equipo_borrar`, `conocimiento_quitar`, `usuario_guardar`, `cred_ver`, `cred_borrar`, `datos`.

### 4.3 Pendientes que ya hablamos
- **Alertas reales sin ticket encontrado:** las alertas reales abren el ticket con clave `wazuh|…`, pero el panel lo busca con `alerta|…`.
- **Etapa 2** (`red_buscar`, `switch`, `red_equipo`): falta habilitarlas para el token de tickets y mandarnos respuestas reales.

---

## 5. Lo que te pedimos

### 5.1 Inventario completo de la interfaz

Para **cada pestaña, subvista, modal y panel desplegable**:

1. **Nombre y cómo se llega** (pestaña, botón, enlace, `#hash` de la URL).
2. **Qué datos muestra:** cada dato, de qué recurso y campo sale y cómo se formatea (fechas, MB/GB, Mbps, porcentajes, tiempos relativos como "hace 5 min").
3. **Orden y agrupación:** criterio de orden, agrupaciones, filtros y búsquedas (qué campos busca, desde cuántos caracteres).
4. **Interacciones:** cada botón, casilla, menú y enlace, qué acción llama y con qué parámetros, si pide confirmación (con el texto exacto) y qué pasa después (recarga, mensaje, cambio en la pantalla).
5. **Estados:** cargando, vacío, error y "sin permiso", con sus textos exactos.
6. **Permisos:** qué ve o puede hacer un usuario común y qué solo un admin (`yo.admin`).
7. **Textos exactos** de títulos, etiquetas, ayudas (tooltips) y mensajes.
8. **Actualización:** si se refresca solo y cada cuánto, y qué pasa con la vista abierta.

### 5.2 Catálogo completo de acciones

Para **cada** acción (`accion` u `op`):

| Dato | Detalle |
|---|---|
| Nombre | `accion` / `op` exacto |
| Parámetros | nombre, tipo, obligatorio, valores posibles, validaciones y largos máximos |
| Respuesta OK | **ejemplo real** con datos ficticios o anonimizados |
| Errores | código HTTP, `msg` y cuándo pasa |
| Límites | por minuto, por usuario o globales |
| Permiso | si requiere admin |
| Efectos | qué cambia (Omada, Wazuh, firewall, base del panel) y si se puede deshacer |
| Auditoría | qué queda en `historial` |

Además, **habilitá para el token de tickets todas las acciones** del catálogo y confirmanos cuáles quedaron habilitadas.

### 5.3 Lecturas que faltan por API

Todo lo que hoy el panel arma para sí mismo y no expone por `?recurso=` (por ejemplo navegación/Wazuh, sitios, aislados, conexiones, puertos de switch, conocimiento, `usuarios_full`). Para cada una necesitamos el nombre del recurso o de la acción de lectura, los parámetros y la estructura completa de la respuesta, con un ejemplo anonimizado. Y si cambió algo de `resumen`, `red`, `wifi` o `seguridad` desde el 14/12, la estructura actual.

### 5.4 Diseño, para que se vea igual

Lo más útil: **el HTML/CSS/JS completo y actualizado de la página del panel**. Si no se puede, como mínimo:

- **Colores:** la paleta completa con nombre y uso de cada color (fondo, tarjetas, bordes, texto principal y secundario, estados ok / aviso / crítico / info, gravedades de alerta, VLANs, gráficos). La necesitamos para reemplazar cada color por su equivalente nuestro.
- **Tipografía:** fuentes, tamaños y pesos de cada nivel (título, subtítulo, cuerpo, etiquetas, números grandes).
- **Medidas:** espaciados, bordes redondeados, sombras, ancho máximo y grilla.
- **Componentes:** tarjetas, chips o badges, tablas, botones (con sus variantes), pestañas, modales, mensajes flotantes y tooltips, con sus medidas y estados (hover, activo, deshabilitado).
- **Íconos:** el SVG de cada ícono (pestañas, tipos de equipo, estados).
- **Gráficos:** tipo, ejes, escalas, tooltips, cómo se tratan los `null` de las series y cómo se calcula cada valor.
- **Celular:** cómo se reacomoda en pantallas chicas y en qué anchos cambia.
- **Animaciones y transiciones**, si las hay.
- **Capturas de pantalla** de cada vista, con datos ficticios.

### 5.5 Cambios desde el 14/12/2026

La lista de lo que agregaste, cambiaste o sacaste desde esa fecha.

---

## 6. Cómo te pedimos la respuesta

- **Un documento en Markdown**, con una sección por pestaña siguiendo el orden de 5.1, el catálogo de acciones como tabla y los ejemplos JSON en bloques de código.
- **El código del panel**, si lo mandás, aparte, como archivo.
- **Sin secretos ni datos reales sensibles:** no incluyas tokens, claves, contraseñas, credenciales guardadas (de `cred_ver` alcanza con la forma de la respuesta, con valores inventados), claves privadas de VPN ni datos personales. Usá datos ficticios en los ejemplos.
- **Si algo no está definido o no existe todavía, decilo**, así no lo inventamos de nuestro lado.

---

## 7. Colores del Sistema de Tickets (para que sepas a qué los vamos a cambiar)

El sistema usa la paleta estándar de Tailwind CSS. Estos son los equivalentes principales:

| Uso | Clase Tailwind | Color |
|---|---|---|
| Principal / acento (botones, pestaña activa) | `red-600` | `#DC2626` |
| Principal al pasar el mouse | `red-700` | `#B91C1C` |
| Fondo suave del acento | `red-50` / `red-100` | `#FEF2F2` / `#FEE2E2` |
| Texto | `gray-900` | `#111827` |
| Texto secundario | `gray-500` / `gray-600` | `#6B7280` / `#4B5563` |
| Fondo general | `gray-50` / `gray-100` | `#F9FAFB` / `#F3F4F6` |
| Tarjetas | blanco, borde `gray-200` | `#FFFFFF` / `#E5E7EB` |
| Estado OK / en línea | `emerald-700` sobre `emerald-100` | `#047857` / `#D1FAE5` |
| Estado aviso | `amber-700` sobre `amber-100` | `#B45309` / `#FEF3C7` |
| Estado crítico | `red-700` sobre `red-100` | `#B91C1C` / `#FEE2E2` |
| Estado info | `blue-700` sobre `blue-100` | `#1D4ED8` / `#DBEAFE` |
| Neutro / sin conexión | `gray-600` sobre `gray-100` | `#4B5563` / `#F3F4F6` |

El cambio de colores lo hacemos nosotros. De tu lado alcanza con que cada color tenga nombre y uso (5.4), así sabemos qué reemplazar por qué.
