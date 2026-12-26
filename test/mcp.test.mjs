// test/mcp.test.mjs — Seam test for zero-dep JSON-RPC 2.0 MCP stdio server (bin/4ndr0hands-mcp.mjs)
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const sockPath = path.join(os.tmpdir(), `4ndr0hands-mcp-test-${process.pid}.sock`);
try { fs.unlinkSync(sockPath); } catch {}

// Minimal real Unix-socket bridge stub implementing the 4ndr0hands newline-JSON protocol
const mockBridge = net.createServer((conn) => {
  let buf = '';
  conn.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const nl = buf.indexOf('\n');
    if (nl === -1) return;
    const req = JSON.parse(buf.slice(0, nl));
    if (req.cmd === 'bridge_status') {
      conn.end(`${JSON.stringify({ ok: true, connected: true, port: 17777 })}\n`);
    } else if (req.cmd === 'dump') {
      conn.end(`${JSON.stringify({ ok: true, url: 'https://example.com', dom_hash: 'deadbeef', count: 1, elements: [{ index: 1, tag: 'button', text: 'Go' }] })}\n`);
    } else if (req.cmd === 'ask') {
      conn.end(`${JSON.stringify({ ok: true, done: true, summary: `Completed: ${req.payload?.prompt}`, steps: [{ step: 1, ok: true }] })}\n`);
    } else {
      conn.end(`${JSON.stringify({ ok: false, error: `unexpected_cmd_${req.cmd}` })}\n`);
    }
  });
});

await new Promise((r) => mockBridge.listen(sockPath, r));

const mcp = spawn(process.execPath, ['./bin/4ndr0hands-mcp.mjs'], {
  env: { ...process.env, ANDR0HANDS_SOCK: sockPath },
  stdio: ['pipe', 'pipe', 'pipe'],
});

let outBuf = '';
const waiters = [];
mcp.stdout.on('data', (chunk) => {
  outBuf += chunk.toString('utf8');
  let nl;
  while ((nl = outBuf.indexOf('\n')) !== -1) {
    const line = outBuf.slice(0, nl).trim();
    outBuf = outBuf.slice(nl + 1);
    if (!line) continue;
    const fn = waiters.shift();
    if (fn) fn(JSON.parse(line));
  }
});

function rpc(msg) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`rpc_timeout_${msg.method}`)), 5000);
    waiters.push((res) => { clearTimeout(t); resolve(res); });
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  });
}

try {
  // 1. initialize
  const init = await rpc({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '1.0' } } });
  assert.equal(init.id, 1);
  assert.equal(init.result.serverInfo.name, '4ndr0hands');
  assert.ok(init.result.capabilities?.tools);

  // 2. tools/list + explicit 4-flag MCP tool annotations
  const list = await rpc({ id: 2, method: 'tools/list' });
  const names = list.result.tools.map((t) => t.name).sort();
  assert.deepEqual(names, ['browser_ask', 'browser_dump', 'browser_run', 'browser_status', 'browser_stop']);
  const expectedAnnotations = {
    browser_status: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    browser_dump: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    browser_ask: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    browser_run: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    browser_stop: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  };
  for (const tool of list.result.tools) {
    assert.deepEqual(
      tool.annotations,
      expectedAnnotations[tool.name],
      `tool ${tool.name} must declare explicit 4-flag boolean MCP annotations`
    );
  }

  // 2b. modal/serve_qwen.py passes VLLM_API_KEY via env, never --api-key in argv
  const modalSrc = fs.readFileSync(new URL('../modal/serve_qwen.py', import.meta.url), 'utf8');
  assert.doesNotMatch(modalSrc, /--api-key/, 'modal/serve_qwen.py must not pass VLLM_API_KEY via CLI argv');
  assert.match(modalSrc, /VLLM_API_KEY/, 'modal/serve_qwen.py must enforce VLLM_API_KEY fail-closed');

  // 3. tools/call -> browser_status
  const st = await rpc({ id: 3, method: 'tools/call', params: { name: 'browser_status', arguments: {} } });
  assert.equal(st.result.isError, undefined);
  assert.match(st.result.content[0].text, /"connected":\s*true/);

  // 4. tools/call -> browser_ask
  const ask = await rpc({ id: 4, method: 'tools/call', params: { name: 'browser_ask', arguments: { prompt: 'open settings', max_steps: 4 } } });
  assert.match(ask.result.content[0].text, /Completed: open settings/);

  // 5. unknown tool fails closed
  const bad = await rpc({ id: 5, method: 'tools/call', params: { name: 'eval_shell', arguments: {} } });
  assert.equal(bad.result.isError, true);

  console.log('MCP_TESTS_PASSED: initialize=ok, tools_list=5, status=ok, ask=ok, unknown_tool=blocked');
} finally {
  mcp.kill();
  mockBridge.close();
  try { fs.unlinkSync(sockPath); } catch {}
}
