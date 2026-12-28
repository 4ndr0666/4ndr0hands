#!/usr/bin/env node
// bin/4ndr0hands-bridge.mjs — Zero-dep Node.js bridge:
//   $XDG_RUNTIME_DIR/4ndr0hands.sock (0600) <-> 127.0.0.1 WebSocket (Origin + Token gated)

import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function loadSavedConfig() {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const cfgPath = process.env.ANDR0HANDS_CONFIG || path.join(xdgConfig, '4ndr0hands', 'config.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function copyTokenToClipboard(token) {
  if (process.env.ANDR0HANDS_NO_CLIP === '1' || process.argv.includes('--no-clip')) return false;
  const candidates = [];
  if (process.env.WAYLAND_DISPLAY) candidates.push(['wl-copy', []]);
  if (process.env.DISPLAY) {
    candidates.push(['xclip', ['-selection', 'clipboard']]);
    candidates.push(['xsel', ['--clipboard', '--input']]);
  }
  if (process.platform === 'darwin') candidates.push(['pbcopy', []]);
  for (const [cmd, args] of candidates) {
    try {
      const res = spawnSync(cmd, args, {
        input: token,
        stdio: ['pipe', 'ignore', 'ignore'],
        timeout: 1500,
      });
      if (!res.error && res.status === 0) return true;
    } catch {}
  }
  return false;
}

const SAVED_CFG = loadSavedConfig();
const RUNTIME_DIR = process.env.XDG_RUNTIME_DIR || `/tmp/4ndr0hands-${process.getuid?.() ?? 'user'}`;
const SOCK_PATH = process.env.ANDR0HANDS_SOCK || path.join(RUNTIME_DIR, '4ndr0hands.sock');
const TOKEN_PATH = process.env.ANDR0HANDS_TOKEN || path.join(RUNTIME_DIR, '4ndr0hands.token');
const PORT = Number(process.env.ANDR0HANDS_PORT ?? SAVED_CFG.port ?? 17777);
const PINNED_EXT_ID = (
  process.env.ANDR0HANDS_EXT_ID !== undefined
    ? process.env.ANDR0HANDS_EXT_ID
    : (SAVED_CFG.extId || '')
).trim();
const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const MAX_UNIX_LINE_BYTES = 4 * 1024 * 1024;
const MAX_PENDING = 64;
const MIN_TIMEOUT_MS = 1000;
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_TIMEOUT_MS = 360000;

fs.mkdirSync(RUNTIME_DIR, { recursive: true, mode: 0o700 });
const SESSION_TOKEN = crypto.randomBytes(32).toString('hex');
fs.writeFileSync(TOKEN_PATH, `${SESSION_TOKEN}\n`, { mode: 0o600 });
fs.chmodSync(TOKEN_PATH, 0o600);

function originAllowed(origin) {
  if (typeof origin !== 'string') return false;
  if (PINNED_EXT_ID) return origin === `chrome-extension://${PINNED_EXT_ID}`;
  return /^chrome-extension:\/\/[a-z]{32}$/.test(origin);
}

function tokenMatches(candidate) {
  if (typeof candidate !== 'string') return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(SESSION_TOKEN, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function wsEncode(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function wsSendText(socket, obj) {
  if (!socket || socket.destroyed) return false;
  socket.write(wsEncode(0x1, Buffer.from(JSON.stringify(obj), 'utf8')));
  return true;
}

let activeExt = null;
const pending = new Map();

function failAllPending(reason) {
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer);
    entry.resolve({ id, ok: false, error: reason });
    pending.delete(id);
  }
}

const httpServer = http.createServer((_req, res) => {
  res.writeHead(426, { 'Content-Type': 'text/plain' });
  res.end('Upgrade Required\n');
});

httpServer.on('upgrade', (req, socket) => {
  const origin = req.headers.origin;
  const wsKey = req.headers['sec-websocket-key'];
  if (!originAllowed(origin) || typeof wsKey !== 'string') {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  const accept = crypto.createHash('sha1').update(wsKey + WS_MAGIC).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  let authed = false;
  let buf = Buffer.alloc(0);
  const authTimer = setTimeout(() => {
    if (!authed && !socket.destroyed) {
      socket.write(wsEncode(0x8, Buffer.alloc(0)));
      socket.destroy();
    }
  }, 3000);

  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        payloadLen = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      if (!masked || payloadLen > MAX_FRAME_BYTES) {
        socket.destroy();
        return;
      }
      const frameLen = offset + 4 + payloadLen;
      if (buf.length < frameLen) return;

      const mask = buf.subarray(offset, offset + 4);
      const payload = Buffer.allocUnsafe(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        payload[i] = buf[offset + 4 + i] ^ mask[i & 3];
      }
      buf = buf.subarray(frameLen);

      if (opcode === 0x8) {
        socket.end(wsEncode(0x8, Buffer.alloc(0)));
        return;
      }
      if (opcode === 0x9) {
        socket.write(wsEncode(0xa, payload));
        continue;
      }
      if (opcode !== 0x1) continue;

      let msg;
      try {
        msg = JSON.parse(payload.toString('utf8'));
      } catch {
        socket.destroy();
        return;
      }

      if (!authed) {
        if (msg?.type === 'auth' && tokenMatches(msg.token)) {
          authed = true;
          clearTimeout(authTimer);
          if (activeExt && activeExt !== socket) {
            failAllPending('extension_replaced');
            activeExt.destroy();
          }
          activeExt = socket;
          wsSendText(socket, { type: 'auth_ok' });
        } else {
          wsSendText(socket, { type: 'auth_err' });
          socket.end(wsEncode(0x8, Buffer.alloc(0)));
          socket.destroy();
        }
        return;
      }

      if (msg?.id && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        clearTimeout(entry.timer);
        pending.delete(msg.id);
        entry.resolve(msg);
      }
    }
  });

  socket.on('close', () => {
    clearTimeout(authTimer);
    if (activeExt === socket) {
      activeExt = null;
      failAllPending('extension_disconnected');
    }
  });
  socket.on('error', () => {
    clearTimeout(authTimer);
    if (activeExt === socket) {
      activeExt = null;
      failAllPending('extension_error');
    }
  });
});

if (fs.existsSync(SOCK_PATH)) fs.unlinkSync(SOCK_PATH);

const unixServer = net.createServer((client) => {
  let raw = '';
  let pendingId = null;

  const releasePending = () => {
    if (pendingId && pending.has(pendingId)) {
      const entry = pending.get(pendingId);
      clearTimeout(entry.timer);
      pending.delete(pendingId);
    }
    pendingId = null;
  };

  client.on('close', releasePending);
  client.on('error', releasePending);

  client.on('data', (chunk) => {
    raw += chunk.toString('utf8');
    if (Buffer.byteLength(raw, 'utf8') > MAX_UNIX_LINE_BYTES) {
      client.end(`${JSON.stringify({ ok: false, error: 'request_too_large' })}\n`);
      client.destroy();
      return;
    }
    const nl = raw.indexOf('\n');
    if (nl === -1) return;
    const line = raw.slice(0, nl);
    raw = raw.slice(nl + 1);

    let req;
    try {
      req = JSON.parse(line);
    } catch {
      client.end(`${JSON.stringify({ ok: false, error: 'invalid_json' })}\n`);
      return;
    }

    if (req.cmd === 'bridge_status') {
      client.end(`${JSON.stringify({ ok: true, extension_connected: Boolean(activeExt) })}\n`);
      return;
    }

    if (!activeExt) {
      client.end(`${JSON.stringify({ ok: false, error: 'no_extension_connected' })}\n`);
      return;
    }

    if (pending.size >= MAX_PENDING) {
      client.end(`${JSON.stringify({ ok: false, error: 'too_many_pending_requests' })}\n`);
      return;
    }

    const id = crypto.randomUUID();
    pendingId = id;
    const parsedTimeout = Number(req.timeoutMs);
    const baseTimeout = Number.isFinite(parsedTimeout) && parsedTimeout > 0
      ? Math.trunc(parsedTimeout)
      : DEFAULT_TIMEOUT_MS;
    const clampedMin = baseTimeout < MIN_TIMEOUT_MS ? MIN_TIMEOUT_MS : baseTimeout;
    const timeoutMs = clampedMin > MAX_TIMEOUT_MS ? MAX_TIMEOUT_MS : clampedMin;
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        pendingId = null;
        if (!client.destroyed) client.end(`${JSON.stringify({ id, ok: false, error: 'timeout' })}\n`);
      }
    }, timeoutMs);

    pending.set(id, {
      timer,
      resolve: (resp) => {
        pendingId = null;
        if (!client.destroyed) client.end(`${JSON.stringify(resp)}\n`);
      },
    });

    wsSendText(activeExt, { id, cmd: req.cmd, payload: req.payload ?? null });
  });
});

let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  failAllPending('bridge_shutdown');
  try { unixServer.close(); } catch {}
  try { httpServer.close(); } catch {}
  try { if (fs.existsSync(SOCK_PATH)) fs.unlinkSync(SOCK_PATH); } catch {}
  try { if (fs.existsSync(TOKEN_PATH)) fs.unlinkSync(TOKEN_PATH); } catch {}
}

process.on('SIGINT', () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });
process.on('exit', cleanup);

unixServer.listen(SOCK_PATH, () => {
  fs.chmodSync(SOCK_PATH, 0o600);
  httpServer.listen(PORT, '127.0.0.1', () => {
    const actualPort = httpServer.address().port;
    const tokenCopied = copyTokenToClipboard(SESSION_TOKEN);
    console.log(JSON.stringify({
      event: 'ready',
      sock: SOCK_PATH,
      token_file: TOKEN_PATH,
      token_copied: tokenCopied,
      ws: `ws://127.0.0.1:${actualPort}`,
      pinned_ext_id: PINNED_EXT_ID || 'any-32-char-chrome-extension',
    }));
  });
});
