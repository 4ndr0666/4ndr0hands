// test/ui-parity.test.mjs — 3lectric6lass v1.3 Automated First-Pass Parity Gate (Gates 1-4)
import assert from 'node:assert/strict';
import fs from 'node:fs';

const manifest = JSON.parse(fs.readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
const html = fs.readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../extension/sidepanel.css', import.meta.url), 'utf8');
const spJs = fs.readFileSync(new URL('../extension/sidepanel.js', import.meta.url), 'utf8');
const bgJs = fs.readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
const contentJs = fs.readFileSync(new URL('../extension/content.js', import.meta.url), 'utf8');

// Unified Side Panel Architecture Gate
assert.equal(manifest.side_panel?.default_path, 'sidepanel.html', 'manifest must bind side_panel.default_path');
assert.match(manifest.description || '', /3lectric6lass v1\.3/, 'manifest description must declare 3lectric6lass v1.3');
assert.equal(manifest.action?.default_popup, undefined, 'manifest must retire default_popup for unified Side Panel');
assert.match(bgJs, /setPanelBehavior(?:\?\.)?\s*\(\s*\{\s*openPanelOnActionClick:\s*true\s*\}\s*\)/, 'background must open Side Panel on action click');

// Gate 1: Canonical .chamfer-box two-layer engine; zero border + clip-path shortcuts
assert.match(css, /\.chamfer-box::before,\s*\.chamfer-box::after/);
assert.doesNotMatch(css, /border:\s*[^0][^;]*;[^}]*clip-path:/s);
assert.match(css, /\.chassis\s*\{[^}]*--c:\s*14px;/s, 'chassis must use 14px chamfer per 3lectric6lass v1.3');
assert.match(css, /\.header-plate\s*\{[^}]*--c:\s*10px;/s, 'header-plate must use 10px chamfer per 3lectric6lass v1.3');

// Gate 2: Inline feTurbulence brushed-grain on root plate, .chamfer-box, and HUD; 4 corner rivets; outer perimeter traces
assert.match(css, /--brushed-grain:.*feTurbulence/);
assert.match(css, /--brushed-grain:.*width='640' height='256'.*stitchTiles='stitch'/, 'brushed grain must use 640x256 tile with stitchTiles=stitch per 3lectric6lass v1.3');
assert.match(css, /--brushed-grain:.*0 0 0 0 0\.80\s+0 0 0 0 0\.87\s+0 0 0 0 0\.91\s+0 0 0 0\.13 0/, 'brushed grain matrix must lock 0.80/0.87/0.91 @ 0.13 per 3lectric6lass v1.3');
assert.match(css, /--frame:.*#627885/i, 'chassis frame must include #627885 bevel highlight per 3lectric6lass v1.3');
assert.match(css, /--frame:.*#5c717d/i, 'plate frame must include #5c717d bevel highlight per 3lectric6lass v1.3');
assert.match(css, /inset 0 1px 0 rgba\(214,\s*224,\s*227,\s*0\.11\)/, 'plate must include inset 0 1px 0 rgba(214, 224, 227, 0.11) highlight per 3lectric6lass v1.3');
assert.match(css, /--plate:\s*var\(--brushed-grain\),/, '.chamfer-box --plate must layer --brushed-grain');
assert.match(contentJs, /feTurbulence/, 'on-page HUD must include brushed-metal feTurbulence grain');
for (const pos of ['tl', 'tr', 'bl', 'br']) {
  assert.match(html, new RegExp(`class="rivet ${pos}"`), `Missing corner rivet: ${pos}`);
}
assert.match(html, /class="perimeter-traces"/, 'Missing outer perimeter-traces conduit');

// Gate 3: Typography & canonical Ψ glyph
assert.match(css, /--font-brand:.*"Cinzel Decorative"/);
assert.match(css, /\.brand-title::after/, 'brand-title must carry canonical 2px recessed cyan underline');
assert.match(css, /--font-display:.*"Orbitron",\s*"JetBrains Mono",\s*monospace/);
assert.doesNotMatch(css, /--font-display:.*(system-ui|Arial|Roboto)/i);
assert.match(html, /viewBox="0 0 128 128"/);
assert.match(html, /M64 30 L91\.3 47 L91\.3 81 L64 98 L36\.7 81 L36\.7 47 Z/);

// Gate 4: Accessibility, filter hygiene, zero CDNs, zero native dialogs, zero dead IDs
assert.match(css, /\.sub-plate\s*\{[^}]*--c:\s*7px;/s, 'sub-plate must use 7px chamfer');
assert.match(css, /\.telemetry-chip\s*\{[^}]*--c:\s*6px;/s, 'telemetry-chip must use 6px chamfer');
assert.match(css, /\.btn-chamfer\s*\{[^}]*--c:\s*5px;/s, 'btn-chamfer must use 5px chamfer');
assert.match(css, /\.input-recess\s*\{[^}]*--c:\s*4px;/s, 'input-recess must use 4px chamfer');
assert.match(css, /\.phase-badge\s*\{[^}]*--c:\s*3px;/s, 'phase-badge must use 3px chamfer');
assert.doesNotMatch(css, /input\s*\{[^}]*outline:\s*none;/s, 'inputs must not suppress :focus-visible outline');
assert.match(css, /:focus-visible/);
assert.match(css, /prefers-reduced-motion:\s*reduce/);
assert.doesNotMatch(html + css + contentJs, /feGaussianBlur|drop-shadow\(/);
assert.doesNotMatch(html, /https?:\/\/cdn|fonts\.googleapis\.com/i);
assert.doesNotMatch(spJs + contentJs, /\b(alert|confirm|prompt)\s*\(/);

// Every getElementById in sidepanel.js must exist in sidepanel.html
for (const m of spJs.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)) {
  assert.match(html, new RegExp(`id="${m[1]}"`), `Missing DOM id in sidepanel.html: ${m[1]}`);
}

// Unified bridge & LLM config fields must exist in sidepanel.html
for (const id of ['bridgeChip', 'bridgeState', 'extId', 'port', 'token', 'ollamaUrl', 'ollamaModel', 'llmApiKey', 'allowlist', 'save', 'disconnect']) {
  assert.match(html, new RegExp(`id="${id}"`), `Missing unified config DOM id: ${id}`);
}

assert.doesNotMatch(spJs, /\.includes\(['"](?:generativelanguage\.googleapis\.com|\.modal\.run|127\.0\.0\.1:11434)['"]\)/, 'detectPreset must parse URL hostname, not substring match');

// Operations log scroll container must sit inside a static .chamfer-box.log-frame
assert.match(html, /class="chamfer-box log-frame"/);
assert.doesNotMatch(html, /id="opsLog"[^>]*chamfer-box/);

// Offline bridge safety: bridgeEnabled must default false and disarm on refused handshake
assert.match(bgJs, /bridgeEnabled:\s*false/, 'background.js must default bridgeEnabled to false');
assert.match(bgJs, /disarmBridgeAutoConnect\(\)/, 'background.js must disarm auto-connect when bridge is offline');

// Version sync across package.json, extension/manifest.json, and MCP SERVER_INFO
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const mcpJs = fs.readFileSync(new URL('../bin/4ndr0hands-mcp.mjs', import.meta.url), 'utf8');
assert.equal(pkg.version, '1.6.0', 'package.json version must be 1.6.0');
assert.equal(manifest.version, pkg.version, 'manifest.json version must match package.json');
assert.match(mcpJs, new RegExp(`SERVER_INFO\\s*=\\s*\\{\\s*name:\\s*'4ndr0hands',\\s*version:\\s*'${pkg.version.replace(/\./g, '\\.')}'\\s*\\}`), 'MCP SERVER_INFO version must match package.json');

console.log('UI_PARITY_PASSED: unified_sidepanel=ok, gate1_chamfer=ok, gate2_brushed_substrate=ok, gate3_typography_glyph=ok, gate4_a11y_hygiene=ok');
