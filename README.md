# 4ndr0hands

Zero-dependency **Arch Linux + Thorium + Hyprland** browser-hands bridge with a **3lectric6lass v1.1** extension HUD.

- **Zero `node_modules`, zero bundler, zero build step.**
- **Mode 1 — Direct Gemini Relay:** `4ndr0hands dump | wl-copy` → paste dehydrated DOM to Gemini → pipe deterministic JSON action packet into `4ndr0hands run -` (zero local LLM tokens).
- **Mode 2 — Local Ollama Qwen:** `4ndr0hands ask "fill the form"` routes through Thorium's MV3 background service worker to `http://127.0.0.1:11434/v1/chat/completions` (zero CORS/CSP/PNA issues).
- **Fail-closed security:** `0600` Unix socket + `0600` 256-bit session token, `Origin: chrome-extension://<ID>` pinning (blocks CSWSH), pre-dehydration password/CC/token redaction, `dom_hash` drift check, and a 3lectric6lass recessed `ALLOW [ENTER] / CANCEL [ESC]` approval gate.

## Quick Start (Arch / Thorium / Hyprland)

1. **Verify locally (bridge E2E + DOM controller + 3lectric6lass Gates 1–4):**
   ```bash
   npm test
   ```
2. **Load unpacked extension in Thorium:**
   - Open `thorium://extensions`, enable **Developer mode**, click **Load unpacked**, and select `./extension`.
   - Copy the 32-char Extension ID shown in Thorium or the `4NDR0HANDS` popup.
3. **Start the bridge (pinned to your Extension ID):**
   ```bash
   ANDR0HANDS_EXT_ID="<your-32-char-ext-id>" node ./bin/4ndr0hands-bridge.mjs
   ```
4. **Paste the session token into the `4NDR0HANDS` popup:**
   ```bash
   wl-copy < "$XDG_RUNTIME_DIR/4ndr0hands.token"
   ```
   Open the `4NDR0HANDS` popup in Thorium, paste the token, and click **CONNECT BRIDGE**.
5. **Symlink the CLI for Zsh:**
   ```bash
   chmod +x "$PWD/bin/4ndr0hands.mjs" "$PWD/bin/4ndr0hands-bridge.mjs"
   ln -sfn "$PWD/bin/4ndr0hands.mjs" "$HOME/.local/bin/4ndr0hands"
   ```

## CLI Usage

```bash
4ndr0hands status                          # Check bridge + extension connection
4ndr0hands ping                            # Round-trip ping to Thorium service worker
4ndr0hands dump | wl-copy                  # Copy redacted dehydrated DOM to Wayland clipboard
4ndr0hands run packet.json                 # Execute deterministic JSON action packet
echo '{"ops":[{"op":"click","index":3}]}' | 4ndr0hands run -
4ndr0hands ask "select the latest release" # Plan via local Ollama Qwen + approval gate
4ndr0hands stop                            # Abort active run and clear overlay
```
