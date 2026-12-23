// extension/sidepanel.js — 4NDR0HANDS 3lectric6lass Side Panel Console controller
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

let gatePolicy = 'tiered';

function appendLog(text, kind = '') {
  const row = document.createElement('div');
  row.className = `log-line ${kind}`.trim();
  row.textContent = text;
  opsLog.appendChild(row);
  opsLog.scrollTop = opsLog.scrollHeight;
}

function detectPreset(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('generativelanguage.googleapis.com')) return 'gemini';
  if (u.includes('.modal.run')) return 'modal';
  if (u.includes('127.0.0.1:11434') || u.includes('localhost:11434')) return 'ollama';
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

async function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return;
  const stored = await chrome.storage.local.get([p.keySlot]);
  await chrome.storage.local.set({
    ollamaUrl: p.ollamaUrl,
    ollamaModel: p.ollamaModel,
    llmApiKey: stored[p.keySlot] || '',
  });
  renderPresets(name);
  appendLog(`Backend -> ${p.ollamaModel}`, 'ok');
}

async function init() {
  const stored = await chrome.storage.local.get(['ollamaUrl', 'gatePolicy']);
  gatePolicy = stored.gatePolicy === 'strict' ? 'strict' : 'tiered';
  renderGate();
  renderPresets(detectPreset(stored.ollamaUrl));
  for (const btn of document.querySelectorAll('.btn-preset')) {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  }
}

gateToggle.addEventListener('click', async () => {
  gatePolicy = gatePolicy === 'strict' ? 'tiered' : 'strict';
  await chrome.storage.local.set({ gatePolicy });
  renderGate();
  appendLog(`Approval policy -> ${gatePolicy}`, 'ok');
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
    appendLog(`Relay executed ${res.executed?.length || 0} op(s).`, 'ok');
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
