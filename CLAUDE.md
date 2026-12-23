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

## Pendientes (2026-12-22)
1. **Paquetes con fallas (`npm audit`): hecho lo razonable (2026-12-22).** Backend: 7 moderadas (firebase-admin 14 con API modular, nodemailer 10, `afinn-165` fijado en 1.0.4 con `overrides` porque la 2.x es solo ESM). Frontend: 39 (firebase 13, jspdf 4.2.1, react-router-dom 7.18.8); casi todo viene de `react-scripts` (armado y servidor de desarrollo, no llega al navegador): la salida de fondo es pasar a Vite, solo si hace falta por otro motivo. exceljs: npm propone bajarlo, se deja. `sequelize`/`sequelize-cli` se dejan. Frontend sin advertencias de ESLint (2026-12-22): mantener `npx eslint src --max-warnings=0`. Node: servidor 22.19 (sin nvm); PC de desarrollo 20.15: con ella `npm install` en backend saltea `@google-cloud/firestore` (firebase-admin 14 pide Node 22), para probar usar `npx -y -p node@22 node archivo.js`.
2. **Operaciones de Red: replicar TODO el panel autbacar en tickets, por etapas.** Plan, acciones y estado de cada etapa: `docs/VICTOR_BRAVO_ACCIONES.md`. Etapa 1 (alertas) hecha; falta probarla con una alerta MEDIA+ con ticket (pedida al compañero el 2026-12-17). Etapa 2 (`red_buscar`, `switch`, `red_equipo`): esperando que el compañero las habilite para el token y mande respuestas reales.
3. Decidido NO hacer: límite de intentos de inicio de sesión (la gente se olvida la contraseña; ya existe "Olvidé mi contraseña").
4. **Backups de n8n (192.168.0.8) a srvback:** en pausa hasta que el compañero libere la sesión de IA de esa PC; primero preguntarle cómo está instalado n8n (base, carpeta .n8n, dónde está N8N_ENCRYPTION_KEY sin el valor, tablas del panel, backups actuales, acceso a \\srvback). (Doble factor en Google Workspace: el usuario decidió no hacerlo por ahora.)
