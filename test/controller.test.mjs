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

console.log('CONTROLLER_TESTS_PASSED: redaction=ok, compact_dom=ok, gate_policy=ok, dom_hash=ok, tab_ops=ok, packet_validation=ok');
