// extension/dom-core.js — Pure DOM dehydration, secret redaction, and packet validation
// Loaded before content.js in Thorium; importable via createRequire in Node tests.
(function (root) {
  'use strict';

  const SENSITIVE_TYPE_RE = /^password$/i;
  const SENSITIVE_AC_RE = /cc-|credit|card|cvc|cvv|current-password|new-password|one-time-code/i;
  const SENSITIVE_ATTR_RE = /passw|secret|token|api[_-]?key|cvv|cvc|ssn|pin\b/i;
  const ALLOWED_OPS = new Set(['click', 'input', 'select', 'scroll', 'wait']);

  function fnv1aHex(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function isSensitiveField(meta) {
    const type = String(meta.type || '');
    const ac = String(meta.autocomplete || '');
    const ident = `${meta.name || ''} ${meta.id || ''} ${meta.ariaLabel || ''}`;
    return SENSITIVE_TYPE_RE.test(type) || SENSITIVE_AC_RE.test(ac) || SENSITIVE_ATTR_RE.test(ident);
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

  function validatePacket(packet) {
    const ops = Array.isArray(packet) ? packet : packet?.ops;
    if (!Array.isArray(ops) || ops.length === 0) {
      return { ok: false, error: 'packet_missing_ops' };
    }
    if (ops.length > 25) {
      return { ok: false, error: 'packet_exceeds_max_ops_25' };
    }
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
      if (step.op === 'wait' && (typeof step.ms !== 'number' || step.ms < 0 || step.ms > 10000)) {
        return { ok: false, error: `invalid_wait_ms_at_${i}` };
      }
    }
    return {
      ok: true,
      ops,
      expected_dom_hash: typeof packet?.expected_dom_hash === 'string' ? packet.expected_dom_hash : null,
      require_approval: packet?.require_approval !== false,
    };
  }

  const api = { fnv1aHex, isSensitiveField, sanitizeNodeMeta, computeDomHash, validatePacket };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SukDomCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
