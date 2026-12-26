# 4ndr0hands

[![CI](https://github.com/4ndr0666/4ndr0hands/actions/workflows/ci.yml/badge.svg)](https://github.com/4ndr0666/4ndr0hands/actions/workflows/ci.yml) [![CodeQL](https://github.com/4ndr0666/4ndr0hands/actions/workflows/codeql.yml/badge.svg)](https://github.com/4ndr0666/4ndr0hands/actions/workflows/codeql.yml) [![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/4ndr0666/4ndr0hands/badge)](https://scorecard.dev/viewer/?uri=github.com/4ndr0666/4ndr0hands)

**House:** [4NDR0MEDA Research](https://github.com/4ndr0666) · **Doctrine:** `4ndr0neering` · **UI Spec:** `3lectric6lass`

> **4NDR0MEDA Research** builds minimal, zero-bloat systems and AI tooling grounded in the **4ndr0neering** doctrine: smallest possible dependency surface, fail-closed security boundaries, and air-gapped, receipt-backed verification out of the box. Interactive surfaces conform to the **3lectric6lass** specification.

Zero-dependency **Arch Linux + Thorium + Hyprland** browser-hands bridge with a **3lectric6lass v1.1** extension HUD.

- **Zero `node_modules`, zero bundler, zero build step.**
- **Mode 1 — Direct Gemini Relay:** `4ndr0hands dump | wl-copy` → paste dehydrated DOM to Gemini → pipe deterministic JSON action packet into `4ndr0hands run -` (zero local LLM tokens).
- **Mode 2A — Local Ollama Qwen:** `4ndr0hands ask "fill the form"` routes through Thorium's MV3 background service worker to `http://127.0.0.1:11434/v1/chat/completions` (zero CORS/CSP/PNA issues).
- **Mode 2B — Serverless Modal vLLM Qwen (Zero Local GPU):** Deploy `modal/serve_qwen.py` on Modal (`L4` GPU, `scaledown_window=180`, Bearer-key gated) and paste the `*.modal.run/v1/chat/completions` endpoint + API key into the Side Panel (`05 // BRIDGE & API CONFIG`).
- **Fail-closed security:** `0600` Unix socket + `0600` 256-bit session token, `Origin: chrome-extension://<ID>` pinning (blocks CSWSH), pre-dehydration password/CC/token redaction, deterministic `dom_hash` drift check, and a 3lectric6lass recessed `ALLOW [ENTER] / CANCEL [ESC]` approval gate.

## Quick Start (Arch / Thorium / Hyprland)

1. **Verify locally (bridge E2E + DOM controller + 3lectric6lass Gates 1–4):**
   ```bash
   npm run verify:all
   ```
2. **Load unpacked extension in Thorium:**
   - Open `thorium://extensions`, enable **Developer mode**, click **Load unpacked**, and select `./extension`.
   - Copy the 32-char Extension ID shown in Thorium or the `4NDR0HANDS` Side Panel.
3. **Start the bridge (pinned to your Extension ID):**
   ```bash
   ANDR0HANDS_EXT_ID="<your-32-char-ext-id>" node ./bin/4ndr0hands-bridge.mjs
   ```
4. **Paste the session token into the `4NDR0HANDS` Side Panel:**
   ```bash
   wl-copy < "$XDG_RUNTIME_DIR/4ndr0hands.token"
   ```
   Open the `4NDR0HANDS` Side Panel in Thorium, paste the token, and click **CONNECT BRIDGE**.
5. **Symlink the CLI & Hyprland launcher:**
   ```bash
   \chmod +x "$PWD/bin/4ndr0hands.mjs" "$PWD/bin/4ndr0hands-bridge.mjs" "$PWD/bin/4ndr0hands-launcher"
   \ln -sfn "$PWD/bin/4ndr0hands.mjs" "$HOME/.local/bin/4ndr0hands"
   \ln -sfn "$PWD/bin/4ndr0hands-launcher" "$HOME/.local/bin/4ndr0hands-launcher"
   ```

## Serverless Qwen on Modal (No Local Ollama)

1. **Create a Bearer API key secret (prevents public credit drain on `*.modal.run`):**
   ```bash
   KEY="$(openssl rand -hex 24)"
   printf '%s\n' "$KEY" | wl-copy
   modal secret create 4ndr0hands-vllm-secret VLLM_API_KEY="$KEY"
   ```
2. **Deploy the vLLM server:**
   ```bash
   modal deploy modal/serve_qwen.py
   ```
3. **Pre-warm once** so `Qwen/Qwen2.5-Coder-7B-Instruct` caches into the persistent `4ndr0hands-hf-cache` volume:
   ```bash
   curl -sS -H "Authorization: Bearer $KEY" "https://<your-modal-user>--4ndr0hands-qwen-serve.modal.run/v1/models"
   ```
4. **Configure the `4NDR0HANDS` Side Panel in Thorium:**
   - **LLM ENDPOINT:** `https://<your-modal-user>--4ndr0hands-qwen-serve.modal.run/v1/chat/completions`
   - **MODEL ID:** `Qwen/Qwen2.5-Coder-7B-Instruct`
   - **API KEY:** paste `$KEY`
   - Click **CONNECT BRIDGE**.

## CLI Usage

```bash
4ndr0hands status                          # Check bridge + extension connection
4ndr0hands ping                            # Round-trip ping to Thorium service worker
4ndr0hands dump | wl-copy                  # Copy redacted dehydrated DOM to Wayland clipboard
4ndr0hands run packet.json                 # Execute deterministic JSON action packet
echo '{"ops":[{"op":"click","index":3}]}' | 4ndr0hands run -
4ndr0hands ask "select the latest release" # Plan via Ollama or Modal Qwen + approval gate
4ndr0hands stop                            # Abort active run and clear overlay
```
