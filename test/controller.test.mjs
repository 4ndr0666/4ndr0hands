// test/controller.test.mjs — Unit tests for DOM redaction, hashing, and deterministic packet validation
import assert from 'node:assert/strict';
await import('../extension/dom-core.js');

const Core = globalThis.SukDomCore;

// 1. Pre-dehydration secret redaction
const pw = Core.sanitizeNodeMeta({ index: 1, tag: 'INPUT', type: 'password', value: 'hunter2' });
assert.equal(pw.sensitive, true);
assert.equal(pw.value, '[REDACTED]');

const cc = Core.sanitizeNodeMeta({ index: 2, tag: 'INPUT', type: 'text', autocomplete: 'cc-number', value: '4111-1111' });
assert.equal(cc.sensitive, true);
assert.equal(cc.value, '[REDACTED]');

const apiKey = Core.sanitizeNodeMeta({ index: 3, tag: 'INPUT', type: 'text', name: 'openai_api_key', value: 'sk-live-secret' });
assert.equal(apiKey.sensitive, true);
assert.equal(apiKey.value, '[REDACTED]');

const normal = Core.sanitizeNodeMeta({ index: 4, tag: 'INPUT', type: 'search', name: 'q', value: 'hyprland' });
assert.equal(normal.sensitive, undefined);
assert.equal(normal.value, 'hyprland');

// 2. Deterministic dom_hash
const h1 = Core.computeDomHash('https://example.com', [normal]);
const h2 = Core.computeDomHash('https://example.com', [normal]);
const h3 = Core.computeDomHash('https://example.com/other', [normal]);
assert.equal(h1, h2);
assert.notEqual(h1, h3);

// 3. Packet validation (fail-closed)
assert.equal(Core.validatePacket({}).ok, false);
assert.equal(Core.validatePacket([{ op: 'eval', code: 'alert(1)' }]).ok, false);
assert.equal(Core.validatePacket([{ op: 'click' }]).ok, false);
assert.equal(Core.validatePacket([{ op: 'wait', ms: 99999 }]).ok, false);

const valid = Core.validatePacket({
  expected_dom_hash: h1,
  ops: [{ op: 'click', index: 4 }, { op: 'wait', ms: 200 }],
});
assert.equal(valid.ok, true);
assert.equal(valid.require_approval, true);
assert.equal(valid.expected_dom_hash, h1);

console.log('CONTROLLER_TESTS_PASSED: redaction=ok, dom_hash=ok, packet_validation=ok');
