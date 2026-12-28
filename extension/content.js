// extension/content.js — 4NDR0HANDS in-page DOM dehydrator + framework-safe controller + 3LG HUD/gate
(() => {
  'use strict';
  if (globalThis.__ANDR0HANDS_LOADED__) return;
  globalThis.__ANDR0HANDS_LOADED__ = true;
  const Core = globalThis.SukDomCore;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SELECTOR = [
    'a[href]', 'button', 'input', 'textarea', 'select',
    '[type="submit"]',
    '[role="button"]', '[role="link"]', '[role="textbox"]',
    '[role="checkbox"]', '[role="radio"]', '[role="combobox"]',
    '[contenteditable="true"]',
    '[data-testid*="publish" i]', '[data-testid*="submit" i]'
  ].join(',');

  let indexMap = new Map();
  let metaMap = new Map();
  let lastDomHash = '';
  let aborted = false;
  let activeOverlay = null;
  let statusHost = null;
  let statusRefs = null;
  let statusStartedAt = 0;
  let statusTickTimer = null;
  let statusAutoClearTimer = null;

  function isVisible(el) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function resolveAccessibleLabel(el) {
    const direct = el.getAttribute('aria-label');
    if (direct && direct.trim()) return direct.trim();
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const parts = labelledBy
        .trim()
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() || '')
        .filter(Boolean);
      if (parts.length) return parts.join(' ');
    }
    const title = el.getAttribute('title');
    if (title && title.trim()) return title.trim();
    const tooltip = el.getAttribute('data-tooltip') || el.getAttribute('data-original-title');
    if (tooltip && tooltip.trim()) return tooltip.trim();
    const svgTitle = el.querySelector?.('svg title')?.textContent;
    if (svgTitle && svgTitle.trim()) return svgTitle.trim();
    return '';
  }

  function dumpDom() {
    indexMap = new Map();
    metaMap = new Map();
    const nodes = document.querySelectorAll(SELECTOR);
    const elements = [];
    let idx = 1;

    for (const el of nodes) {
      if (!isVisible(el)) continue;
      if (el.closest?.('[data-4ndr0hands-hud="1"]')) continue;
      const isSelect = el.tagName === 'SELECT';
      const isCheckable = el.tagName === 'INPUT' && /^(radio|checkbox)$/i.test(el.getAttribute('type') || '');
      const meta = Core.sanitizeNodeMeta({
        index: idx,
        tag: el.tagName,
        type: el.getAttribute('type'),
        role: el.getAttribute('role'),
        name: el.getAttribute('name'),
        id: el.id,
        autocomplete: el.getAttribute('autocomplete'),
        ariaLabel: resolveAccessibleLabel(el),
        label: Core.resolveFormLabel(el, document),
        placeholder: el.getAttribute('placeholder'),
        contentEditable: el.isContentEditable === true,
        href: el.tagName === 'A' ? el.getAttribute('href') : '',
        checked: isCheckable ? Boolean(el.checked) : false,
        options: isSelect ? Core.extractSelectOptions(el) : undefined,
        text: isSelect ? '' : (el.innerText || el.textContent || '').trim(),
        value: 'value' in el ? el.value : undefined,
      });
      indexMap.set(idx, el);
      metaMap.set(idx, meta);
      elements.push(meta);
      idx++;
      if (idx > 400) break;
    }

    lastDomHash = Core.computeDomHash(location.href, elements);
    const maxY = Math.max(0, Math.round((document.documentElement?.scrollHeight || 0) - window.innerHeight));
    return {
      url: location.href,
      title: document.title,
      dom_hash: lastDomHash,
      scroll: { y: Math.round(window.scrollY || 0), maxY },
      count: elements.length,
      elements,
    };
  }

  function clearOverlay() {
    if (activeOverlay) {
      activeOverlay.remove();
      activeOverlay = null;
    }
  }

  function clearStatus() {
    if (statusTickTimer) { clearInterval(statusTickTimer); statusTickTimer = null; }
    if (statusAutoClearTimer) { clearTimeout(statusAutoClearTimer); statusAutoClearTimer = null; }
    if (statusHost) { statusHost.remove(); statusHost = null; }
    statusRefs = null;
    statusStartedAt = 0;
  }

  function buildGlyphSvg() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 128 128');
    svg.setAttribute('width', '28');
    svg.setAttribute('height', '28');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', '#15FFFF');
    svg.setAttribute('stroke-width', '3');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('glyph-svg');

    const r1 = document.createElementNS(SVG_NS, 'path');
    r1.setAttribute('class', 'glyph-ring-1');
    r1.setAttribute('d', 'M 64,12 A 52,52 0 1 1 63.9,12 Z');
    r1.setAttribute('stroke-dasharray', '21.78 21.78');
    r1.setAttribute('stroke-width', '2.5');

    const r2 = document.createElementNS(SVG_NS, 'path');
    r2.setAttribute('class', 'glyph-ring-2');
    r2.setAttribute('d', 'M 64,20 A 44,44 0 1 1 63.9,20 Z');
    r2.setAttribute('stroke-dasharray', '10 10');
    r2.setAttribute('stroke-width', '1.8');
    r2.setAttribute('opacity', '0.7');

    const hex = document.createElementNS(SVG_NS, 'path');
    hex.setAttribute('class', 'glyph-hex');
    hex.setAttribute('d', 'M64 30 L91.3 47 L91.3 81 L64 98 L36.7 81 L36.7 47 Z');

    const psi = document.createElementNS(SVG_NS, 'text');
    psi.setAttribute('x', '64');
    psi.setAttribute('y', '67');
    psi.setAttribute('text-anchor', 'middle');
    psi.setAttribute('dominant-baseline', 'middle');
    psi.setAttribute('fill', '#15FFFF');
    psi.setAttribute('stroke', 'none');
    psi.setAttribute('font-size', '56');
    psi.setAttribute('font-weight', '700');
    psi.setAttribute('font-family', "'Cinzel Decorative', Georgia, serif");
    psi.setAttribute('class', 'glyph-core-psi');
    psi.textContent = '\u03A8';

    svg.append(r1, r2, hex, psi);
    return svg;
  }

  function formatElapsed(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  function ensureStatusHud() {
    if (statusHost && statusRefs) return statusRefs;
    const host = document.createElement('div');
    host.dataset['4ndr0handsHud'] = '1';
    host.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483646;pointer-events:auto;';
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      @keyframes a4-spin-cw { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      @keyframes a4-spin-ccw { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      .hud {
        position: relative;
        isolation: isolate;
        min-width: 280px;
        max-width: 390px;
        color: #C7D1D5;
        padding: 9px 12px;
        font: 12px/1.4 "JetBrains Mono", ui-monospace, monospace;
        --c: 10px;
        --bw: 1px;
        --brushed-grain: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='640' height='256'%3E%3Cfilter id='b'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.006 0.72' numOctaves='3' seed='11' stitchTiles='stitch'/%3E%3CfeColorMatrix type='matrix' values='0 0 0 0 0.80  0 0 0 0 0.87  0 0 0 0 0.91  0 0 0 0.13 0'/%3E%3C/filter%3E%3Crect width='640' height='256' filter='url(%23b)'/%3E%3C/svg%3E");
        --frame: linear-gradient(150deg, #15FFFF 0%, #00666B 18%, #5c717d 45%, #2a3942 75%, #162026 100%);
        --plate: var(--brushed-grain), radial-gradient(ellipse 90% 60% at 50% 8%, rgba(36, 56, 68, 0.52), transparent 68%), linear-gradient(135deg, #121d24 0%, #0d151b 48%, #16242d 85%, #0b1217 100%);
      }
      .hud::before, .hud::after {
        content: "";
        position: absolute;
        pointer-events: none;
        clip-path: polygon(
          var(--c) 0, calc(100% - var(--c)) 0, 100% var(--c),
          100% calc(100% - var(--c)), calc(100% - var(--c)) 100%,
          var(--c) 100%, 0 calc(100% - var(--c)), 0 var(--c)
        );
      }
      .hud::before { inset: 0; background: var(--frame); z-index: -2; }
      .hud::after  { inset: var(--bw); background: var(--plate); z-index: -1; box-shadow: inset 0 1px 0 rgba(214, 224, 227, 0.11), inset 0 -1px 0 rgba(0, 0, 0, 0.85); }
      .hud.state-error { --frame: linear-gradient(90deg, #E32655 0%, #7E1330 3%, #26343B 4%, #182228 100%); }
      .hud.state-done { --frame: linear-gradient(90deg, #78B99A 0%, #26343B 4%, #182228 100%); }
      .row { display: flex; align-items: center; gap: 10px; }
      .glyph-wrap { flex: 0 0 28px; height: 28px; display: flex; align-items: center; justify-content: center; }
      .glyph-svg { display: block; overflow: visible; }
      .glyph-ring-1, .glyph-ring-2 { transform-origin: 64px 64px; }
      .hud.state-running .glyph-ring-1 { animation: a4-spin-cw 2.8s linear infinite; }
      .hud.state-running .glyph-ring-2 { animation: a4-spin-ccw 5.2s linear infinite; }
      .hud.state-error .glyph-svg { stroke: #E32655; }
      .hud.state-error .glyph-core-psi { fill: #E32655; }
      .meta { flex: 1 1 auto; min-width: 0; }
      .top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .phase { color: #D6E0E3; font-family: "Orbitron", "JetBrains Mono", monospace; font-weight: 700; letter-spacing: 0.06em; font-size: 11px; }
      .hud.state-error .phase { color: #FF6B8B; }
      .timer { color: #15FFFF; font-size: 11px; font-variant-numeric: tabular-nums; }
      .detail { color: #9FB3BC; font-size: 11px; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .log { margin-top: 6px; padding-top: 5px; border-top: 1px solid #1C2930; display: flex; flex-direction: column; gap: 2px; }
      .log:empty { display: none; }
      .log-item { color: #7C929B; font-size: 10px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .stop-btn {
        flex: 0 0 auto;
        background: #080D11;
        color: #C7D1D5;
        border: 1px solid #E32655;
        padding: 3px 8px;
        cursor: pointer;
        font: 600 10px "Orbitron", "JetBrains Mono", monospace;
        letter-spacing: 0.05em;
      }
      .stop-btn:hover { background: #261019; color: #FFFFFF; }
      @media (prefers-reduced-motion: reduce) {
        .hud.state-running .glyph-ring-1,
        .hud.state-running .glyph-ring-2 { animation: none; }
      }
    `;

    const card = document.createElement('div');
    card.className = 'hud state-running';

    const row = document.createElement('div');
    row.className = 'row';

    const glyphWrap = document.createElement('div');
    glyphWrap.className = 'glyph-wrap';
    glyphWrap.appendChild(buildGlyphSvg());

    const meta = document.createElement('div');
    meta.className = 'meta';

    const top = document.createElement('div');
    top.className = 'top';
    const phaseEl = document.createElement('span');
    phaseEl.className = 'phase';
    const timerEl = document.createElement('span');
    timerEl.className = 'timer';
    timerEl.textContent = '00:00';
    top.append(phaseEl, timerEl);

    const detailEl = document.createElement('div');
    detailEl.className = 'detail';

    meta.append(top, detailEl);

    const stopBtn = document.createElement('button');
    stopBtn.className = 'stop-btn';
    stopBtn.textContent = 'STOP';
    stopBtn.addEventListener('click', () => {
      aborted = true;
      clearOverlay();
      clearStatus();
      chrome.runtime.sendMessage({ type: '4ndr0hands_abort_task' }).catch(() => {});
    });

    row.append(glyphWrap, meta, stopBtn);

    const logEl = document.createElement('div');
    logEl.className = 'log';

    card.append(row, logEl);
    shadow.append(style, card);
    document.documentElement.appendChild(host);

    statusHost = host;
    statusStartedAt = Date.now();
    statusTickTimer = setInterval(() => {
      if (statusRefs && statusStartedAt > 0) {
        statusRefs.timerEl.textContent = formatElapsed(Date.now() - statusStartedAt);
      }
    }, 1000);

    statusRefs = { card, phaseEl, timerEl, detailEl, logEl, stopBtn };
    return statusRefs;
  }

  function showStatus(payload) {
    if (!payload || (!payload.text && !payload.phase)) {
      clearStatus();
      return;
    }
    if (statusAutoClearTimer) {
      clearTimeout(statusAutoClearTimer);
      statusAutoClearTimer = null;
    }

    const refs = ensureStatusHud();
    const state = payload.state || 'running';
    refs.card.className = `hud state-${state}`;

    const stepPrefix = payload.step && payload.maxSteps
      ? `STEP ${payload.step}/${payload.maxSteps} // `
      : '';
    refs.phaseEl.textContent = payload.phase ? `${stepPrefix}${payload.phase}` : payload.text;
    refs.detailEl.textContent = payload.detail || '';
    refs.stopBtn.textContent = state === 'running' ? 'STOP' : 'CLOSE';

    refs.logEl.textContent = '';
    const entries = Array.isArray(payload.log) ? payload.log.slice(-3) : [];
    for (const line of entries) {
      const div = document.createElement('div');
      div.className = 'log-item';
      div.textContent = String(line);
      refs.logEl.appendChild(div);
    }

    if (state === 'done' || state === 'error') {
      if (statusTickTimer) { clearInterval(statusTickTimer); statusTickTimer = null; }
      statusAutoClearTimer = setTimeout(() => clearStatus(), state === 'error' ? 6000 : 4500);
    }
  }

  function promptApproval(el, summary, allowTaskOption) {
    return new Promise((resolve) => {
      clearOverlay();
      const wrap = document.createElement('div');
      wrap.dataset['4ndr0handsHud'] = '1';
      wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;font:12px/1.4 "JetBrains Mono",monospace;';

      if (el) {
        const r = el.getBoundingClientRect();
        const box = document.createElement('div');
        box.style.cssText = `position:fixed;left:${r.left - 2}px;top:${r.top - 2}px;width:${r.width + 4}px;height:${r.height + 4}px;border:2px solid #15FFFF;background:rgba(0,102,107,0.16);`;
        wrap.appendChild(box);
      }

      const bar = document.createElement('div');
      bar.style.cssText = 'position:fixed;top:92px;right:12px;pointer-events:auto;background:#0D1419;color:#C7D1D5;border:1px solid #26343B;border-left:2px solid #15FFFF;padding:8px 12px;display:flex;gap:8px;align-items:center;box-shadow:0 8px 24px rgba(0,0,0,0.55);';
      const label = document.createElement('span');
      label.textContent = `4NDR0HANDS // ${summary}`;
      const allowBtn = document.createElement('button');
      allowBtn.textContent = 'ALLOW [ENTER]';
      allowBtn.style.cssText = 'background:#111A20;color:#D6E0E3;border:1px solid #15FFFF;padding:4px 8px;cursor:pointer;font:600 11px "Orbitron","JetBrains Mono",monospace;';
      const cancelBtn = document.createElement('button');
      cancelBtn.textContent = 'CANCEL [ESC]';
      cancelBtn.style.cssText = 'background:#080D11;color:#C7D1D5;border:1px solid #E32655;padding:4px 8px;cursor:pointer;font:600 11px "Orbitron","JetBrains Mono",monospace;';

      bar.append(label, allowBtn);
      let taskBtn = null;
      if (allowTaskOption) {
        taskBtn = document.createElement('button');
        taskBtn.textContent = 'ALLOW TASK [A]';
        taskBtn.style.cssText = 'background:#0B262B;color:#15FFFF;border:1px solid #15FFFF;padding:4px 8px;cursor:pointer;font:600 11px "Orbitron","JetBrains Mono",monospace;';
        bar.append(taskBtn);
      }
      bar.append(cancelBtn);
      wrap.appendChild(bar);
      document.documentElement.appendChild(wrap);
      activeOverlay = wrap;

      const finish = (choice) => {
        window.removeEventListener('keydown', onKey, true);
        clearTimeout(timer);
        clearOverlay();
        resolve(choice);
      };
      const onKey = (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); finish('allow'); }
        else if (allowTaskOption && (ev.key === 'a' || ev.key === 'A')) { ev.preventDefault(); finish('allow_task'); }
        else if (ev.key === 'Escape') { ev.preventDefault(); finish('cancel'); }
      };
      allowBtn.addEventListener('click', () => finish('allow'));
      if (taskBtn) taskBtn.addEventListener('click', () => finish('allow_task'));
      cancelBtn.addEventListener('click', () => finish('cancel'));
      window.addEventListener('keydown', onKey, true);
      const timer = setTimeout(() => finish('cancel'), 30000);
    });
  }

  function resolveTarget(step) {
    if (typeof step.index === 'number') return indexMap.get(step.index) || null;
    if (typeof step.selector === 'string') return document.querySelector(step.selector);
    return null;
  }

  function dispatchClickSequence(el) {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const pOpts = { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerType: 'mouse' };
    const mOpts = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 };
    try { el.dispatchEvent(new PointerEvent('pointerover', pOpts)); } catch {}
    el.dispatchEvent(new MouseEvent('mouseover', mOpts));
    try { el.dispatchEvent(new PointerEvent('pointerdown', pOpts)); } catch {}
    el.dispatchEvent(new MouseEvent('mousedown', mOpts));
    el.focus?.({ preventScroll: true });
    try { el.dispatchEvent(new PointerEvent('pointerup', pOpts)); } catch {}
    el.dispatchEvent(new MouseEvent('mouseup', mOpts));
    el.click();
  }

  function setInputValue(el, value, shouldClear) {
    el.focus?.({ preventScroll: true });
    if (el.isContentEditable) {
      const next = shouldClear ? value : `${el.innerText || ''}${value}`;
      const okBefore = el.dispatchEvent(new InputEvent('beforeinput', {
        bubbles: true, cancelable: true, inputType: 'insertText', data: next,
      }));
      if (okBefore) {
        el.innerText = next;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: next }));
      }
      if ((el.innerText || '').trim() !== next.trim()) {
        try {
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(el);
          sel?.removeAllRanges();
          sel?.addRange(range);
          if (next === '') {
            document.execCommand('delete', false);
          } else {
            document.execCommand('insertText', false, next);
          }
        } catch {}
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }

    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    const nextVal = shouldClear ? value : `${el.value || ''}${value}`;
    if (nativeSetter) {
      nativeSetter.call(el, nextVal);
    } else {
      el.value = nextVal;
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function dispatchKey(el, rawKey) {
    const target = el || document.activeElement || document.body;
    target?.focus?.({ preventScroll: true });

    if (rawKey === 'Control+a' || rawKey === 'Meta+a') {
      const modOpts = {
        key: 'a',
        code: 'KeyA',
        ctrlKey: rawKey === 'Control+a',
        metaKey: rawKey === 'Meta+a',
        bubbles: true,
        cancelable: true,
      };
      const notCancelled = target.dispatchEvent(new KeyboardEvent('keydown', modOpts));
      if (notCancelled) {
        if (typeof target.select === 'function') {
          target.select();
        } else if (target.isContentEditable) {
          try {
            const sel = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(target);
            sel?.removeAllRanges();
            sel?.addRange(range);
          } catch {}
        }
      }
      target.dispatchEvent(new KeyboardEvent('keyup', modOpts));
      return;
    }

    const key = rawKey === 'Space' ? ' ' : rawKey;
    const code = rawKey === 'Space' || rawKey === ' ' ? 'Space' : rawKey;
    const opts = { key, code, bubbles: true, cancelable: true };
    const notCancelled = target.dispatchEvent(new KeyboardEvent('keydown', opts));
    if (notCancelled && (key === 'Enter' || key === ' ')) {
      target.dispatchEvent(new KeyboardEvent('keypress', opts));
    }
    if (notCancelled && (key === 'Backspace' || key === 'Delete') && target.isContentEditable) {
      try {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) document.execCommand('delete', false);
      } catch {}
    }
    target.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  function setSelectValue(el, rawVal) {
    const target = String(rawVal ?? '');
    const opts = el.options ? Array.from(el.options) : [];
    let nextVal = target;
    if (opts.length > 0) {
      const exactVal = opts.find((o) => String(o.value) === target);
      if (exactVal) {
        nextVal = String(exactVal.value);
      } else {
        const trimmedTarget = target.trim();
        const exactText = opts.find((o) => String(o.text ?? o.textContent ?? '').trim() === trimmedTarget);
        if (exactText) nextVal = String(exactText.value);
      }
    }
    const proto = globalThis.HTMLSelectElement?.prototype;
    const nativeSetter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;
    if (nativeSetter) {
      try { nativeSetter.call(el, nextVal); } catch { el.value = nextVal; }
    } else {
      el.value = nextVal;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function runPacket(packet) {
    aborted = false;
    const v = Core.validatePacket(packet);
    if (!v.ok) return { ok: false, error: v.error };

    if (indexMap.size === 0) dumpDom();
    if (v.expected_dom_hash && v.expected_dom_hash !== lastDomHash) {
      return { ok: false, error: 'dom_hash_mismatch', expected: v.expected_dom_hash, actual: lastDomHash };
    }

    const executed = [];
    let taskApproved = false;
    let doneSummary = null;
    let lastActionIdx = -1;
    for (let i = 0; i < v.ops.length; i++) {
      if (v.ops[i].op === 'done') break;
      lastActionIdx = i;
    }
    const settleRoot = document.documentElement || document.body;
    let chunkSettler = null;
    const ensureChunkSettler = () => {
      if (!chunkSettler) {
        chunkSettler = Core.createDomSettler(settleRoot, {
          quietMs: 200,
          initialQuietMs: 250,
          timeoutMs: 1500,
          shouldAbort: () => aborted,
        });
      }
      chunkSettler.markTrigger();
    };

    try {
      for (let i = 0; i < v.ops.length; i++) {
        const step = v.ops[i];
        if (aborted) return { ok: false, error: 'aborted', executed };

        if (step.op === 'done') {
          doneSummary = step.summary || 'Task completed.';
          executed.push(step);
          break;
        }

        if (step.op === 'wait') {
          await new Promise((r) => setTimeout(r, step.ms));
          executed.push(step);
          continue;
        }

        if (step.op === 'scroll' && typeof step.dy === 'number') {
          window.scrollBy({ top: step.dy, behavior: 'instant' });
          executed.push(step);
          continue;
        }

        const el = (step.op === 'press_key' && step.index === undefined && !step.selector)
          ? (document.activeElement || document.body)
          : resolveTarget(step);
        if (!el) return { ok: false, error: 'target_not_found', step, executed };
        el.scrollIntoView?.({ block: 'center', behavior: 'instant' });

        const meta = typeof step.index === 'number' ? metaMap.get(step.index) : null;
        const isSensitiveTarget = Boolean(meta?.sensitive);
        const policyRequires = Core.requiresApproval(step, meta, v.gate_policy);
        const needsGate = (v.require_approval && !taskApproved && policyRequires) || isSensitiveTarget;

        if (needsGate) {
          const label = step.op === 'press_key'
            ? `press_key ${step.key}`
            : `${step.op} #${step.index ?? step.selector} (${(el.innerText || meta?.label || resolveAccessibleLabel(el) || el.tagName).slice(0, 32)})`;
          const choice = await promptApproval(el, label, v.allow_task_option && !isSensitiveTarget);
          if (choice === 'cancel') return { ok: false, error: 'user_cancelled', step, executed };
          if (choice === 'allow_task') taskApproved = true;
        }

        const isTrailing = i === lastActionIdx;
        const nextStep = i + 1 < v.ops.length ? v.ops[i + 1] : null;
        const nextUsesSelector = Boolean(nextStep && typeof nextStep.selector === 'string');

        if (step.op === 'click') {
          ensureChunkSettler();
          if (isTrailing) {
            dispatchClickSequence(el);
            executed.push(step);
          } else {
            const stepSettler = Core.createDomSettler(settleRoot, {
              quietMs: 150,
              initialQuietMs: nextUsesSelector ? 250 : 40,
              timeoutMs: 1500,
              shouldAbort: () => aborted,
            });
            try {
              dispatchClickSequence(el);
            } catch (err) {
              stepSettler.cancel();
              throw err;
            }
            executed.push(step);
            await stepSettler.wait();
          }
        } else if (step.op === 'input') {
          setInputValue(el, step.value, step.clear !== false);
          executed.push(step);
        } else if (step.op === 'select') {
          ensureChunkSettler();
          if (isTrailing) {
            setSelectValue(el, step.value);
            executed.push(step);
          } else {
            const stepSettler = Core.createDomSettler(settleRoot, {
              quietMs: 150,
              initialQuietMs: nextUsesSelector ? 250 : 40,
              timeoutMs: 1500,
              shouldAbort: () => aborted,
            });
            try {
              setSelectValue(el, step.value);
            } catch (err) {
              stepSettler.cancel();
              throw err;
            }
            executed.push(step);
            await stepSettler.wait();
          }
        } else if (step.op === 'press_key') {
          if (step.key === 'Enter' || step.key === 'Space') {
            ensureChunkSettler();
            if (isTrailing) {
              dispatchKey(el, step.key);
              executed.push(step);
            } else {
              const stepSettler = Core.createDomSettler(settleRoot, {
                quietMs: 150,
                initialQuietMs: nextUsesSelector ? 250 : 40,
                timeoutMs: 1500,
                shouldAbort: () => aborted,
              });
              try {
                dispatchKey(el, step.key);
              } catch (err) {
                stepSettler.cancel();
                throw err;
              }
              executed.push(step);
              await stepSettler.wait();
            }
          } else {
            dispatchKey(el, step.key);
            executed.push(step);
          }
        } else if (step.op === 'scroll') {
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
          executed.push(step);
        } else {
          executed.push(step);
        }
      }

      if (chunkSettler) {
        await chunkSettler.wait();
      }
      if (aborted) return { ok: false, error: 'aborted', executed };
    } finally {
      chunkSettler?.cancel();
    }

    const after = dumpDom();
    return {
      ok: true,
      executed,
      done: doneSummary !== null,
      summary: doneSummary,
      task_approved: taskApproved,
      dom_hash: after.dom_hash,
      url: after.url,
      after_dom: { ok: true, ...after },
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.source !== '4ndr0hands') return false;
    if (msg.cmd === 'dump') {
      sendResponse({ ok: true, ...dumpDom() });
      return false;
    }
    if (msg.cmd === 'status_hud') {
      showStatus(msg.payload);
      sendResponse({ ok: true });
      return false;
    }
    if (msg.cmd === 'stop') {
      aborted = true;
      clearOverlay();
      clearStatus();
      sendResponse({ ok: true, stopped: true });
      return false;
    }
    if (msg.cmd === 'run') {
      runPacket(msg.payload).then(sendResponse);
      return true;
    }
    sendResponse({ ok: false, error: `unsupported_cmd_${msg.cmd}` });
    return false;
  });
})();
