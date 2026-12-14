console.log('--- app.js: Iniciando carga del sistema ---');

const express = require('express');
const dotenv = require('dotenv');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');

// 1. Cargar variables de entorno
dotenv.config();

const app = express();
// Necesario para leer IP real detrás de Caddy/Nginx (x-forwarded-for) en chequeos de red interna/VPN
app.set('trust proxy', 1);
const server = http.createServer(app);

// --- 2. CONFIGURACIÓN ROBUSTA DE CORS ---
const allowedOrigins = [
  process.env.FRONTEND_URL,          // Del .env
  'http://bacarsa.dyndns.org:8001',  // Producción externa Frontend
  'http://192.168.0.9:8001',         // Producción interna Frontend
  'http://localhost:3020',           // Desarrollo local React
  'http://localhost:8001',           
  'http://192.168.0.9:5040',         
  'http://localhost:5040',           // Acceso local al backend
  'http://bacarsa.dyndns.org:5040'   // Acceso externo directo al backend
];

const corsOptions = {
  origin: function (origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedOrigins.indexOf(origin) !== -1 || origin.includes('bacarsa.dyndns.org')) {
      callback(null, true);
    } else {
      console.log(`[CORS] Bloqueado: ${origin}`);
      callback(new Error('No permitido por CORS'));
    }
  },
  methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"],
  credentials: true, 
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept"]
};

app.use(cors(corsOptions));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// FUERZA BRUTA: ruta directa para verificar que el servidor responde (ANTES de routers y catch-all)
app.post('/api/notifications/register-token', async (req, res) => {
    console.log('✅ [URGENTE] ¡Endpoint alcanzado! Token recibido:', req.body);
    return res.status(200).json({ success: true, message: 'Ruta funcionando' });
});

// CRÍTICO: /api/notifications lo más arriba posible para register-token (evitar 404)
const notificationRoutes = require('./routes/notificationRoutes');
app.use('/api/notifications', notificationRoutes);

// Servir archivos estáticos
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// --- 3. CONFIGURACIÓN SOCKET.IO ---
const io = new Server(server, {
  cors: corsOptions,
  transports: ['websocket', 'polling']
});

app.set('io', io);
app.use((req, res, next) => {
  req.io = io;
  next();
});

// --- 4. IMPORTACIÓN DE CONFIGURACIÓN FIREBASE (Módulo Compras) ---
require('./config/firebase');

// --- 5. IMPORTACIÓN DE RUTAS ---
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const ticketRoutes = require('./routes/ticketRoutes');
const departmentRoutes = require('./routes/departmentRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const reportRoutes = require('./routes/reportRoutes');
const companyRoutes = require('./routes/companyRoutes');
const depositarioRoutes = require('./routes/depositarioRoutes');
const aiRoutes = require('./routes/aiRoutes');
const { startCronJobs } = require('./services/cronJobs');
const { startPurchaseCrons } = require('./cron/purchaseCron');

// --- 6. DEFINICIÓN DE ENDPOINTS (API) ---
app.use('/api/auth', authRoutes);
app.use('/api/permissions', require('./routes/permissionRoutes'));
app.use('/api/users', userRoutes);
app.use('/api/tickets', ticketRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/activity-logs', require('./routes/activityLogRoutes'));
app.use('/api/notes', require('./routes/noteRoutes'));
app.use('/api/reports', reportRoutes);
app.use('/api/metrics', require('./routes/metricsRoutes'));
app.use('/api/companies', companyRoutes);
app.use('/api/depositarios', depositarioRoutes);
app.use('/api/treasury-machines', require('./routes/treasuryMachineRoutes'));
app.use('/api/monitoring', require('./routes/monitoringRoutes'));
app.use('/api/network-ops', require('./routes/networkOpsRoutes'));
app.use('/api/ai', aiRoutes);
app.use('/api/developer', require('./routes/developerRoutes'));
app.use('/api/purchases', require('./routes/purchaseRoutes'));
app.use('/api/suppliers', require('./routes/supplierRoutes'));
app.use('/api/system-modules', require('./routes/systemModuleRoutes'));
app.use('/api/authorizations', require('./routes/ticketAuthorizationRoutes'));
app.use('/api/alert-setup', require('./routes/alertSetupRoutes'));

// ✅ RUTAS PÚBLICAS (Para registro sin token)
app.use('/api/integrations/bacarnet', require('./routes/bacarnetIntegrationRoutes'));
app.use('/api/integrations/victor-bravo', require('./routes/victorBravoIntegrationRoutes'));

app.use('/api/public', require('./routes/publicDataRoutes'));

// ✅ RUTAS DE ADMINISTRACIÓN (Problemáticas y Ubicaciones)
app.use('/api/admin', require('./routes/problemAdminRoutes'));

// ✅ RUTAS DE DATOS GENERALES (Para tickets y perfiles)
app.use('/api', require('./routes/dataRoutes'));

// --- 7. SOCKET.IO EVENTOS ---
io.on('connection', (socket) => {
  const token = socket.handshake.auth.token;
  if (token) {
      try {
          const decoded = jwt.verify(token, process.env.JWT_SECRET);
          socket.join(`user-${decoded.id}`);
          if (decoded.role) socket.join(decoded.role);
          if (decoded.department_id) socket.join(`department-${decoded.department_id}`);
          console.log(`✅ Socket conectado: user-${decoded.id} (${socket.id})`);
      } catch (error) {
          // Token inválido o expirado
      }
  }
  
  socket.on('disconnect', () => {
      // console.log('Socket desconectado');
  });
});

// --- 7b. MANEJO DE ERRORES (JSON para API; evita HTML "Conflict" en el cliente) ---
app.use((err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }
    const statusCode = res.statusCode >= 400 ? res.statusCode : 500;
    const message = err.message || 'Error interno del servidor.';
    if (statusCode >= 500) {
        console.error(`[API ERROR] ${statusCode} ${req.method} ${req.originalUrl}: ${message}`, err.stack || '');
    } else {
        console.warn(`[API] ${statusCode} ${req.method} ${req.originalUrl}: ${message}`);
    }
    if (req.path.startsWith('/api')) {
        return res.status(statusCode).json({ success: false, message });
    }
    return res.status(statusCode).send(message);
});

// --- 8. SERVIR FRONTEND (PRODUCCIÓN) ---
// NOTA: app.use('/api/notifications', ...) está ARRIBA para que POST /register-token no caiga aquí
function toFieldShell(html) {
  return html
    .replace(/href="[^"]*manifest\.json"/, 'href="/manifest-recorridos.json"')
    .replace(/name="theme-color" content="[^"]*"/, 'name="theme-color" content="#0f172a"')
    .replace(/rel="apple-touch-icon" href="[^"]*"/, 'rel="apple-touch-icon" href="/images/recorridos-192.png"')
    .replace(/<title>[^<]*<\/title>/, '<title>Recorridos</title>')
    .replace(/name="viewport" content="[^"]*"/, 'name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"')
    .replace(
      '</head>',
      '<meta name="mobile-web-app-capable" content="yes">' +
      '<meta name="apple-mobile-web-app-capable" content="yes">' +
      '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">' +
      '<meta name="apple-mobile-web-app-title" content="Recorridos"></head>'
    );
}

app.get(/^\/(mobile|depositarios)\/?$/, (req, res) => {
  const file = path.resolve(__dirname, '../../frontend/build', 'index.html');
  fs.readFile(file, 'utf8', (err, html) => {
    if (err) {
      return res.status(503).type('html').send('La app de recorridos todavía no está publicada.');
    }
    res.set('Cache-Control', 'no-store');
    res.type('html').send(toFieldShell(html));
  });
});

app.use(express.static(path.join(__dirname, '../../frontend/build')));
app.get('*', (req, res) => {
  if (req.url.startsWith('/api')) {
      return res.status(404).json({ success: false, message: 'API Endpoint no encontrado' });
  }
  res.sendFile(path.resolve(__dirname, '../../frontend/build', 'index.html'));
});

// --- 8a. ERRORES DEL FRONTEND ESTÁTICO ---
// El manejador 7b queda antes de express.static: sin esto, las rutas mal formadas de los
// bots (p. ej. /%c0%ae%c0%ae/etc/passwd → URIError) caían al manejador de Express y
// llenaban el log con el stack completo.
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = Number(err && (err.status || err.statusCode)) || 0;
    if (err instanceof URIError || status === 400) {
        return res.status(400).type('text').send('Solicitud inválida.');
    }
    if (status === 404 || status === 416) {
        return res.status(status).end();
    }
    console.error(`[STATIC ERROR] ${req.method} ${String(req.originalUrl).slice(0, 200)}: ${err && err.message}`);
    return res.status(status >= 400 && status < 600 ? status : 500).type('text').send('Error interno del servidor.');
});

// --- 8b. CAÍDAS DEL PROCESO (deja rastro en el log antes de que PM2 reinicie) ---
process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    console.error('[CRASH EVITADO] Promesa rechazada sin manejar:', err.message, err.stack || '');
});

process.on('uncaughtException', (err) => {
    console.error('[CRASH] Excepción no capturada:', err.message, err.stack || '');
    process.exit(1);
});

// --- 9. INICIO DEL SERVIDOR ---
const PORT = process.env.PORT || 5040;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Servidor corriendo en puerto ${PORT}`);
  const pool = require('./config/db');
  const { ensureSharedTechnicianRoutes } = require('./services/technicianRouteSchema');
  ensureSharedTechnicianRoutes(pool)
    .then(() => console.log('[Rutas] Hojas compartidas: una sola por fecha.'))
    .catch((err) => console.error('[Rutas] No se pudo unificar la hoja por fecha:', err.message));
  startCronJobs();
  startPurchaseCrons();

  require('./services/notificationService').getNotificationConfigStatus()
    .then((status) => {
      console.log('--- Estado de notificaciones ---');
      console.log('Email:', status.email.configured ? '✅ Configurado' : '⚠️ ' + (status.email.message || 'No configurado'));
      console.log('Push:', status.push.configured ? `✅ Firebase OK (${status.push.usersWithFcmToken} usuarios con FCM)` : '⚠️ ' + (status.push.message || 'No configurado'));
      console.log('WhatsApp:', status.whatsapp.configured ? '✅ Twilio configurado' : '⚠️ ' + (status.whatsapp.message || 'No configurado'));
      console.log('---');
    })
    .catch((e) => console.warn('[Startup] No se pudo verificar notificaciones:', e.message));
});