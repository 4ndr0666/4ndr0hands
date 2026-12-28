// test/controller.test.mjs — Unit tests for DOM redaction, compact serialization, gate policy, hashing, and packet validation
import assert from 'node:assert/strict';
await import('../extension/dom-core.js');

const Core = globalThis.SukDomCore;

// 1. Pre-dehydration secret redaction (input-scoped, no false positives on buttons)
const pw = Core.sanitizeNodeMeta({ index: 1, tag: 'INPUT', type: 'password', value: 'hunter2' });
assert.equal(pw.sensitive, true);
assert.equal(pw.value, '[REDACTED]');

const cc = Core.sanitizeNodeMeta({ index: 2, tag: 'INPUT', type: 'text', autocomplete: 'cc-number', value: '4111-1111' });
assert.equal(cc.sensitive, true);
assert.equal(cc.value, '[REDACTED]');

const apiKey = Core.sanitizeNodeMeta({ index: 3, tag: 'INPUT', type: 'text', name: 'openai_api_key', value: 'sk-live-secret' });
assert.equal(apiKey.sensitive, true);
assert.equal(apiKey.value, '[REDACTED]');

const pinInput = Core.sanitizeNodeMeta({ index: 4, tag: 'INPUT', type: 'text', name: 'pin', value: '1234' });
assert.equal(pinInput.sensitive, true);
assert.equal(pinInput.value, '[REDACTED]');

const pinButton = Core.sanitizeNodeMeta({ index: 5, tag: 'BUTTON', type: 'button', text: 'Pin', ariaLabel: 'Pin repo' });
assert.equal(pinButton.sensitive, undefined);

const normal = Core.sanitizeNodeMeta({ index: 6, tag: 'INPUT', type: 'search', name: 'q', value: 'hyprland' });
assert.equal(normal.sensitive, undefined);
assert.equal(normal.value, 'hyprland');

// 2. Deterministic dom_hash
const h1 = Core.computeDomHash('https://example.com', [normal]);
const h2 = Core.computeDomHash('https://example.com', [normal]);
const h3 = Core.computeDomHash('https://example.com/other', [normal]);
assert.equal(h1, h2);
assert.notEqual(h1, h3);

// 3. Compact pseudo-HTML serialization
const compact = Core.serializeCompactDom({
  url: 'https://github.com/4ndr0666/4ndr0hands',
  title: '4ndr0hands',
  scroll: { y: 0, maxY: 1000 },
  elements: [pinButton, normal],
});
assert.match(compact, /^URL: https:\/\/github\.com\/4ndr0666\/4ndr0hands/m);
assert.match(compact, /^SCROLL: y=0\/1000 \(0%\)/m);
assert.match(compact, /^\[5\]<button aria="Pin repo">Pin<\/button>$/m);
assert.match(compact, /^\[6\]<input type="search" value="hyprland" \/>$/m);

// 4. Tiered vs strict approval gate policy
assert.equal(Core.requiresApproval({ op: 'click', index: 1 }, { tag: 'a', text: 'Security and quality' }, 'tiered'), false);
assert.equal(Core.requiresApproval({ op: 'click', index: 1 }, { tag: 'button', text: 'Save changes' }, 'tiered'), true);
assert.equal(Core.requiresApproval({ op: 'click', index: 1 }, { tag: 'button', type: 'submit', text: 'Go' }, 'tiered'), true);
assert.equal(Core.requiresApproval({ op: 'click', index: 1 }, { tag: 'button', text: 'Delete repo' }, 'tiered'), true);
assert.equal(Core.requiresApproval({ op: 'input', index: 6, value: 'hi' }, normal, 'tiered'), true);
assert.equal(Core.requiresApproval({ op: 'click', index: 1 }, { tag: 'a', text: 'Security and quality' }, 'strict'), true);
assert.equal(Core.requiresApproval({ op: 'click', index: 1 }, { tag: 'input', sensitive: true }, 'tiered'), true);
assert.equal(Core.requiresApproval({ op: 'scroll', dy: 400 }, null, 'strict'), false);

// 5. Packet validation (fail-closed, including press_key, open_tab, switch_tab, and done)
assert.equal(Core.validatePacket({}).ok, false);
assert.equal(Core.validatePacket([{ op: 'eval', code: 'alert(1)' }]).ok, false);
assert.equal(Core.validatePacket([{ op: 'click' }]).ok, false);
assert.equal(Core.validatePacket([{ op: 'wait', ms: 99999 }]).ok, false);
const badKeyRes = Core.validatePacket([{ op: 'press_key', key: 'F12' }]);
assert.equal(badKeyRes.ok, false);
assert.match(badKeyRes.error, /invalid_key_at_0.*F12/);
const comboKeyRes = Core.validatePacket([
  { op: 'press_key', index: 1, key: 'Ctrl+A' },
  { op: 'press_key', index: 1, key: 'Delete' },
]);
assert.equal(comboKeyRes.ok, true);
assert.equal(comboKeyRes.ops[0].key, 'Control+a');
assert.equal(comboKeyRes.ops[1].key, 'Delete');
const frozenStep = Object.freeze({ op: 'press_key', index: 1, key: 'Cmd+A' });
const frozenRes = Core.validatePacket(Object.freeze([
  frozenStep,
  Object.freeze({ op: 'press_key', index: 1, key: 'Del' }),
  Object.freeze({ op: 'press_key', index: 1, key: 'Esc' }),
  Object.freeze({ op: 'press_key', index: 1, key: 'Home' }),
  Object.freeze({ op: 'press_key', index: 1, key: 'End' }),
]));
assert.equal(frozenRes.ok, true);
assert.equal(frozenStep.key, 'Cmd+A');
assert.deepEqual(frozenRes.ops.map((o) => o.key), ['Meta+a', 'Delete', 'Escape', 'Home', 'End']);
assert.equal(Core.validatePacket([{ op: 'press_key', key: 'F1' }]).ok, false);
assert.equal(Core.validatePacket([{ op: 'open_tab', url: 'javascript:alert(1)' }]).ok, false);
assert.equal(Core.validatePacket([{ op: 'open_tab', url: 'chrome://settings' }]).ok, false);
assert.equal(Core.validatePacket([{ op: 'switch_tab', tabId: -1 }]).ok, false);
assert.equal(Core.validatePacket([{ op: 'done', summary: 42 }]).ok, false);

const validTab = Core.validatePacket([{ op: 'open_tab', url: 'https://zenodo.org/uploads/new' }]);
assert.equal(validTab.ok, true);
assert.equal(Core.validatePacket([{ op: 'switch_tab', tabId: 42 }]).ok, true);

const valid = Core.validatePacket({
  expected_dom_hash: h1,
  allow_task_option: true,
  gate_policy: 'strict',
  ops: [
    { op: 'click', index: 6 },
    { op: 'press_key', index: 6, key: 'Enter' },
    { op: 'wait', ms: 200 },
    { op: 'done', summary: 'Submitted search' },
  ],
});
assert.equal(valid.ok, true);
assert.equal(valid.require_approval, true);
assert.equal(valid.allow_task_option, true);
assert.equal(valid.gate_policy, 'strict');
assert.equal(valid.expected_dom_hash, h1);

// 6. Configurable maxOps ceiling, 60-op validatePacket purity, and chunkPacketOps
const makeOps = (n, withDone = false) => {
  const arr = [];
  for (let i = 0; i < n; i++) {
    arr.push(Object.freeze({ op: 'input', index: i + 1, value: `v${i + 1}` }));
  }
  if (withDone) arr.push(Object.freeze({ op: 'done', summary: 'All done' }));
  return Object.freeze(arr);
};

const frozenKeyAlias = Object.freeze({ op: 'press_key', index: 1, key: 'Ctrl+A' });
const ops60 = Object.freeze([frozenKeyAlias, ...makeOps(58), Object.freeze({ op: 'done', summary: 'Form filled' })]);
assert.equal(ops60.length, 60);
const v60 = Core.validatePacket(Object.freeze({ ops: ops60 }));
assert.equal(v60.ok, true);
assert.equal(v60.max_ops, 100);
assert.equal(v60.ops.length, 60);
assert.equal(v60.ops[0].key, 'Control+a');
assert.equal(frozenKeyAlias.key, 'Ctrl+A');

const v60Cap25 = Core.validatePacket({ ops: ops60 }, { maxOps: 25 });
assert.equal(v60Cap25.ok, false);
assert.equal(v60Cap25.error, 'packet_exceeds_max_ops_25');

const vOverCeiling = Core.validatePacket({ ops: makeOps(201), max_ops: 500 });
assert.equal(vOverCeiling.ok, false);
assert.equal(vOverCeiling.error, 'packet_exceeds_max_ops_200');

const chunkPlan = Core.chunkPacketOps({ ops: ops60, expected_dom_hash: h1 }, 25);
assert.equal(chunkPlan.ok, true);
assert.equal(chunkPlan.max_ops, 25);
assert.deepEqual(chunkPlan.chunks.map((c) => c.length), [25, 25, 10]);
assert.equal(chunkPlan.chunks[0].some((o) => o.op === 'done'), false);
assert.equal(chunkPlan.chunks[1].some((o) => o.op === 'done'), false);
assert.equal(chunkPlan.chunks[2][9].op, 'done');
assert.equal(chunkPlan.chunks[0][0].key, 'Control+a');
assert.equal(frozenKeyAlias.key, 'Ctrl+A');

const exactBoundary = Core.chunkPacketOps({ ops: makeOps(50, true) }, 25);
assert.equal(exactBoundary.ok, true);
assert.deepEqual(exactBoundary.chunks.map((c) => c.length), [25, 25, 1]);
assert.equal(exactBoundary.chunks[2][0].op, 'done');

const badAt58 = [...makeOps(58), { op: 'eval', code: 'x' }, { op: 'done' }];
const badPlan = Core.chunkPacketOps({ ops: badAt58 }, 25);
assert.equal(badPlan.ok, false);
assert.equal(badPlan.chunk_index, 2);
assert.match(badPlan.error, /invalid_op_at_8/);

// 7. End-to-end content.js harness (MiniDom + FakeMutationObserver + vm)
import fs from 'node:fs';
import vm from 'node:vm';

const domCoreSrc = fs.readFileSync(new URL('../extension/dom-core.js', import.meta.url), 'utf8');
const contentSrc = fs.readFileSync(new URL('../extension/content.js', import.meta.url), 'utf8');

function createMiniEnv(url = 'https://portal.example/intake/step-10') {
  const observers = new Set();

  function isContainedIn(root, node) {
    let cur = node;
    while (cur) {
      if (cur === root) return true;
      cur = cur.parentNode || null;
    }
    return false;
  }

  function notifyObservers(record) {
    for (const obs of Array.from(observers)) {
      if (obs.root && isContainedIn(obs.root, record.target)) {
        obs.callback([record]);
      }
    }
  }

  class FakeMutationObserver {
    constructor(cb) {
      this.callback = cb;
      this.root = null;
    }
    observe(root) {
      this.root = root;
      observers.add(this);
    }
    disconnect() {
      this.root = null;
      observers.delete(this);
    }
  }

  class MiniEvent {
    constructor(type, opts = {}) {
      this.type = type;
      this.key = opts.key;
      this.code = opts.code;
      this.bubbles = Boolean(opts.bubbles);
      this.cancelable = Boolean(opts.cancelable);
      this.defaultPrevented = false;
    }
    preventDefault() {
      if (this.cancelable) this.defaultPrevented = true;
    }
  }

  class MiniNode {
    constructor(nodeType, nodeValue = '') {
      this.nodeType = nodeType;
      this.nodeValue = nodeValue;
      this.childNodes = [];
      this.parentNode = null;
    }
    get parentElement() {
      return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
    }
    get previousSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
    }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 && idx < this.parentNode.childNodes.length - 1 ? this.parentNode.childNodes[idx + 1] : null;
    }
    appendChild(child) {
      if (child.parentNode) {
        const oldIdx = child.parentNode.childNodes.indexOf(child);
        if (oldIdx !== -1) child.parentNode.childNodes.splice(oldIdx, 1);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      notifyObservers({ type: 'childList', target: this, addedNodes: [child], removedNodes: [] });
      return child;
    }
    append(...nodes) {
      for (const n of nodes) {
        this.appendChild(typeof n === 'string' ? new MiniNode(3, n) : n);
      }
    }
    remove() {
      if (!this.parentNode) return;
      const p = this.parentNode;
      const idx = p.childNodes.indexOf(this);
      if (idx !== -1) p.childNodes.splice(idx, 1);
      this.parentNode = null;
      notifyObservers({ type: 'childList', target: p, addedNodes: [], removedNodes: [this] });
    }
  }

  function matchesSimple(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    const s = sel.trim();
    const tag = el.tagName.toLowerCase();
    if (s === 'a[href]') return tag === 'a' && el.hasAttribute('href');
    if (s === '[type="submit"]') return (el.getAttribute('type') || '').toLowerCase() === 'submit';
    if (s === '[contenteditable="true"]') return el.isContentEditable === true;
    if (s === '[data-4ndr0hands-hud="1"]') return el.getAttribute('data-4ndr0hands-hud') === '1';
    if (s === 'svg title') return tag === 'title' && el.parentElement?.tagName.toLowerCase() === 'svg';
    const roleM = /^\[role="([^"]+)"\]$/.exec(s);
    if (roleM) return el.getAttribute('role') === roleM[1];
    const testIdM = /^\[data-testid\*="([^"]+)" i\]$/.exec(s);
    if (testIdM) return (el.getAttribute('data-testid') || '').toLowerCase().includes(testIdM[1].toLowerCase());
    if (/^[a-z0-9]+$/i.test(s)) return tag === s.toLowerCase();
    if (s.startsWith('#')) return el.id === s.slice(1);
    return false;
  }

  class MiniElement extends MiniNode {
    constructor(tagName, attrs = {}) {
      super(1, '');
      this.tagName = String(tagName).toUpperCase();
      this.attrs = new Map();
      this.dataset = {};
      this.listeners = new Map();
      this.style = {};
      this.isContentEditable = false;
      this.checked = false;
      this.selected = false;
      this.hidden = false;
      this._value = '';
      for (const [k, v] of Object.entries(attrs)) {
        if (k === 'value') this._value = String(v);
        else if (k === 'checked') this.checked = Boolean(v);
        else if (k === 'selected') this.selected = Boolean(v);
        else if (k === 'contenteditable' && (v === true || v === 'true')) {
          this.isContentEditable = true;
          this.attrs.set('contenteditable', 'true');
        } else {
          this.setAttribute(k, v);
        }
      }
    }
    get id() { return this.attrs.get('id') || ''; }
    set id(v) { this.setAttribute('id', v); }
    get value() {
      if (this.tagName === 'SELECT') {
        if (this._value !== '') return this._value;
        const opts = this.options;
        const sel = opts.find((o) => o.selected) || opts[0];
        return sel ? sel.value : '';
      }
      return this._value;
    }
    set value(v) {
      const s = String(v ?? '');
      this._value = s;
      if (this.tagName === 'SELECT') {
        for (const o of this.options) o.selected = (o.value === s);
      }
    }
    get options() {
      if (this.tagName !== 'SELECT') return undefined;
      return this.querySelectorAll('option');
    }
    get text() {
      return this.textContent;
    }
    get textContent() {
      return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
    }
    set textContent(v) {
      this.childNodes = [];
      if (v !== '' && v !== null && v !== undefined) {
        this.appendChild(new MiniNode(3, String(v)));
      } else {
        notifyObservers({ type: 'childList', target: this, addedNodes: [], removedNodes: [] });
      }
    }
    get innerText() {
      return this.textContent;
    }
    set innerText(v) {
      this.textContent = v;
    }
    getAttribute(name) {
      const k = String(name).toLowerCase();
      if (k === 'value') return this.attrs.has(k) ? this.attrs.get(k) : (this._value !== '' ? this._value : null);
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(name) {
      return this.attrs.has(String(name).toLowerCase());
    }
    setAttribute(name, val) {
      const k = String(name).toLowerCase();
      const s = String(val);
      this.attrs.set(k, s);
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_m, ch) => ch.toUpperCase());
        this.dataset[camel] = s;
      }
      if (k === 'contenteditable' && s === 'true') this.isContentEditable = true;
      notifyObservers({ type: 'attributes', target: this, addedNodes: [], removedNodes: [] });
    }
    closest(selector) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSimple(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
      const out = [];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            if (parts.some((p) => matchesSimple(child, p))) out.push(child);
            walk(child);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    getBoundingClientRect() {
      if (this.hidden) return { left: 0, top: 0, width: 0, height: 0 };
      return { left: 10, top: 10, width: 100, height: 24 };
    }
    scrollIntoView() {}
    focus() { document.activeElement = this; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(ev) {
      const list = this.listeners.get(ev.type) || [];
      for (const fn of list) fn.call(this, ev);
      return !ev.defaultPrevented;
    }
    click() {
      this.dispatchEvent(new MiniEvent('click', { bubbles: true, cancelable: true }));
    }
  }

  const documentElement = new MiniElement('html');
  const body = new MiniElement('body');
  documentElement.appendChild(body);

  const document = {
    title: 'Intake Step 10',
    documentElement,
    body,
    activeElement: body,
    createElement: (tag) => new MiniElement(tag),
    createTextNode: (t) => new MiniNode(3, t),
    getElementById(id) {
      let found = null;
      const walk = (node) => {
        if (found) return;
        for (const child of node.childNodes) {
          if (child.nodeType === 1) {
            if (child.id === id) { found = child; return; }
            walk(child);
          }
        }
      };
      walk(documentElement);
      return found;
    },
    querySelectorAll: (sel) => documentElement.querySelectorAll(sel),
    querySelector: (sel) => documentElement.querySelector(sel),
  };

  let msgListener = null;
  const chrome = {
    runtime: {
      onMessage: {
        addListener: (fn) => { msgListener = fn; },
      },
      sendMessage: () => Promise.resolve(),
    },
  };

  const sandbox = {
    document,
    window: null,
    location: { href: url },
    chrome,
    MutationObserver: FakeMutationObserver,
    Event: MiniEvent,
    InputEvent: MiniEvent,
    MouseEvent: MiniEvent,
    PointerEvent: MiniEvent,
    KeyboardEvent: MiniEvent,
    HTMLInputElement: class HTMLInputElement {},
    HTMLTextAreaElement: class HTMLTextAreaElement {},
    HTMLSelectElement: class HTMLSelectElement {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
  };
  sandbox.window = {
    getComputedStyle: (el) => ({ display: el.style.display || 'block', visibility: el.style.visibility || 'visible', opacity: el.style.opacity ?? '1' }),
    innerHeight: 900,
    scrollY: 0,
    scrollBy: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(domCoreSrc, sandbox);
  vm.runInContext(contentSrc, sandbox);

  const send = (cmd, payload) => new Promise((resolve) => {
    const isAsync = msgListener({ source: '4ndr0hands', cmd, payload }, {}, resolve);
    if (!isAsync) return;
  });

  return {
    document,
    body,
    el: (tag, attrs, ...children) => {
      const node = new MiniElement(tag, attrs);
      node.append(...children);
      return node;
    },
    send,
    FakeMutationObserver,
    observers,
  };
}

// 7a. Unlabeled form controls across all 3 fallback tiers + redaction rules
const env = createMiniEnv();
const { body, el } = env;

// Tier 1: aria-label & aria-labelledby
const ariaInput = el('input', { type: 'text', 'aria-label': 'Applicant First Name' });
const lb1 = el('span', { id: 'lbl-a' }, 'Middle');
const lb2 = el('span', { id: 'lbl-b' }, 'Initial');
const ariaByInput = el('input', { type: 'text', 'aria-labelledby': 'lbl-a lbl-b' });

// Tier 2: explicit <label for="..."> with colons/dots + wrapping <label> around <select>
const colonLabel = el('label', { for: 'portal:step6.employer:0' }, 'Employer Legal Name');
const colonInput = el('input', { type: 'text', id: 'portal:step6.employer:0' });
const gradeOpts = [];
for (let g = 1; g <= 20; g++) {
  gradeOpts.push(el('option', { value: `g${g}` }, `Grade Level ${g} Completed Diploma Track`));
}
const gradeSelect = el('select', { id: 'grade-sel' }, ...gradeOpts);
const gradeWrapLabel = el('label', {}, 'Highest Grade Completed ', gradeSelect);

// Tier 3: fieldset/legend + short Yes/No radios (including long question truncation check)
const empFieldset = el('fieldset', {},
  el('legend', {}, 'Are you currently employed full-time or part-time at any facility?'),
  el('label', {}, el('input', { type: 'radio', name: 'emp', value: 'yes' }), 'Yes'),
  el('label', {}, el('input', { type: 'radio', name: 'emp', value: 'no' }), 'No')
);
const longQ = 'During the past twenty-four months have you been employed by any governmental agency, contractor, subsidiary, or affiliated organization';
const longFieldset = el('fieldset', {},
  el('legend', {}, longQ),
  el('label', {}, el('input', { type: 'radio', name: 'longq', value: 'yes' }), 'Yes'),
  el('label', {}, el('input', { type: 'radio', name: 'longq', value: 'no' }), 'No')
);

// Tier 3: bare radio pair after <p> without <label>
const bareDiv = el('div', {},
  el('p', {}, 'Do you have a car?'),
  el('input', { type: 'radio', name: 'car', value: 'y' }), 'Yes',
  el('input', { type: 'radio', name: 'car', value: 'n' }), 'No'
);

// Tier 3: child-only heading + prompt
const childDiv = el('div', {},
  el('h3', {}, 'Minor Child Only'),
  el('p', {}, 'Child Name'),
  el('input', { type: 'text', id: 'child-name' })
);

// Tier 3: table row sibling cell
const table = el('table', {},
  el('tbody', {},
    el('tr', {},
      el('td', {}, 'Clinic Phone'),
      el('td', {}, el('input', { type: 'text', id: 'clinic-phone' }))
    )
  )
);

// Sensitive unlabeled SSN text input vs SSN-question radio pair
const ssnBlock = el('div', {},
  el('label', { for: 'u-field-9' }, 'Social Security Number (SSN)'),
  el('input', { type: 'text', id: 'u-field-9', value: '123-45-6789' })
);
const ssnRadioFs = el('fieldset', {},
  el('legend', {}, 'Do you have a Social Security Number?'),
  el('label', {}, el('input', { type: 'radio', name: 'has_ssn', value: 'yes' }), 'Yes'),
  el('label', {}, el('input', { type: 'radio', name: 'has_ssn', value: 'no' }), 'No')
);

// 60-option standard dropdown and 120-option extreme dropdown with index 115 selected
const opts60 = Array.from({ length: 60 }, (_v, i) => el('option', { value: `st-${i}` }, `State Option ${i + 1}`));
const select60 = el('select', { id: 'sel-60', 'aria-label': 'State List' }, ...opts60);

const opts120 = Array.from({ length: 120 }, (_v, i) => el('option', { value: `c-${i}`, selected: i === 115 }, `Country ${i + 1}`));
const select120 = el('select', { id: 'sel-120', 'aria-label': 'Country List' }, ...opts120);

// Checkbox inside group
const cbGroup = el('fieldset', {},
  el('legend', {}, 'Benefits Received'),
  el('label', {}, el('input', { type: 'checkbox', name: 'ben', value: 'med' }), 'Medicaid')
);

// Dynamic-append "Add a Clinic" button
const clinicList = el('div', { id: 'clinics' });
const addClinicBtn = el('button', { type: 'button', id: 'add-clinic' }, 'Add a Clinic');
addClinicBtn.addEventListener('click', () => {
  setTimeout(() => {
    for (let i = 0; i < 8; i++) clinicList.appendChild(el('input', { type: 'text', 'aria-label': `Clinic A${i}` }));
  }, 60);
  setTimeout(() => {
    for (let i = 0; i < 9; i++) clinicList.appendChild(el('input', { type: 'text', 'aria-label': `Clinic B${i}` }));
  }, 130);
});

body.append(
  ariaInput, lb1, lb2, ariaByInput,
  colonLabel, colonInput, gradeWrapLabel,
  empFieldset, longFieldset, bareDiv,
  childDiv, table, ssnBlock, ssnRadioFs,
  select60, select120, cbGroup, clinicList, addClinicBtn
);

const dump1 = await env.send('dump');
assert.equal(dump1.ok, true);
const byLabel = (sub) => dump1.elements.find((e) => (e.label || '').includes(sub));

assert.equal(byLabel('Applicant First Name')?.tag, 'input');
assert.equal(byLabel('Middle Initial')?.tag, 'input');
assert.equal(byLabel('Employer Legal Name')?.tag, 'input');

const dumpedGrade = dump1.elements.find((e) => e.tag === 'select' && e.label === 'Highest Grade Completed');
assert.ok(dumpedGrade, 'wrapping label on <select> must resolve without option text leakage');
assert.equal(dumpedGrade.options.length, 20);
assert.equal(dumpedGrade.options[19].value, 'g20');
assert.equal(dumpedGrade.options[19].text, 'Grade Level 20 Completed Diploma Track');
const gradeCompact = Core.serializeCompactDom({ url: dump1.url, title: dump1.title, elements: [dumpedGrade] });
assert.match(gradeCompact, /g20=Grade Level 20 Completed Diploma Track/);

assert.ok(byLabel('Are you currently employed full-time or part-time at any facility? — Yes'));
assert.ok(byLabel('Are you currently employed full-time or part-time at any facility? — No'));

const longYes = dump1.elements.find((e) => e.type === 'radio' && e.value === 'yes' && (e.label || '').startsWith('During the past twenty-four'));
const longNo = dump1.elements.find((e) => e.type === 'radio' && e.value === 'no' && (e.label || '').startsWith('During the past twenty-four'));
assert.ok(longYes && longYes.label.endsWith(' — Yes') && longYes.label.length <= 120);
assert.ok(longNo && longNo.label.endsWith(' — No') && longNo.label.length <= 120);

const bareYes = dump1.elements.find((e) => e.type === 'radio' && e.value === 'y');
const bareNo = dump1.elements.find((e) => e.type === 'radio' && e.value === 'n');
assert.equal(bareYes.label, 'Do you have a car? — Yes');
assert.equal(bareNo.label, 'Do you have a car? — No');

assert.equal(byLabel('Minor Child Only: Child Name')?.tag, 'input');
assert.equal(byLabel('Clinic Phone')?.tag, 'input');
assert.equal(byLabel('Benefits Received — Medicaid')?.type, 'checkbox');

const dumpedSsn = dump1.elements.find((e) => e.label === 'Social Security Number (SSN)');
assert.equal(dumpedSsn?.sensitive, true);
assert.equal(dumpedSsn?.value, '[REDACTED]');

const ssnRadioYes = dump1.elements.find((e) => e.type === 'radio' && (e.label || '').includes('Do you have a Social Security Number?') && e.label.endsWith('Yes'));
const ssnRadioNo = dump1.elements.find((e) => e.type === 'radio' && (e.label || '').includes('Do you have a Social Security Number?') && e.label.endsWith('No'));
assert.equal(ssnRadioYes?.sensitive, undefined);
assert.equal(ssnRadioYes?.value, 'yes');
assert.equal(ssnRadioNo?.sensitive, undefined);
assert.equal(ssnRadioNo?.value, 'no');

// 7b. Untruncated 60-option select + capped 120-option select retaining selected index 115
const dumped60 = dump1.elements.find((e) => e.label === 'State List');
assert.equal(dumped60.options.length, 60);
assert.equal(dumped60.options_total, undefined);
assert.equal(dumped60.options[59].value, 'st-59');

const dumped120 = dump1.elements.find((e) => e.label === 'Country List');
assert.equal(dumped120.options.length, 80);
assert.equal(dumped120.options_total, 120);
assert.ok(dumped120.options.some((o) => o.value === 'c-115' && o.text === 'Country 116'));

// 7c. select op matches exact value and exact text fallback
const selValEvents = [];
gradeSelect.addEventListener('input', () => selValEvents.push('input'));
gradeSelect.addEventListener('change', () => selValEvents.push('change'));
const selRun1 = await env.send('run', {
  require_approval: false,
  expected_dom_hash: dump1.dom_hash,
  ops: [{ op: 'select', index: dumpedGrade.index, value: 'g19' }],
});
assert.equal(selRun1.ok, true);
assert.equal(gradeSelect.value, 'g19');
assert.deepEqual(selValEvents, ['input', 'change']);

const selRun2 = await env.send('run', {
  require_approval: false,
  ops: [{ op: 'select', index: dumpedGrade.index, value: 'Grade Level 20 Completed Diploma Track' }],
});
assert.equal(selRun2.ok, true);
assert.equal(gradeSelect.value, 'g20');

// 7d. Tail-click mutation settlement waits across multi-wave async append (17 new elements)
const addBtnMeta = selRun2.after_dom.elements.find((e) => e.tag === 'button' && e.text === 'Add a Clinic');
const initialCount = selRun2.after_dom.count;
const runAddRes = await env.send('run', {
  require_approval: false,
  expected_dom_hash: selRun2.dom_hash,
  ops: [
    { op: 'input', index: ariaInput.index || 1, value: 'Jane' },
    { op: 'click', index: addBtnMeta.index },
  ],
});
assert.equal(runAddRes.ok, true);
assert.equal(runAddRes.after_dom.count, initialCount + 17, 'tail click must settle both async waves before after_dom dump');
const verifyDump = await env.send('dump');
assert.equal(runAddRes.dom_hash, verifyDump.dom_hash);

// 7e. DOM settler ignores HUD mutations and caps continuously mutating ticker at timeoutMs
const hudNode = el('div', { 'data-4ndr0hands-hud': '1' });
body.appendChild(hudNode);
const hudSettlePromise = Core.waitForDomSettle(env.document.documentElement, {
  Observer: env.FakeMutationObserver,
  initialQuietMs: 60,
  quietMs: 60,
  timeoutMs: 300,
});
setTimeout(() => hudNode.appendChild(el('span', {}, 'HUD tick')), 15);
const hudRes = await hudSettlePromise;
assert.equal(hudRes.settled, true);
assert.equal(hudRes.mutated, false, 'HUD mutations must be ignored');
assert.equal(hudRes.timedOut, false);

const ticker = setInterval(() => body.appendChild(el('span', {}, 'tick')), 25);
try {
  const capRes = await Core.waitForDomSettle(env.document.documentElement, {
    Observer: env.FakeMutationObserver,
    initialQuietMs: 60,
    quietMs: 60,
    timeoutMs: 140,
  });
  assert.equal(capRes.settled, true);
  assert.equal(capRes.mutated, true);
  assert.equal(capRes.timedOut, true);
} finally {
  clearInterval(ticker);
}
assert.equal(env.observers.size, 0, 'MutationObserver must disconnect after settle');

// 8. Expanded sensitive-field coverage (dob, date_of_birth, birth_date, routing, account_number)
const sensitiveCases = [
  { tag: 'INPUT', type: 'text', name: 'dob', value: '1990-01-01', label: 'Applicant DOB' },
  { tag: 'INPUT', type: 'text', name: 'applicant_dob', value: '1990-01-02' },
  { tag: 'INPUT', type: 'text', id: 'clientDob', value: '1990-01-03' },
  { tag: 'INPUT', type: 'date', label: 'Date of Birth', value: '1990-01-04' },
  { tag: 'INPUT', type: 'text', id: 'birthDate', value: '1990-01-05' },
  { tag: 'INPUT', type: 'text', name: 'birth-date', value: '1990-01-06' },
  { tag: 'INPUT', type: 'text', autocomplete: 'bday', value: '1990-01-07' },
  { tag: 'INPUT', type: 'text', label: 'ABA Routing Number', value: '021000021' },
  { tag: 'INPUT', type: 'text', name: 'account_number', value: '9988776655' },
  { tag: 'INPUT', type: 'text', id: 'accountNumber', value: '1122334455' },
];
for (let i = 0; i < sensitiveCases.length; i++) {
  const s = Core.sanitizeNodeMeta({ index: 200 + i, ...sensitiveCases[i] });
  assert.equal(s.sensitive, true, `expected sensitive=true for ${JSON.stringify(sensitiveCases[i])}`);
  assert.equal(s.value, '[REDACTED]', `expected [REDACTED] for ${JSON.stringify(sensitiveCases[i])}`);
  if (sensitiveCases[i].label) assert.equal(s.label, sensitiveCases[i].label);
}
const adobeField = Core.sanitizeNodeMeta({ index: 220, tag: 'INPUT', type: 'text', name: 'adobe_field', value: 'Creative' });
assert.equal(adobeField.sensitive, undefined, 'adobe_field must not trigger dob redaction');
assert.equal(adobeField.value, 'Creative');

for (const checkType of ['radio', 'checkbox']) {
  for (const attrs of [
    { name: 'dob', label: 'DOB Confirmed', value: 'yes' },
    { label: 'Date of Birth — Unknown', value: 'unknown' },
    { name: 'birth-date', value: 'on' },
    { label: 'Routing Type — Checking', value: 'checking' },
    { name: 'account_number', label: 'Account Number Verified', value: 'yes' },
  ]) {
    const c = Core.sanitizeNodeMeta({ index: 230, tag: 'INPUT', type: checkType, ...attrs });
    assert.equal(c.sensitive, undefined, `${checkType} must stay unredacted: ${JSON.stringify(attrs)}`);
    assert.equal(c.value, attrs.value);
  }
}

assert.equal(Core.isRevealTriggerStep({ op: 'click', index: 1 }), true);
assert.equal(Core.isRevealTriggerStep({ op: 'select', index: 1, value: 'a' }), true);
assert.equal(Core.isRevealTriggerStep({ op: 'press_key', index: 1, key: 'Enter' }), true);
assert.equal(Core.isRevealTriggerStep({ op: 'press_key', index: 1, key: 'Space' }), true);
assert.equal(Core.isRevealTriggerStep({ op: 'press_key', index: 1, key: 'Tab' }), false);
assert.equal(Core.isRevealTriggerStep({ op: 'input', index: 1, value: 'x' }), false);

// 9. Mid-chunk slow async reveal settlement for click, select, and Enter/Space press_key
for (const scenario of ['click', 'select', 'Enter', 'Space']) {
  const mEnv = createMiniEnv(`https://portal.example/chunk/${scenario}`);
  const revealZone = mEnv.el('div', { id: 'reveal' });
  const tailInput = mEnv.el('input', { type: 'text', 'aria-label': 'Tail Input' });
  let triggerEl;
  const scheduleReveal = () => {
    setTimeout(() => revealZone.appendChild(mEnv.el('input', { type: 'text', 'aria-label': 'Delayed A' })), 130);
    setTimeout(() => revealZone.appendChild(mEnv.el('input', { type: 'text', 'aria-label': 'Delayed B' })), 190);
  };
  if (scenario === 'click') {
    triggerEl = mEnv.el('button', { type: 'button' }, 'Expand Section');
    triggerEl.addEventListener('click', scheduleReveal);
  } else if (scenario === 'select') {
    triggerEl = mEnv.el('select', { 'aria-label': 'Trigger Select' },
      mEnv.el('option', { value: 'none' }, 'None'),
      mEnv.el('option', { value: 'show' }, 'Show Details')
    );
    triggerEl.addEventListener('change', scheduleReveal);
  } else {
    triggerEl = mEnv.el('button', { type: 'button' }, `Key Trigger ${scenario}`);
    triggerEl.addEventListener('keydown', (ev) => {
      if (ev.key === (scenario === 'Space' ? ' ' : 'Enter')) scheduleReveal();
    });
  }
  mEnv.body.append(triggerEl, tailInput, revealZone);

  const d0 = await mEnv.send('dump');
  const op0 = scenario === 'click'
    ? { op: 'click', index: 1 }
    : (scenario === 'select'
      ? { op: 'select', index: 1, value: 'show' }
      : { op: 'press_key', index: 1, key: scenario });
  const chunk0 = await mEnv.send('run', {
    require_approval: false,
    expected_dom_hash: d0.dom_hash,
    ops: [op0, { op: 'input', index: 2, value: 'done' }],
  });
  assert.equal(chunk0.ok, true, `${scenario} mid-chunk run must succeed`);
  assert.equal(chunk0.after_dom.count, d0.count + 2, `${scenario} mid-chunk reveal must settle before after_dom.dom_hash`);
  const chunk1 = await mEnv.send('run', {
    require_approval: false,
    expected_dom_hash: chunk0.after_dom.dom_hash,
    ops: [{ op: 'input', index: 2, value: 'next' }],
  });
  assert.equal(chunk1.ok, true, `${scenario} follow-up chunk must match stamped after_dom.dom_hash`);
  assert.equal(mEnv.observers.size, 0, `${scenario} MutationObserver must disconnect`);
}

// 10. background.js runRelayPacket SPA history.pushState URL guard
const bgSrc = fs.readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8')
  .replace(/^\s*import\s+['"]\.\/dom-core\.js['"];?\s*$/m, '');

function createBgEnv(scenario) {
  const calls = [];
  let tabState = { id: 1, windowId: 10, status: 'complete', url: scenario.beforeUrl };
  const chrome = {
    runtime: {
      id: 'a'.repeat(32),
      sendMessage: () => Promise.resolve(),
      onMessage: { addListener: () => {} },
      onInstalled: { addListener: () => {} },
    },
    storage: { local: { get: () => Promise.resolve({}), set: () => Promise.resolve() } },
    alarms: { create: () => {}, clear: () => {}, onAlarm: { addListener: () => {} } },
    sidePanel: { setPanelBehavior: () => Promise.resolve() },
    tabs: {
      onCreated: { addListener: () => {}, removeListener: () => {} },
      onUpdated: { addListener: () => {}, removeListener: () => {} },
      get: async (id) => ({ ...tabState, id }),
      update: async () => ({ ...tabState }),
      sendMessage: async (_id, msg) => {
        calls.push(msg.cmd);
        if (msg.cmd === 'run') {
          if (scenario.pushStateTo) tabState = { ...tabState, url: scenario.pushStateTo };
          return {
            ok: true,
            executed: msg.payload.ops,
            dom_hash: 'run-hash',
            url: tabState.url,
            after_dom: { ok: true, url: tabState.url, dom_hash: 'run-hash', count: 2, elements: [] },
          };
        }
        if (msg.cmd === 'dump') {
          return { ok: true, url: tabState.url, dom_hash: 'fresh-spa-hash', count: 5, elements: [] };
        }
        return { ok: true };
      },
    },
    scripting: { executeScript: async () => {} },
  };
  const sandbox = {
    chrome,
    SukDomCore: Core,
    URL,
    AbortSignal,
    AbortController,
    WebSocket: class WebSocket { static OPEN = 1; static CONNECTING = 0; },
    fetch: () => Promise.reject(new Error('unexpected_fetch')),
    setTimeout,
    clearTimeout,
    console,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(bgSrc, sandbox);
  return {
    calls,
    runRelayPacket: (tab, payload) => sandbox.runRelayPacket(tab, payload),
  };
}

const sameUrlBg = createBgEnv({ beforeUrl: 'https://portal.example/step-6', pushStateTo: null });
const sameUrlRes = await sameUrlBg.runRelayPacket(
  { id: 1, windowId: 10, status: 'complete', url: 'https://portal.example/step-6' },
  { ops: [{ op: 'click', index: 1 }] }
);
assert.equal(sameUrlRes.ok, true);
assert.equal(sameUrlRes.navigated, undefined);
assert.deepEqual(sameUrlBg.calls, ['run'], 'same-URL complete tab must reuse content.js after_dom without extra dump');
assert.equal(sameUrlRes.dom_hash, 'run-hash');

const spaBg = createBgEnv({ beforeUrl: 'https://portal.example/step-6', pushStateTo: 'https://portal.example/step-7' });
const spaRes = await spaBg.runRelayPacket(
  { id: 1, windowId: 10, status: 'complete', url: 'https://portal.example/step-6' },
  { ops: [{ op: 'click', index: 1 }] }
);
assert.equal(spaRes.ok, true);
assert.equal(spaRes.navigated, true, 'SPA pushState URL change must mark navigated=true');
assert.deepEqual(spaBg.calls, ['run', 'dump'], 'SPA pushState URL change must trigger fresh settleAndDumpTab dump');
assert.equal(spaRes.dom_hash, 'fresh-spa-hash');
assert.equal(spaRes.url, 'https://portal.example/step-7');

console.log('CONTROLLER_TESTS_PASSED: redaction=ok, compact_dom=ok, gate_policy=ok, dom_hash=ok, tab_ops=ok, packet_validation=ok, max_ops_chunk=ok, form_labels=ok, tail_settle=ok, mid_chunk_settle=ok, spa_pushstate=ok, select_options=ok');
