'use strict';

/**
 * Spec for the dev-server crash in http-proxy-middleware before 2.0.12.
 *
 * `npm start` (react-scripts 5.0.1) loads the string `proxy` in package.json
 * through react-dev-utils prepareProxy and webpack-dev-server. That configures
 * http-proxy-middleware with ws: true and a context function that does not
 * match GET upgrades asking for HTML, or GET upgrades with no Accept header.
 * An unmatched Upgrade leaves the raw socket without an error listener, so a
 * TCP reset becomes an unhandled ECONNRESET and the process exits.
 *
 * These tests fail while frontend/package-lock.json resolves
 * http-proxy-middleware below 2.0.12, and pass once it resolves to 2.0.12 or
 * a later 2.x that keeps the same createProxyMiddleware API.
 *
 * Run:
 *   node --test frontend/test/http-proxy-middleware-upgrade-reset.test.js
 */

const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const FRONTEND_DIR = path.resolve(__dirname, '..');
const LOCK_PACKAGES = [
  'http-proxy-middleware',
  'webpack-dev-server',
  'webpack',
  'react-dev-utils',
];

function lockedVersion(name) {
  const lock = JSON.parse(
    fs.readFileSync(path.join(FRONTEND_DIR, 'package-lock.json'), 'utf8')
  );
  const entry = lock.packages && lock.packages[`node_modules/${name}`];
  if (!entry || !entry.version) {
    throw new Error(`package-lock.json has no version for ${name}`);
  }
  return entry.version;
}

function installDirFor(versions) {
  const stamp = LOCK_PACKAGES.map((name) => `${name}@${versions[name]}`).join('_');
  return path.join(os.tmpdir(), 'hpm-upgrade-reset-spec', stamp);
}

function ensureInstalled(versions) {
  const dir = installDirFor(versions);
  const marker = path.join(dir, 'node_modules', 'http-proxy-middleware', 'package.json');
  if (fs.existsSync(marker)) {
    const installed = JSON.parse(fs.readFileSync(marker, 'utf8')).version;
    if (installed === versions['http-proxy-middleware']) return dir;
  }
  fs.mkdirSync(dir, { recursive: true });
  const manifest = {
    name: 'hpm-upgrade-reset-spec',
    private: true,
    dependencies: {
      webpack: versions.webpack,
      'webpack-dev-server': versions['webpack-dev-server'],
      'react-dev-utils': versions['react-dev-utils'],
      'http-proxy-middleware': versions['http-proxy-middleware'],
    },
    overrides: {
      'http-proxy-middleware': versions['http-proxy-middleware'],
    },
  };
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify(manifest, null, 2)
  );
  execFileSync(
    'npm',
    ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
    { cwd: dir, stdio: 'inherit' }
  );
  const installed = JSON.parse(fs.readFileSync(marker, 'utf8')).version;
  if (installed !== versions['http-proxy-middleware']) {
    throw new Error(
      `installed http-proxy-middleware ${installed}, lockfile has ${versions['http-proxy-middleware']}`
    );
  }
  return dir;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function waitForPortLine(child) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const onStdout = (chunk) => {
      stdout += chunk;
      const match = stdout.match(/HPM_TEST_PORT (\d+)/);
      if (match) {
        cleanup();
        resolve({ port: Number(match[1]), child, stdout, stderr });
      }
    };
    const onStderr = (chunk) => {
      stderr += chunk;
    };
    const onExit = (code, signal) => {
      cleanup();
      reject(
        new Error(
          `server exited before listening (code ${code}, signal ${signal})\n${stderr}\n${stdout}`
        )
      );
    };
    function cleanup() {
      child.stdout.off('data', onStdout);
      child.stderr.off('data', onStderr);
      child.off('exit', onExit);
    }
    child.stdout.on('data', onStdout);
    child.stderr.on('data', onStderr);
    child.on('exit', onExit);
  });
}

function resetUpgrade(port, requestPath, headers) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1');
    const finish = () => resolve();
    sock.once('error', finish);
    sock.once('connect', () => {
      const lines = [
        `GET ${requestPath} HTTP/1.1`,
        ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
        'Connection: Upgrade',
        'Upgrade: websocket',
        'Sec-WebSocket-Version: 13',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        '',
        '',
      ];
      sock.write(lines.join('\r\n'));
      setTimeout(() => {
        if (typeof sock.resetAndDestroy === 'function') sock.resetAndDestroy();
        else sock.destroy();
        resolve();
      }, 300);
    });
  });
}

function httpStatus(port, headers) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      {
        host: '127.0.0.1',
        port,
        path: '/health-after-reset',
        headers,
        timeout: 2000,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('timeout'));
    });
  });
}

async function runScenario(modulesDir, mode) {
  const port = await freePort();
  const child = spawn(process.execPath, [__filename, 'child', mode], {
    cwd: modulesDir,
    env: {
      ...process.env,
      NODE_PATH: path.join(modulesDir, 'node_modules'),
      HPM_TEST_PORT: String(port),
      HPM_FRONTEND_DIR: FRONTEND_DIR,
      MODULES_DIR: modulesDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const ready = await waitForPortLine(child);
  async function expectStillServing(step) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `${step}: process exited after the unmatched upgrade reset ` +
          `(code ${child.exitCode}, signal ${child.signalCode})\n${stderr}`
      );
    }
    try {
      const status = await httpStatus(ready.port, { Accept: 'text/html' });
      assert.ok(status > 0, `${step}: HTTP status ${status}`);
    } catch (err) {
      throw new Error(
        `${step}: server did not answer after the unmatched upgrade reset ` +
          `(${err.message})\n${stderr}`
      );
    }
  }
  try {
    if (mode === 'wds') {
      await resetUpgrade(ready.port, '/api/tickets', {
        Host: `127.0.0.1:${ready.port}`,
        Accept: 'text/html',
      });
      await expectStillServing('before any ordinary request');
      await resetUpgrade(ready.port, '/no-such-path', {
        Host: `127.0.0.1:${ready.port}`,
      });
      await resetUpgrade(ready.port, '/index.html', {
        Host: `127.0.0.1:${ready.port}`,
        Accept: 'text/html,application/xhtml+xml',
      });
      await resetUpgrade(ready.port, '/api/tickets', {
        Host: 'attacker.example',
        Accept: 'text/html',
      });
      await expectStillServing('after the dev server had served HTTP');
    } else {
      await resetUpgrade(ready.port, '/not-api', {
        Host: `127.0.0.1:${ready.port}`,
      });
      await expectStillServing('before any ordinary request');
      await resetUpgrade(ready.port, '/other', {
        Host: `127.0.0.1:${ready.port}`,
        Accept: 'text/html',
      });
      await expectStillServing('after an ordinary HTTP request');
    }
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
  }
}

function startChild() {
  const mode = process.argv[3];
  const port = Number(process.env.HPM_TEST_PORT);
  const frontendDir = process.env.HPM_FRONTEND_DIR;
  if (mode === 'wds') {
    startDevServer(port, frontendDir);
    return;
  }
  if (mode === 'string-filter') {
    startStringFilterServer(port);
    return;
  }
  throw new Error(`unknown child mode ${mode}`);
}

function startDevServer(port, frontendDir) {
  const path = require('path');
  const fs = require('fs');
  const webpack = require('webpack');
  const WebpackDevServer = require('webpack-dev-server');
  const { prepareProxy } = require('react-dev-utils/WebpackDevServerUtils');

  const pkg = JSON.parse(
    fs.readFileSync(path.join(frontendDir, 'package.json'), 'utf8')
  );
  const appPublic = path.join(frontendDir, 'public');
  const proxyConfig = prepareProxy(pkg.proxy, appPublic, '/');
  if (!proxyConfig || !proxyConfig[0] || proxyConfig[0].ws !== true) {
    throw new Error('prepareProxy did not enable ws');
  }
  if (typeof proxyConfig[0].context !== 'function') {
    throw new Error('prepareProxy did not install a function context filter');
  }

  const entryDir = path.join(process.env.MODULES_DIR, 'src');
  fs.mkdirSync(entryDir, { recursive: true });
  const entry = path.join(entryDir, 'index.js');
  fs.writeFileSync(entry, 'module.exports = {};\n');

  const compiler = webpack({
    mode: 'development',
    entry,
    output: {
      path: path.join(process.env.MODULES_DIR, 'dist'),
      filename: 'bundle.js',
    },
    stats: 'errors-only',
    infrastructureLogging: { level: 'error' },
  });

  const server = new WebpackDevServer(
    {
      host: '127.0.0.1',
      port,
      hot: true,
      open: false,
      liveReload: false,
      webSocketServer: 'ws',
      setupExitSignals: false,
      allowedHosts: ['not-the-attacker.example'],
      static: { directory: appPublic, publicPath: ['/'] },
      devMiddleware: { publicPath: '' },
      historyApiFallback: { disableDotRule: true, index: '/' },
      client: {
        overlay: false,
        webSocketURL: { pathname: '/ws' },
      },
      proxy: proxyConfig,
    },
    compiler
  );

  server.startCallback((err) => {
    if (err) {
      console.error(err);
      process.exit(1);
    }
    const address = server.server.address();
    console.log(`HPM_TEST_PORT ${address.port}`);
  });
}

function startStringFilterServer(port) {
  const http = require('http');
  const { createProxyMiddleware } = require('http-proxy-middleware');
  const context = '/api';
  const proxyConfig = {
    context,
    target: 'http://127.0.0.1:9',
    ws: true,
    logLevel: 'silent',
    changeOrigin: true,
    onError(err, req, res) {
      if (res && typeof res.writeHead === 'function' && !res.headersSent) {
        res.writeHead(502);
      }
      if (res && typeof res.end === 'function') {
        res.end('proxy-error');
      }
    },
  };
  const middleware = createProxyMiddleware(context, proxyConfig);
  const server = http.createServer((req, res) => {
    middleware(req, res, () => {
      res.statusCode = 200;
      res.end('next');
    });
  });
  server.on('error', () => {});
  server.on('upgrade', middleware.upgrade);
  server.listen(port, '127.0.0.1', () => {
    console.log(`HPM_TEST_PORT ${server.address().port}`);
  });
}

if (process.argv[2] === 'child') {
  startChild();
} else {
  test(
    'CRA dev server stays up when an unmatched upgrade is reset',
    { timeout: 180000 },
    async () => {
      const versions = Object.fromEntries(
        LOCK_PACKAGES.map((name) => [name, lockedVersion(name)])
      );
      const modulesDir = ensureInstalled(versions);
      await runScenario(modulesDir, 'wds');
    }
  );

  test(
    'string path filter stays up when an unmatched upgrade is reset',
    { timeout: 180000 },
    async () => {
      const versions = Object.fromEntries(
        LOCK_PACKAGES.map((name) => [name, lockedVersion(name)])
      );
      const modulesDir = ensureInstalled(versions);
      await runScenario(modulesDir, 'string-filter');
    }
  );
}
