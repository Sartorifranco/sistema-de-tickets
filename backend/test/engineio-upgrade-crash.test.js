/**
 * Spec for DHI-olm6-ep7r-v3u2-yleq (engine.io before 6.6.12).
 *
 * These tests fail while backend/package-lock.json resolves engine.io 6.6.4
 * and pass once that dependency is 6.6.12 or later. They send a real HTTP
 * upgrade through the Socket.IO server the application attaches, then reset
 * the TCP connection before engine.io's default destruction timeout (1000ms).
 *
 * Run from the repository root, after installing backend dependencies:
 *   npm ci --ignore-scripts --prefix backend
 *   node --test backend/test/engineio-upgrade-crash.test.js
 */
'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');

const backendRoot = path.resolve(__dirname, '..');
const harnessPath = path.join(__dirname, 'helpers', 'engineio-upgrade-harness.js');

const WEBSOCKET_KEY = 'dGhlIHNhbXBsZSBub25jZQ==';
const RESET_AFTER_MS = 200;
const SETTLED_AFTER_MS = 1600;

// Every non-matching URL hits the same engine.io upgrade listener. These
// shapes are the ones the HTTP server actually exposes.
const NON_ENGINE_PATHS = [
  '/',
  '/api/auth/login',
  '/api/tickets',
  '/api/notifications/register-token',
  '/uploads/file',
  '/api/public',
  '/mobile',
  '/socket.io',
];

function startHarness() {
  const child = spawn(process.execPath, [harnessPath], {
    cwd: backendRoot,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`harness did not listen\nstdout: ${stdout}\nstderr: ${stderr}`));
    }, 10000);
    child.stdout.on('data', () => {
      const match = stdout.match(/READY (\d+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve(Number(match[1]));
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`harness exited ${code} before listening\nstderr: ${stderr}`));
    });
  });

  return { child, ready, output: () => ({ stdout, stderr }) };
}

function upgradeAndReset(port, requestPath) {
  return new Promise((resolve, reject) => {
    const client = net.connect(port, '127.0.0.1');
    const timer = setTimeout(() => {
      client.destroy();
      reject(new Error(`timed out sending upgrade to ${requestPath}`));
    }, 5000);
    client.on('error', () => {});
    client.on('connect', () => {
      client.write(
        `GET ${requestPath} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          'Connection: Upgrade\r\n' +
          'Upgrade: websocket\r\n' +
          `Sec-WebSocket-Key: ${WEBSOCKET_KEY}\r\n` +
          'Sec-WebSocket-Version: 13\r\n' +
          '\r\n'
      );
      setTimeout(() => {
        clearTimeout(timer);
        if (typeof client.resetAndDestroy === 'function') client.resetAndDestroy();
        else client.destroy();
        resolve();
      }, RESET_AFTER_MS);
    });
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getStatus(port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/health' }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.setTimeout(2000, () => {
      req.destroy();
      reject(new Error('HTTP request timed out'));
    });
    req.on('error', reject);
  });
}

function assertAlive(child, output, requestPath) {
  assert.equal(
    child.exitCode,
    null,
    `process exited with ${child.exitCode} after an unauthenticated upgrade to ${requestPath} ` +
      `was reset before the destruction timeout.\n${output().stderr}`
  );
  assert.equal(child.signalCode, null);
}

test('engine.io path upgrade reset does not crash the process', async () => {
  const harness = startHarness();
  let child;
  try {
    child = harness.child;
    const port = await harness.ready;
    await upgradeAndReset(port, '/socket.io/?EIO=4&transport=websocket');
    await wait(SETTLED_AFTER_MS);
    assertAlive(child, harness.output, '/socket.io/?EIO=4&transport=websocket');
    assert.equal(await getStatus(port), 200);
  } finally {
    if (child && child.exitCode === null) child.kill('SIGKILL');
  }
});

test('unauthenticated upgrade reset on a non-Engine.IO path does not crash the process', async () => {
  const harness = startHarness();
  let child;
  try {
    child = harness.child;
    const port = await harness.ready;
    for (const requestPath of NON_ENGINE_PATHS) {
      await upgradeAndReset(port, requestPath);
      await wait(SETTLED_AFTER_MS);
      assertAlive(child, harness.output, requestPath);
      assert.equal(await getStatus(port), 200, `HTTP stopped answering after ${requestPath}`);
    }
  } finally {
    if (child && child.exitCode === null) child.kill('SIGKILL');
  }
});
