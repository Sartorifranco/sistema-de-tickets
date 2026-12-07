/**
 * Child process used by engineio-upgrade-crash.test.js.
 *
 * Mirrors the production wiring in backend/src/app.js:
 * an HTTP server, a Socket.IO Server attached to that same server with the
 * websocket transport enabled, and an uncaughtException handler that exits.
 * Socket.IO options that the application leaves unset (including
 * destroyUpgrade and destroyUpgradeTimeout) stay at the engine.io defaults.
 */
'use strict';

const http = require('http');
const { Server } = require('socket.io');

process.on('uncaughtException', (err) => {
  process.stderr.write(`[CRASH] ${err && err.code ? err.code : ''} ${err && err.message ? err.message : err}\n`);
  process.exit(1);
});

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('ok');
});

new Server(server, {
  cors: {
    origin: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE'],
    credentials: true,
  },
  transports: ['websocket', 'polling'],
});

server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  process.stdout.write(`READY ${address.port}\n`);
});
