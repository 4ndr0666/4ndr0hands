// test-suk-page.mjs — End-to-end verification of suk-page-bridge + suk-page CLI
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suk-page-test-'));
const extId = 'a'.repeat(32);
const bridgePath = path.resolve('bin/4ndr0hands-bridge.mjs');
const cliPath = path.resolve('bin/4ndr0hands.mjs');

function wsClientEncode(opcode, payloadBuf) {
  const mask = crypto.randomBytes(4);
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | len;
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  }
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

function connectRawWs(port, origin) {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
      sock.write(
        `GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\nOrigin: ${origin}\r\n\r\n`
      );
    });
    let head = '';
    const onData = (chunk) => {
      head += chunk.toString('latin1');
      const idx = head.indexOf('\r\n\r\n');
      if (idx === -1) return;
      sock.off('data', onData);
      const statusLine = head.slice(0, head.indexOf('\r\n'));
      resolve({ statusLine, sock });
    };
    sock.on('data', onData);
    sock.on('error', reject);
  });
}

const bridge = spawn(process.execPath, [bridgePath], {
  env: { ...process.env, XDG_RUNTIME_DIR: dir, ANDR0HANDS_PORT: '0', ANDR0HANDS_EXT_ID: extId, ANDR0HANDS_NO_CLIP: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

try {
  const readyLine = await new Promise((resolve, reject) => {
    let out = '';
    bridge.stdout.on('data', (c) => {
      out += c.toString('utf8');
      if (out.includes('\n')) resolve(out.trim());
    });
    bridge.stderr.on('data', (c) => reject(new Error(c.toString('utf8'))));
  });
  const ready = JSON.parse(readyLine);
  const port = Number(new URL(ready.ws).port);
  const token = fs.readFileSync(ready.token_file, 'utf8').trim();

  // Verify 0600 permissions on token and socket
  assert.equal(fs.statSync(ready.token_file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(ready.sock).mode & 0o777, 0o600);

  // 1. CSWSH check: https:// origin MUST be rejected with 403
  const evil = await connectRawWs(port, 'https://evil.example');
  assert.match(evil.statusLine, /403 Forbidden/);
  evil.sock.destroy();

  // 2. Wrong extension ID MUST be rejected with 403
  const wrongExt = await connectRawWs(port, `chrome-extension://${'b'.repeat(32)}`);
  assert.match(wrongExt.statusLine, /403 Forbidden/);
  wrongExt.sock.destroy();

  // 3. Valid extension origin + valid token -> auth_ok
  const good = await connectRawWs(port, `chrome-extension://${extId}`);
  assert.match(good.statusLine, /101 Switching Protocols/);
  good.sock.write(wsClientEncode(0x1, Buffer.from(JSON.stringify({ type: 'auth', token }))));

  // Minimal frame reader for mock extension
  let frameBuf = Buffer.alloc(0);
  const recordedRuns = [];
  let runSeq = 0;
  let failAtRunSeq = null;
  good.sock.on('data', (chunk) => {
    frameBuf = Buffer.concat([frameBuf, chunk]);
    while (frameBuf.length >= 2) {
      let len = frameBuf[1] & 0x7f;
      let off = 2;
      if (len === 126) { if (frameBuf.length < 4) return; len = frameBuf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (frameBuf.length < 10) return; len = Number(frameBuf.readBigUInt64BE(2)); off = 10; }
      if (frameBuf.length < off + len) return;
      const msg = JSON.parse(frameBuf.subarray(off, off + len).toString('utf8'));
      frameBuf = frameBuf.subarray(off + len);
      if (msg.type === 'auth_ok') continue;
      if (msg.cmd === 'dump') {
        good.sock.write(wsClientEncode(0x1, Buffer.from(JSON.stringify({
          id: msg.id, ok: true, url: 'https://app.local', dom_hash: 'deadbeef', elements: [{ index: 1, tag: 'button', text: 'Submit' }],
        }))));
      } else if (msg.cmd === 'run') {
        const curSeq = runSeq++;
        recordedRuns.push(msg.payload);
        if (failAtRunSeq === curSeq) {
          good.sock.write(wsClientEncode(0x1, Buffer.from(JSON.stringify({
            id: msg.id, ok: false, error: 'dom_hash_mismatch', expected: msg.payload?.expected_dom_hash, actual: 'drifted00',
          }))));
          continue;
        }
        const opsArr = Array.isArray(msg.payload) ? msg.payload : (msg.payload?.ops || []);
        const nextHash = curSeq >= 2 ? `hash-${curSeq}` : 'cafebabe';
        good.sock.write(wsClientEncode(0x1, Buffer.from(JSON.stringify({
          id: msg.id,
          ok: true,
          executed: opsArr,
          dom_hash: nextHash,
          url: 'https://app.local/next',
          after_dom: { ok: true, url: 'https://app.local/next', dom_hash: nextHash, count: 1, elements: [{ index: 1, tag: 'a', text: 'Done' }] },
        }))));
      }
    }
  });

  // Give auth frame a beat
  await new Promise((r) => setTimeout(r, 100));

  // 4. CLI dump round-trip
  const { stdout: dumpOut } = await execFileAsync(process.execPath, [cliPath, 'dump'], { env: { ...process.env, XDG_RUNTIME_DIR: dir }, encoding: 'utf8' });
  const dumpJson = JSON.parse(dumpOut);
  assert.equal(dumpJson.ok, true);
  assert.equal(dumpJson.dom_hash, 'deadbeef');

  // 5. CLI run deterministic packet via stdin
  const runOut = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, 'run', '-'], { env: { ...process.env, XDG_RUNTIME_DIR: dir } });
    let out = '';
    child.stdout.on('data', (c) => (out += c.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('exit ' + code + ' ' + out))));
    child.stdin.end(JSON.stringify([{ op: 'click', index: 1 }]));
  });
  const runJson = JSON.parse(runOut);
  assert.equal(runJson.ok, true);
  assert.deepEqual(runJson.executed, [{ op: 'click', index: 1 }]);
  assert.equal(runJson.after_dom?.dom_hash, 'cafebabe');

  // 5b. CLI --dump run returns settled after_dom directly for wl-copy piping
  const dumpRunOut = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, '--dump', 'run', '-'], { env: { ...process.env, XDG_RUNTIME_DIR: dir } });
    let out = '';
    child.stdout.on('data', (c) => (out += c.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('exit ' + code + ' ' + out))));
    child.stdin.end(JSON.stringify([{ op: 'click', index: 1 }]));
  });
  const dumpRunJson = JSON.parse(dumpRunOut);
  assert.equal(dumpRunJson.ok, true);
  assert.equal(dumpRunJson.dom_hash, 'cafebabe');
  assert.equal(dumpRunJson.url, 'https://app.local/next');

  // 5c. 60-op form-fill packet runs cleanly in 1 atomic pass without manual chunking
  const ops60 = [
    ...Array.from({ length: 59 }, (_v, i) => ({ op: 'input', index: i + 1, value: `val-${i}` })),
    { op: 'done', summary: 'Filled 59 fields' },
  ];
  recordedRuns.length = 0;
  const run60Out = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, 'run', '-'], { env: { ...process.env, XDG_RUNTIME_DIR: dir } });
    let out = '';
    child.stdout.on('data', (c) => (out += c.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('exit ' + code + ' ' + out))));
    child.stdin.end(JSON.stringify({ expected_dom_hash: 'deadbeef', ops: ops60 }));
  });
  const run60Json = JSON.parse(run60Out);
  assert.equal(run60Json.ok, true);
  assert.equal(recordedRuns.length, 1);
  assert.equal(recordedRuns[0].ops.length, 60);

  // 5d. --max-ops 25 auto-chunks 60 ops into 3 sub-packets (25 + 25 + 10) with hash chaining and done only on last chunk
  recordedRuns.length = 0;
  runSeq = 2;
  const chunkOut = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, '--max-ops', '25', 'run', '-'], { env: { ...process.env, XDG_RUNTIME_DIR: dir } });
    let out = '';
    child.stdout.on('data', (c) => (out += c.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error('exit ' + code + ' ' + out))));
    child.stdin.end(JSON.stringify({ expected_dom_hash: 'deadbeef', ops: ops60 }));
  });
  const chunkJson = JSON.parse(chunkOut);
  assert.equal(chunkJson.ok, true);
  assert.equal(chunkJson.chunks, 3);
  assert.equal(chunkJson.executed.length, 60);
  assert.equal(recordedRuns.length, 3);
  assert.deepEqual(recordedRuns.map((r) => r.ops.length), [25, 25, 10]);
  assert.equal(recordedRuns[0].ops.some((o) => o.op === 'done'), false);
  assert.equal(recordedRuns[1].ops.some((o) => o.op === 'done'), false);
  assert.equal(recordedRuns[2].ops[9].op, 'done');
  assert.equal(recordedRuns[0].expected_dom_hash, 'deadbeef');
  assert.equal(recordedRuns[1].expected_dom_hash, 'hash-2');
  assert.equal(recordedRuns[2].expected_dom_hash, 'hash-3');

  // 5e. Loud failure on chunk 1 dom_hash_mismatch stops before chunk 2
  recordedRuns.length = 0;
  runSeq = 10;
  failAtRunSeq = 11;
  const failRes = await new Promise((resolve) => {
    const child = spawn(process.execPath, [cliPath, '--max-ops', '25', 'run', '-'], { env: { ...process.env, XDG_RUNTIME_DIR: dir } });
    let out = '';
    child.stdout.on('data', (c) => (out += c.toString('utf8')));
    child.on('close', (code) => resolve({ code, out }));
    child.stdin.end(JSON.stringify({ expected_dom_hash: 'deadbeef', ops: ops60 }));
  });
  failAtRunSeq = null;
  assert.equal(failRes.code, 1);
  const failJson = JSON.parse(failRes.out);
  assert.equal(failJson.ok, false);
  assert.equal(failJson.chunk_index, 1);
  assert.equal(failJson.total_chunks, 3);
  assert.equal(failJson.error, 'dom_hash_mismatch');
  assert.equal(failJson.executed.length, 25);
  assert.equal(recordedRuns.length, 2, 'chunk 2 must never execute after chunk 1 failure');

  // 6. Resource exhaustion regression: oversized Unix socket request fails closed
  const tooLargeResp = await new Promise((resolve, reject) => {
    const c = net.createConnection(ready.sock, () => {
      c.write('x'.repeat(4 * 1024 * 1024 + 64));
    });
    let out = '';
    c.on('data', (d) => (out += d.toString('utf8')));
    c.on('error', () => resolve(out));
    c.on('close', () => resolve(out));
  });
  assert.equal(JSON.parse(tooLargeResp.trim()).error, 'request_too_large');

  // 7. CodeQL js/resource-exhaustion regression guard: conditional upper-bound clamp into setTimeout
  const bridgeSrc = fs.readFileSync(bridgePath, 'utf8');
  assert.match(bridgeSrc, /clampedMin > MAX_TIMEOUT_MS \? MAX_TIMEOUT_MS : clampedMin/);
  assert.doesNotMatch(bridgeSrc, /Math\.min\(Math\.max\(Number\(req\.timeoutMs\)/);

  good.sock.destroy();
  // 7. Setup CLI dry-run + config.json extId auto-load verification
  const setupPath = path.resolve('bin/4ndr0hands-setup.mjs');
  const fakeCfgDir = path.join(dir, 'cfg');
  const fakeCfgFile = path.join(fakeCfgDir, 'config.json');
  const { stdout: setupOut } = await execFileAsync(process.execPath, [setupPath, '--ext-id', extId, '--dry-run'], {
    env: { ...process.env, ANDR0HANDS_CONFIG: fakeCfgFile },
  });
  const setupRes = JSON.parse(setupOut);
  assert.equal(setupRes.ok, true);
  assert.equal(setupRes.ext_id, extId);
  assert.equal(setupRes.ext_source, 'flag');

  // Verify bridge auto-loads extId from ANDR0HANDS_CONFIG when ANDR0HANDS_EXT_ID is unset
  fs.mkdirSync(fakeCfgDir, { recursive: true });
  fs.writeFileSync(fakeCfgFile, JSON.stringify({ extId, port: 0 }), { mode: 0o600 });
  const cfgBridgeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suk-cfg-bridge-'));
  const cfgEnv = { ...process.env, XDG_RUNTIME_DIR: cfgBridgeDir, ANDR0HANDS_CONFIG: fakeCfgFile, ANDR0HANDS_NO_CLIP: '1' };
  delete cfgEnv.ANDR0HANDS_EXT_ID;
  delete cfgEnv.ANDR0HANDS_PORT;
  const cfgBridge = spawn(process.execPath, [bridgePath], { env: cfgEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const cfgReady = await new Promise((resolve, reject) => {
      let buf = '';
      cfgBridge.stdout.on('data', (d) => {
        buf += d.toString();
        const nl = buf.indexOf('\n');
        if (nl !== -1) resolve(JSON.parse(buf.slice(0, nl)));
      });
      cfgBridge.on('error', reject);
      setTimeout(() => reject(new Error('cfg bridge ready timeout')), 5000);
    });
    assert.equal(cfgReady.pinned_ext_id, extId, 'bridge must auto-load extId from config.json');
  } finally {
    cfgBridge.kill('SIGTERM');
    await new Promise((r) => cfgBridge.once('exit', r));
    fs.rmSync(cfgBridgeDir, { recursive: true, force: true });
  }

  console.log('ALL_TESTS_PASSED: perms=0600, cswsh=403, wrong_ext=403, auth=ok, dump=ok, run=ok, dump_run=ok, setup_config=ok, resource_bounds=ok');
} finally {
  bridge.kill('SIGTERM');
  await new Promise((r) => bridge.once('exit', r));
  // Verify clean teardown of socket and token
  assert.equal(fs.existsSync(path.join(dir, '4ndr0hands.sock')), false);
  assert.equal(fs.existsSync(path.join(dir, '4ndr0hands.token')), false);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('TEARDOWN_VERIFIED: sock_removed=true, token_removed=true');
}
