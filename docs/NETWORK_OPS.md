# Operaciones de red IT (Victor Bravo / n8n etapa 1)

Módulo para el área IT. El frontend nunca habla con n8n: el backend en `192.168.0.9` hace de proxy (lectura y acciones).

## Flujo

```
[Usuario IT en red interna/VPN]
        │  JWT + permiso monitoring.network_ops (+ MFA en recursos/acciones)
        ▼
[Backend tickets :5040]  ──x-api-token + x-usuario──►  [n8n 192.168.0.8:5678/webhook/api/v1?recurso=…]
                                                     └─ POST …/api/v1/accion
```

## Endpoints del backend

| Método | Ruta | Red interna | Descripción |
|--------|------|-------------|-------------|
| GET | `/api/network-ops/access` | no (informa) | ¿Puede ver el módulo? Devuelve IP y CIDR |
| GET | `/api/network-ops` | sí | Lista recursos |
| GET | `/api/network-ops/:recurso` | sí | `resumen` \| `red` \| `wifi` \| `seguridad` |
| POST | `/api/network-ops/acciones/wifi-codigo` | sí | Generar código Wi-Fi (`codigo_nuevo`) |
| POST | `/api/network-ops/acciones/alerta-estado` | sí | Cambiar estado de alerta (`accion: alerta`) |
| POST | `/api/network-ops/acciones/alerta-detalle` | sí | Pedir detalle de alerta (`accion: detalle`) |
| POST | `/api/network-ops/acciones/alerta-reavisar` | sí | Volver a avisar (`accion: alerta_reavisar`) |
| POST | `/api/network-ops/acciones/telefono-guardar` | sí | Guardar teléfono (`accion: telefono_guardar`) |
| POST | `/api/network-ops/acciones/incidente-abrir` | sí | Abrir incidente (`accion: incidente_abrir`) |
| POST | `/api/network-ops/acciones/incidente-guardar` | sí | Guardar incidente (`accion: incidente_guardar`) |
| POST | `/api/network-ops/acciones/nombrar` | sí | Cargar nombres en Omada (`accion: nombrar`) |
| POST | `/api/network-ops/acciones/conocimiento-quitar` | sí | Volver a avisar un caso aprendido (`accion: conocimiento_quitar`) |
| POST | `/api/network-ops/acciones/usuario-guardar` | sí | Alta o edición de usuario del panel (`accion: usuario_guardar`; solo administrador) |
| POST | `/api/network-ops/acciones/tipo-crear` | sí | Nuevo tipo de acceso VPN (`accion: tipo_crear`; solo administrador) |
| POST | `/api/network-ops/acciones/cat-equipo-guardar` | sí | Guardar categoría de equipo (`accion: cat_equipo_guardar`; solo administrador) |
| POST | `/api/network-ops/acciones/cat-equipo-borrar` | sí | Quitar categoría de equipo (`accion: cat_equipo_borrar`; solo administrador) |

## Variables de entorno (`backend/.env`)

```env
N8N_NETWORK_OPS_BASE_URL=http://192.168.0.8:5678/webhook/api/v1
VICTOR_BRAVO_API_TOKEN=  # valor del archivo "API Victor Bravo - token tickets.txt" (también se acepta N8N_NETWORK_OPS_API_TOKEN)
# N8N_NETWORK_OPS_ACCION_URL=http://192.168.0.8:5678/webhook/api/v1/accion
# N8N_NETWORK_OPS_TIMEOUT_MS=30000   # por defecto 30 s (resumen y equipos tardan)
# NETWORK_OPS_ALLOWED_CIDRS=192.168.0.0/16,10.0.0.0/8,10.8.0.0/24,172.16.0.0/12
# NETWORK_OPS_TRUSTED_PROXIES=   # solo si Caddy corre en otra máquina
# VICTOR_BRAVO_ALLOWED_IPS=192.168.0.8   # IPs para el endpoint entrante de estado (sin proxy)
```

## Permiso y menú

- Permiso: `monitoring.network_ops` (asignable a admin/agente IT).
- Roles en el panel (se dan a mano, nadie los recibe por defecto): `monitoring.network_ops_supervisor` ("Operaciones de Red: supervisor") → `x-rol: supervisor`; `monitoring.network_ops_admin` ("Operaciones de Red: administrador") → `x-rol: administrador` (incluye lo de supervisor). Sin ninguno: sin `x-rol` (usuario común). Super admin → `administrador`. El navegador no puede elegir el rol; `GET /access` informa `rol`.
- Menú: **Operaciones de Red** (`/admin/red` o `/agent/red`), módulo `monitoring` habilitado.
- Super admin tiene acceso automático; al resto hay que otorgar el permiso.
- Quien tiene el permiso necesita sesión con doble factor (`mfa: true` en el JWT) para listar/consultar recursos. `GET /access` no lo exige e informa el estado MFA. Ver `docs/DOBLE_FACTOR.md`.
- Desde fuera de la red interna/VPN **todo** `/api/network-ops/*` responde `404` (igual que una ruta inexistente), el módulo no aparece en el menú y `/admin/red` muestra "Página no encontrada".
- Con `NETWORK_OPS_ALLOWED_CIDRS=*` no hay control de red: el módulo se ve desde cualquier lugar (también desde internet) y el acceso depende solo del permiso y del doble factor.
- IP del cliente: `X-Forwarded-For` solo se tiene en cuenta si el pedido llega desde un proxy de confianza (loopback o una IP de este servidor, donde corre Caddy) y se lee de derecha a izquierda. Un cliente que mande su propio `X-Forwarded-For` no puede hacerse pasar por la red interna.

## Acciones

El backend hace de proxy hacia `POST {getAccionUrl()}` con headers `x-api-token`, `x-usuario` (saneado: solo `[A-Za-z0-9.@_-]`, máx. 60) y `Content-Type: application/json`. Override de URL: `N8N_NETWORK_OPS_ACCION_URL`.

Errores comunes del panel → navegador (`{ ok: false, error, message }`):

| n8n | Backend → navegador |
|-----|---------------------|
| 400 | 400 con el `msg` de n8n |
| 401 / 403 | 502 «El panel rechazó la acción (configuración).» |
| 404 | 404 con el `msg` de n8n |
| 429 | 429 (texto según la acción; ver abajo) |
| 503 | 503 «Las acciones están deshabilitadas en el panel.» |

### Código de Wi-Fi (`op: codigo_nuevo`)

| | |
|--|--|
| Backend | `POST /api/network-ops/acciones/wifi-codigo` con body `{ ssid }` |
| Cuerpo a n8n | `{ op: "codigo_nuevo", ssid }` |

**SSID:** el backend no valida contra una lista fija; envía el valor tal cual (1–64 caracteres, sin controles). Hoy las redes que usan códigos son Prueba_IT y Bacar sa; si n8n rechaza, se muestra su `msg`.

**Respuesta al navegador (éxito):** solo `{ ok, msg, codigo, ssid, vence }`. Nunca se reenvía la vista Wi-Fi ni headers de n8n. El código no se loguea ni se guarda en storage del navegador (solo estado del modal).

**Límite propio:** máx. 3 generadas por minuto por usuario (Map en memoria) → 429 «Ya se generaron 3 códigos en este minuto. Esperá un momento.» antes de llamar a n8n. El 429 del panel usa el mismo texto.

**Auditoría:** `activityLog` con acción `network_ops_wifi_codigo`, usuario, ssid y resultado (`ok` / código de error), **sin** el código.

El código sirve una vez y vence a los 15 minutos (según el panel).

### Alertas (`accion`: alerta / detalle / alerta_reavisar)

Usan el campo `accion` (no `op`). **Silenciar no está disponible.** El ticket asociado lo actualiza el panel (el frontend de tickets no cambia el estado por su cuenta).

| Acción n8n | Ruta backend | Body al backend | Body a n8n | Límite / min / usuario |
|------------|--------------|-----------------|------------|-------------------------|
| `alerta` | `POST /api/network-ops/acciones/alerta-estado` | `{ id, estado, notas?, silenciar?, ticket_id? }` | `{ accion: "alerta", id, estado, notas?, silenciar? }` | 20 |
| `detalle` | `POST /api/network-ops/acciones/alerta-detalle` | `{ id }` | `{ accion: "detalle", id }` | 30 |
| `alerta_reavisar` | `POST /api/network-ops/acciones/alerta-reavisar` | `{ id }` | `{ accion: "alerta_reavisar", id }` | 3 |

- **Estados** (exactos, con tildes): `Nueva` \| `En revisión` \| `Resuelta` \| `Falso positivo`.
- **id:** entero positivo (también acepta string numérica).
- **notas:** opcional, máx. 500 caracteres, sin controles salvo salto de línea; si viene vacía no se envía. **Al cerrar** (`Resuelta` o `Falso positivo`) son obligatorias: al menos 8 caracteres y no solo ok/okey/revisado/listo/visto/nada/resuelto/chequeado/normal/falso positivo (400 `INVALID_NOTAS`, mismo texto que el panel).
- **silenciar** ("No volver a avisar de esto"): `{ alcance: equipo|todos, regla, programa, pc, titulo }`, solo con `Falso positivo`, notas de 5+ caracteres, `regla` y `pc` obligatorios (cada campo máx. 200). Error: 400 `INVALID_SILENCIAR`. Respuesta OK: `Listo: no se va a volver a avisar de este caso` o `Alerta actualizada`.
- **Autorizar / Rechazar puerto** (alertas `INV-PUERTO`): solo frontend, usan `alerta` (Falso positivo / En revisión) con el texto de notas del panel y las notas previas al final.
- **x-rol:** el backend lo calcula desde los permisos de la sesión (ver "Permiso y menú") y lo manda en todas las llamadas al panel. Un 403 del panel se devuelve como 403 con su `msg` tal cual.
- **Límite propio** (Map en memoria, ventana 60 s) → 429 «Llegaste al límite de N por minuto para esta acción. Esperá un momento.» antes de llamar al panel. El 429 del panel usa el mismo texto.
- **Éxito al navegador:** `{ ok: true, msg }` para estado/reavisar; `{ ok: true, detalle }` para detalle (cuerpo del panel **sin** `ok` ni `code`). El formato exacto de éxito del panel **está a confirmar en la prueba en vivo**; hoy se trata como éxito HTTP 2xx con `ok !== false`.
- **Auditoría:** `network_ops_alerta_estado` (id, estado, si hubo notas sí/no, silenciar: alcance o no, resultado) y `network_ops_alerta_reavisar` (id, resultado). `detalle` no se registra.

## Acciones de red (red_buscar, switch, red_equipo)

| Panel | Ruta tickets | Body navegador | Límite/min |
|---|---|---|---|
| `red_buscar` | `POST /api/network-ops/acciones/red-buscar` | `{ q }` (2–100) o `{ mac }`, uno solo | 30 |
| `switch` | `POST /api/network-ops/acciones/switch` | `{ mac, sitio? }` (sitio por defecto `Bacar`) | 10 |
| `red_equipo` | `POST /api/network-ops/acciones/red-equipo` | `{ id, vigilado?, nota? }` (nota hasta 300; `""` la borra). **No se manda `nombre`.** | 10 |

- `red_buscar` y `switch` responden `{ ok, data }` (cuerpo del panel sin `ok`/`code`); `red_equipo` `{ ok, msg }`.
- Pantallas: buscador arriba en Red; en la ficha del equipo historial "Dónde estuvo conectado" (salvo switch/AP/router, se cachea por MAC), casilla "Avisar si se cae", botón "Nota" y "Ver puertos" (switch en línea, en Red → Cable).
- Auditoría: solo `network_ops_red_equipo` (id, vigilado, nota sí/no, resultado; sin el texto).

## Lecturas del panel

- `POST /api/network-ops/acciones/lectura` con `{ accion }`, una de: `equipos`, `telefonos_leer`, `incidentes_leer`, `autorizaciones_leer`, `mapa_leer`, `sitios_resumen`, `prog_bloq_leer`, `tipos_listar`, `nombres_pc_leer`, `mensajes_resumen`. Cuerpo al panel: solo `{ accion }`. Responde `{ ok, data }`. Límite 20/min (`equipos` 6). No se audita.
- Frontend: hook `usePanelLectura` (cache 60 s; `equipos` 10 min). Pantallas: pestañas Teléfonos e Incidentes, sesiones en VPN (`resumen.vpn_sesiones`), Red → Infra (`equipos`), Internet (`resumen.uso_internet`), Navegación (`sitios_resumen`) y ficha del equipo (desde Infra y Equipos; solapas Datos, Salud, Herramientas, Mensajes, Inventario).

## Acciones de gestión (teléfonos, incidentes, nombres, conocimiento)

| Panel | Ruta tickets | Body navegador | Límite/min |
|---|---|---|---|
| `telefono_guardar` | `POST /api/network-ops/acciones/telefono-guardar` | `{ interno, nombre, sector?, ubicacion?, notas?, mac?, tip? }` | 15 |
| `incidente_abrir` | `POST /api/network-ops/acciones/incidente-abrir` | `{ tipo, gravedad, equipo?, nota? }` | 15 |
| `incidente_guardar` | `POST /api/network-ops/acciones/incidente-guardar` | `{ codigo, estado, pasos, notas, evento?, detalle? }` | 15 |
| `nombrar` | `POST /api/network-ops/acciones/nombrar` | `{ nombres: [{ mac, nombre, sitio? }] }` | 15 |
| `conocimiento_quitar` | `POST /api/network-ops/acciones/conocimiento-quitar` | `{ id, texto? }` | 15 |

- `incidente_abrir` y `nombrar` responden `{ ok, data }` (el panel devuelve `codigo` y `cambiados`). El resto `{ ok, msg }`.
- Antes de cada `incidente-guardar` el navegador vuelve a pedir `incidentes_leer` y aplica solo el cambio sobre la versión más nueva.
- Auditoría: `network_ops_telefono_guardar` (interno), `network_ops_incidente_abrir` (tipo, gravedad, codigo), `network_ops_incidente_guardar` (codigo, estado, evento), `network_ops_nombrar` (cantidad), `network_ops_conocimiento_quitar` (id), más `resultado`. Sin textos libres.
- En esa etapa seguían deshabilitadas las órdenes a PCs, autorizaciones, bloqueos, VPN, Wi-Fi (salvo código nuevo), categorías y usuarios. Esos botones se ven con el texto "Disponible en una próxima etapa".

## Wi-Fi y bloqueos

- `POST /api/network-ops/acciones/wifi` `{ op, ... }` con `op` en bloquear, desbloquear, limite, autorizar, quitar, desconectar, filtro, aprobar, rechazar (`codigo_nuevo` sigue por `/acciones/wifi-codigo`). Responde `{ ok, msg, data }`. 15/min.
- `POST /api/network-ops/acciones/desbloquear` `{ id, ip, agente, agente_id }` (orden al equipo) y `POST /api/network-ops/acciones/bloqueo` `{ id, ip, agente, notas? }` (marcar desbloqueado a mano). 15/min.
- Confirmaciones con los textos del panel. Auditoría `network_ops_wifi_<op>`, `network_ops_desbloquear`, `network_ops_bloqueo` sin nombres libres ni notas.

## VPN

| Panel | Ruta tickets | Body navegador | Límite/min |
|---|---|---|---|
| `vpn_alta` | `POST /api/network-ops/acciones/vpn-alta` | `{ nombre, grupo, email, vence?, enviar_a, notas? }` | 5 |
| `vpn_baja` | `POST /api/network-ops/acciones/vpn-baja` | `{ id, motivo? }` (hasta 200; vacío → `baja desde el panel`) | 5 |

- `nombre` 2–80; `grupo`: `IT`, `Proveedor Salario`, `Proveedor Vientri`, `Personal Bacar` o un tipo que devuelva `tipos_listar` (cache 60 s; si esa lectura falla, solo los cuatro fijos); `email` hasta 120; `vence` vacío o `YYYY-MM-DD` desde hoy (hora argentina); `notas` hasta 300.
- `enviar_a` solo `admin@`, `sistemas.ti@` o `hardware.ti@bacarsa.com.ar`; otro valor: 400 `Destinatario no permitido`.
- `vpn_alta` responde `{ ok, msg, data }` con solo `ip` y `para` en `data`; `vpn_baja` responde `{ ok, msg }`.
- Auditoría `network_ops_vpn_alta` (grupo, enviar_a, vence, ip si vino, resultado) y `network_ops_vpn_baja` (id, resultado). Sin nombre, email, notas ni motivo.

## Navegación

| Panel | Ruta tickets | Body navegador | Límite/min |
|---|---|---|---|
| `sitios` | `POST /api/network-ops/acciones/sitios` | `{ ip, nombre }` (IPv4; nombre 1–80) | 15 |
| `reglas` | `POST /api/network-ops/acciones/reglas` | `{ equipo }` (1–60 `[A-Za-z0-9._-]`, se manda en mayúsculas) | 15 |
| `categoria` | `POST /api/network-ops/acciones/categoria` | `{ dominio, categoria }` (una de las 22 de `CATL`) | 15 |
| `regla_nueva` | `POST /api/network-ops/acciones/regla-nueva` | `{ equipo, usuario?, tipo, valor, regla, nota? }` | 15 |
| `regla_quitar` | `POST /api/network-ops/acciones/regla-quitar` | `{ id, objeto, valor }` (`objeto`: `EQUIPO` o `EQUIPO\usuario`; valor hasta 253) | 15 |
| `filtro_ya` | `POST /api/network-ops/acciones/filtro-ya` | `{ agente_id, agente }` (orden a la PC para aplicar sus reglas) | 5 |

- Dominio: hasta 253 caracteres, letras, números, guiones y puntos, sin esquema ni ruta; si no, `Dominio inválido`.
- `regla_nueva`: `usuario` vacío (toda la PC) o 1–40 `[A-Za-z0-9._ -]`; `tipo` `categoria` (valor de `BLOQL`) o `sitio` (dominio); `regla` `bloquear` o `permitir`; `nota` hasta 200, solo se manda si viene.
- `sitios` y `reglas` responden `{ ok, data }` y no se auditan. El resto responde `{ ok, msg }`.
- Pantallas: selector de tipo en Red → Navegación; secciones "Sitios a los que se conectó (24 h)" (cache de 2 min por MAC) y "Bloqueo de sitios" en la tarjeta del equipo y en la solapa Datos de la ficha, salvo switch, ap, router, telefono, camara, impresora, nvr e ilo.
- Auditoría `network_ops_categoria` (dominio, categoria), `network_ops_regla_nueva` (equipo, tipo, regla, valor, con_usuario sí/no), `network_ops_regla_quitar` (id, equipo) y `network_ops_filtro_ya` (agente), más `resultado`. Sin usuarios de Windows ni notas.

## Órdenes a PCs

Tandas A, B y C (Herramientas, Aislar, Mensajes, Inventario de programas, Renombrar, Programas bloqueados, Autorizaciones y mapa de equipos). Una sola ruta: `POST /api/network-ops/acciones/orden-pc` con `{ accion, ...campos }`, los mismos middlewares que el resto y `accion` validada contra la lista fija `ORDENES_PC` (otra acción, aunque esté habilitada en otra ruta: 400 `INVALID_ACCION`). Al panel viajan solo los campos de cada acción, iguales a los del código del panel.

| Acción | Campos (además de `accion`) | Límite/min |
|---|---|---|
| `aislar` | `modo` (`aislar` \| `desaislar`), `agente_id`, `agente`, `motivo` (hasta 200, puede ir vacío) | 5 |
| `reiniciar_pc`, `apagar_pc`, `cerrar_sesion_pc` | `agente_id`, `pc`, `minutos` (entero 1–60; la pantalla ofrece 5, 10, 15 y 30) | 5 |
| `cancelar_reinicio_pc`, `cancelar_cierre_pc` | `agente_id`, `pc` | 5 |
| `windows_update_pc` | `agente_id`, `pc`, `modo` (`buscar` \| `instalar`) | 5 |
| `programas_pc` | `agente_id`, `pc`, `modo` (`listar` \| `actualizar`), `valor` (1–100 `[A-Za-z0-9._+-]`; opcional en `listar`) | 5 |
| `usuario_local_pc` | `agente_id`, `pc`, `modo` (`deshabilitar` \| `habilitar`), `valor` (1–40 `[A-Za-z0-9._-]`) | 5 |
| `terminar_proceso_pc` | `agente_id`, `pc`, `modo` (`terminar`), `valor` (1–80 `[A-Za-z0-9._ -]`) | 5 |
| `cuarentena_pc` | `agente_id`, `pc`, `modo` (`mover`), `valor` (ruta en base64 UTF-8, hasta 700) | 5 |
| `cuarentena_restaurar_pc` | `agente_id`, `pc`, `modo` (`restaurar`), `valor` (sin base64, 1–120 `[A-Za-z0-9._-]`) | 5 |
| `info_pc`, `procesos_pc`, `archivos_pc` | `agente_id`, `pc`, `rid` | 10 |
| `lista_leer` | `rid` | 40 |
| `mensaje_pc_enviar` | `agente_id`, `pc`, `texto` (1–500) | 15 |
| `mensajes_pc_leer` | `agente_id` | 20 |
| `mensajes_visto` | `pc`, `visto` (fecha ISO o texto 1–40 `[0-9TZ:.+ -]`) | 20 |
| `mensajes_cerrar` | `agente_id`, `pc` | 5 |
| `instalados_pc` | `agente_id` | 10 |
| `analizar_programas` | `lista` (1–150 objetos; solo `n` 1–200, `f`/`k` hasta 200, `r` hasta 400) | 20 |
| `explicar_programa` | `n` 1–200, `f`/`v`/`k` hasta 200, `r` hasta 400, `tipo` (`abierto` \| `instalado`) | 15 |
| `desinstalar_pc` | `agente_id`, `pc`, `valor` (nombre en base64 UTF-8, hasta 700) | 5 |
| `reiniciar_proceso_pc` | igual que `terminar_proceso_pc` | 5 |
| `nombre_pc_guardar` | `agente_id`, `nombre_actual` (0–60 `[A-Za-z0-9._ -]`), `tipo` (`PC` \| `NTB` \| `SRV` \| vacío), `sector` y `apellido` (hasta 30), `estado` (`listo` \| `ordenado`) | 15 |
| `nombre_pc_renombrar` | `agente_id`, `nombre_actual`, `tipo` (`PC` \| `NTB`), `sector` y `apellido` no vacíos | 5 |
| `prog_bloq_agregar` | `programa` (1–80 `[A-Za-z0-9._ -]` y termina en `.exe`), `nota` (hasta 200, opcional) | 5 |
| `prog_bloq_quitar` | `programa` (igual que al agregar) | 5 |
| `autorizacion_resolver` | Resolver: `codigo` (1–40 `[A-Za-z0-9_-]`), `estado` (`Ejecutada` \| `Fallida` \| `Rechazada`), `resultado` (hasta 300). Registrar desde el mapa: `nuevo: true`, `estado` (`Ejecutada` \| `Fallida`), `accion_pedida` (`aislar` \| `desaislar` \| `apagar` \| `cerrar_sesion`), `agente_id` (como en A, o vacío), `equipo` (1–60), `motivo` (hasta 200), `resultado` (hasta 300), `incidente` (vacío o 1–40 `[A-Za-z0-9_-]`) | 15 |

- `agente_id`: 1–6 dígitos, distinto de `000` (se rechaza cualquier forma de cero). En `autorizacion_resolver` con `nuevo: true` también se acepta vacío. `pc` y `agente`: 1–60 `[A-Za-z0-9._ -]`. `rid`: 10–16 dígitos. Los límites son por usuario, acción y minuto.
- Programa bloqueado: si no termina en `.exe` (sin distinguir mayúsculas): `Escribí el nombre del programa con .exe (ej: brave.exe).`
- Rol: el backend manda `x-rol` según los permisos de la sesión y decide el panel. La pantalla no oculta herramientas por rol; el 403 del panel se muestra tal cual. Como `mensaje_pc_enviar` no pide nivel 3, si un usuario sin rol intenta reiniciar, apagar, cerrar sesión o instalar actualizaciones, el aviso previo llega a la PC antes del 403.
- Lecturas (`lista_leer`, `mensajes_pc_leer`, `instalados_pc`, `analizar_programas`, `explicar_programa`) y `nombre_pc_guardar` (devuelve `nombre_nuevo` y `estado`) responden `{ ok, data }` con los campos tal cual. El resto responde `{ ok, msg }`.
- Auditoría `network_ops_<accion>` con `agente_id`, `pc`, `modo` y `minutos` si hay, `valor` en `programas_pc`, `terminar_proceso_pc` y `reiniciar_proceso_pc`, el nombre decodificado en `desinstalar_pc`, y `resultado`. En `nombre_pc_guardar` y `nombre_pc_renombrar`: `agente_id`, `nombre_actual`, `tipo` y `estado` si hay. En `prog_bloq_agregar` y `prog_bloq_quitar`: `programa` (sin la nota). En `autorizacion_resolver`: `codigo` o `nuevo`, `estado`, `accion_pedida` y `equipo` si hay (sin motivo ni resultado de la autorización). Nunca el texto del mensaje, el motivo, la cuenta local, la ruta del archivo, el apellido ni el sector. Sin auditoría: `lista_leer`, `mensajes_pc_leer`, `mensajes_visto`, `instalados_pc`, `analizar_programas` y `explicar_programa`.
- Pantalla: solapa Herramientas (`EquipoHerramientas.tsx`, `ordenesPcApi.ts`), Mensajes (`EquipoMensajes.tsx`), Inventario (`EquipoProgramas.tsx`) y el nombre en Datos (`EquipoRenombrar.tsx`). El ícono de chat abre Mensajes; el de etiqueta lleva a Renombrar. Cada herramienta de la tanda A abre un modal. Las listas se piden con un `rid` y se consultan con `lista_leer` cada 3 s, hasta 30 veces.
- Reiniciar, apagar y cerrar sesión mandan primero el aviso y después la orden; al cancelar, primero la cancelación y después el aviso. Instalar Windows Update también avisa antes. Reiniciar usa el `nombre` del equipo como el panel, o el de Wazuh si ese nombre no pasa la validación.
- En el modal Terminar proceso hay también **Reiniciar proceso** (`reiniciar_proceso_pc`).
- Bloqueos (en la pantalla): sin agente Wazuh, agente no activo o servidor. En servidores (SO con "server" o tipo "servidor") solo quedan Aislar, Información de la PC, Terminar proceso y Cuarentena; no hay Desinstalar ni Renombrar (tipo SRV solo guarda el nombre).
- Mensajes: plantillas del panel, sondeo cada 6 s solo con la solapa y la pestaña del navegador visibles, `mensajes_visto` al abrir, punto en la solapa si hay nuevos (`mensajes_resumen`) y Cerrar conversación con confirmación.
- Inventario: Abiertos ahora (`procesos_pc` + `lista_leer`) e Instalados (`instalados_pc`), análisis con IA en lotes de 150, filtro, ¿Qué es?, Cerrar y Desinstalar. Actualizar con winget abre el modal Programas de la tanda A. En cada programa abierto, si no es delicado (`w`) ni protegido (`p`), **Bloquear** abre Programas bloqueados con `nombre.exe` en minúsculas.
- Renombrar: lectura `nombres_pc_leer`, vista previa de hasta 15 letras, Guardar y, en PC/NTB, doble confirmación y `nombre_pc_renombrar` seguido de guardar con `estado: ordenado`.
- Aislar: el estado sale de `resumen.historial`, igual que `aislados()` del panel. No se ofrece aislar `SIS3` ni `wazuh`. Un equipo que figura aislado se puede liberar aunque el agente no esté activo. Como el historial trae hasta 300 eventos, "Quitar aislamiento" también está disponible cuando el equipo no figura aislado.
- Confirmación: aislar pide escribir el nombre del equipo y un motivo; liberar, terminar proceso, reiniciar proceso, mover a cuarentena, deshabilitar usuario, instalar Windows Update, cerrar conversación, cerrar programa y desinstalar piden `confirm`. En reiniciar, apagar y cerrar sesión la confirmación es el propio modal.
- Programas bloqueados: botón junto a los filtros de Equipos. Lectura `prog_bloq_leer`; Bloquear y Desbloquear piden confirmación con los textos del panel. La nota del modal es la del panel (todas las PCs y notebooks, no servidores).
- Autorizaciones (Incidentes): **Aprobar y ejecutar** busca el equipo por `agente_id` en `equipos` (si no está: `No encuentro el equipo en el inventario. Abrilo desde Equipos.`), confirma y, si el tipo es Servidor, pide la confirmación final. Ejecuta `aislar`/`desaislar` (motivo `Autorizado por incidente X`), `apagar_pc` o `cerrar_sesion_pc` con 10 minutos, y resuelve con `Ejecutada` / `Orden enviada`. Si falla, resuelve `Fallida` con el mensaje de error. **Rechazar** confirma y manda `Rechazada` / `Rechazada desde el panel`. Después se recargan las autorizaciones.
- Mapa de equipos (Incidentes, debajo de Autorizaciones): estados aislado / incidente / alerta / offline / online, leyenda con conteos, grupos plegables (cerrados por defecto: Celulares y otros, Teléfonos IP, salvo que tengan novedades). El aislamiento sale de `autorizaciones_leer`; las alertas abiertas, de `resumen.alertas`. Al tocar una ficha: tipo, IP, MAC, sitio, incidentes y alertas abiertas, **Abrir ficha**, y con Wazuh las órdenes de aislar, cerrar sesión y (si no es servidor) apagar, con los confirms del panel. Después se registra `autorizacion_resolver` con `nuevo: true`.
- El tile **Desbloquear una IP** de la ficha lleva a la pestaña Bloqueos. Sigue deshabilitado el ícono Desbloquear de la ficha (Disponible en una próxima etapa).

## Configuración y Usuarios

Solo administradores de Operaciones de Red (`x-rol: administrador`). Las pestañas **Usuarios** y **Configuración** aparecen si el resumen trae `usuarios_full` (array). Si el rol no es administrador, el backend quita de `resumen` y `red` `usuarios_full` (queda `null`), `chat` y `categorias_equipos`, aunque el panel los mande. `barrido_red` llega con cualquier rol y se muestra en Equipos debajo de la tabla.

| Panel | Ruta tickets | Body navegador | Límite/min |
|---|---|---|---|
| `usuario_guardar` | `POST /api/network-ops/acciones/usuario-guardar` | `{ id, nombre, email, usuario, admin, rol, activo }` (`id` null o entero; `rol` `supervisor` o `""`) | 5 |
| `tipo_crear` | `POST /api/network-ops/acciones/tipo-crear` | `{ nombre, rutas, destino }` | 5 |
| `cat_equipo_guardar` | `POST /api/network-ops/acciones/cat-equipo-guardar` | `{ mac, ip_fija, categoria, tipo, nombre, dueno, nota, revisar_el }` | 5 |
| `cat_equipo_borrar` | `POST /api/network-ops/acciones/cat-equipo-borrar` | `{ mac }` | 5 |

- Sin rol administrador: 403 `Solo los administradores de Operaciones de Red pueden hacer esto.` antes de llamar al panel.
- `usuario_guardar`: nombre 1–80 (letras, tildes, espacios, apóstrofo, punto, guion); email `@bacarsa.com.ar` hasta 120; usuario `^[a-z0-9._-]{2,30}$` (minúsculas); `admin` y `activo` booleanos. Si el `usuario` coincide con el `x-usuario` de la sesión, no puede quitarse el acceso ni el admin.
- `tipo_crear`: nombre 3–40 (letras, números, espacios); `rutas` lista de CIDR IPv4 (`a.b.c.d/n`, n 8–32) separadas por coma, hasta 10; `destino` 1–200. La respuesta usa `mensaje` o `msg` del panel.
- `cat_equipo_guardar`: MAC normalizada a `AA:BB:CC:DD:EE:FF`; `categoria` `propio_con_wazuh` \| `propio_sin_wazuh` \| `tercero`; `tipo` vacío o uno de TIPOS_C; `dueno` obligatorio si es de terceros (`Falta el dueño (es de terceros).`); `ip_fija` vacía o IPv4; `revisar_el` vacío o `YYYY-MM-DD`. Si guarda y hay nombre, la pantalla intenta `nombrar` en Omada.
- Respuestas `{ ok, msg }`. Tras guardar, el frontend recarga el resumen.
- Auditoría: `network_ops_usuario_guardar` (id o nuevo, usuario, admin, rol, activo), `network_ops_tipo_crear` (nombre, cantidad de rutas), `network_ops_cat_equipo_guardar` (mac, categoria, tipo), `network_ops_cat_equipo_borrar` (mac), más `resultado`. Sin nombre, email, dueño ni nota.
- En VPN, la sección plegable **Nuevo tipo de acceso** (debajo de Nuevo acceso) solo para administradores. Los tipos que no son fijos se listan con `tipos_listar` (prefijo y rango de IP).
- Muestras: `node scripts/guardar-muestras-victor-bravo.js --rol administrador` manda `x-rol` en las lecturas. El tapado cubre `usuarios_full` (nombre, email, usuario), `categorias_equipos` (nombre, dueno, nota) y `barrido_red` (nombre, dueno, fab).

## Avisos que abren tickets (etapa 2)


Pendiente del lado n8n. El contrato de alta ya existe:

`POST /api/integrations/bacarnet/tickets` con header `X-Api-Key` (ver mensaje de integración Bacarnet).

## Aviso de cambio de estado a n8n

Cuando un ticket creado por n8n (Victor Bravo) cambia de estado, el backend hace `POST` a `VICTOR_BRAVO_STATUS_WEBHOOK_URL` (por defecto `http://192.168.0.8:5678/webhook/api/v1/ticket-estado`). Si la variable existe y está vacía, el aviso queda desactivado.

**Reconocimiento del ticket:** `tickets.integration_source = 'ciberseguridad'` **o** el email del solicitante está en `VICTOR_BRAVO_REQUESTER_EMAILS` (por defecto `aut.bacar@bacarsa.com.ar,avisos-n8n@bacarsa.com.ar`). Esos tickets **no** se avisan a Bacarnet.

**Headers:** `Content-Type` / `Accept: application/json` y `x-api-token` (mismo token que la API de lectura, vía `getApiToken()`). No enviar `x-forwarded-for`, `x-real-ip` ni `via`.

**Cuerpo:** `{ stTicketId, status, previousStatus, changedAt, title, source }` (sin email ni ids de usuario).

**Reintentos:** si no hay 200 por red/timeout, 404, 408, 429 o 5xx; delays en `VICTOR_BRAVO_STATUS_RETRY_DELAYS_MS` (por defecto `30000,120000,600000,1800000`). 400/401/403 no se reintentan. Un estado nuevo del mismo ticket cancela el reintento pendiente del anterior.

Enganche único: `notifyBacarnetTicketStatusChangeSafe` también dispara `notifyVictorBravoTicketStatusChangeSafe`.

## Cambio de estado desde Victor Bravo

Camino inverso: n8n (192.168.0.8) puede leer y cambiar el estado de **sus** tickets (los que reconoce `isVictorBravoTicket`).

| Método | Ruta |
|--------|------|
| POST | `/api/integrations/victor-bravo/tickets/:id/estado` |
| GET | `/api/integrations/victor-bravo/tickets/:id` |

**Acceso (en este orden):**

1. **IP:** solo `req.socket.remoteAddress` (normalizando `::ffff:`) incluida en `VICTOR_BRAVO_ALLOWED_IPS` (por defecto `192.168.0.8`). Si el pedido trae `x-forwarded-for`, `x-real-ip`, `forwarded` o `via` → **403** `{ ok: false, error: 'forbidden' }` (no debe pasar por Caddy ni por la IP pública).
2. **Token:** header `x-api-token` igual a `getApiToken()` (`VICTOR_BRAVO_API_TOKEN`). Sin token en el servidor → **503**. Ausente o distinto → **401** `{ ok: false, error: 'unauthorized' }`.

**POST cuerpo:** `{ status, source?, changedBy, note? }`

- `status`: `resolved`, `in_progress`, `in-progress` o `in progress` (interno: `in-progress` / `resolved`).
- `changedBy`: texto obligatorio (máx. 100).
- `note`: opcional (máx. 2000).
- Datos inválidos → **400** `{ ok: false, error: 'invalid', message }`.

**Reglas de transición:**

- Ticket inexistente o que no es de n8n → **404** `{ ok: false, error: 'not_found' }`.
- Actual `resolved` / `closed` → no se reabre; **200** `changed: false`.
- Actual igual al pedido → **200** `changed: false`.
- `open` → `in-progress` o `resolved`; `in-progress` → `resolved`: cambia.
- Otro estado actual / transición no listada → **409** `{ ok: false, error: 'transition_not_allowed' }`.
- A `resolved` con horas reales obligatorias faltantes → **409** con `message`.

Al cambiar: mismos efectos que el cambio de estado interno (UPDATE/`closed_at`, notificación, push, `dashboard_update`). Comentario interno con `note` o texto por defecto; si no hay cambio pero viene `note`, también se registra. El aviso saliente a n8n **no** se envía cuando `source: 'victor-bravo'` (evita bucle).

**POST 200:** `{ ok: true, ticketId, status, previousStatus, changed }`

**GET 200:** `{ ok: true, ticketId, status, title, updatedAt, closedAt }` (sin descripción, emails ni usuarios).
