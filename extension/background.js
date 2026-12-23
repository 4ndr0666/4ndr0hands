// extension/background.js — 4NDR0HANDS MV3 service worker: authenticated WS bridge + LLM proxy (Ollama / Modal)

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

async function planWithLlm(prompt, domDump) {
  await loadConfig();
  const sys = [
    'You are a strict browser action planner. Return ONLY a JSON object:',
    '{"ops":[{"op":"click|input|select|scroll|wait","index":1,"value":""}]}',
    'Use only element indexes present in the provided DOM list. No markdown fences, no prose.',
  ].join(' ');

  const headers = { 'Content-Type': 'application/json' };
  const apiKey = String(cfg.llmApiKey || '').trim();
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetch(cfg.ollamaUrl, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(180000),
    body: JSON.stringify({
      model: cfg.ollamaModel,
      temperature: 0,
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: JSON.stringify({ task: prompt, url: domDump.url, elements: domDump.elements }) },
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

async function handleRpc(msg) {
  if (msg.cmd === 'ping') return { ok: true, pong: Date.now(), ext_id: chrome.runtime.id };

  await loadConfig();
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id || !tab.url) return { ok: false, error: 'no_active_tab' };
  if (!/^https?:\/\//i.test(tab.url)) {
    return { ok: false, error: 'tab_not_scriptable', url: tab.url };
  }
  if (!isOriginAllowed(tab.url)) return { ok: false, error: 'origin_not_allowlisted', url: tab.url };

  if (msg.cmd === 'ask') {
    const domDump = await sendToTab(tab.id, { source: '4ndr0hands', cmd: 'dump' });
    if (!domDump?.ok) return { ok: false, error: domDump?.error || 'dump_failed' };
    const packet = await planWithLlm(msg.payload?.prompt || '', domDump);
    packet.expected_dom_hash = domDump.dom_hash;
    packet.require_approval = true;
    return await sendToTab(tab.id, { source: '4ndr0hands', cmd: 'run', payload: packet });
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
