// extension/dom-core.js — Pure DOM dehydration, secret redaction, compact serialization, gate policy, and packet validation
// Loaded before content.js in Thorium; importable in background.js (ESM) and Node tests.
(function (root) {
  'use strict';

  const SENSITIVE_TYPE_RE = /^password$/i;
  const SENSITIVE_AC_RE = /cc-|credit|card|cvc|cvv|current-password|new-password|one-time-code/i;
  const SENSITIVE_ATTR_RE = /passw|secret|token|api[_-]?key|cvv|cvc|ssn|\bpin\b/i;
  const MUTATING_CLICK_RE = /\b(save|submit|delete|remove|destroy|drop|publish|merge|send|pay|checkout|purchase|confirm|close|create|post|approve|grant|revoke|sign\s*out|log\s*out|disconnect)\b/i;
  const INPUT_TAGS = new Set(['input', 'textarea']);
  const ALLOWED_OPS = new Set([
    'click', 'input', 'select', 'press_key', 'scroll', 'wait', 'open_tab', 'switch_tab', 'done',
  ]);
  const KEY_ALIASES = new Map([
    ['enter', 'Enter'],
    ['return', 'Enter'],
    ['tab', 'Tab'],
    ['escape', 'Escape'],
    ['esc', 'Escape'],
    ['space', 'Space'],
    [' ', 'Space'],
    ['arrowdown', 'ArrowDown'],
    ['down', 'ArrowDown'],
    ['arrowup', 'ArrowUp'],
    ['up', 'ArrowUp'],
    ['arrowleft', 'ArrowLeft'],
    ['left', 'ArrowLeft'],
    ['arrowright', 'ArrowRight'],
    ['right', 'ArrowRight'],
    ['backspace', 'Backspace'],
    ['delete', 'Delete'],
    ['del', 'Delete'],
    ['home', 'Home'],
    ['end', 'End'],
    ['control+a', 'Control+a'],
    ['ctrl+a', 'Control+a'],
    ['meta+a', 'Meta+a'],
    ['cmd+a', 'Meta+a'],
  ]);

  function normalizeKey(raw) {
    if (typeof raw !== 'string') return null;
    if (raw === ' ') return 'Space';
    const compact = raw.trim().replace(/\s+/g, '').toLowerCase();
    return KEY_ALIASES.get(compact) || null;
  }

  function fnv1aHex(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function isSensitiveField(meta) {
    const tag = String(meta.tag || '').toLowerCase();
    const type = String(meta.type || '');
    if (SENSITIVE_TYPE_RE.test(type)) return true;
    const editable = INPUT_TAGS.has(tag) || meta.role === 'textbox' || meta.role === 'combobox' || meta.contentEditable === true;
    if (!editable) return false;
    const ac = String(meta.autocomplete || '');
    const ident = `${meta.name || ''} ${meta.id || ''} ${meta.ariaLabel || ''}`;
    return SENSITIVE_AC_RE.test(ac) || SENSITIVE_ATTR_RE.test(ident);
  }

  function sanitizeNodeMeta(raw) {
    const sensitive = isSensitiveField(raw);
    const out = {
      index: raw.index,
      tag: String(raw.tag || '').toLowerCase(),
    };
    if (raw.type) out.type = String(raw.type).toLowerCase();
    if (raw.role) out.role = String(raw.role);
    if (raw.text) out.text = String(raw.text).replace(/\s+/g, ' ').trim().slice(0, 120);
    if (raw.ariaLabel) out.aria = String(raw.ariaLabel).trim().slice(0, 80);
    if (raw.placeholder) out.placeholder = String(raw.placeholder).trim().slice(0, 80);
    if (raw.href) out.href = String(raw.href).slice(0, 160);
    if (sensitive) {
      out.sensitive = true;
      out.value = '[REDACTED]';
    } else if (raw.value !== undefined && raw.value !== '') {
      out.value = String(raw.value).slice(0, 120);
    }
    return out;
  }

  function computeDomHash(url, elements) {
    const sig = `${url}|${elements.map((e) => `${e.index}:${e.tag}:${e.text || e.aria || ''}`).join(';')}`;
    return fnv1aHex(sig);
  }

  function escapeAttr(val) {
    return String(val).replace(/"/g, "'").replace(/\s+/g, ' ').trim();
  }

  function serializeCompactDom(domDump) {
    const lines = [
      `URL: ${domDump.url || ''}`,
      `TITLE: ${String(domDump.title || '').slice(0, 120)}`,
    ];
    if (domDump.scroll && typeof domDump.scroll.y === 'number') {
      const y = domDump.scroll.y;
      const maxY = domDump.scroll.maxY || 0;
      const pct = maxY > 0 ? Math.round((y / maxY) * 100) : 100;
      lines.push(`SCROLL: y=${y}/${maxY} (${pct}%)`);
    }
    for (const el of domDump.elements || []) {
      const attrs = [];
      if (el.type && el.type !== 'button') attrs.push(`type="${escapeAttr(el.type)}"`);
      if (el.role) attrs.push(`role="${escapeAttr(el.role)}"`);
      if (el.aria) attrs.push(`aria="${escapeAttr(el.aria)}"`);
      if (el.placeholder) attrs.push(`placeholder="${escapeAttr(el.placeholder)}"`);
      if (el.value !== undefined) attrs.push(`value="${escapeAttr(el.value)}"`);
      if (el.sensitive) attrs.push('sensitive="true"');
      const attrStr = attrs.length ? ` ${attrs.join(' ')}` : '';
      if (el.text) {
        lines.push(`[${el.index}]<${el.tag}${attrStr}>${el.text}</${el.tag}>`);
      } else {
        lines.push(`[${el.index}]<${el.tag}${attrStr} />`);
      }
    }
    return lines.join('\n');
  }

  function requiresApproval(step, meta, policy = 'tiered') {
    if (!step || typeof step !== 'object') return true;
    const op = step.op;
    if (op === 'wait' || op === 'scroll' || op === 'done' || op === 'switch_tab') return false;
    if (meta?.sensitive) return true;
    if (policy === 'strict') {
      return op === 'click' || op === 'input' || op === 'select' || op === 'press_key';
    }
    // Tiered policy: auto-allow read/navigation clicks; gate writes, key submits, and mutating buttons
    if (op === 'input' || op === 'select' || op === 'press_key') return true;
    if (op === 'click') {
      if (String(meta?.type || '').toLowerCase() === 'submit') return true;
      const label = `${meta?.text || ''} ${meta?.aria || ''}`;
      return MUTATING_CLICK_RE.test(label);
    }
    return true;
  }

  function validatePacket(packet) {
    const ops = Array.isArray(packet) ? packet : packet?.ops;
    if (!Array.isArray(ops) || ops.length === 0) {
      return { ok: false, error: 'packet_missing_ops' };
    }
    if (ops.length > 25) {
      return { ok: false, error: 'packet_exceeds_max_ops_25' };
    }
    const normalizedOps = [];
    for (let i = 0; i < ops.length; i++) {
      const step = ops[i];
      if (!step || typeof step !== 'object' || !ALLOWED_OPS.has(step.op)) {
        return { ok: false, error: `invalid_op_at_${i}` };
      }
      if ((step.op === 'click' || step.op === 'input' || step.op === 'select') &&
          typeof step.index !== 'number' && typeof step.selector !== 'string') {
        return { ok: false, error: `missing_target_at_${i}` };
      }
      if (step.op === 'input' && typeof step.value !== 'string') {
        return { ok: false, error: `missing_input_value_at_${i}` };
      }
      let normalizedStep = step;
      if (step.op === 'press_key') {
        const normKey = normalizeKey(step.key);
        if (!normKey) {
          return { ok: false, error: `invalid_key_at_${i} (${String(step.key ?? '').slice(0, 24)})` };
        }
        if (step.key !== normKey) {
          normalizedStep = { ...step, key: normKey };
        }
      }
      if (step.op === 'wait' && (typeof step.ms !== 'number' || step.ms < 0 || step.ms > 10000)) {
        return { ok: false, error: `invalid_wait_ms_at_${i}` };
      }
      if (step.op === 'open_tab' && (typeof step.url !== 'string' || !/^https?:\/\//i.test(step.url))) {
        return { ok: false, error: `invalid_open_tab_url_at_${i}` };
      }
      if (step.op === 'switch_tab' && (!Number.isInteger(step.tabId) || step.tabId <= 0)) {
        return { ok: false, error: `invalid_switch_tab_id_at_${i}` };
      }
      if (step.op === 'done' && step.summary !== undefined && typeof step.summary !== 'string') {
        return { ok: false, error: `invalid_done_summary_at_${i}` };
      }
      normalizedOps.push(normalizedStep);
    }
    return {
      ok: true,
      ops: normalizedOps,
      expected_dom_hash: typeof packet?.expected_dom_hash === 'string' ? packet.expected_dom_hash : null,
      require_approval: packet?.require_approval !== false,
      allow_task_option: packet?.allow_task_option === true,
      gate_policy: packet?.gate_policy === 'strict' ? 'strict' : 'tiered',
    };
  }

  const api = {
    fnv1aHex,
    isSensitiveField,
    sanitizeNodeMeta,
    computeDomHash,
    serializeCompactDom,
    requiresApproval,
    validatePacket,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SukDomCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
