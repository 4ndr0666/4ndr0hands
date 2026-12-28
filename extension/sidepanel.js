// extension/sidepanel.js — 4NDR0HANDS Unified 3lectric6lass Side Panel Console controller
const CONFIG_FIELDS = ['port', 'token', 'ollamaUrl', 'ollamaModel', 'llmApiKey', 'allowlist'];

const PRESETS = {
  gemini: {
    ollamaUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    ollamaModel: 'gemini-2.5-flash',
    keySlot: 'presetKey_gemini',
  },
  modal: {
    ollamaUrl: 'https://ndr0666--4ndr0hands-qwen-serve.us-east.modal.run/v1/chat/completions',
    ollamaModel: 'Qwen/Qwen2.5-Coder-7B-Instruct',
    keySlot: 'presetKey_modal',
  },
  ollama: {
    ollamaUrl: 'http://127.0.0.1:11434/v1/chat/completions',
    ollamaModel: 'qwen2.5-coder:7b',
    keySlot: 'presetKey_ollama',
  },
};

const glyphWell = document.getElementById('glyphWell');
const statusLine = document.getElementById('statusLine');
const phaseBadge = document.getElementById('phaseBadge');
const opsLog = document.getElementById('opsLog');
const gateToggle = document.getElementById('gateToggle');
const goalInput = document.getElementById('goalInput');
const relayJson = document.getElementById('relayJson');
const configDrawer = document.getElementById('configDrawer');
const bridgeChip = document.getElementById('bridgeChip');
const bridgeState = document.getElementById('bridgeState');
const extIdEl = document.getElementById('extId');

let gatePolicy = 'tiered';
let fullExtId = '';

function appendLog(text, kind = '') {
  const row = document.createElement('div');
  row.className = `log-line ${kind}`.trim();
  row.textContent = text;
  opsLog.appendChild(row);
  opsLog.scrollTop = opsLog.scrollHeight;
}

function detectPreset(url) {
  let parsed;
  try {
    parsed = new URL(String(url || '').trim());
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === 'https:' && host === 'generativelanguage.googleapis.com') return 'gemini';
  if (parsed.protocol === 'https:' && host.endsWith('.modal.run')) return 'modal';
  if (parsed.protocol === 'http:' && (host === '127.0.0.1' || host === 'localhost') && parsed.port === '11434') {
    return 'ollama';
  }
  return null;
}

function renderPresets(active) {
  for (const btn of document.querySelectorAll('.btn-preset')) {
    btn.classList.toggle('active', btn.dataset.preset === active);
  }
}

function renderGate() {
  gateToggle.textContent = `GATE: ${gatePolicy.toUpperCase()}`;
  gateToggle.classList.toggle('active', gatePolicy === 'strict');
}

function parsePort(raw) {
  const n = Number(String(raw ?? '').trim());
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 17777;
}

function readFieldValue(k) {
  const raw = document.getElementById(k).value.trim();
  return k === 'port' ? parsePort(raw) : raw;
}

function readConfigFields() {
  const next = {};
  for (const k of CONFIG_FIELDS) next[k] = readFieldValue(k);
  return next;
}

function persistConfigField(k) {
  const val = readFieldValue(k);
  const patch = { [k]: val };
  if (k === 'llmApiKey') {
    const active = detectPreset(document.getElementById('ollamaUrl').value);
    if (active) patch[PRESETS[active].keySlot] = val;
  }
  if (k === 'ollamaUrl') renderPresets(detectPreset(val));
  chrome.storage.local.set(patch);
}

async function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return;
  const stored = await chrome.storage.local.get([p.keySlot]);
  const savedKey = stored[p.keySlot] || '';
  document.getElementById('ollamaUrl').value = p.ollamaUrl;
  document.getElementById('ollamaModel').value = p.ollamaModel;
  document.getElementById('llmApiKey').value = savedKey;
  await chrome.storage.local.set({
    ollamaUrl: p.ollamaUrl,
    ollamaModel: p.ollamaModel,
    llmApiKey: savedKey,
  });
  renderPresets(name);
  if ((name === 'gemini' || name === 'modal') && !savedKey) {
    configDrawer.open = true;
    appendLog(`Backend -> ${p.ollamaModel} (enter API key in 05 // CONFIG)`, 'err');
  } else {
    appendLog(`Backend -> ${p.ollamaModel}`, 'ok');
  }
}

async function refreshBridgeStatus() {
  let res = null;
  try { res = await chrome.runtime.sendMessage({ type: '4ndr0hands_bridge_status' }); } catch {}
  const connected = Boolean(res?.connected);
  bridgeChip.classList.toggle('active', connected);
  bridgeState.textContent = connected ? 'ONLINE' : 'OFFLINE';
  fullExtId = res?.extId || '';
  extIdEl.textContent = fullExtId || 'UNKNOWN';
  extIdEl.title = fullExtId ? `${fullExtId} (click to copy)` : '';
  extIdEl.style.cursor = fullExtId ? 'pointer' : '';
}

extIdEl.addEventListener('click', async () => {
  if (!fullExtId) return;
  try {
    await navigator.clipboard.writeText(fullExtId);
    appendLog(`Copied EXT ID (${fullExtId})`, 'ok');
  } catch {
    appendLog(`EXT ID: ${fullExtId}`, 'ok');
  }
});

async function init() {
  const stored = await chrome.storage.local.get([...CONFIG_FIELDS, 'gatePolicy']);
  for (const k of CONFIG_FIELDS) {
    const el = document.getElementById(k);
    if (stored[k] !== undefined) el.value = stored[k];
    el.addEventListener('input', () => persistConfigField(k));
  }
  gatePolicy = stored.gatePolicy === 'strict' ? 'strict' : 'tiered';
  renderGate();
  renderPresets(detectPreset(document.getElementById('ollamaUrl').value));
  for (const btn of document.querySelectorAll('.btn-preset')) {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  }
  await refreshBridgeStatus();
}

gateToggle.addEventListener('click', async () => {
  gatePolicy = gatePolicy === 'strict' ? 'tiered' : 'strict';
  await chrome.storage.local.set({ gatePolicy });
  renderGate();
  appendLog(`Approval policy -> ${gatePolicy}`, 'ok');
});

document.getElementById('save').addEventListener('click', async () => {
  await chrome.storage.local.set(readConfigFields());
  await chrome.runtime.sendMessage({ type: '4ndr0hands_bridge_reconnect' });
  appendLog('Bridge reconnect requested.', 'ok');
  setTimeout(refreshBridgeStatus, 300);
});

document.getElementById('disconnect').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: '4ndr0hands_bridge_disconnect' });
  appendLog('Bridge disconnected.', 'err');
  setTimeout(refreshBridgeStatus, 150);
});

document.getElementById('runGoal').addEventListener('click', async () => {
  const prompt = goalInput.value.trim();
  if (!prompt) return;
  opsLog.textContent = '';
  glyphWell.classList.add('running');
  phaseBadge.textContent = 'RUNNING';
  statusLine.textContent = prompt.slice(0, 44);
  appendLog(`> ${prompt}`);
  const res = await chrome.runtime.sendMessage({ type: '4ndr0hands_sidepanel_ask', payload: { prompt } });
  glyphWell.classList.remove('running');
  if (res?.ok) {
    phaseBadge.textContent = res.done ? 'DONE' : 'MAX STEPS';
    appendLog(res.summary || 'Completed.', 'ok');
  } else {
    phaseBadge.textContent = 'ERROR';
    appendLog(`Error: ${res?.error || 'unknown'}`, 'err');
  }
});

document.getElementById('stopGoal').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: '4ndr0hands_sidepanel_stop' });
  glyphWell.classList.remove('running');
  phaseBadge.textContent = 'STOPPED';
  appendLog('Task stopped.', 'err');
});

document.getElementById('copyDom').addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: '4ndr0hands_sidepanel_dump' });
  if (!res?.ok) {
    appendLog(`Dump failed: ${res?.error || 'unknown'}`, 'err');
    return;
  }
  await navigator.clipboard.writeText(JSON.stringify(res));
  appendLog(`Copied DOM (${res.count} nodes, hash ${res.dom_hash})`, 'ok');
});

document.getElementById('runRelay').addEventListener('click', async () => {
  let packet;
  try {
    packet = JSON.parse(relayJson.value.trim());
  } catch (err) {
    appendLog(`Invalid JSON: ${err.message}`, 'err');
    return;
  }
  const res = await chrome.runtime.sendMessage({ type: '4ndr0hands_sidepanel_run', payload: packet });
  if (res?.ok) {
    relayJson.value = '';
    const opCount = res.executed?.length || 0;
    if (res.after_dom?.ok) {
      try {
        await navigator.clipboard.writeText(JSON.stringify(res.after_dom));
        appendLog(`Relay OK (${opCount} op) -> copied next DOM (${res.after_dom.count} nodes, hash ${res.after_dom.dom_hash})`, 'ok');
      } catch {
        appendLog(`Relay OK (${opCount} op) -> settled hash ${res.after_dom.dom_hash} (click COPY DOM if unfocused)`, 'ok');
      }
    } else {
      appendLog(`Relay executed ${opCount} op(s).`, 'ok');
    }
  } else {
    appendLog(`Relay error: ${res?.error || 'unknown'}`, 'err');
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== '4ndr0hands_sidepanel_event') return;
  const p = msg.payload;
  if (!p) {
    glyphWell.classList.remove('running');
    return;
  }
  glyphWell.classList.toggle('running', p.state === 'running');
  if (p.phase) phaseBadge.textContent = p.step && p.maxSteps ? `${p.step}/${p.maxSteps} ${p.phase}` : p.phase;
  if (p.detail) statusLine.textContent = p.detail.slice(0, 48);
});

init();
