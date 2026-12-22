// extension/popup.js — Auto-persisting popup state for 4NDR0HANDS
const fields = ['port', 'token', 'ollamaUrl', 'ollamaModel', 'llmApiKey', 'allowlist'];

function readFields() {
  const next = {};
  for (const k of fields) {
    const val = document.getElementById(k).value.trim();
    next[k] = k === 'port' ? Number(val || 17777) : val;
  }
  return next;
}

function persistField(k) {
  const val = document.getElementById(k).value.trim();
  const patch = { [k]: k === 'port' ? Number(val || 17777) : val };
  chrome.storage.local.set(patch);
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
