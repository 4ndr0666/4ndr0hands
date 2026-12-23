// extension/content.js — 4NDR0HANDS in-page DOM dehydrator + framework-safe controller + 3LG HUD/gate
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
  let metaMap = new Map();
  let lastDomHash = '';
  let aborted = false;
  let activeOverlay = null;
  let statusOverlay = null;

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
    metaMap = new Map();
    const nodes = document.querySelectorAll(SELECTOR);
    const elements = [];
    let idx = 1;

    for (const el of nodes) {
      if (!isVisible(el)) continue;
      if (el.closest?.('[data-4ndr0hands-hud="1"]')) continue;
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
        contentEditable: el.isContentEditable === true,
        href: el.tagName === 'A' ? el.getAttribute('href') : '',
        text: (el.innerText || el.textContent || '').trim(),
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
    if (statusOverlay) {
      statusOverlay.remove();
      statusOverlay = null;
    }
  }

  function showStatus(text) {
    clearStatus();
    if (!text) return;
    const bar = document.createElement('div');
    bar.dataset['4ndr0handsHud'] = '1';
    bar.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483646;pointer-events:auto;background:#0D1419;color:#C7D1D5;border:1px solid #26343B;border-left:2px solid #15FFFF;padding:6px 10px;display:flex;gap:10px;align-items:center;font:12px/1.4 "JetBrains Mono",monospace;';
    const label = document.createElement('span');
    label.textContent = `4NDR0HANDS // ${text}`;
    const stopBtn = document.createElement('button');
    stopBtn.textContent = 'STOP';
    stopBtn.style.cssText = 'background:#080D11;color:#C7D1D5;border:1px solid #E32655;padding:3px 7px;cursor:pointer;font:600 10px "Orbitron","JetBrains Mono",monospace;';
    stopBtn.addEventListener('click', () => {
      aborted = true;
      clearOverlay();
      clearStatus();
      chrome.runtime.sendMessage({ type: '4ndr0hands_abort_task' }).catch(() => {});
    });
    bar.append(label, stopBtn);
    document.documentElement.appendChild(bar);
    statusOverlay = bar;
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
      bar.style.cssText = 'position:fixed;top:12px;right:12px;pointer-events:auto;background:#0D1419;color:#C7D1D5;border:1px solid #26343B;border-left:2px solid #15FFFF;padding:8px 12px;display:flex;gap:8px;align-items:center;';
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
          document.execCommand('insertText', false, next);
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
    const key = rawKey === 'Space' ? ' ' : rawKey;
    const code = rawKey === 'Space' || rawKey === ' ' ? 'Space' : rawKey;
    const opts = { key, code, bubbles: true, cancelable: true };
    target.dispatchEvent(new KeyboardEvent('keydown', opts));
    if (key === 'Enter' || key === ' ') {
      target.dispatchEvent(new KeyboardEvent('keypress', opts));
    }
    target.dispatchEvent(new KeyboardEvent('keyup', opts));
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

    for (const step of v.ops) {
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
      const needsGate = (v.require_approval && !taskApproved) || isSensitiveTarget;
      const isMutating = step.op === 'click' || step.op === 'input' || step.op === 'select' || step.op === 'press_key';

      if (needsGate && isMutating) {
        const label = step.op === 'press_key'
          ? `press_key ${step.key}`
          : `${step.op} #${step.index ?? step.selector} (${(el.innerText || el.getAttribute?.('aria-label') || el.tagName).slice(0, 32)})`;
        const choice = await promptApproval(el, label, v.allow_task_option && !isSensitiveTarget);
        if (choice === 'cancel') return { ok: false, error: 'user_cancelled', step, executed };
        if (choice === 'allow_task') taskApproved = true;
      }

      if (step.op === 'click') {
        dispatchClickSequence(el);
      } else if (step.op === 'input') {
        setInputValue(el, step.value, step.clear !== false);
      } else if (step.op === 'select') {
        el.value = step.value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (step.op === 'press_key') {
        dispatchKey(el, step.key);
      } else if (step.op === 'scroll') {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
      executed.push(step);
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
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.source !== '4ndr0hands') return false;
    if (msg.cmd === 'dump') {
      sendResponse({ ok: true, ...dumpDom() });
      return false;
    }
    if (msg.cmd === 'status_hud') {
      if (msg.payload?.text) showStatus(msg.payload.text);
      else clearStatus();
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
