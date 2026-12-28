#!/usr/bin/env node
// bin/4ndr0hands-setup.mjs — Zero-dependency one-command installer & Extension ID auto-configurator
// Usage:
//   npm run setup                        # chmod + symlink ~/.local/bin + auto-detect EXT_ID -> ~/.config/4ndr0hands/config.json
//   4ndr0hands-setup --ext-id <32-chars> # pin a specific Extension ID
//   4ndr0hands-setup --modal-key         # optional: generate VLLM_API_KEY for serverless Modal Qwen backend
//   4ndr0hands-setup --dry-run           # inspect detected paths/EXT_ID without modifying files

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const HOME = os.homedir();
const XDG_CONFIG = process.env.XDG_CONFIG_HOME || path.join(HOME, '.config');
const CONFIG_DIR = path.join(XDG_CONFIG, '4ndr0hands');
const CONFIG_FILE = process.env.ANDR0HANDS_CONFIG || path.join(CONFIG_DIR, 'config.json');
const LOCAL_BIN = process.env.ANDR0HANDS_BIN_DIR || path.join(HOME, '.local', 'bin');

const EXT_ID_RE = /^[a-p]{32}$/;

function parseArgs(argv) {
  const opts = { extId: '', modalKey: false, dryRun: false, port: 17777, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') opts.help = true;
    else if (a === '--modal-key') opts.modalKey = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--ext-id' && argv[i + 1]) opts.extId = argv[++i].trim();
    else if (a.startsWith('--ext-id=')) opts.extId = a.slice('--ext-id='.length).trim();
    else if (a === '--port' && argv[i + 1]) opts.port = Number(argv[++i]) || 17777;
    else if (a.startsWith('--port=')) opts.port = Number(a.slice('--port='.length)) || 17777;
  }
  return opts;
}

function copyClipboard(text) {
  const candidates = [];
  if (process.env.WAYLAND_DISPLAY) candidates.push(['wl-copy', []]);
  if (process.env.DISPLAY) {
    candidates.push(['xclip', ['-selection', 'clipboard']]);
    candidates.push(['xsel', ['--clipboard', '--input']]);
  }
  if (process.platform === 'darwin') candidates.push(['pbcopy', []]);
  for (const [cmd, args] of candidates) {
    try {
      const res = spawnSync(cmd, args, {
        input: text,
        stdio: ['pipe', 'ignore', 'ignore'],
        timeout: 1500,
      });
      if (!res.error && res.status === 0) return cmd;
    } catch {}
  }
  return null;
}

function scanBrowserProfilePrefs(prefsPath) {
  try {
    const raw = fs.readFileSync(prefsPath, 'utf8');
    const data = JSON.parse(raw);
    const settings = data?.extensions?.settings;
    if (!settings || typeof settings !== 'object') return null;
    for (const [id, entry] of Object.entries(settings)) {
      if (!EXT_ID_RE.test(id)) continue;
      const extPath = String(entry?.path || '');
      const name = String(entry?.manifest?.name || '');
      if (name === '4NDR0HANDS' || /[\\/]4ndr0hands[\\/]extension\/?$/.test(extPath)) {
        return { id, path: extPath, prefsPath };
      }
    }
  } catch {}
  return null;
}

function detectExtensionId() {
  const browserRoots = [
    path.join(XDG_CONFIG, 'thorium'),
    path.join(XDG_CONFIG, 'chromium'),
    path.join(XDG_CONFIG, 'google-chrome'),
    path.join(XDG_CONFIG, 'BraveSoftware', 'Brave-Browser'),
    path.join(XDG_CONFIG, 'vivaldi'),
    path.join(XDG_CONFIG, 'microsoft-edge'),
  ];

  for (const root of browserRoots) {
    if (!fs.existsSync(root)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    const profileDirs = entries
      .filter((e) => e.isDirectory() && (e.name === 'Default' || e.name.startsWith('Profile ')))
      .map((e) => path.join(root, e.name));

    for (const prof of profileDirs) {
      for (const fname of ['Preferences', 'Secure Preferences']) {
        const hit = scanBrowserProfilePrefs(path.join(prof, fname));
        if (hit) return hit;
      }
    }
  }
  return null;
}

function readExistingConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function run() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log([
      '4ndr0hands-setup — One-command installer & Extension ID auto-configurator',
      '',
      'Usage:',
      '  npm run setup                         Install ~/.local/bin symlinks & auto-detect Extension ID',
      '  4ndr0hands-setup --ext-id <32-chars>  Pin a specific Extension ID in ~/.config/4ndr0hands/config.json',
      '  4ndr0hands-setup --modal-key          Optional: generate VLLM_API_KEY for serverless Modal Qwen backend',
      '  4ndr0hands-setup --dry-run            Show detected paths & Extension ID without modifying files',
    ].join('\n'));
    return;
  }

  if (opts.modalKey) {
    const key = crypto.randomBytes(24).toString('hex');
    const clipTool = opts.dryRun ? null : copyClipboard(key);
    console.log('Optional Modal vLLM Bearer Key (ONLY needed if self-hosting modal/serve_qwen.py):');
    console.log(`  VLLM_API_KEY=${key}`);
    if (clipTool) console.log(`  Copied key to clipboard via ${clipTool}.`);
    console.log('');
    console.log('Create the Modal secret with:');
    console.log(`  modal secret create 4ndr0hands-vllm-secret VLLM_API_KEY="${key}"`);
    return;
  }

  const binTargets = [
    { src: path.join(REPO_ROOT, 'bin', '4ndr0hands.mjs'), link: '4ndr0hands' },
    { src: path.join(REPO_ROOT, 'bin', '4ndr0hands-bridge.mjs'), link: '4ndr0hands-bridge' },
    { src: path.join(REPO_ROOT, 'bin', '4ndr0hands-mcp.mjs'), link: '4ndr0hands-mcp' },
    { src: path.join(REPO_ROOT, 'bin', '4ndr0hands-setup.mjs'), link: '4ndr0hands-setup' },
    { src: path.join(REPO_ROOT, 'bin', '4ndr0hands-launcher'), link: '4ndr0hands-launcher' },
  ].filter((t) => fs.existsSync(t.src));

  const existing = readExistingConfig();
  let resolvedExtId = '';
  let extSource = 'none';

  if (opts.extId) {
    if (!EXT_ID_RE.test(opts.extId)) {
      console.error(`ERROR: invalid --ext-id "${opts.extId}" (expected 32 lowercase letters a-p).`);
      process.exit(1);
    }
    resolvedExtId = opts.extId;
    extSource = 'flag';
  } else {
    const detected = detectExtensionId();
    if (detected) {
      resolvedExtId = detected.id;
      extSource = `auto:${detected.prefsPath}`;
    } else if (typeof existing.extId === 'string' && EXT_ID_RE.test(existing.extId)) {
      resolvedExtId = existing.extId;
      extSource = `existing:${CONFIG_FILE}`;
    }
  }

  const nextConfig = {
    ...existing,
    port: opts.port || existing.port || 17777,
    ...(resolvedExtId ? { extId: resolvedExtId } : {}),
  };

  if (opts.dryRun) {
    console.log(JSON.stringify({
      ok: true,
      dry_run: true,
      bin_dir: LOCAL_BIN,
      links: binTargets.map((t) => t.link),
      config_file: CONFIG_FILE,
      ext_id: resolvedExtId || null,
      ext_source: extSource,
    }, null, 2));
    return;
  }

  fs.mkdirSync(LOCAL_BIN, { recursive: true });
  for (const t of binTargets) {
    fs.chmodSync(t.src, 0o755);
    const dst = path.join(LOCAL_BIN, t.link);
    try { fs.unlinkSync(dst); } catch {}
    fs.symlinkSync(t.src, dst);
  }

  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(nextConfig, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(CONFIG_FILE, 0o600);

  const pathDirs = (process.env.PATH || '').split(path.delimiter);
  const onPath = pathDirs.includes(LOCAL_BIN);

  console.log('4NDR0HANDS setup complete:');
  console.log(`  CLI symlinks : ${binTargets.map((t) => t.link).join(', ')} -> ${LOCAL_BIN}`);
  console.log(`  Config file  : ${CONFIG_FILE} (0600)`);
  if (resolvedExtId) {
    console.log(`  Extension ID : ${resolvedExtId} (${extSource})`);
  } else {
    console.log('  Extension ID : not detected yet (load ./extension in thorium://extensions, then re-run `4ndr0hands-setup` or pass `--ext-id <id>`)');
  }
  if (!onPath) {
    console.log(`  PATH note    : add "${LOCAL_BIN}" to your PATH in ~/.zprofile`);
  }
  console.log('');
  console.log('Next (only needed for Mode 2 CLI/MCP bridge — Mode 1 Relay works without the bridge):');
  console.log('  1. Run: 4ndr0hands-bridge  (auto-loads Extension ID & copies session token to clipboard)');
  console.log('  2. In the 4NDR0HANDS Side Panel -> 05 // BRIDGE & API CONFIG: paste token & click CONNECT BRIDGE.');
}

run();
