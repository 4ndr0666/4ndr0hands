// extension/content.js — 4NDR0HANDS in-page DOM dehydrator + deterministic controller + 3LG approval gate
(() => {
  'use strict';
  if (globalThis.__ANDR0HANDS_LOADED__) return;
  globalThis.__ANDR0HANDS_LOADED__ = true;
  const Core = globalThis.SukDomCore;
  const SELECTOR = [
    'a[href]', 'button', 'input', 'textarea', 'select',
    '[role="button"]', '[role="link"]', '[role="textbox"]',
    '[role="checkbox"]', '[role="radio"]', '[role="combobox"]',
    '[contenteditable="true"]'
  ].join(',');

  let indexMap = new Map();
  let lastDomHash = '';
  let aborted = false;
  let activeOverlay = null;

  function isVisible(el) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function dumpDom() {
    indexMap = new Map();
    const nodes = document.querySelectorAll(SELECTOR);
    const elements = [];
    let idx = 1;

    for (const el of nodes) {
      if (!isVisible(el)) continue;
      const meta = Core.sanitizeNodeMeta({
        index: idx,
        tag: el.tagName,
        type: el.getAttribute('type'),
        role: el.getAttribute('role'),
        name: el.getAttribute('name'),
        id: el.id,
        autocomplete: el.getAttribute('autocomplete'),
        ariaLabel: el.getAttribute('aria-label'),
        placeholder: el.getAttribute('placeholder'),
        href: el.tagName === 'A' ? el.getAttribute('href') : '',
        text: (el.innerText || el.textContent || '').trim(),
        value: 'value' in el ? el.value : undefined,
      });
      indexMap.set(idx, el);
      elements.push(meta);
      idx++;
      if (idx > 400) break;
    }

    lastDomHash = Core.computeDomHash(location.href, elements);
    return {
      url: location.href,
      title: document.title,
      dom_hash: lastDomHash,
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

  function promptApproval(el, summary) {
    return new Promise((resolve) => {
      clearOverlay();
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;font:12px/1.4 "JetBrains Mono",monospace;';

      if (el) {
        const r = el.getBoundingClientRect();
        const box = document.createElement('div');
        box.style.cssText = `position:fixed;left:${r.left - 2}px;top:${r.top - 2}px;width:${r.width + 4}px;height:${r.height + 4}px;border:2px solid #15FFFF;background:rgba(0,102,107,0.16);`;
        wrap.appendChild(box);
      }

      const bar = document.createElement('div');
      bar.style.cssText = 'position:fixed;top:12px;right:12px;pointer-events:auto;background:#0D1419;color:#C7D1D5;border:1px solid #26343B;border-left:2px solid #15FFFF;padding:8px 12px;display:flex;gap:10px;align-items:center;';
      const label = document.createElement('span');
      label.textContent = `4NDR0HANDS // ${summary}`;
      const allowBtn = document.createElement('button');
      allowBtn.textContent = 'ALLOW [ENTER]';
      allowBtn.style.cssText = 'background:#111A20;color:#D6E0E3;border:1px solid #15FFFF;padding:4px 8px;cursor:pointer;font:600 11px "Orbitron","JetBrains Mono",monospace;';
      const cancelBtn = document.createElement('button');
      cancelBtn.textContent = 'CANCEL [ESC]';
      cancelBtn.style.cssText = 'background:#080D11;color:#C7D1D5;border:1px solid #E32655;padding:4px 8px;cursor:pointer;font:600 11px "Orbitron","JetBrains Mono",monospace;';

      bar.append(label, allowBtn, cancelBtn);
      wrap.appendChild(bar);
      document.documentElement.appendChild(wrap);
      activeOverlay = wrap;

      const finish = (ok) => {
        window.removeEventListener('keydown', onKey, true);
        clearTimeout(timer);
        clearOverlay();
        resolve(ok);
      };
      const onKey = (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
        else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
      };
      allowBtn.addEventListener('click', () => finish(true));
      cancelBtn.addEventListener('click', () => finish(false));
      window.addEventListener('keydown', onKey, true);
      const timer = setTimeout(() => finish(false), 30000);
    });
  }

  function resolveTarget(step) {
    if (typeof step.index === 'number') return indexMap.get(step.index) || null;
    if (typeof step.selector === 'string') return document.querySelector(step.selector);
    return null;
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
    for (const step of v.ops) {
      if (aborted) return { ok: false, error: 'aborted', executed };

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

      const el = resolveTarget(step);
      if (!el) return { ok: false, error: 'target_not_found', step, executed };
      el.scrollIntoView({ block: 'center', behavior: 'instant' });

      if (v.require_approval && (step.op === 'click' || step.op === 'input' || step.op === 'select')) {
        const desc = `${step.op} #${step.index ?? step.selector} (${(el.innerText || el.tagName).slice(0, 32)})`;
        const approved = await promptApproval(el, desc);
        if (!approved) return { ok: false, error: 'user_cancelled', step, executed };
      }

      if (step.op === 'click') {
        el.focus?.();
        el.click();
      } else if (step.op === 'input') {
        el.focus?.();
        if (step.clear !== false) el.value = '';
        el.value = step.value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (step.op === 'select') {
        el.value = step.value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (step.op === 'scroll') {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      executed.push(step);
    }

    const after = dumpDom();
    return { ok: true, executed, dom_hash: after.dom_hash, url: after.url };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.source !== '4ndr0hands') return false;
    if (msg.cmd === 'dump') {
      sendResponse({ ok: true, ...dumpDom() });
      return false;
    }
    if (msg.cmd === 'stop') {
      aborted = true;
      clearOverlay();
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
