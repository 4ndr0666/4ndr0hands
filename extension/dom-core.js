// extension/dom-core.js — Pure DOM dehydration, secret redaction, compact serialization, gate policy, and packet validation
// Loaded before content.js in Thorium; importable in background.js (ESM) and Node tests.
(function (root) {
  'use strict';

  const SENSITIVE_TYPE_RE = /^password$/i;
  const SENSITIVE_AC_RE = /cc-|credit|card|cvc|cvv|current-password|new-password|one-time-code|\bbday(?:-[a-z]+)?\b/i;
  const SENSITIVE_ATTR_RE = /passw|secret|token|api[_-]?key|cvv|cvc|ssn|social[\s_-]*security|(?:^|[^a-z])dob(?:$|[^a-z])|date[\s_-]*of[\s_-]*birth|birth[\s_-]*date|routing|account[\s_-]*number|(?:^|[^a-z])pin(?:$|[^a-z])/i;
  const MUTATING_CLICK_RE = /\b(save|submit|delete|remove|destroy|drop|publish|merge|send|pay|checkout|purchase|confirm|close|create|post|approve|grant|revoke|sign\s*out|log\s*out|disconnect)\b/i;
  const INPUT_TAGS = new Set(['input', 'textarea']);
  const NON_TEXT_INPUT_TYPES = new Set(['radio', 'checkbox', 'button', 'submit', 'reset', 'image']);
  const FORM_ROLES = new Set(['textbox', 'combobox', 'checkbox', 'radio', 'listbox', 'spinbutton', 'slider', 'switch']);
  const SKIP_LABEL_TAGS = new Set(['script', 'style', 'noscript', 'svg', 'template', 'select', 'datalist', 'option', 'textarea']);
  const STOP_ANCESTOR_TAGS = new Set(['form', 'main', 'body', 'html', 'table', 'tbody', 'thead']);
  const STOP_SIBLING_CLIMB_TAGS = new Set(['tr', 'fieldset']);
  const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'legend']);
  const DEFAULT_MAX_OPS = 100;
  const MAX_OPS_CEILING = 200;
  const MAX_SELECT_OPTIONS = 80;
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

  function resolveMaxOps(raw) {
    if (raw === undefined || raw === null || raw === '') return DEFAULT_MAX_OPS;
    const n = Math.trunc(Number(raw));
    if (!Number.isFinite(n)) return DEFAULT_MAX_OPS;
    const lo = n < 1 ? 1 : n;
    return lo > MAX_OPS_CEILING ? MAX_OPS_CEILING : lo;
  }

  function clampBound(raw, min, max, fallback) {
    if (raw === undefined || raw === null || raw === '') return fallback;
    const n = Math.trunc(Number(raw));
    if (!Number.isFinite(n)) return fallback;
    const lo = n < min ? min : n;
    return lo > max ? max : lo;
  }

  function fnv1aHex(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function isHudNode(node) {
    let cur = node;
    while (cur) {
      if (cur.dataset?.['4ndr0handsHud'] === '1') return true;
      if (typeof cur.getAttribute === 'function' && cur.getAttribute('data-4ndr0hands-hud') === '1') return true;
      if (typeof cur.closest === 'function' && cur.closest('[data-4ndr0hands-hud="1"]')) return true;
      cur = cur.parentNode || cur.parentElement || null;
    }
    return false;
  }

  function isNonHudMutation(rec) {
    if (!rec) return false;
    if (isHudNode(rec.target)) return false;
    const added = rec.addedNodes ? Array.from(rec.addedNodes) : [];
    const removed = rec.removedNodes ? Array.from(rec.removedNodes) : [];
    if (added.length > 0 || removed.length > 0) {
      return added.some((n) => !isHudNode(n)) || removed.some((n) => !isHudNode(n));
    }
    return true;
  }

  function collapseText(str) {
    return String(str || '').replace(/\s+/g, ' ').trim();
  }

  function getTagLower(el) {
    return String(el?.tagName || '').toLowerCase();
  }

  function getInputTypeLower(el) {
    return String(el?.getAttribute?.('type') ?? el?.type ?? '').toLowerCase();
  }

  function isFormControlNode(el) {
    if (!el || typeof el !== 'object') return false;
    const tag = getTagLower(el);
    if (tag === 'a' || tag === 'button') return false;
    if (tag === 'select' || tag === 'textarea') return true;
    if (tag === 'input') {
      const type = getInputTypeLower(el);
      if (type === 'hidden' || type === 'button' || type === 'submit' || type === 'reset' || type === 'image') {
        return false;
      }
      return true;
    }
    if (el.isContentEditable === true) return true;
    const role = String(el.getAttribute?.('role') ?? el.role ?? '').toLowerCase();
    return FORM_ROLES.has(role);
  }

  function isCheckablePeer(el) {
    if (!el) return false;
    const tag = getTagLower(el);
    if (tag === 'input') {
      const type = getInputTypeLower(el);
      return type === 'radio' || type === 'checkbox';
    }
    const role = String(el.getAttribute?.('role') ?? '').toLowerCase();
    return role === 'radio' || role === 'checkbox';
  }

  function containsOtherFormControl(node, excludeEl) {
    if (!node || node === excludeEl) return false;
    if (isFormControlNode(node)) return true;
    const kids = node.childNodes ? Array.from(node.childNodes) : [];
    for (const child of kids) {
      if (child === excludeEl) continue;
      if (containsOtherFormControl(child, excludeEl)) return true;
    }
    return false;
  }

  function extractLabelText(node, excludeEl) {
    if (!node || node === excludeEl) return '';
    const chunks = [];
    const walk = (cur) => {
      if (!cur || cur === excludeEl) return;
      if (cur.nodeType === 3) {
        if (cur.nodeValue) chunks.push(cur.nodeValue);
        return;
      }
      if (cur.nodeType !== undefined && cur.nodeType !== 1 && cur.nodeType !== 11) return;
      const tag = getTagLower(cur);
      if (SKIP_LABEL_TAGS.has(tag)) return;
      if (cur.isContentEditable === true) return;
      if (cur.dataset?.['4ndr0handsHud'] === '1') return;
      if (typeof cur.getAttribute === 'function' && cur.getAttribute('data-4ndr0hands-hud') === '1') return;
      const children = cur.childNodes ? Array.from(cur.childNodes) : [];
      if (children.length === 0 && typeof cur.textContent === 'string' && cur.nodeType === 1) {
        chunks.push(cur.textContent);
        return;
      }
      for (const child of children) walk(child);
    };
    walk(node);
    return collapseText(chunks.join(' '));
  }

  function resolveAriaText(el, doc) {
    const direct = collapseText(el?.getAttribute?.('aria-label'));
    if (direct) return direct;
    const labelledBy = collapseText(el?.getAttribute?.('aria-labelledby'));
    if (labelledBy && doc?.getElementById) {
      const parts = labelledBy
        .split(/\s+/)
        .map((id) => extractLabelText(doc.getElementById(id), el))
        .filter(Boolean);
      if (parts.length) return collapseText(parts.join(' '));
    }
    return '';
  }

  function joinContextAndChoice(ctx, choice, maxLen = 120) {
    const sep = ' \u2014 ';
    if (ctx.length + sep.length + choice.length <= maxLen) return `${ctx}${sep}${choice}`;
    const avail = maxLen - sep.length - choice.length - 1;
    if (avail <= 8) return `${ctx} ${choice}`.slice(0, maxLen);
    return `${ctx.slice(0, avail).trimEnd()}\u2026${sep}${choice}`;
  }

  function findExplicitOrWrappingLabel(el, doc) {
    const parts = [];
    if (el.labels && el.labels.length > 0) {
      for (const lbl of Array.from(el.labels)) {
        const t = extractLabelText(lbl, el);
        if (t && !parts.includes(t)) parts.push(t);
      }
    }
    if (parts.length === 0) {
      const id = el.id || el.getAttribute?.('id') || '';
      if (id && typeof doc?.querySelectorAll === 'function') {
        const labels = doc.querySelectorAll('label');
        for (const lbl of Array.from(labels)) {
          if (lbl?.getAttribute?.('for') === id) {
            const t = extractLabelText(lbl, el);
            if (t && !parts.includes(t)) parts.push(t);
          }
        }
      }
    }
    if (parts.length === 0 && typeof el.closest === 'function') {
      const wrap = el.closest('label');
      if (wrap) {
        const t = extractLabelText(wrap, el);
        if (t) parts.push(t);
      }
    }
    if (parts.length > 0) return collapseText(parts.join(' '));

    // Inline option text immediately following bare radio/checkbox without <label>
    if (isCheckablePeer(el)) {
      let sib = el.nextSibling || null;
      let steps = 0;
      while (sib && steps < 3) {
        steps++;
        if (sib.nodeType === 3) {
          const t = collapseText(sib.nodeValue);
          if (t) return t.length <= 60 ? t : '';
        } else if (sib.nodeType === 1) {
          if (isFormControlNode(sib) || containsOtherFormControl(sib, el)) break;
          const t = extractLabelText(sib, el);
          if (t) return t.length <= 60 ? t : '';
        }
        sib = sib.nextSibling || null;
      }
    }
    return '';
  }

  function findLegendOrGroupText(node, excludeEl) {
    if (!node) return '';
    const tag = getTagLower(node);
    if (tag === 'fieldset') {
      const kids = node.childNodes ? Array.from(node.childNodes) : [];
      for (const child of kids) {
        if (getTagLower(child) === 'legend') {
          const t = extractLabelText(child, excludeEl);
          if (t) return t;
        }
      }
      if (typeof node.querySelector === 'function') {
        const leg = node.querySelector('legend');
        if (leg) {
          const t = extractLabelText(leg, excludeEl);
          if (t) return t;
        }
      }
    }
    const role = String(node.getAttribute?.('role') ?? '').toLowerCase();
    if (role === 'radiogroup' || role === 'group') {
      return collapseText(node.getAttribute?.('aria-label')) || '';
    }
    return '';
  }

  function extractLeadingTextBeforeControl(container, stopNode, excludeEl) {
    const kids = container?.childNodes ? Array.from(container.childNodes) : [];
    const chunks = [];
    for (const child of kids) {
      if (child === stopNode || child === excludeEl) break;
      if (child.nodeType === 3) {
        const t = collapseText(child.nodeValue);
        if (t) chunks.push(t);
      } else if (child.nodeType === 1) {
        if (isFormControlNode(child) || containsOtherFormControl(child, excludeEl)) break;
        const t = extractLabelText(child, excludeEl);
        if (t) chunks.push(t);
      }
    }
    return collapseText(chunks.join(' '));
  }

  function findPrecedingContext(el, doc, isCheckable) {
    let cur = el;
    for (let depth = 0; depth < 5 && cur; depth++) {
      const tag = getTagLower(cur);
      if (STOP_ANCESTOR_TAGS.has(tag)) break;

      if (tag === 'fieldset') {
        const leg = findLegendOrGroupText(cur, el);
        if (leg) return leg;
        break;
      }

      const groupAria = (() => {
        const role = String(cur.getAttribute?.('role') ?? '').toLowerCase();
        if ((role === 'radiogroup' || role === 'group') && doc) {
          return resolveAriaText(cur, doc);
        }
        return '';
      })();
      if (groupAria) return groupAria;

      if (depth > 0) {
        const leading = extractLeadingTextBeforeControl(cur, cur === el ? el : null, el);
        if (leading && depth === 1 && !isCheckablePeer(el)) {
          // Direct text nodes before the first form control in the immediate parent
          const directBefore = (() => {
            const kids = cur.childNodes ? Array.from(cur.childNodes) : [];
            const buf = [];
            for (const c of kids) {
              if (c === el) break;
              if (c.nodeType === 3) {
                const t = collapseText(c.nodeValue);
                if (t) buf.push(t);
              } else if (c.nodeType === 1 && (isFormControlNode(c) || containsOtherFormControl(c, el))) {
                break;
              }
            }
            return collapseText(buf.join(' '));
          })();
          if (directBefore) return directBefore;
        }
      }

      if (!STOP_SIBLING_CLIMB_TAGS.has(tag)) {
        const collected = [];
        let sib = cur.previousSibling || null;
        while (sib && collected.length < 2) {
          if (sib.nodeType === 3) {
            const t = collapseText(sib.nodeValue);
            if (t) collected.unshift({ tag: '#text', text: t });
          } else if (sib.nodeType === 1) {
            const sibTag = getTagLower(sib);
            if (sibTag === 'script' || sibTag === 'style' || sibTag === 'noscript') {
              sib = sib.previousSibling || null;
              continue;
            }
            if (sib.dataset?.['4ndr0handsHud'] === '1' || sib.getAttribute?.('data-4ndr0hands-hud') === '1') {
              sib = sib.previousSibling || null;
              continue;
            }
            if (isCheckable && isCheckablePeer(sib)) {
              collected.length = 0;
              sib = sib.previousSibling || null;
              continue;
            }
            if (isCheckable && containsOtherFormControl(sib, el)) {
              const onlyPeers = (() => {
                const checkPeers = (n) => {
                  if (!n || n === el) return true;
                  if (n.nodeType !== 1) return true;
                  if (isFormControlNode(n)) return isCheckablePeer(n);
                  const ks = n.childNodes ? Array.from(n.childNodes) : [];
                  return ks.every(checkPeers);
                };
                return checkPeers(sib);
              })();
              if (onlyPeers) {
                collected.length = 0;
                sib = sib.previousSibling || null;
                continue;
              }
              break;
            }
            if (!isCheckable && (isFormControlNode(sib) || containsOtherFormControl(sib, el))) {
              break;
            }
            const t = extractLabelText(sib, el);
            if (t) {
              collected.unshift({ tag: sibTag, text: t });
              if (HEADING_TAGS.has(sibTag) && collected.length >= 2) break;
              if (t.length >= 20 && !HEADING_TAGS.has(sibTag)) break;
            }
          }
          sib = sib.previousSibling || null;
        }
        if (collected.length === 2) {
          const [s0, s1] = collected;
          if (HEADING_TAGS.has(s0.tag) || s1.text.length < 20) {
            return collapseText(`${s0.text}: ${s1.text}`);
          }
          return s1.text;
        }
        if (collected.length === 1) {
          return collected[0].text;
        }
      }

      if (STOP_SIBLING_CLIMB_TAGS.has(tag)) break;
      const parent = cur.parentNode || cur.parentElement || null;
      if (!parent) break;
      if (parent.nodeType === 1) {
        const parentTag = getTagLower(parent);
        if (parentTag === 'fieldset') {
          const leg = findLegendOrGroupText(parent, el);
          if (leg) return leg;
          break;
        }
        if (STOP_ANCESTOR_TAGS.has(parentTag)) break;
        const containerLeading = extractLeadingTextBeforeControl(parent, cur, el);
        if (containerLeading && depth === 0) {
          return containerLeading;
        }
      }
      cur = parent;
    }
    return '';
  }

  function findGroupContextForChoice(el, doc) {
    let cur = el?.parentNode || el?.parentElement || null;
    for (let depth = 0; depth < 5 && cur; depth++) {
      if (cur.nodeType === 1) {
        const tag = getTagLower(cur);
        if (tag === 'fieldset') {
          const leg = findLegendOrGroupText(cur, el);
          if (leg) return leg;
          break;
        }
        const role = String(cur.getAttribute?.('role') ?? '').toLowerCase();
        if (role === 'radiogroup' || role === 'group') {
          const ga = resolveAriaText(cur, doc);
          if (ga) return ga;
        }
        if (STOP_ANCESTOR_TAGS.has(tag)) break;
      }
      cur = cur.parentNode || cur.parentElement || null;
    }
    return findPrecedingContext(el, doc, true);
  }

  function isInsideGroupContainer(el) {
    let cur = el?.parentNode || el?.parentElement || null;
    for (let depth = 0; depth < 5 && cur; depth++) {
      if (cur.nodeType === 1) {
        const tag = getTagLower(cur);
        if (tag === 'fieldset') return true;
        const role = String(cur.getAttribute?.('role') ?? '').toLowerCase();
        if (role === 'radiogroup' || role === 'group') return true;
        if (STOP_ANCESTOR_TAGS.has(tag)) return false;
      }
      cur = cur.parentNode || cur.parentElement || null;
    }
    return false;
  }

  function resolveFormLabel(el, doc) {
    if (!isFormControlNode(el)) return '';
    const tag = getTagLower(el);
    const type = getInputTypeLower(el);
    const role = String(el.getAttribute?.('role') ?? '').toLowerCase();
    const isRadio = (tag === 'input' && type === 'radio') || role === 'radio';
    const isCheckbox = (tag === 'input' && type === 'checkbox') || role === 'checkbox';
    const isCheckable = isRadio || isCheckbox;

    const ariaText = resolveAriaText(el, doc);
    if (ariaText && !isCheckable) return ariaText.slice(0, 120);

    const directLabel = ariaText || findExplicitOrWrappingLabel(el, doc);
    if (directLabel) {
      if (isRadio || (isCheckbox && (directLabel.length <= 16 || isInsideGroupContainer(el)))) {
        const ctx = findGroupContextForChoice(el, doc);
        if (ctx && !directLabel.toLowerCase().includes(ctx.toLowerCase()) && !ctx.toLowerCase().includes(directLabel.toLowerCase())) {
          return joinContextAndChoice(ctx, directLabel, 120);
        }
      }
      return directLabel.slice(0, 120);
    }

    const fallbackCtx = findPrecedingContext(el, doc, isCheckable);
    return fallbackCtx ? fallbackCtx.slice(0, 120) : '';
  }

  function extractSelectOptions(el) {
    if (!el || getTagLower(el) !== 'select') return [];
    const rawOpts = el.options
      ? Array.from(el.options)
      : (typeof el.querySelectorAll === 'function' ? Array.from(el.querySelectorAll('option')) : []);
    return rawOpts.map((opt) => {
      const text = collapseText(opt?.text ?? opt?.textContent ?? '');
      const hasValAttr = opt?.value !== undefined && opt?.value !== null;
      const value = hasValAttr ? String(opt.value) : (opt?.getAttribute?.('value') ?? text);
      return { value: String(value), text };
    });
  }

  function isSensitiveField(meta) {
    const tag = String(meta.tag || '').toLowerCase();
    const type = String(meta.type || '').toLowerCase();
    if (SENSITIVE_TYPE_RE.test(type)) return true;
    const isNonTextInput = tag === 'input' && NON_TEXT_INPUT_TYPES.has(type);
    const editable = (!isNonTextInput && INPUT_TAGS.has(tag)) || meta.role === 'textbox' || meta.role === 'combobox' || meta.contentEditable === true;
    if (!editable) return false;
    const ac = String(meta.autocomplete || '');
    const rawIdent = `${meta.name || ''} ${meta.id || ''} ${meta.ariaLabel || ''} ${meta.label || ''}`;
    const ident = rawIdent.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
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
    if (raw.text) out.text = collapseText(raw.text).slice(0, 120);
    if (raw.ariaLabel) out.aria = String(raw.ariaLabel).trim().slice(0, 80);
    if (raw.label) out.label = collapseText(raw.label).slice(0, 120);
    if (raw.placeholder) out.placeholder = String(raw.placeholder).trim().slice(0, 80);
    if (raw.href) out.href = String(raw.href).slice(0, 160);
    if (raw.checked === true) out.checked = true;
    if (Array.isArray(raw.options)) {
      const norm = raw.options.map((opt) => {
        if (typeof opt === 'string') {
          const t = collapseText(opt).slice(0, 200);
          return { value: t, text: t };
        }
        const text = collapseText(opt?.text ?? opt?.label ?? '').slice(0, 200);
        const value = opt?.value !== undefined && opt?.value !== null
          ? String(opt.value).slice(0, 200)
          : text;
        return { value, text };
      });
      if (norm.length <= MAX_SELECT_OPTIONS) {
        out.options = norm;
      } else {
        const sliced = norm.slice(0, MAX_SELECT_OPTIONS);
        const selIdx = raw.options.findIndex((o, i) =>
          o?.selected === true || (raw.value !== undefined && raw.value !== '' && norm[i].value === String(raw.value))
        );
        if (selIdx >= MAX_SELECT_OPTIONS) {
          sliced[MAX_SELECT_OPTIONS - 1] = norm[selIdx];
        }
        out.options = sliced;
        out.options_total = norm.length;
      }
    }
    if (sensitive) {
      out.sensitive = true;
      out.value = '[REDACTED]';
    } else if (raw.value !== undefined && raw.value !== '') {
      out.value = String(raw.value).slice(0, 120);
    }
    return out;
  }

  function computeDomHash(url, elements) {
    const sig = `${url}|${elements.map((e) => {
      const base = e.text || e.aria || e.label || '';
      const optsSig = Array.isArray(e.options) && e.options.length > 0
        ? `#${e.options.length}:${e.options.map((o) => o.value).join(',')}`
        : '';
      return `${e.index}:${e.tag}:${base}${optsSig}`;
    }).join(';')}`;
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
      if (el.label) attrs.push(`label="${escapeAttr(el.label)}"`);
      if (el.aria && el.aria !== el.label) attrs.push(`aria="${escapeAttr(el.aria)}"`);
      if (el.placeholder) attrs.push(`placeholder="${escapeAttr(el.placeholder)}"`);
      if (el.value !== undefined) attrs.push(`value="${escapeAttr(el.value)}"`);
      if (el.checked) attrs.push('checked="true"');
      if (el.sensitive) attrs.push('sensitive="true"');
      const attrStr = attrs.length ? ` ${attrs.join(' ')}` : '';
      if (Array.isArray(el.options)) {
        const rendered = el.options.map((o) => (o.value === o.text ? o.text : `${o.value}=${o.text}`)).join(' | ');
        const suffix = el.options_total && el.options_total > el.options.length
          ? ` | ...(${el.options_total} total)`
          : '';
        lines.push(`[${el.index}]<${el.tag}${attrStr}>${rendered}${suffix}</${el.tag}>`);
      } else if (el.text) {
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
      const label = `${meta?.text || ''} ${meta?.aria || ''} ${meta?.label || ''}`;
      return MUTATING_CLICK_RE.test(label);
    }
    return true;
  }

  function validatePacket(packet, opts) {
    const ops = Array.isArray(packet) ? packet : packet?.ops;
    if (!Array.isArray(ops) || ops.length === 0) {
      return { ok: false, error: 'packet_missing_ops' };
    }
    const maxOps = resolveMaxOps(opts?.maxOps ?? packet?.max_ops);
    if (ops.length > maxOps) {
      return { ok: false, error: `packet_exceeds_max_ops_${maxOps}` };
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
      max_ops: maxOps,
    };
  }

  function chunkPacketOps(packet, maxOps) {
    const limit = resolveMaxOps(maxOps ?? packet?.max_ops);
    const rawOps = Array.isArray(packet) ? packet : packet?.ops;
    if (!Array.isArray(rawOps) || rawOps.length === 0) {
      return { ok: false, chunk_index: 0, error: 'packet_missing_ops' };
    }

    const validatedOps = [];
    let chunkIdx = 0;
    for (let offset = 0; offset < rawOps.length; offset += limit) {
      const slice = rawOps.slice(offset, offset + limit);
      const v = validatePacket({ ops: slice }, { maxOps: limit });
      if (!v.ok) {
        return { ok: false, chunk_index: chunkIdx, error: v.error };
      }
      for (const op of v.ops) validatedOps.push(op);
      chunkIdx++;
    }

    const actionOps = [];
    let doneOp = null;
    for (const op of validatedOps) {
      if (op.op === 'done') {
        doneOp = op;
        break;
      }
      actionOps.push(op);
    }

    const chunks = [];
    for (let offset = 0; offset < actionOps.length; offset += limit) {
      chunks.push(actionOps.slice(offset, offset + limit));
    }
    if (doneOp) {
      if (chunks.length === 0 || chunks[chunks.length - 1].length >= limit) {
        chunks.push([doneOp]);
      } else {
        chunks[chunks.length - 1].push(doneOp);
      }
    }

    return {
      ok: true,
      max_ops: limit,
      chunks,
      expected_dom_hash: typeof packet?.expected_dom_hash === 'string' ? packet.expected_dom_hash : null,
      require_approval: packet?.require_approval !== false,
      allow_task_option: packet?.allow_task_option === true,
      gate_policy: packet?.gate_policy === 'strict' ? 'strict' : 'tiered',
    };
  }

  function isRevealTriggerStep(step) {
    if (!step || typeof step !== 'object') return false;
    if (step.op === 'click' || step.op === 'select') return true;
    if (step.op === 'press_key') {
      const k = normalizeKey(step.key) || step.key;
      return k === 'Enter' || k === 'Space';
    }
    return false;
  }

  function createDomSettler(rootNode, opts = {}) {
    const quietMs = clampBound(opts.quietMs, 10, 2000, 200);
    const initialQuietMs = clampBound(opts.initialQuietMs, 10, 2000, 250);
    const timeoutMs = clampBound(opts.timeoutMs, 25, 5000, 1500);
    const shouldAbort = typeof opts.shouldAbort === 'function' ? opts.shouldAbort : () => false;
    const Observer = opts.Observer ?? globalThis.MutationObserver;

    let mutated = false;
    let pendingTrigger = false;
    let settled = false;
    let waiting = false;
    let quietTimer = null;
    let hardTimer = null;
    let resolveWait = null;
    let observer = null;

    const cleanup = () => {
      if (quietTimer) { clearTimeout(quietTimer); quietTimer = null; }
      if (hardTimer) { clearTimeout(hardTimer); hardTimer = null; }
      if (observer) {
        try { observer.disconnect(); } catch {}
        observer = null;
      }
    };

    const finish = (timedOut) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (resolveWait) {
        const cb = resolveWait;
        resolveWait = null;
        cb({ settled: true, mutated, timedOut });
      }
    };

    const scheduleQuiet = (ms) => {
      if (settled) return;
      if (quietTimer) clearTimeout(quietTimer);
      quietTimer = setTimeout(() => finish(false), ms);
    };

    if (rootNode && typeof Observer === 'function') {
      observer = new Observer((records) => {
        if (settled) return;
        if (shouldAbort()) { finish(false); return; }
        const list = Array.isArray(records) ? records : [];
        if (list.some(isNonHudMutation)) {
          mutated = true;
          pendingTrigger = false;
          if (waiting) scheduleQuiet(quietMs);
        }
      });
      observer.observe(rootNode, { childList: true, subtree: true, attributes: true, characterData: true });
    }

    return {
      markTrigger() {
        if (!settled) pendingTrigger = true;
      },
      wait() {
        if (settled) return Promise.resolve({ settled: true, mutated, timedOut: false });
        if (shouldAbort()) {
          finish(false);
          return Promise.resolve({ settled: true, mutated, timedOut: false });
        }
        waiting = true;
        return new Promise((resolve) => {
          resolveWait = resolve;
          if (!observer) {
            scheduleQuiet(initialQuietMs);
            return;
          }
          scheduleQuiet((mutated && !pendingTrigger) ? quietMs : initialQuietMs);
          hardTimer = setTimeout(() => finish(true), timeoutMs);
        });
      },
      cancel() {
        finish(false);
      },
    };
  }

  function waitForDomSettle(rootNode, opts) {
    return createDomSettler(rootNode, opts).wait();
  }

  const api = {
    DEFAULT_MAX_OPS,
    MAX_OPS_CEILING,
    MAX_SELECT_OPTIONS,
    resolveMaxOps,
    fnv1aHex,
    isHudNode,
    isNonHudMutation,
    isFormControlNode,
    extractLabelText,
    resolveFormLabel,
    extractSelectOptions,
    isSensitiveField,
    sanitizeNodeMeta,
    computeDomHash,
    serializeCompactDom,
    requiresApproval,
    validatePacket,
    chunkPacketOps,
    isRevealTriggerStep,
    createDomSettler,
    waitForDomSettle,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SukDomCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
