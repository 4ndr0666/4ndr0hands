// extension/background.js — 4NDR0HANDS MV3 service worker: authenticated WS bridge + multi-tab ReAct loop + Side Panel sync
import './dom-core.js';

const Core = globalThis.SukDomCore;

const DEFAULTS = {
  port: 17777,
  token: '',
  ollamaUrl: 'http://127.0.0.1:11434/v1/chat/completions',
  ollamaModel: 'qwen2.5-coder:7b',
  llmApiKey: '',
  allowlist: '',
  gatePolicy: 'tiered',
  bridgeEnabled: false,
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

function broadcastPanel(payload) {
  chrome.runtime.sendMessage({ type: '4ndr0hands_sidepanel_event', payload }).catch(() => {});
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

async function waitForTabComplete(tabId, signal, timeoutMs = 12000) {
  if (signal?.aborted) throw new Error('aborted');
  const current = await chrome.tabs.get(tabId);
  if (current?.status === 'complete') {
    await sleepAbortable(120, signal);
    return current;
  }
  await new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      signal?.removeEventListener('abort', onAbort);
    };
    const onUpdated = (updatedId, info) => {
      if (updatedId === tabId && info.status === 'complete') {
        cleanup();
        resolve();
      }
    };
    const onAbort = () => {
      cleanup();
      reject(new Error('aborted'));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  await sleepAbortable(150, signal);
  return await chrome.tabs.get(tabId);
}

async function listWindowTabs(windowId, activeTabId) {
  const tabs = await chrome.tabs.query({ windowId });
  return tabs
    .filter((t) => t.id && t.url && /^https?:\/\//i.test(t.url))
    .slice(0, 15)
    .map((t) => {
      const mark = t.id === activeTabId ? '*' : ' ';
      const title = String(t.title || '').replace(/\s+/g, ' ').trim().slice(0, 50);
      return `${mark}[tab:${t.id}] ${title} (${t.url.slice(0, 80)})`;
    })
    .join('\n');
}

function formatOpsBrief(ops) {
  return (ops || [])
    .map((o) => {
      if (o.op === 'done') return 'done';
      if (o.op === 'press_key') return `key:${o.key}`;
      if (o.op === 'open_tab') return `open_tab(${String(o.url || '').slice(0, 32)})`;
      if (o.op === 'switch_tab') return `switch_tab(${o.tabId})`;
      if (o.op === 'scroll') return `scroll(${o.dy ?? 0})`;
      if (o.op === 'wait') return `wait(${o.ms}ms)`;
      return `${o.op} #${o.index ?? o.selector ?? '?'}`;
    })
    .join(' -> ')
    .slice(0, 96);
}

async function planStepWithLlm(prompt, domDump, tabsSummary, history, step, maxSteps, signal) {
  await loadConfig();
  const sys = [
    'You are a strict multi-step, multi-tab browser action planner.',
    'Return ONLY a raw JSON object (no markdown fences, no prose):',
    '{"thought":"brief reason","ops":[...]}',
    'Allowed ops:',
    '{"op":"click","index":N}',
    '{"op":"input","index":N,"value":"text"} (clears/replaces existing text by default; pass "value":"" to clear only)',
    '{"op":"select","index":N,"value":"option"}',
    '{"op":"press_key","index":N,"key":"Enter|Tab|Space|Escape|ArrowDown|ArrowUp|ArrowLeft|ArrowRight|Backspace|Delete|Home|End|Control+a"}',
    '{"op":"scroll","dy":500}',
    '{"op":"wait","ms":500}',
    '{"op":"open_tab","url":"https://..."}',
    '{"op":"switch_tab","tabId":123}',
    '{"op":"done","summary":"concise completion result"}',
    'Rules: Use ONLY element indexes present in the current DOM (or tabId from OPEN TABS). Emit 1-4 deterministic ops for the CURRENT DOM; after clicking a navigation/modal trigger, stop the batch so the next step observes the fresh DOM. Emit open_tab or switch_tab as a single-op batch. When the user goal is complete, emit {"op":"done","summary":"..."}.',
  ].join('\n');

  const compactDom = Core.serializeCompactDom(domDump);
  const historyBlock = history.length
    ? history.map((h) => `Step ${h.step}: ${h.thought || ''} -> ${JSON.stringify(h.ops)} [${h.ok ? 'OK' : h.error}]`).join('\n')
    : 'None';

  const userContent = [
    `GOAL: ${prompt}`,
    `STEP: ${step}/${maxSteps}`,
    `OPEN TABS:\n${tabsSummary || 'None'}`,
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
  broadcastPanel(payload);
  try {
    await sendToTab(tabId, { source: '4ndr0hands', cmd: 'status_hud', payload });
  } catch {}
}

async function dumpWithRetry(tabId, signal) {
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (signal?.aborted) throw new Error('aborted');
    try {
      const res = await sendToTab(tabId, { source: '4ndr0hands', cmd: 'dump' });
      if (res?.ok) return res;
      lastErr = res?.error || 'dump_failed';
    } catch (err) {
      lastErr = String(err?.message || err);
    }
    await sleepAbortable(350, signal);
  }
  throw new Error(String(lastErr || 'dump_failed'));
}

function isNavigationDisconnectError(err) {
  const msg = String(err?.message || err || '');
  return /message channel closed|Receiving end does not exist|back\/forward cache|Frame with ID/i.test(msg);
}

async function settleAndDumpTab(tabId) {
  await sleepAbortable(250, null);
  const settled = await waitForTabComplete(tabId, null);
  if (!settled?.url || !/^https?:\/\//i.test(settled.url) || !isOriginAllowed(settled.url)) {
    return null;
  }
  try {
    return await dumpWithRetry(tabId, null);
  } catch {
    return null;
  }
}

async function runRelayPacket(tab, payload) {
  const validated = Core.validatePacket(payload);
  if (!validated.ok) return { ok: false, error: validated.error };

  const ops = validated.ops;
  const beforeUrl = tab.url;
  let targetTabId = tab.id;
  const windowId = tab.windowId;

  if (ops.length === 1 && ops[0]?.op === 'open_tab') {
    const targetUrl = ops[0].url;
    if (!isOriginAllowed(targetUrl)) {
      return { ok: false, error: 'origin_not_allowlisted', url: targetUrl };
    }
    const created = await chrome.tabs.create({ url: targetUrl, windowId, active: true });
    targetTabId = created.id;
    const afterDom = await settleAndDumpTab(targetTabId);
    return {
      ok: true,
      executed: [ops[0]],
      navigated: true,
      dom_hash: afterDom?.dom_hash || null,
      url: afterDom?.url || targetUrl,
      ...(afterDom ? { after_dom: afterDom } : {}),
    };
  }

  if (ops.length === 1 && ops[0]?.op === 'switch_tab') {
    const nextTabId = ops[0].tabId;
    const nextTab = await chrome.tabs.get(nextTabId);
    if (!nextTab?.url || !/^https?:\/\//i.test(nextTab.url) || !isOriginAllowed(nextTab.url)) {
      return { ok: false, error: 'target_tab_not_allowed' };
    }
    await chrome.tabs.update(nextTabId, { active: true });
    targetTabId = nextTabId;
    const afterDom = await settleAndDumpTab(targetTabId);
    return {
      ok: true,
      executed: [ops[0]],
      navigated: true,
      dom_hash: afterDom?.dom_hash || null,
      url: afterDom?.url || nextTab.url,
      ...(afterDom ? { after_dom: afterDom } : {}),
    };
  }

  let spawnedTabId = null;
  const onTabCreated = (newTab) => {
    if (newTab?.id && newTab.openerTabId === targetTabId) {
      spawnedTabId = newTab.id;
    }
  };
  chrome.tabs.onCreated.addListener(onTabCreated);

  let execRes;
  let navigated = false;
  try {
    execRes = await sendToTab(targetTabId, {
      source: '4ndr0hands',
      cmd: 'run',
      payload,
    });
  } catch (err) {
    if (!isNavigationDisconnectError(err)) throw err;
    navigated = true;
    execRes = { ok: true, executed: ops, navigated: true };
  } finally {
    chrome.tabs.onCreated.removeListener(onTabCreated);
  }

  if (!execRes?.ok) return execRes;

  if (spawnedTabId && spawnedTabId !== targetTabId) {
    targetTabId = spawnedTabId;
    navigated = true;
    await chrome.tabs.update(targetTabId, { active: true }).catch(() => {});
  }

  let afterDom = execRes.after_dom || null;
  const curTab = await chrome.tabs.get(targetTabId).catch(() => null);
  const spaRouteChanged = Boolean(
    (afterDom?.url && beforeUrl !== afterDom.url) ||
    (curTab?.url && beforeUrl !== curTab.url)
  );
  if (spaRouteChanged) navigated = true;
  if (
    navigated ||
    !afterDom ||
    beforeUrl !== afterDom.url ||
    curTab?.status !== 'complete' ||
    (curTab?.url && curTab.url !== afterDom.url)
  ) {
    afterDom = await settleAndDumpTab(targetTabId);
  }
  return {
    ...execRes,
    ...(navigated ? { navigated: true } : {}),
    ...(afterDom ? { dom_hash: afterDom.dom_hash, url: afterDom.url, after_dom: afterDom } : {}),
  };
}

async function runAskLoop(initialTab, payload) {
  const prompt = String(payload?.prompt || '').trim();
  if (!prompt) return { ok: false, error: 'missing_prompt' };
  await loadConfig();
  const maxSteps = Math.min(Math.max(Number(payload?.maxSteps) || 12, 1), 24);
  const gatePolicy = cfg.gatePolicy === 'strict' ? 'strict' : 'tiered';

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
  const windowId = initialTab.windowId;
  let finalHudSent = false;
  let consecutiveInvalid = 0;

  try {
    for (let step = 1; step <= maxSteps; step++) {
      if (signal.aborted) return { ok: false, error: 'aborted', steps: history };

      const tab = await waitForTabComplete(tabId, signal);
      if (!tab?.url || !/^https?:\/\//i.test(tab.url)) {
        return { ok: false, error: 'tab_not_scriptable', url: tab?.url, steps: history };
      }
      if (!isOriginAllowed(tab.url)) {
        return { ok: false, error: 'origin_not_allowlisted', url: tab.url, steps: history };
      }
      const curOrigin = new URL(tab.url).origin;
      if (curOrigin !== lastOrigin) {
        taskApproved = false;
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
      const tabsSummary = await listWindowTabs(windowId, tabId);

      await setHud(tabId, {
        state: 'running',
        phase: 'THINKING',
        step,
        maxSteps,
        detail: `${cfg.ollamaModel} (${domDump.count} nodes)`,
        log: hudLog,
      });
      const plan = await planStepWithLlm(prompt, domDump, tabsSummary, history, step, maxSteps, signal);
      const rawOps = Array.isArray(plan) ? plan : plan?.ops;
      const thought = typeof plan?.thought === 'string' ? plan.thought.slice(0, 160) : '';

      const validated = Core.validatePacket({ ops: rawOps });
      if (!validated.ok) {
        consecutiveInvalid++;
        history.push({ step, thought, ops: rawOps, ok: false, error: validated.error });
        hudLog.push(`Step ${step}: ${validated.error}`);
        if (consecutiveInvalid >= 3 || step === maxSteps) {
          await setHud(tabId, { state: 'error', phase: 'ERROR', step, maxSteps, detail: validated.error, log: hudLog });
          finalHudSent = true;
          return { ok: false, error: validated.error, steps: history };
        }
        continue;
      }
      consecutiveInvalid = 0;
      const ops = validated.ops;

      if (ops[0]?.op === 'done') {
        const summary = ops[0].summary || thought || 'Task completed.';
        history.push({ step, thought, ops, ok: true });
        hudLog.push(`\u2713 ${step}: done`);
        await setHud(tabId, { state: 'done', phase: 'DONE', step, maxSteps, detail: summary, log: hudLog });
        finalHudSent = true;
        return { ok: true, done: true, summary, steps: history, url: domDump.url };
      }

      if (ops[0]?.op === 'open_tab') {
        const targetUrl = ops[0].url;
        if (!isOriginAllowed(targetUrl)) {
          await setHud(tabId, { state: 'error', phase: 'HALTED', step, maxSteps, detail: 'origin_not_allowlisted', log: hudLog });
          finalHudSent = true;
          return { ok: false, error: 'origin_not_allowlisted', url: targetUrl, steps: history };
        }
        await setHud(tabId, null);
        const created = await chrome.tabs.create({ url: targetUrl, windowId, active: true });
        tabId = created.id;
        history.push({ step, thought, ops: [ops[0]], ok: true });
        hudLog.push(`\u2713 ${step}: open_tab`);
        await waitForTabComplete(tabId, signal);
        continue;
      }

      if (ops[0]?.op === 'switch_tab') {
        const targetTabId = ops[0].tabId;
        const targetTab = await chrome.tabs.get(targetTabId);
        if (!targetTab?.url || !/^https?:\/\//i.test(targetTab.url) || !isOriginAllowed(targetTab.url)) {
          await setHud(tabId, { state: 'error', phase: 'HALTED', step, maxSteps, detail: 'target_tab_not_allowed', log: hudLog });
          finalHudSent = true;
          return { ok: false, error: 'target_tab_not_allowed', steps: history };
        }
        await setHud(tabId, null);
        await chrome.tabs.update(targetTabId, { active: true });
        tabId = targetTabId;
        history.push({ step, thought, ops: [ops[0]], ok: true });
        hudLog.push(`\u2713 ${step}: switch_tab(${targetTabId})`);
        await waitForTabComplete(tabId, signal);
        continue;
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

      let spawnedTabId = null;
      const onTabCreated = (newTab) => {
        if (newTab?.id && newTab.openerTabId === tabId) {
          spawnedTabId = newTab.id;
        }
      };
      chrome.tabs.onCreated.addListener(onTabCreated);

      let execRes;
      try {
        const packet = {
          ops,
          expected_dom_hash: domDump.dom_hash,
          require_approval: !taskApproved,
          allow_task_option: !taskApproved,
          gate_policy: gatePolicy,
        };
        execRes = await sendToTab(tabId, { source: '4ndr0hands', cmd: 'run', payload: packet });
      } finally {
        chrome.tabs.onCreated.removeListener(onTabCreated);
      }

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

      if (spawnedTabId && spawnedTabId !== tabId) {
        await setHud(tabId, null);
        tabId = spawnedTabId;
        await chrome.tabs.update(tabId, { active: true }).catch(() => {});
        hudLog.push(`\u21b3 switched to new tab:${tabId}`);
      }

      await sleepAbortable(350, signal);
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

  if (msg.cmd === 'run') {
    return await runRelayPacket(tab, msg.payload);
  }

  return await sendToTab(tab.id, {
    source: '4ndr0hands',
    cmd: msg.cmd,
    payload: msg.payload ?? null,
  });
}

function setKeepaliveAlarm(enabled) {
  if (enabled) {
    chrome.alarms.create('4ndr0hands-keepalive', { periodInMinutes: 0.4 });
  } else {
    chrome.alarms.clear('4ndr0hands-keepalive');
  }
}

async function disarmBridgeAutoConnect() {
  cfg.bridgeEnabled = false;
  setKeepaliveAlarm(false);
  try { await chrome.storage.local.set({ bridgeEnabled: false }); } catch {}
}

async function connect() {
  if (manualDrop) return;
  await loadConfig();
  if (!cfg.bridgeEnabled || !cfg.token) {
    setKeepaliveAlarm(false);
    return;
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  wsAuthed = false;
  let openedOnce = false;
  const socket = new WebSocket(`ws://127.0.0.1:${Number(cfg.port) || 17777}`);
  ws = socket;

  socket.addEventListener('open', () => {
    openedOnce = true;
    setKeepaliveAlarm(true);
    socket.send(JSON.stringify({ type: 'auth', token: cfg.token }));
  });

  socket.addEventListener('message', async (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'auth_ok') { wsAuthed = true; return; }
    if (msg.type === 'auth_err') {
      wsAuthed = false;
      await disarmBridgeAutoConnect();
      socket.close();
      return;
    }
    if (!msg.id) return;

    try {
      const result = await handleRpc(msg);
      socket.send(JSON.stringify({ id: msg.id, ...result }));
    } catch (err) {
      socket.send(JSON.stringify({ id: msg.id, ok: false, error: String(err?.message || err) }));
    }
  });

  const onDown = () => {
    if (ws === socket) { ws = null; wsAuthed = false; }
    // If handshake never opened (bridge offline / ERR_CONNECTION_REFUSED), disarm auto-connect
    // so the MV3 service worker never enters a perpetual error-logging loop in chrome://extensions.
    if (!openedOnce) {
      disarmBridgeAutoConnect();
    }
  };
  socket.addEventListener('close', onDown);
  socket.addEventListener('error', onDown);
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === '4ndr0hands-keepalive') connect();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === '4ndr0hands_abort_task' || msg?.type === '4ndr0hands_sidepanel_stop') {
    handleRpc({ cmd: 'stop' }).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === '4ndr0hands_sidepanel_ask') {
    handleRpc({ cmd: 'ask', payload: msg.payload }).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === '4ndr0hands_sidepanel_dump') {
    handleRpc({ cmd: 'dump' }).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === '4ndr0hands_sidepanel_run') {
    handleRpc({ cmd: 'run', payload: msg.payload }).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === '4ndr0hands_bridge_status') {
    sendResponse({ connected: Boolean(ws && ws.readyState === WebSocket.OPEN && wsAuthed), extId: chrome.runtime.id });
    return false;
  }
  if (msg?.type === '4ndr0hands_bridge_reconnect') {
    manualDrop = false;
    if (ws) { try { ws.close(); } catch {} ws = null; }
    chrome.storage.local.set({ bridgeEnabled: true })
      .then(() => { setKeepaliveAlarm(true); return connect(); })
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.type === '4ndr0hands_bridge_disconnect') {
    manualDrop = true;
    wsAuthed = false;
    if (ws) { try { ws.close(); } catch {} ws = null; }
    disarmBridgeAutoConnect().then(() => sendResponse({ ok: true }));
    return true;
  }
  return false;
});

function enableUnifiedSidePanel() {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch((err) => console.warn('[4ndr0hands] sidePanel behavior:', err));
}
chrome.runtime.onInstalled.addListener(enableUnifiedSidePanel);
enableUnifiedSidePanel();

connect();
