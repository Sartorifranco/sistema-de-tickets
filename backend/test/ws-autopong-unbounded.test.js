'use strict';

/**
 * Spec for the Socket.IO WebSocket server started by src/app.js.
 *
 * An unauthenticated peer completes the HTTP upgrade (the JWT is only read
 * inside the later "connection" listener, and only if a Socket.IO CONNECT
 * packet arrives) and sends WebSocket Ping frames while not reading.
 * ws answers each Ping with a Pong. Those Pongs must not accumulate without
 * a bound while the peer withholds reads.
 *
 * The bound below sits above the 60-frame cap ws applies once it limits
 * pending automatic pongs (60 frames of 125 bytes plus a 2-byte header is
 * under 8 KiB) and below an uncapped user-space write queue. The test fails
 * while that queue can grow past the bound on a socket the server has not
 * closed.
 */

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { test } = require('node:test');

const QUEUE_LIMIT_BYTES = 64 * 1024;
const PING_PAYLOAD_BYTES = 125;
const PINGS_TO_SEND = 100000;

const httpServers = [];
const socketServers = [];

const mysql = require('mysql2/promise');
mysql.createPool = () => {
  const connection = {
    query: async () => [[{ tz: 'UTC' }]],
    execute: async () => [[]],
    release() {}
  };
  return {
    getConnection: async () => connection,
    query: async () => [[]],
    execute: async () => [[]],
    end: async () => {}
  };
};

const originalCreateServer = http.createServer;
http.createServer = function createServer(...args) {
  const server = originalCreateServer.apply(this, args);
  httpServers.push(server);
  return server;
};

const socketIo = require('socket.io');
const OriginalServer = socketIo.Server;
function CapturingServer(...args) {
  const instance = new OriginalServer(...args);
  socketServers.push(instance);
  return instance;
}
Object.setPrototypeOf(CapturingServer, OriginalServer);
CapturingServer.prototype = OriginalServer.prototype;
socketIo.Server = CapturingServer;

process.env.PORT = '0';
process.env.JWT_SECRET = 'placeholder-for-tests';
delete process.env.FIREBASE_CREDENTIALS;

require(path.join(__dirname, '..', 'src', 'app.js'));

function clientPingFrame(payload) {
  const mask = crypto.randomBytes(4);
  const header = Buffer.from([0x89, 0x80 | payload.length]);
  const masked = Buffer.alloc(payload.length);
  for (let i = 0; i < payload.length; i++) {
    masked[i] = payload[i] ^ mask[i & 3];
  }
  return Buffer.concat([header, mask, masked]);
}

function queuedPongBytes(websocket) {
  if (!websocket || !websocket._socket || websocket._socket.destroyed) return 0;
  return websocket._socket._writableState.length + websocket._sender._bufferedBytes;
}

function upgradeWithoutCredentials(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port }, () => {
      const key = crypto.randomBytes(16).toString('base64');
      socket.write(
        'GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\n' +
          'Host: 127.0.0.1\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          'Sec-WebSocket-Version: 13\r\n' +
          `Sec-WebSocket-Key: ${key}\r\n` +
          '\r\n'
      );
    });

    let buffer = Buffer.alloc(0);
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf('\r\n\r\n');
      if (end === -1) return;
      socket.removeListener('data', onData);
      const rest = buffer.subarray(end + 4);
      if (rest.length) socket.unshift(rest);
      socket.pause();
      const header = buffer.subarray(0, end).toString('latin1');
      resolve({ socket, header });
    };

    socket.on('data', onData);
    socket.once('error', reject);
  });
}

async function shutdown() {
  try {
    const cron = require('node-cron');
    for (const task of cron.getTasks().values()) task.stop();
  } catch (err) {
    // cron may not have been loaded if startup failed
  }
  for (const io of socketServers) {
    try {
      io.close();
    } catch (err) {
      // already closed
    }
  }
  await Promise.all(
    httpServers.map(
      (server) =>
        new Promise((resolve) => {
          if (!server.listening) return resolve();
          server.close(() => resolve());
        })
    )
  );
}

test('unauthenticated peer cannot queue unbounded automatic pongs', async (t) => {
  t.after(shutdown);

  const httpServer = httpServers[0];
  const io = socketServers[0];
  assert.ok(httpServer, 'app.js did not create an HTTP server');
  assert.ok(io, 'app.js did not construct the Socket.IO server');

  if (!httpServer.listening) {
    await new Promise((resolve) => httpServer.once('listening', resolve));
  }
  const port = httpServer.address().port;

  const engineSocketPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('engine.io did not accept the upgrade')), 5000);
    io.engine.once('connection', (conn) => {
      clearTimeout(timer);
      resolve(conn.transport.socket);
    });
  });

  const { socket: client, header } = await upgradeWithoutCredentials(port);
  let closed = false;
  client.removeAllListeners('error');
  client.on('error', () => {
    closed = true;
  });
  assert.match(header, /^HTTP\/1\.1 101 /, 'upgrade without a token or Origin must be accepted');

  const websocket = await engineSocketPromise;
  assert.equal(websocket.readyState, 1);

  const payload = Buffer.alloc(PING_PAYLOAD_BYTES, 0x61);
  const frame = clientPingFrame(payload);
  let peak = 0;
  let sent = 0;
  const sample = () => {
    const queued = queuedPongBytes(websocket);
    if (queued > peak) peak = queued;
  };
  websocket.on('close', () => {
    sample();
    closed = true;
  });

  while (sent < PINGS_TO_SEND && !closed && !client.destroyed && peak <= QUEUE_LIMIT_BYTES) {
    let ok = false;
    try {
      ok = client.write(frame);
    } catch (err) {
      closed = true;
      break;
    }
    sent += 1;
    sample();
    if (!ok) {
      await new Promise((resolve) => {
        const done = () => {
          client.removeListener('drain', done);
          client.removeListener('close', done);
          client.removeListener('error', done);
          websocket.removeListener('close', done);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(done, 1000);
        client.once('drain', done);
        client.once('close', done);
        client.once('error', done);
        websocket.once('close', done);
      });
      sample();
    }
  }

  await new Promise((resolve) => setImmediate(resolve));
  sample();
  client.destroy();

  assert.ok(sent > 60, `only ${sent} ping frames were delivered`);
  assert.ok(
    peak <= QUEUE_LIMIT_BYTES,
    `queued automatic pongs reached ${peak} bytes after ${sent} unread pings ` +
      `(readyState ${websocket.readyState}); the server kept buffering Pong frames with no pending-response bound`
  );
});
