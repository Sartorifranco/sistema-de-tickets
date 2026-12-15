# Sistema de Tickets Bacar

El usuario no es técnico con la consola. Responder en español rioplatense, con comandos completos para copiar y pegar (rutas absolutas, sin `<...>`).

## Proyecto
- Backend: Node/Express + MySQL (`backend/`, puerto 5040, pm2 "backend", detrás de Caddy con HTTPS). Frontend: React + TypeScript + Tailwind (CRA, `frontend/`). `frontend/build` está versionado en git.
- GitHub `Sartorifranco/sistema-de-tickets`. **Rama de producción: `cursor/christmas-theme-tickets-b6b1`.** Trabajar en una rama nueva y unir con `--no-ff` solo con el OK del usuario.
- Servidor de producción: `C:\ST - Bacar` en 192.168.0.9. MySQL en 192.168.0.9:3316. Secretos solo en `backend/.env` del servidor (nunca en código, logs, commits ni chats).
- Docs: `docs/DEPLOY.md`, `docs/NETWORK_OPS.md` (Victor Bravo), `docs/DOBLE_FACTOR.md`, `docs/bacarnet-integracion.md`.

## Antes de entregar comandos de despliegue
- Backend: correr los tests `npm run test:*` que toque el cambio.
- Frontend: `cd frontend; npx eslint <carpeta> --max-warnings=0` y `npm run build` completo (el build del servidor falla con `no-restricted-globals`: usar `window.history`, `window.location`). Después descartar el build local: `git checkout -- build; git clean -fdq build`.
- Despliegue típico en el servidor: `cd "C:\ST - Bacar"; git checkout -- frontend/build; git pull`, `pm2 restart backend`, `cd frontend; npm run build`. Si el build falla con `ENOTEMPTY ... build\assets\video`: reintentar o borrar esa carpeta.

## Integraciones
- **Victor Bravo** (panel de seguridad n8n de un compañero, 192.168.0.8:5678): módulo Operaciones de Red (solo red interna, permiso Operaciones de Red y doble factor). Lectura `GET {N8N_NETWORK_OPS_BASE_URL}?recurso=`, acción `POST .../accion` (hoy solo `codigo_nuevo` de Wi-Fi). Webhook de estado de tickets hacia n8n y endpoint entrante `/api/integrations/victor-bravo/tickets/:id[/estado]` (solo desde 192.168.0.8, puerto 5040 directo). Estado y próximos pasos: memoria `network-ops-etapa2-companero`.
- **Bacarnet** (los clientes internos crean tickets desde ahí; desde 2026-09): entrante `/api/integrations/bacarnet` con `X-Api-Key` = `BACARNET_INTEGRATION_API_KEY`; saliente `bacarnetWebhookService.js` → `BACARNET_WEBHOOK_URL` con la misma clave. Los tickets de Victor Bravo se excluyen.

## Pendientes (2026-12-15)
1. **PRIORIDAD: Bacarnet.** El aviso de cambio de estado hacia Bacarnet responde `401 {"error":"API key inválida"}` (visto en `pm2 logs backend`, p. ej. ticket #2770). Bacarnet sí se usa: hay que dejarlo andando. Revisar en el servidor si `BACARNET_WEBHOOK_URL` y la clave que espera Bacarnet coinciden (puede que Bacarnet espere otra clave u otro header para su webhook que para la entrada). No pedir la clave por chat.
2. **Paquetes con fallas (`npm audit`).** Backend 49 (6 críticos: proxy-addr vía express, mongoose/mongodb vía `natural`, protobufjs y websocket-driver vía Firebase, cross-spawn). Frontend 115 (6 críticos: jspdf directo, el resto de herramientas de compilación). Paso 1: `npm audit fix` sin `--force` en backend y frontend, probar y desplegar. Paso 2: jspdf a 4.x por separado, probando cada PDF que genera el sistema.
3. Victor Bravo: esperar la documentación del compañero para estados de alerta, "volver a avisar" y datos extra del resumen; etapa 2 VPN y aislar equipos.
4. Decidido NO hacer: límite de intentos de inicio de sesión (la gente se olvida la contraseña; ya existe "Olvidé mi contraseña").
5. Recomendado al usuario (fuera del código): doble factor en Google Workspace para IT; carpeta de backups de n8n en srvback.
