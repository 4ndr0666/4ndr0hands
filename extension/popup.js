// extension/popup.js — Auto-persisting popup state + per-preset API key memory for 4NDR0HANDS
const fields = ['port', 'token', 'ollamaUrl', 'ollamaModel', 'llmApiKey', 'allowlist'];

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

function detectPreset(url) {
  const u = String(url || '').toLowerCase();
  if (u.includes('generativelanguage.googleapis.com')) return 'gemini';
  if (u.includes('.modal.run')) return 'modal';
  if (u.includes('127.0.0.1:11434') || u.includes('localhost:11434')) return 'ollama';
  return null;
}

function highlightActivePreset() {
  const active = detectPreset(document.getElementById('ollamaUrl').value);
  for (const btn of document.querySelectorAll('.btn-preset')) {
    btn.classList.toggle('active', btn.dataset.preset === active);
  }
}

function readFields() {
  const next = {};
  for (const k of fields) {
    const val = document.getElementById(k).value.trim();
    next[k] = k === 'port' ? Number(val || 17777) : val;
  }
  const active = detectPreset(next.ollamaUrl);
  if (active) next[PRESETS[active].keySlot] = next.llmApiKey;
  return next;
}

function persistField(k) {
  const val = document.getElementById(k).value.trim();
  const patch = { [k]: k === 'port' ? Number(val || 17777) : val };
  if (k === 'llmApiKey') {
    const active = detectPreset(document.getElementById('ollamaUrl').value);
    if (active) patch[PRESETS[active].keySlot] = val;
  }
  if (k === 'ollamaUrl') highlightActivePreset();
  chrome.storage.local.set(patch);
}

async function applyPreset(name) {
  const p = PRESETS[name];
  if (!p) return;
  const stored = await chrome.storage.local.get([p.keySlot]);
  document.getElementById('ollamaUrl').value = p.ollamaUrl;
  document.getElementById('ollamaModel').value = p.ollamaModel;
  document.getElementById('llmApiKey').value = stored[p.keySlot] || '';
  highlightActivePreset();
  await chrome.storage.local.set({
    ollamaUrl: p.ollamaUrl,
    ollamaModel: p.ollamaModel,
    llmApiKey: stored[p.keySlot] || '',
  });
}

async function refreshStatus() {
  const res = await chrome.runtime.sendMessage({ type: '4ndr0hands_popup_status' });
  const chip = document.getElementById('bridgeChip');
  const stateEl = document.getElementById('bridgeState');
  const extEl = document.getElementById('extId');
  const connected = Boolean(res?.connected);
  chip.classList.toggle('active', connected);
  stateEl.textContent = connected ? 'ONLINE' : 'OFFLINE';
  extEl.textContent = res?.extId || 'UNKNOWN';
  extEl.title = res?.extId || '';
}

async function init() {
  const stored = await chrome.storage.local.get(fields);
  for (const k of fields) {
    const el = document.getElementById(k);
    if (stored[k] !== undefined) el.value = stored[k];
    el.addEventListener('input', () => persistField(k));
    el.addEventListener('change', () => persistField(k));
  }
  for (const btn of document.querySelectorAll('.btn-preset')) {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  }
  highlightActivePreset();
  await refreshStatus();
}

document.getElementById('save').addEventListener('click', async () => {
  await chrome.storage.local.set(readFields());
  await chrome.runtime.sendMessage({ type: '4ndr0hands_popup_reconnect' });
  setTimeout(refreshStatus, 300);
});

document.getElementById('disconnect').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: '4ndr0hands_popup_disconnect' });
  setTimeout(refreshStatus, 150);
});

init();
