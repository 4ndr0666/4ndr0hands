#!/usr/bin/env node
// bin/4ndr0hands.mjs — Zero-dep Node.js CLI for 4ndr0hands Thorium bridge

import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import '../extension/dom-core.js';

const Core = globalThis.SukDomCore;
const RUNTIME_DIR = process.env.XDG_RUNTIME_DIR || `/tmp/4ndr0hands-${process.getuid?.() ?? 'user'}`;
const SOCK_PATH = process.env.ANDR0HANDS_SOCK || path.join(RUNTIME_DIR, '4ndr0hands.sock');
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 360000;

function clampTimeoutMs(raw) {
  const n = Math.trunc(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return 15000;
  const lo = n < MIN_TIMEOUT_MS ? MIN_TIMEOUT_MS : n;
  return lo > MAX_TIMEOUT_MS ? MAX_TIMEOUT_MS : lo;
}

const args = process.argv.slice(2);
let timeoutMs = null;
let maxSteps = null;
let maxOpsFlag = null;
let dumpOnly = false;
const positional = [];

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--timeout' && args[i + 1]) {
    timeoutMs = Number(args[++i]);
  } else if (args[i] === '--max-steps' && args[i + 1]) {
    maxSteps = Number(args[++i]);
  } else if (args[i] === '--max-ops' && args[i + 1]) {
    maxOpsFlag = Number(args[++i]);
  } else if (args[i] === '--dump') {
    dumpOnly = true;
  } else if (args[i] === '-h' || args[i] === '--help') {
    console.log('Usage: 4ndr0hands [--timeout ms] [--max-steps N] [--max-ops N] [--dump] <ping|status|dump|run <file|->|ask <prompt>|stop>');
    process.exit(0);
  } else {
    positional.push(args[i]);
  }
}

const cmd = positional[0];
if (!cmd) {
  console.error('ERR: missing command (ping|status|dump|run|ask|stop)');
  process.exit(2);
}

if (timeoutMs === null) {
  timeoutMs = cmd === 'ask' ? 300000 : (cmd === 'run' ? 60000 : 15000);
}
const effectiveTimeoutMs = clampTimeoutMs(timeoutMs);

let payload = null;
let rpcCmd = cmd;

if (cmd === 'status') {
  rpcCmd = 'bridge_status';
} else if (cmd === 'run') {
  const src = positional[1] || '-';
  const raw = src === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(src, 'utf8');
  try {
    payload = JSON.parse(raw);
  } catch (err) {
    console.error(`ERR: invalid JSON packet: ${err.message}`);
    process.exit(2);
  }
} else if (cmd === 'ask') {
  const prompt = positional.slice(1).join(' ').trim();
  if (!prompt) {
    console.error('ERR: ask requires a prompt');
    process.exit(2);
  }
  payload = { prompt };
  if (Number.isFinite(maxSteps) && maxSteps >= 1) payload.maxSteps = Math.floor(maxSteps);
} else if (!['ping', 'dump', 'stop'].includes(cmd)) {
  console.error(`ERR: unknown command '${cmd}'`);
  process.exit(2);
}

function sendBridge(targetCmd, targetPayload, reqTimeoutMs) {
  const waitMs = clampTimeoutMs(reqTimeoutMs) + 2000;
  return new Promise((resolve, reject) => {
    const client = net.createConnection(SOCK_PATH);
    let data = '';
    const hardTimer = setTimeout(() => {
      client.destroy();
      reject({ kind: 'timeout', line: JSON.stringify({ ok: false, error: 'cli_timeout' }) });
    }, waitMs);

    client.on('connect', () => {
      client.write(`${JSON.stringify({ cmd: targetCmd, payload: targetPayload, timeoutMs: reqTimeoutMs })}\n`);
    });

    client.on('data', (chunk) => {
      data += chunk.toString('utf8');
      const nl = data.indexOf('\n');
      if (nl === -1) return;
      clearTimeout(hardTimer);
      const line = data.slice(0, nl);
      client.end();
      try {
        resolve({ line, parsed: JSON.parse(line) });
      } catch {
        reject({ kind: 'bad_json', line });
      }
    });

    client.on('error', (err) => {
      clearTimeout(hardTimer);
      reject({
        kind: 'socket',
        line: JSON.stringify({ ok: false, error: err.code || err.message, sock: SOCK_PATH }),
      });
    });
  });
}

async function main() {
  if (cmd !== 'run') {
    const { line, parsed } = await sendBridge(rpcCmd, payload, effectiveTimeoutMs);
    console.log(line);
    process.exit(parsed.ok ? 0 : 1);
  }

  const envMaxOps = process.env.ANDR0HANDS_MAX_OPS ? Number(process.env.ANDR0HANDS_MAX_OPS) : undefined;
  const maxOps = Core.resolveMaxOps(maxOpsFlag ?? envMaxOps ?? payload?.max_ops);
  const plan = Core.chunkPacketOps(payload, maxOps);
  if (!plan.ok) {
    console.log(JSON.stringify({ ok: false, chunk_index: plan.chunk_index, error: plan.error }));
    process.exit(1);
  }

  if (plan.chunks.length === 1) {
    const { line, parsed } = await sendBridge('run', payload, effectiveTimeoutMs);
    if (dumpOnly && parsed.ok && parsed.after_dom) {
      console.log(JSON.stringify(parsed.after_dom));
    } else {
      console.log(line);
    }
    process.exit(parsed.ok ? 0 : 1);
  }

  let expectedHash = plan.expected_dom_hash;
  const allExecuted = [];
  let lastRes = null;

  for (let k = 0; k < plan.chunks.length; k++) {
    const chunkPayload = {
      ops: plan.chunks[k],
      require_approval: plan.require_approval,
      allow_task_option: plan.allow_task_option,
      gate_policy: plan.gate_policy,
      max_ops: plan.max_ops,
    };
    if (expectedHash) chunkPayload.expected_dom_hash = expectedHash;

    const { parsed: res } = await sendBridge('run', chunkPayload, effectiveTimeoutMs);
    if (!res?.ok) {
      console.log(JSON.stringify({
        ...res,
        ok: false,
        chunk_index: k,
        total_chunks: plan.chunks.length,
        error: res?.error || 'chunk_failed',
        executed: allExecuted,
      }));
      process.exit(1);
    }
    if (Array.isArray(res.executed)) allExecuted.push(...res.executed);
    if (k < plan.chunks.length - 1) {
      const nextHash = res?.after_dom?.dom_hash;
      if (typeof nextHash !== 'string' || !nextHash) {
        console.log(JSON.stringify({
          ok: false,
          chunk_index: k,
          total_chunks: plan.chunks.length,
          error: 'missing_after_dom_hash',
          executed: allExecuted,
        }));
        process.exit(1);
      }
      expectedHash = nextHash;
    }
    lastRes = res;
  }

  if (dumpOnly && lastRes?.after_dom) {
    console.log(JSON.stringify(lastRes.after_dom));
  } else {
    console.log(JSON.stringify({ ...lastRes, executed: allExecuted, chunks: plan.chunks.length }));
  }
  process.exit(0);
}

main().catch((err) => {
  if (err?.kind === 'bad_json') {
    console.log(err.line);
  } else if (err?.line) {
    console.error(err.line);
  } else {
    console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }));
  }
  process.exit(1);
});
