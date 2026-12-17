# Sistema de Tickets Bacar

El usuario no es técnico con la consola. Responder en español rioplatense, con comandos completos para copiar y pegar (rutas absolutas, sin `<...>`).

## Proyecto
- Backend: Node/Express + MySQL (`backend/`, puerto 5040, pm2 "backend", detrás de Caddy con HTTPS). Frontend: React + TypeScript + Tailwind (CRA, `frontend/`). `frontend/build` NO está en git (desde 2026-12-15): se arma siempre en el servidor con `npm run build`. Caddy sirve esa carpeta.
- GitHub `Sartorifranco/sistema-de-tickets`. **Rama de producción: `cursor/christmas-theme-tickets-b6b1`.** Trabajar en una rama nueva y unir con `--no-ff` solo con el OK del usuario.
- Servidor de producción: `C:\ST - Bacar` en 192.168.0.9. MySQL en 192.168.0.9:3316. Secretos solo en `backend/.env` del servidor (nunca en código, logs, commits ni chats).
- PDFs: usar siempre `frontend/src/utils/pdfBrand.ts` (diseño institucional: logo, encabezado, pie con Página X de Y, tablas y tarjetas). No capturas de pantalla con html2canvas salvo gráficos chicos. Solo caracteres latin1 en el texto del PDF.
- Docs: `docs/DEPLOY.md`, `docs/NETWORK_OPS.md` (Victor Bravo), `docs/DOBLE_FACTOR.md`, `docs/bacarnet-integracion.md`.

## Antes de entregar comandos de despliegue
- Backend: correr los tests `npm run test:*` que toque el cambio.
- Frontend: `cd frontend; npx eslint <carpeta> --max-warnings=0` y `npm run build` completo (el build del servidor falla con `no-restricted-globals`: usar `window.history`, `window.location`).
- Despliegue típico en el servidor: `cd "C:\ST - Bacar"; git pull`, `pm2 restart backend`, `cd frontend; npm run build`. Si el cambio es solo de backend, el build se puede saltear (queda el frontend anterior). Si el build falla con `ENOTEMPTY ... build\assets\video`: reintentar o borrar esa carpeta.

## Integraciones
- **Victor Bravo** (panel de seguridad n8n de un compañero, 192.168.0.8:5678): módulo Operaciones de Red (solo red interna, permiso Operaciones de Red y doble factor). Lectura `GET {N8N_NETWORK_OPS_BASE_URL}?recurso=`, acción `POST .../accion` (hoy solo `codigo_nuevo` de Wi-Fi). Webhook de estado de tickets hacia n8n y endpoint entrante `/api/integrations/victor-bravo/tickets/:id[/estado]` (solo desde 192.168.0.8, puerto 5040 directo). Estado y próximos pasos: memoria `network-ops-etapa2-companero`.
- **Bacarnet** (los clientes internos crean tickets desde ahí; desde 2026-09): entrante `/api/integrations/bacarnet` con `X-Api-Key` = `BACARNET_INTEGRATION_API_KEY`; saliente `bacarnetWebhookService.js` → `BACARNET_WEBHOOK_URL` con la misma clave. Los tickets de Victor Bravo se excluyen. Del lado de Bacarnet (código en `C:\Users\Admin\Desktop\intranet1`) es UNA sola clave, `ST_INTEGRATION_API_KEY`, para llamarnos y para validar su webhook `/api/st-tickets/webhooks/estado`: si difiere de la nuestra, se corta en las dos direcciones (pasó hasta 2026-12-15). Diagnóstico sin mostrar la clave: memoria `bacarnet-webhook-estado`.

## Pendientes (2026-12-15)
1. **Paquetes con fallas (`npm audit`).** Paso 1 hecho (rama `fix/npm-audit`): `npm audit fix` sin `--force`. Backend 49 a 17 (0 críticos), frontend 115 a 80 (2 críticos). `natural` 8.2 trae `afinn-165` 2.x (solo ESM, no carga en Node 20.15): se fijó `afinn-165` 1.0.4 con `overrides` en `backend/package.json` (solo usamos BayesClassifier y JaroWinkler). Al desplegar: `npm install` en backend. Paso 2 hecho: jspdf 4.2.1 (frontend con 1 crítico, websocket-driver, solo de desarrollo). Paso 3 hecho (2026-12-17): nodemailer 7 a 10.6.7 (backend 17 fallas, 2 altas; pide Node >= 20; al desplegar `npm install` en backend y probar un mail real). Paso 4 hecho (2026-12-17): `npm audit fix` sin `--force` en backend (jws 3.2.3 de jsonwebtoken, form-data, semver): backend 14 fallas, 0 altas. firebase-admin 14 pide Node >= 22 y el servidor tiene Node 20.15 (sin soporte desde 2026-04): primero actualizar Node en el servidor, después firebase-admin. Lo que queda (firebase-admin 14 en backend; firebase 13, exceljs, react-router-dom 7, react-scripts/websocket-driver en frontend) son cambios de versión mayor: evaluar uno por uno; websocket-driver es solo del servidor de desarrollo. `sequelize` (npm propone bajarlo) y `sequelize-cli` (desarrollo) se dejan.
2. Victor Bravo: esperar la documentación del compañero para estados de alerta, "volver a avisar" y datos extra del resumen; etapa 2 VPN y aislar equipos.
3. Decidido NO hacer: límite de intentos de inicio de sesión (la gente se olvida la contraseña; ya existe "Olvidé mi contraseña").
4. Recomendado al usuario (fuera del código): carpeta de backups de n8n en srvback. (Doble factor en Google Workspace: el usuario decidió no hacerlo por ahora.)
