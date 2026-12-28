# 4ndr0hands

[![CI](https://github.com/4ndr0666/4ndr0hands/actions/workflows/ci.yml/badge.svg)](https://github.com/4ndr0666/4ndr0hands/actions/workflows/ci.yml) [![CodeQL](https://github.com/4ndr0666/4ndr0hands/actions/workflows/codeql.yml/badge.svg)](https://github.com/4ndr0666/4ndr0hands/actions/workflows/codeql.yml) [![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/4ndr0666/4ndr0hands/badge)](https://scorecard.dev/viewer/?uri=github.com/4ndr0666/4ndr0hands)

**House:** [4NDR0MEDA Research](https://github.com/4ndr0666) · **Doctrine:** `4ndr0neering` · **UI Spec:** `3lectric6lass`

> **4NDR0MEDA Research** builds minimal, zero-bloat systems and AI tooling grounded in the **4ndr0neering** doctrine: smallest possible dependency surface, fail-closed security boundaries, and air-gapped, receipt-backed verification out of the box. Interactive surfaces conform to the **3lectric6lass** specification.

Zero-dependency **Arch Linux + Thorium + Hyprland** browser-hands bridge with a **3lectric6lass v1.3** extension HUD.

- **Zero `node_modules`, zero bundler, zero build step.**
- **Mode 1 — Direct Gemini Relay (No Bridge / No CLI Required):** Open the Side Panel, click **COPY DOM**, paste to Gemini, paste the returned JSON packet into `04 // MODE 1 RELAY`, and click **RUN RELAY PACKET** (auto-clears input and auto-copies the settled next DOM to your clipboard).
- **Mode 2A — Local CLI / MCP / Ollama:** Run `npm run setup` once, start `4ndr0hands-bridge`, and drive Thorium from your terminal (`4ndr0hands dump`, `4ndr0hands --dump run -`, `4ndr0hands ask "..."`) or MCP client.
- **Mode 2B — Optional Serverless Modal Qwen (Zero Local GPU):** Only needed if you want to self-host `modal/serve_qwen.py` on Modal (`L4` GPU, `scaledown_window=180`, Bearer-key gated). Skip this if you use Mode 1 Relay, Gemini Flash, or local Ollama.
- **Fail-closed security:** `0600` Unix socket + `0600` 256-bit session token, `Origin: chrome-extension://<ID>` pinning (blocks CSWSH), pre-dehydration password/CC/token redaction, deterministic `dom_hash` drift check, and a 3lectric6lass recessed `ALLOW [ENTER] / CANCEL [ESC]` approval gate.

## Quick Start

### Path A — Mode 1 Relay Only (Zero Bridge, Zero CLI)
1. Open `thorium://extensions`, enable **Developer mode**, click **Load unpacked**, and select `./extension`.
2. Open the **4NDR0HANDS** Side Panel on any tab and use `04 // MODE 1 RELAY` (**COPY DOM** / **RUN RELAY PACKET**). The bridge stays silently offline with zero extension errors.

### Path B — Local Bridge, CLI & MCP (2 Commands)
1. **Load unpacked** `./extension` in `thorium://extensions` (same as Path A).
2. **Run one-command setup** (auto-detects your 32-char Extension ID from Thorium/Chromium profiles, saves `~/.config/4ndr0hands/config.json`, sets `+x`, and symlinks `~/.local/bin/4ndr0hands*`):
   ```bash
   npm run setup
   ```
   *(If you prefer to pin the ID manually, click the `EXT ID` box in the Side Panel to copy it and run `4ndr0hands-setup --ext-id "<32-char-id>"`.)*
3. **Start the bridge** (auto-loads your pinned Extension ID and auto-copies the fresh session token to your clipboard):
   ```bash
   4ndr0hands-bridge
   ```
4. Open the **4NDR0HANDS** Side Panel → `05 // BRIDGE & API CONFIG`, paste the token (`Ctrl+V`), and click **CONNECT BRIDGE**.

## Optional — Serverless Qwen on Modal

**Skip this section unless you want to self-host `modal/serve_qwen.py` on Modal.** It is not required for Mode 1 Relay, Gemini Flash, or local Ollama.

1. **Generate and copy a Bearer API key** (prevents public credit drain on `*.modal.run`):
   ```bash
   4ndr0hands-setup --modal-key
   ```
   Run the printed `modal secret create 4ndr0hands-vllm-secret VLLM_API_KEY="..."` command.
2. **Deploy the vLLM server:**
   ```bash
   modal deploy modal/serve_qwen.py
   ```
3. **Configure the Side Panel:** click the **MODAL QWEN** preset in `01 // BACKEND & GATE`, paste your `VLLM_API_KEY` into `05 // BRIDGE & API CONFIG`, and click **CONNECT BRIDGE**.

## CLI Usage

```bash
4ndr0hands status                          # Check bridge + extension connection
4ndr0hands ping                            # Round-trip ping to Thorium service worker
4ndr0hands dump | wl-copy                  # Copy redacted dehydrated DOM to Wayland clipboard
4ndr0hands [--max-ops N] run packet.json   # Execute deterministic JSON action packet (auto-chunks above max-ops)
4ndr0hands --dump run - | wl-copy          # Run packet from stdin and copy settled next DOM
4ndr0hands ask "select the latest release" # Plan via Gemini Flash, Ollama, or Modal Qwen
4ndr0hands stop                            # Abort active run and clear overlay
npm run verify:all                         # Run syntax checks + bridge/controller/MCP/UI tests
```

## What's New in v1.6.0

- **Configurable op cap & transparent auto-chunking:** Raises `MAX_OPS` to `100` (`200` ceiling) while keeping `validatePacket` pure, and auto-chunks larger packets (or `--max-ops N` / `ANDR0HANDS_MAX_OPS` overrides) in CLI and MCP `browser_run` with `after_dom.dom_hash` chaining (`done` preserved only on the final chunk).
- **Deterministic form labels & untruncated `<select>` options:** Resolves interactive form control labels via `aria-label`/`aria-labelledby` → explicit/wrapping `<label>` → `<fieldset><legend>` / group / preceding question text, and emits full `<select>` `{ value, text }` `options` (up to `80` options, retaining any selected option beyond the cap with `options_total`).
- **Mid-chunk & SPA mutation settlement:** Tracks a bounded `MutationObserver` settler across mid-chunk and trailing `click`, `select`, and `Enter`/`Space` `press_key` ops before capturing `after_dom.dom_hash`, and checks `beforeUrl !== after_dom.url` in `runRelayPacket` so `history.pushState` SPA route transitions trigger a fresh settled DOM capture.
- **Expanded pre-dehydration redaction:** Redacts `dob` / `date_of_birth` / `birth_date`, `routing`, and `account_number` (including camelCase IDs and resolved labels) alongside passwords, cards, tokens, PINs, and SSNs while keeping `radio`/`checkbox` choices unredacted.
