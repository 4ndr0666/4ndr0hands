// extension/background.js — 4NDR0HANDS MV3 service worker: authenticated WS bridge + multi-step ReAct loop
import './dom-core.js';

const Core = globalThis.SukDomCore;

const DEFAULTS = {
  port: 17777,
  token: '',
  ollamaUrl: 'http://127.0.0.1:11434/v1/chat/completions',
  ollamaModel: 'qwen2.5-coder:7b',
  llmApiKey: '',
  allowlist: '',
};

let ws = null;
let wsAuthed = false;
let manualDrop = false;
let cfg = { ...DEFAULTS };
let activeTaskAbort = null;

async function loadConfig() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  cfg = { ...DEFAULTS, ...stored };
  return cfg;
}

function isOriginAllowed(urlStr) {
  const list = String(cfg.allowlist || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0) return true;
  try {
    const origin = new URL(urlStr).origin;
    return list.some((entry) => origin === entry || origin.endsWith(entry));
  } catch {
    return false;
  }
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('aborted')); return; }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function formatOpsBrief(ops) {
  return (ops || [])
    .map((o) => {
      if (o.op === 'done') return 'done';
      if (o.op === 'press_key') return `key:${o.key}`;
      if (o.op === 'scroll') return `scroll(${o.dy ?? 0})`;
      if (o.op === 'wait') return `wait(${o.ms}ms)`;
      return `${o.op} #${o.index ?? o.selector ?? '?'}`;
    })
    .join(' -> ')
    .slice(0, 96);
}

async function planStepWithLlm(prompt, domDump, history, step, maxSteps, signal) {
  await loadConfig();
  const sys = [
    'You are a strict multi-step browser action planner.',
    'Return ONLY a raw JSON object (no markdown fences, no prose):',
    '{"thought":"brief reason","ops":[...]}',
    'Allowed ops:',
    '{"op":"click","index":N}',
    '{"op":"input","index":N,"value":"text"}',
    '{"op":"select","index":N,"value":"option"}',
    '{"op":"press_key","index":N,"key":"Enter|Tab|Space|Escape|ArrowDown|ArrowUp|Backspace"}',
    '{"op":"scroll","dy":500}',
    '{"op":"wait","ms":500}',
    '{"op":"done","summary":"concise completion result"}',
    'Rules: Use ONLY element indexes present in the current DOM. Emit 1-4 deterministic ops that apply to the CURRENT DOM; after a modal opens or navigation occurs, stop the batch so the next step observes the fresh DOM. When the user goal is complete, emit {"op":"done","summary":"..."}.',
  ].join('\n');

  const compactDom = Core.serializeCompactDom(domDump);
  const historyBlock = history.length
    ? history.map((h) => `Step ${h.step}: ${h.thought || ''} -> ${JSON.stringify(h.ops)} [${h.ok ? 'OK' : h.error}]`).join('\n')
    : 'None';

  const userContent = [
    `GOAL: ${prompt}`,
    `STEP: ${step}/${maxSteps}`,
    `PREVIOUS STEPS:\n${historyBlock}`,
    `CURRENT PAGE DOM:\n${compactDom}`,
  ].join('\n\n');

  const headers = { 'Content-Type': 'application/json' };
  const apiKey = String(cfg.llmApiKey || '').trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const timeoutSignal = AbortSignal.timeout(180000);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  const res = await fetch(cfg.ollamaUrl, {
    method: 'POST',
    headers,
    signal: combinedSignal,
    body: JSON.stringify({
      model: cfg.ollamaModel,
      temperature: 0,
      max_tokens: 512,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: userContent },
      ],
    }),
  });
  if (!res.ok) throw new Error(`llm_http_${res.status}`);
  const data = await res.json();
  const text = String(data?.choices?.[0]?.message?.content || '').trim();
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(cleaned);
}

async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (err) {
    const text = String(err?.message || err);
    if (!text.includes('Receiving end does not exist')) throw err;
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['dom-core.js', 'content.js'],
    });
    return await chrome.tabs.sendMessage(tabId, message);
  }
}

async function setHud(tabId, payload) {
  try {
    await sendToTab(tabId, { source: '4ndr0hands', cmd: 'status_hud', payload });
  } catch {}
}

async function dumpWithRetry(tabId, signal) {
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (signal?.aborted) throw new Error('aborted');
    try {
      const res = await sendToTab(tabId, { source: '4ndr0hands', cmd: 'dump' });
      if (res?.ok) return res;
      lastErr = res?.error || 'dump_failed';
    } catch (err) {
      lastErr = String(err?.message || err);
    }
    await sleepAbortable(400, signal);
  }
  throw new Error(String(lastErr || 'dump_failed'));
}

async function runAskLoop(initialTab, payload) {
  const prompt = String(payload?.prompt || '').trim();
  if (!prompt) return { ok: false, error: 'missing_prompt' };
  const maxSteps = Math.min(Math.max(Number(payload?.maxSteps) || 8, 1), 16);

  if (activeTaskAbort) {
    try { activeTaskAbort.abort(); } catch {}
  }
  activeTaskAbort = new AbortController();
  const signal = activeTaskAbort.signal;

  const history = [];
  const hudLog = [];
  let taskApproved = false;
  let lastOrigin = new URL(initialTab.url).origin;
  let tabId = initialTab.id;
  let finalHudSent = false;

  try {
    for (let step = 1; step <= maxSteps; step++) {
      if (signal.aborted) return { ok: false, error: 'aborted', steps: history };

      const tab = await chrome.tabs.get(tabId);
      if (!tab?.url || !/^https?:\/\//i.test(tab.url)) {
        return { ok: false, error: 'tab_not_scriptable', url: tab?.url, steps: history };
      }
      if (!isOriginAllowed(tab.url)) {
        return { ok: false, error: 'origin_not_allowlisted', url: tab.url, steps: history };
      }
      const curOrigin = new URL(tab.url).origin;
      if (curOrigin !== lastOrigin) {
        taskApproved = false; // Fail-closed: re-gate on cross-origin navigation
        lastOrigin = curOrigin;
      }

      await setHud(tabId, {
        state: 'running',
        phase: 'OBSERVING',
        step,
        maxSteps,
        detail: `Scanning DOM (${new URL(tab.url).pathname})`,
        log: hudLog,
      });
      const domDump = await dumpWithRetry(tabId, signal);

      await setHud(tabId, {
        state: 'running',
        phase: 'THINKING',
        step,
        maxSteps,
        detail: `${cfg.ollamaModel} (${domDump.count} nodes)`,
        log: hudLog,
      });
      const plan = await planStepWithLlm(prompt, domDump, history, step, maxSteps, signal);
      const ops = Array.isArray(plan) ? plan : plan?.ops;
      const thought = typeof plan?.thought === 'string' ? plan.thought.slice(0, 160) : '';

      if (!Array.isArray(ops) || ops.length === 0) {
        await setHud(tabId, { state: 'error', phase: 'ERROR', step, maxSteps, detail: 'LLM returned empty ops', log: hudLog });
        finalHudSent = true;
        return { ok: false, error: 'llm_returned_empty_ops', steps: history };
      }

      if (ops[0]?.op === 'done') {
        const summary = ops[0].summary || thought || 'Task completed.';
        history.push({ step, thought, ops, ok: true });
        hudLog.push(`\u2713 ${step}: done`);
        await setHud(tabId, { state: 'done', phase: 'DONE', step, maxSteps, detail: summary, log: hudLog });
        finalHudSent = true;
        return { ok: true, done: true, summary, steps: history, url: domDump.url };
      }

      const opsBrief = formatOpsBrief(ops);
      await setHud(tabId, {
        state: 'running',
        phase: 'EXECUTING',
        step,
        maxSteps,
        detail: opsBrief,
        log: hudLog,
      });

      const packet = {
        ops,
        expected_dom_hash: domDump.dom_hash,
        require_approval: !taskApproved,
        allow_task_option: !taskApproved,
      };
      const execRes = await sendToTab(tabId, { source: '4ndr0hands', cmd: 'run', payload: packet });
      if (!execRes?.ok) {
        const errCode = execRes?.error || 'exec_failed';
        history.push({ step, thought, ops, ok: false, error: errCode });
        hudLog.push(`\u2717 ${step}: ${errCode}`);
        await setHud(tabId, { state: 'error', phase: 'HALTED', step, maxSteps, detail: errCode, log: hudLog });
        finalHudSent = true;
        return { ok: false, error: errCode, steps: history, url: domDump.url };
      }

      if (execRes.task_approved === true) taskApproved = true;
      history.push({ step, thought, ops, ok: true });
      hudLog.push(`\u2713 ${step}: ${opsBrief}`);

      if (execRes.done) {
        const summary = execRes.summary || thought || 'Task completed.';
        await setHud(tabId, { state: 'done', phase: 'DONE', step, maxSteps, detail: summary, log: hudLog });
        finalHudSent = true;
        return { ok: true, done: true, summary, steps: history, url: execRes.url };
      }

      await sleepAbortable(450, signal);
    }

    await setHud(tabId, { state: 'done', phase: 'MAX STEPS', step: maxSteps, maxSteps, detail: `Reached maxSteps (${maxSteps})`, log: hudLog });
    finalHudSent = true;
    return { ok: true, done: false, summary: `Reached maxSteps (${maxSteps}).`, steps: history };
  } catch (err) {
    const errMsg = String(err?.message || err);
    if (errMsg !== 'aborted') {
      await setHud(tabId, { state: 'error', phase: 'ERROR', detail: errMsg, log: hudLog });
      finalHudSent = true;
    }
    return { ok: false, error: errMsg, steps: history };
  } finally {
    if (!finalHudSent) await setHud(tabId, null);
    if (activeTaskAbort?.signal === signal) activeTaskAbort = null;
  }
}

async function handleRpc(msg) {
  if (msg.cmd === 'ping') return { ok: true, pong: Date.now(), ext_id: chrome.runtime.id };

  if (msg.cmd === 'stop') {
    if (activeTaskAbort) {
      try { activeTaskAbort.abort(); } catch {}
      activeTaskAbort = null;
    }
  }

  await loadConfig();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id || !tab.url) return { ok: false, error: 'no_active_tab' };
  if (!/^https?:\/\//i.test(tab.url)) {
    return { ok: false, error: 'tab_not_scriptable', url: tab.url };
  }
  if (!isOriginAllowed(tab.url)) return { ok: false, error: 'origin_not_allowlisted', url: tab.url };

  if (msg.cmd === 'ask') {
    return await runAskLoop(tab, msg.payload);
  }

  return await sendToTab(tab.id, {
    source: '4ndr0hands',
    cmd: msg.cmd,
    payload: msg.payload ?? null,
  });
}

async function connect() {
  if (manualDrop) return;
  await loadConfig();
  if (!cfg.token) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  wsAuthed = false;
  const socket = new WebSocket(`ws://127.0.0.1:${Number(cfg.port) || 17777}`);
  ws = socket;

  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({ type: 'auth', token: cfg.token }));
  });

  socket.addEventListener('message', async (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'auth_ok') { wsAuthed = true; return; }
    if (msg.type === 'auth_err') { wsAuthed = false; socket.close(); return; }
    if (!msg.id) return;

    try {
      const result = await handleRpc(msg);
      socket.send(JSON.stringify({ id: msg.id, ...result }));
    } catch (err) {
      socket.send(JSON.stringify({ id: msg.id, ok: false, error: String(err?.message || err) }));
    }
  });

  socket.addEventListener('close', () => {
    if (ws === socket) { ws = null; wsAuthed = false; }
  });
  socket.addEventListener('error', () => {
    if (ws === socket) { ws = null; wsAuthed = false; }
  });
}

chrome.alarms.create('4ndr0hands-keepalive', { periodInMinutes: 0.4 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === '4ndr0hands-keepalive') connect();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === '4ndr0hands_abort_task') {
    if (activeTaskAbort) {
      try { activeTaskAbort.abort(); } catch {}
      activeTaskAbort = null;
    }
    sendResponse({ ok: true });
    return false;
  }
  if (msg?.type === '4ndr0hands_popup_status') {
    sendResponse({ connected: Boolean(ws && ws.readyState === WebSocket.OPEN && wsAuthed), extId: chrome.runtime.id });
    return false;
  }
  if (msg?.type === '4ndr0hands_popup_reconnect') {
    manualDrop = false;
    if (ws) { try { ws.close(); } catch {} ws = null; }
    connect().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg?.type === '4ndr0hands_popup_disconnect') {
    manualDrop = true;
    wsAuthed = false;
    if (ws) { try { ws.close(); } catch {} ws = null; }
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

connect();
