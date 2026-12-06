'use strict';

/**
 * Engine.IO polling POST bodies must be rejected when they arrive as more
 * small chunks than the chunk budget, even if the total size stays under
 * maxHttpBufferSize (1_000_000 bytes).
 *
 * backend/src/app.js attaches socket.io 4.8.1 with the polling transport and
 * does not require a token before the Engine.IO session accepts a POST.
 * engine.io 6.6.4 (locked by backend/package-lock.json) appends every text
 * chunk with `chunks += data` and only stops once the summed byte length
 * passes maxHttpBufferSize. engine.io 6.6.13 rejects the request with 413
 * once more than maxBufferedChunks (default 10_000) chunks have been buffered,
 * and it does that before concatenating them into one string.
 *
 * These tests fail while 6.6.4 is installed and pass once engine.io is
 * 6.6.13 or newer. Run from the repository root:
 *
 *   node --test --test-force-exit backend/test/engineio-polling-chunk-limit.test.js
 *
 * --test-force-exit is required because a polling session that never gets a
 * follow-up poll keeps Engine.IO's 30s close timer alive after the assertions.
 */

const assert = require('node:assert/strict');
const http = require('http');
const net = require('net');
const test = require('node:test');
const express = require('express');
const { Server } = require('socket.io');

// Above the 6.6.13 default chunk budget (10_000) and under maxHttpBufferSize.
const ATTACK_CHUNKS = 200_000;
const MAX_ATTACK_MS = 1_500;

const allowedOrigins = [
  'http://bacarsa.dyndns.org:8001',
  'http://192.168.0.9:8001',
  'http://localhost:3020',
  'http://localhost:8001',
  'http://192.168.0.9:5040',
  'http://localhost:5040',
  'http://bacarsa.dyndns.org:5040',
];

const corsOptions = {
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedOrigins.indexOf(origin) !== -1 || origin.includes('bacarsa.dyndns.org')) {
      callback(null, true);
    } else {
      callback(new Error('No permitido por CORS'));
    }
  },
  methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE'],
  credentials: true,
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept'],
};

function statusCode(raw) {
  const match = /^HTTP\/1\.[01] (\d{3})/.exec(raw);
  assert.ok(match, `expected an HTTP status line, got ${JSON.stringify(raw.slice(0, 180))}`);
  return Number(match[1]);
}

function sidFrom(raw) {
  const body = raw.split('\r\n\r\n').slice(1).join('\r\n\r\n');
  const match = body.match(/sid["\\]*:["\\]*([A-Za-z0-9_-]+)/);
  assert.ok(match, `expected a polling session id, got ${JSON.stringify(body.slice(0, 200))}`);
  return match[1];
}

function httpExchange(port, write) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ port, host: '127.0.0.1' });
    const parts = [];
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(parts).toString('utf8');
      if (err && !raw) reject(err);
      else resolve(raw);
    };
    sock.setNoDelay(true);
    sock.setTimeout(20_000, () => finish(new Error('socket timeout')));
    sock.on('connect', () => write(sock));
    sock.on('data', (chunk) => parts.push(chunk));
    sock.on('error', finish);
    sock.on('close', () => finish());
  });
}

function openSession(port, extraQuery) {
  const path = `/socket.io/?EIO=4&transport=polling${extraQuery}`;
  return httpExchange(port, (sock) => {
    sock.end(
      `GET ${path} HTTP/1.1\r\n` +
        'Host: 127.0.0.1\r\n' +
        'Connection: close\r\n' +
        '\r\n'
    );
  });
}

function postOneByteChunks(port, sid, count) {
  const head =
    `POST /socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)} HTTP/1.1\r\n` +
    'Host: 127.0.0.1\r\n' +
    'Connection: close\r\n' +
    'Transfer-Encoding: chunked\r\n' +
    'Content-Type: text/plain;charset=UTF-8\r\n' +
    '\r\n';
  return httpExchange(port, (sock) => {
    sock.write(head);
    const piece = Buffer.from('1\r\n2\r\n');
    let sent = 0;
    const writeMore = () => {
      if (sock.destroyed) return;
      let ok = true;
      while (sent < count && ok && !sock.destroyed) {
        ok = sock.write(piece);
        sent += 1;
      }
      if (sock.destroyed) return;
      if (sent >= count) {
        sock.end('0\r\n\r\n');
        return;
      }
      sock.once('drain', writeMore);
    };
    writeMore();
  });
}

async function fragmentedPost(port, extraQuery) {
  const handshake = await openSession(port, extraQuery);
  assert.equal(statusCode(handshake), 200);
  const sid = sidFrom(handshake);
  const started = Date.now();
  const response = await postOneByteChunks(port, sid, ATTACK_CHUNKS);
  return { status: statusCode(response), elapsedMs: Date.now() - started, response };
}

let server;
let io;
let port;

test.before(async () => {
  const app = express();
  server = http.createServer(app);
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  // Same socket options as backend/src/app.js: polling stays enabled and
  // nothing in the connection handler rejects a missing token.
  io = new Server(server, {
    cors: corsOptions,
    transports: ['websocket', 'polling'],
  });
  io.on('connection', (socket) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (token) {
      socket.join('authenticated');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});

test.after(async () => {
  server.closeAllConnections();
  await io.close();
});

test('a single polling POST chunk is accepted with no credentials', async () => {
  const handshake = await openSession(port, '');
  assert.equal(statusCode(handshake), 200);
  const sid = sidFrom(handshake);
  const response = await httpExchange(port, (sock) => {
    sock.end(
      `POST /socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)} HTTP/1.1\r\n` +
        'Host: 127.0.0.1\r\n' +
        'Connection: close\r\n' +
        'Content-Type: text/plain;charset=UTF-8\r\n' +
        'Content-Length: 1\r\n' +
        '\r\n' +
        '2'
    );
  });
  assert.equal(statusCode(response), 200);
  assert.ok(response.endsWith('ok'));
});

test('polling POST split into many small chunks is rejected', { timeout: 60_000 }, async () => {
  const { status, elapsedMs } = await fragmentedPost(port, '');
  assert.equal(
    status,
    413,
    `a ${ATTACK_CHUNKS}-byte polling body split into 1-byte chunks must be rejected`
  );
  assert.ok(
    elapsedMs < MAX_ATTACK_MS,
    `chunked polling POST took ${elapsedMs}ms; the server buffered chunks without a bound`
  );
});

test('JSONP polling POST split into many small chunks is rejected', { timeout: 60_000 }, async () => {
  const { status, elapsedMs } = await fragmentedPost(port, '&j=1');
  assert.equal(status, 413);
  assert.ok(
    elapsedMs < MAX_ATTACK_MS,
    `chunked JSONP polling POST took ${elapsedMs}ms; the server buffered chunks without a bound`
  );
});
