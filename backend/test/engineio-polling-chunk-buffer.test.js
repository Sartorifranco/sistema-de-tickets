"use strict";

/**
 * Spec for the Engine.IO polling POST chunk-buffer bug shipped with
 * engine.io 6.6.4 (socket.io 4.8.1).
 *
 * These tests fail while that version is installed. They pass once the
 * server rejects a polling POST that arrives as more than the chunk bound
 * (engine.io 6.6.13 defaults that bound to 10000) before it concatenates
 * the body or accepts the payload.
 *
 * The server under test is the same Socket.IO setup as backend/src/app.js:
 * polling is enabled, and the JWT is only inspected after the Engine.IO
 * session already exists. No token is sent.
 *
 * Run from the repository root:
 *   node --test backend/test/engineio-polling-chunk-buffer.test.js
 */

const assert = require("node:assert/strict");
const http = require("http");
const net = require("net");
const { after, before, describe, test } = require("node:test");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");
const { io: ioClient } = require("socket.io-client");

// One past the default maxBufferedChunks added in engine.io 6.6.13.
const CHUNK_BOUND = 10000;
const OVER_CHUNK_COUNT = CHUNK_BOUND + 50;
const RESPONSE_TIMEOUT_MS = 2000;

const corsOptions = {
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    const allowed = [
      "http://bacarsa.dyndns.org:8001",
      "http://192.168.0.9:8001",
      "http://localhost:3020",
      "http://localhost:8001",
      "http://192.168.0.9:5040",
      "http://localhost:5040",
      "http://bacarsa.dyndns.org:5040",
    ];
    if (allowed.includes(origin) || origin.includes("bacarsa.dyndns.org")) {
      callback(null, true);
    } else {
      callback(new Error("No permitido por CORS"));
    }
  },
  methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"],
  credentials: true,
  allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "Accept"],
};

describe("engine.io polling POST chunk buffering", { concurrency: 1 }, () => {
  let server;
  let io;
  let port;
  /** @type {{ id: string, type: string, data?: string }[]} */
  let receivedPackets;
  /** @type {boolean[]} */
  let connectionHadToken;

  before(async () => {
    receivedPackets = [];
    connectionHadToken = [];
    server = http.createServer((req, res) => {
      res.statusCode = 404;
      res.end("not-socket");
    });
    io = new Server(server, {
      cors: corsOptions,
      transports: ["websocket", "polling"],
    });
    io.engine.on("connection", (engineSocket) => {
      engineSocket.on("packet", (packet) => {
        if (packet.type === "message") {
          receivedPackets.push({
            id: engineSocket.id,
            type: packet.type,
            data: typeof packet.data === "string" ? packet.data : undefined,
          });
        }
      });
    });
    // Same gate as backend/src/app.js: the token is read only after the
    // Engine.IO session exists, and a missing token does not close it.
    io.on("connection", (socket) => {
      const token = socket.handshake.auth && socket.handshake.auth.token;
      connectionHadToken.push(Boolean(token));
      if (token) {
        try {
          jwt.verify(token, process.env.JWT_SECRET || "test-placeholder");
        } catch {
          // Invalid token is ignored, matching app.js.
        }
      }
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  after(async () => {
    for (const client of Object.values(io.engine.clients)) {
      if (client.transport) client.transport.closeTimeout = 1;
    }
    await io.close();
  });

  test("an unauthenticated client can open a polling session", async () => {
    const handshake = await httpExchange({
      port,
      method: "GET",
      path: "/socket.io/?EIO=4&transport=polling",
      headers: { Connection: "close" },
    });
    assert.equal(handshake.status, 200);
    const sid = sidFrom(handshake.body);
    assert.equal(typeof sid, "string");
    assert.ok(sid.length > 0);

    const client = ioClient(`http://127.0.0.1:${port}`, {
      transports: ["polling"],
      reconnection: false,
      timeout: RESPONSE_TIMEOUT_MS,
      auth: {},
    });
    try {
      await new Promise((resolve, reject) => {
        client.on("connect", resolve);
        client.on("connect_error", reject);
      });
      await delay(150);
      assert.equal(client.connected, true);
      assert.ok(connectionHadToken.includes(false));
    } finally {
      client.close();
    }
  });

  test("a single-buffer polling POST under the byte limit is accepted", async () => {
    const sid = await openSession(port);
    const payload = messagePayload(OVER_CHUNK_COUNT);
    const before = receivedPackets.length;
    const response = await httpExchange({
      port,
      method: "POST",
      path: postPath(sid),
      headers: {
        Connection: "close",
        "Content-Type": "text/plain;charset=UTF-8",
        "Content-Length": String(Buffer.byteLength(payload)),
      },
      writeBody(socket) {
        socket.end(payload);
      },
    });
    assert.equal(response.status, 200);
    assert.equal(response.body, "ok");
    assert.ok(
      receivedPackets.slice(before).some((packet) => packet.id === sid && packet.type === "message")
    );
  });

  test("a polling POST split into a few chunks is still accepted", async () => {
    const sid = await openSession(port);
    const payload = "2";
    const response = await fragmentedPost({
      port,
      path: postPath(sid),
      payload,
      chunkSize: 1,
    });
    assert.equal(response.status, 200);
    assert.equal(response.body, "ok");
  });

  test("a polling POST fragmented past the chunk bound is rejected before the body is accepted", async () => {
    const sid = await openSession(port);
    const payload = messagePayload(OVER_CHUNK_COUNT);
    const before = receivedPackets.length;
    const response = await fragmentedPost({
      port,
      path: postPath(sid),
      payload,
      chunkSize: 1,
    });
    assert.equal(response.status, 413);
    assert.notEqual(response.body, "ok");
    assert.equal(
      receivedPackets.slice(before).some((packet) => packet.id === sid),
      false
    );
  });

  test("JSON-P polling, which uses the same POST buffer, rejects the same fragmented body", async () => {
    const sid = await openSession(port, "j=1");
    const payload = messagePayload(OVER_CHUNK_COUNT);
    const before = receivedPackets.length;
    const response = await fragmentedPost({
      port,
      path: postPath(sid, "j=1"),
      payload,
      chunkSize: 1,
    });
    assert.equal(response.status, 413);
    assert.notEqual(response.body, "ok");
    assert.equal(
      receivedPackets.slice(before).some((packet) => packet.id === sid),
      false
    );
  });

  test("the chunk bound is enforced before the client finishes the body", async () => {
    const sid = await openSession(port);
    const payload = messagePayload(OVER_CHUNK_COUNT);
    const response = await fragmentedPost({
      port,
      path: postPath(sid),
      payload,
      chunkSize: 1,
      finish: false,
    });
    assert.equal(response.status, 413);
    assert.notEqual(response.body, "ok");
  });
});

function messagePayload(size) {
  assert.ok(size > 1);
  return "4" + "B".repeat(size - 1);
}

function postPath(sid, extraQuery) {
  const extra = extraQuery ? `&${extraQuery}` : "";
  return `/socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)}${extra}`;
}

async function openSession(port, extraQuery) {
  const extra = extraQuery ? `&${extraQuery}` : "";
  const handshake = await httpExchange({
    port,
    method: "GET",
    path: `/socket.io/?EIO=4&transport=polling${extra}`,
    headers: { Connection: "close" },
  });
  assert.equal(handshake.status, 200, handshake.body);
  return sidFrom(handshake.body);
}

function sidFrom(body) {
  const text = String(body).replace(/\\"/g, '"');
  const match = text.match(/"sid":"([^"]+)"/);
  assert.ok(match, `handshake did not include a sid: ${body}`);
  return match[1];
}

function fragmentedPost({ port, path, payload, chunkSize, finish = true }) {
  return httpExchange({
    port,
    method: "POST",
    path,
    headers: {
      Connection: "close",
      "Transfer-Encoding": "chunked",
      "Content-Type": "text/plain;charset=UTF-8",
    },
    writeBody(socket, done) {
      writeHttpChunks(socket, payload, chunkSize, finish, done);
    },
  });
}

function writeHttpChunks(socket, payload, chunkSize, finish, done) {
  let offset = 0;
  const next = () => {
    if (socket.destroyed) {
      done();
      return;
    }
    if (offset >= payload.length) {
      if (finish) socket.write("0\r\n\r\n", done);
      else done();
      return;
    }
    const piece = payload.slice(offset, offset + chunkSize);
    offset += piece.length;
    const frame = `${Buffer.byteLength(piece).toString(16)}\r\n${piece}\r\n`;
    socket.write(frame, () => next());
  };
  socket.on("error", () => done());
  next();
}

function httpExchange({ port, method, path, headers, writeBody }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    let raw = Buffer.alloc(0);
    let settled = false;
    let bodyFinished = !writeBody;
    const timer = setTimeout(() => {
      settle(parseHttp(raw));
    }, RESPONSE_TIMEOUT_MS);

    const settle = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (!result.status) {
        reject(new Error(`no HTTP response for ${method} ${path}`));
        return;
      }
      resolve(result);
    };

    socket.setNoDelay(true);
    socket.on("data", (chunk) => {
      raw = Buffer.concat([raw, chunk]);
      const parsed = parseHttp(raw);
      if (!parsed.status) return;
      if (parsed.complete || (bodyFinished && parsed.status === 413)) {
        settle(parsed);
      }
    });
    socket.on("end", () => settle(parseHttp(raw)));
    socket.on("error", (err) => {
      const parsed = parseHttp(raw);
      if (parsed.status) settle(parsed);
      else if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    socket.on("connect", () => {
      let head = `${method} ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n`;
      for (const [name, value] of Object.entries(headers)) {
        head += `${name}: ${value}\r\n`;
      }
      head += "\r\n";
      socket.write(head);
      if (writeBody) {
        writeBody(socket, () => {
          bodyFinished = true;
          const parsed = parseHttp(raw);
          if (parsed.complete || parsed.status === 413) settle(parsed);
        });
      }
    });
  });
}

function parseHttp(raw) {
  const text = raw.toString("utf8");
  const headerEnd = text.indexOf("\r\n\r\n");
  if (headerEnd === -1) return { status: 0, header: "", body: "", complete: false };
  const header = text.slice(0, headerEnd);
  const body = text.slice(headerEnd + 4);
  const status = Number(header.split(" ")[1] || 0);
  const lengthMatch = header.match(/content-length:\s*(\d+)/i);
  const complete = lengthMatch
    ? Buffer.byteLength(body) >= Number(lengthMatch[1])
    : false;
  return { status, header, body, complete };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
