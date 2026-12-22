// test/ui-parity.test.mjs — 3lectric6lass v1.1 Automated First-Pass Parity Gate (Gates 1-4)
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../extension/popup.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../extension/popup.css', import.meta.url), 'utf8');
const popupJs = fs.readFileSync(new URL('../extension/popup.js', import.meta.url), 'utf8');
const contentJs = fs.readFileSync(new URL('../extension/content.js', import.meta.url), 'utf8');

// Gate 1: Canonical .chamfer-box two-layer engine; zero border + clip-path shortcuts
assert.match(css, /\.chamfer-box::before,\s*\.chamfer-box::after/);
assert.doesNotMatch(css, /border:\s*[^0][^;]*;[^}]*clip-path:/s);

// Gate 2: Inline feTurbulence brushed-grain, 4 corner rivets, outer perimeter traces
assert.match(css, /--brushed-grain:.*feTurbulence/);
for (const pos of ['tl', 'tr', 'bl', 'br']) {
  assert.match(html, new RegExp(`class="rivet ${pos}"`));
}
assert.match(html, /class="perimeter-traces"/);

// Gate 3: Typography & canonical Ψ glyph
assert.match(css, /--font-brand:.*"Cinzel Decorative"/);
assert.match(css, /--font-display:.*"Orbitron",\s*"JetBrains Mono",\s*monospace/);
assert.doesNotMatch(css, /--font-display:.*(system-ui|Arial|Roboto)/i);
assert.match(html, /viewBox="0 0 128 128"/);
assert.match(html, /M64 30 L91\.3 47 L91\.3 81 L64 98 L36\.7 81 L36\.7 47 Z/);

// Gate 4: Accessibility, filter hygiene, zero CDNs, zero native dialogs, zero dead IDs
assert.match(css, /:focus-visible/);
assert.doesNotMatch(html + css + contentJs, /feGaussianBlur|drop-shadow\(/);
assert.doesNotMatch(html, /https?:\/\/cdn|fonts\.googleapis\.com/i);
assert.doesNotMatch(popupJs + contentJs, /\b(alert|confirm|prompt)\s*\(/);

// Every getElementById in popup.js must exist in popup.html
for (const m of popupJs.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)) {
  assert.match(html, new RegExp(`id="${m[1]}"`), `Missing DOM id: ${m[1]}`);
}

console.log('UI_PARITY_PASSED: gate1_chamfer=ok, gate2_substrate=ok, gate3_typography_glyph=ok, gate4_a11y_hygiene=ok');
