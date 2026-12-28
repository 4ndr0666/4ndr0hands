#!/usr/bin/env node
// bin/4ndr0hands.mjs — Zero-dep Node.js CLI for 4ndr0hands Thorium bridge

import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';

const RUNTIME_DIR = process.env.XDG_RUNTIME_DIR || `/tmp/4ndr0hands-${process.getuid?.() ?? 'user'}`;
const SOCK_PATH = process.env.ANDR0HANDS_SOCK || path.join(RUNTIME_DIR, '4ndr0hands.sock');

const args = process.argv.slice(2);
let timeoutMs = null;
let maxSteps = null;
let dumpOnly = false;
const positional = [];

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--timeout' && args[i + 1]) {
    timeoutMs = Number(args[++i]);
  } else if (args[i] === '--max-steps' && args[i + 1]) {
    maxSteps = Number(args[++i]);
  } else if (args[i] === '--dump') {
    dumpOnly = true;
  } else if (args[i] === '-h' || args[i] === '--help') {
    console.log('Usage: 4ndr0hands [--timeout ms] [--max-steps N] [--dump] <ping|status|dump|run <file|->|ask <prompt>|stop>');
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
  timeoutMs = cmd === 'ask' ? 300000 : 15000;
}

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

const client = net.createConnection(SOCK_PATH);
let data = '';
const hardTimer = setTimeout(() => {
  console.error(JSON.stringify({ ok: false, error: 'cli_timeout' }));
  client.destroy();
  process.exit(1);
}, timeoutMs + 2000);

client.on('connect', () => {
  client.write(`${JSON.stringify({ cmd: rpcCmd, payload, timeoutMs })}\n`);
});

client.on('data', (chunk) => {
  data += chunk.toString('utf8');
  const nl = data.indexOf('\n');
  if (nl === -1) return;
  clearTimeout(hardTimer);
  const line = data.slice(0, nl);
  client.end();
  try {
    const parsed = JSON.parse(line);
    if (dumpOnly && cmd === 'run' && parsed.ok && parsed.after_dom) {
      console.log(JSON.stringify(parsed.after_dom));
    } else {
      console.log(line);
    }
    process.exit(parsed.ok ? 0 : 1);
  } catch {
    console.log(line);
    process.exit(1);
  }
});

client.on('error', (err) => {
  clearTimeout(hardTimer);
  console.error(JSON.stringify({ ok: false, error: err.code || err.message, sock: SOCK_PATH }));
  process.exit(1);
});
