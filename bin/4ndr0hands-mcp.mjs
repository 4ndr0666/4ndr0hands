#!/usr/bin/env node
// bin/4ndr0hands-mcp.mjs — Zero-dependency JSON-RPC 2.0 MCP stdio server for 4ndr0hands
// Exposes browser_status, browser_dump, browser_ask, browser_run, browser_stop to gemini-cli / MCP clients.

import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import '../extension/dom-core.js';

const Core = globalThis.SukDomCore;
const RUNTIME_DIR = process.env.XDG_RUNTIME_DIR || `/tmp/4ndr0hands-${process.getuid?.() ?? 'user'}`;
const SOCK_PATH = process.env.ANDR0HANDS_SOCK || path.join(RUNTIME_DIR, '4ndr0hands.sock');
const PROTOCOL_VERSION = '2024-11-05';
const SERVER_INFO = { name: '4ndr0hands', version: '1.6.0' };

const TOOLS = [
  {
    name: 'browser_status',
    description: 'Check whether the 4ndr0hands Thorium extension is connected to the local 0600 bridge.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'browser_dump',
    description: 'Capture a redacted interactive DOM snapshot (with deterministic dom_hash) of the active Thorium tab.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'browser_ask',
    description: 'Execute a multi-step, multi-tab browser goal on Thorium using the configured always-warm LLM backend (Gemini Flash / Modal / Ollama).',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Concrete browser goal to complete.' },
        max_steps: { type: 'integer', minimum: 1, maximum: 24, description: 'Optional max ReAct steps (default 12).' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'browser_run',
    description: 'Execute a deterministic 4ndr0hands JSON action packet on the active Thorium tab (returns settled after_dom snapshot).',
    inputSchema: {
      type: 'object',
      properties: {
        expected_dom_hash: { type: 'string', description: 'Optional dom_hash from browser_dump for drift protection.' },
        require_approval: { type: 'boolean', description: 'Require in-page 3lectric6lass approval gate (default true).' },
        allow_task_option: { type: 'boolean', description: 'Allow ALLOW TASK [A] option on approval gate (default false).' },
        gate_policy: { type: 'string', enum: ['tiered', 'strict'], description: 'Approval gate policy (default tiered).' },
        max_ops: { type: 'integer', minimum: 1, maximum: 200, description: 'Optional max ops per chunk (default 100, ceiling 200).' },
        ops: {
          type: 'array',
          description: 'Ordered list of validated ops (click, input, select, press_key, scroll, wait, open_tab, switch_tab, done).',
          items: { type: 'object' },
        },
      },
      required: ['ops'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'browser_stop',
    description: 'Immediately abort any running 4ndr0hands browser task and clear in-page overlays.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

function sendBridge(cmd, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const client = net.createConnection(SOCK_PATH);
    let buf = '';
    const timer = setTimeout(() => {
      client.destroy();
      reject(new Error('bridge_timeout'));
    }, timeoutMs + 2000);

    client.on('connect', () => {
      client.write(`${JSON.stringify({ cmd, payload: payload ?? null, timeoutMs })}\n`);
    });
    client.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl === -1) return;
      clearTimeout(timer);
      const line = buf.slice(0, nl);
      client.end();
      try {
        resolve(JSON.parse(line));
      } catch (err) {
        reject(new Error(`invalid_bridge_json: ${err.message}`));
      }
    });
    client.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`bridge_error: ${err.code || err.message}`));
    });
  });
}

function writeMsg(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function handleToolCall(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  let res;
  if (name === 'browser_status') {
    res = await sendBridge('bridge_status', null, 10000);
  } else if (name === 'browser_dump') {
    res = await sendBridge('dump', null, 15000);
  } else if (name === 'browser_stop') {
    res = await sendBridge('stop', null, 10000);
  } else if (name === 'browser_ask') {
    if (typeof a.prompt !== 'string' || !a.prompt.trim()) {
      return { isError: true, content: [{ type: 'text', text: 'Error: prompt is required' }] };
    }
    const payload = { prompt: a.prompt.trim() };
    if (Number.isInteger(a.max_steps)) payload.maxSteps = a.max_steps;
    res = await sendBridge('ask', payload, 300000);
  } else if (name === 'browser_run') {
    if (!Array.isArray(a.ops) || a.ops.length === 0) {
      return { isError: true, content: [{ type: 'text', text: 'Error: ops array is required' }] };
    }
    const plan = Core.chunkPacketOps(a, a.max_ops);
    if (!plan.ok) {
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ ok: false, chunk_index: plan.chunk_index, error: plan.error }, null, 2) }],
      };
    }
    if (plan.chunks.length === 1) {
      res = await sendBridge('run', a, 60000);
    } else {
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
        const chunkRes = await sendBridge('run', chunkPayload, 60000);
        if (!chunkRes?.ok) {
          return {
            isError: true,
            content: [{
              type: 'text',
              text: JSON.stringify({
                ...chunkRes,
                ok: false,
                chunk_index: k,
                total_chunks: plan.chunks.length,
                error: chunkRes?.error || 'chunk_failed',
                executed: allExecuted,
              }, null, 2),
            }],
          };
        }
        if (Array.isArray(chunkRes.executed)) allExecuted.push(...chunkRes.executed);
        if (k < plan.chunks.length - 1) {
          const nextHash = chunkRes?.after_dom?.dom_hash;
          if (typeof nextHash !== 'string' || !nextHash) {
            return {
              isError: true,
              content: [{
                type: 'text',
                text: JSON.stringify({
                  ok: false,
                  chunk_index: k,
                  total_chunks: plan.chunks.length,
                  error: 'missing_after_dom_hash',
                  executed: allExecuted,
                }, null, 2),
              }],
            };
          }
          expectedHash = nextHash;
        }
        lastRes = chunkRes;
      }
      res = { ...lastRes, executed: allExecuted, chunks: plan.chunks.length };
    }
  } else {
    return { isError: true, content: [{ type: 'text', text: `Error: unknown tool '${name}'` }] };
  }

  return {
    ...(res?.ok === false ? { isError: true } : {}),
    content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
  };
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (id === undefined || id === null) return; // Notification — no response required

  try {
    if (method === 'initialize') {
      writeMsg({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    }
    if (method === 'ping') {
      writeMsg({ jsonrpc: '2.0', id, result: {} });
      return;
    }
    if (method === 'tools/list') {
      writeMsg({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }
    if (method === 'tools/call') {
      const result = await handleToolCall(params?.name, params?.arguments);
      writeMsg({ jsonrpc: '2.0', id, result });
      return;
    }
    writeMsg({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (err) {
    writeMsg({ jsonrpc: '2.0', id, error: { code: -32000, message: String(err?.message || err) } });
  }
});
