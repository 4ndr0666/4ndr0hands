# Agent Steering — 4ndr0hands

## Agent skills

- **Engineering framework:** `4ndr0neering` (v12.1.0) — enforce 3-Path Triage (`Spike` | `Bounded` | `Architectural`, One-Way Ratchet), Red/Green TDD, Root Cause at `file:line`, fresh same-turn verification, and Voluntary `PRG` on `T1`–`T3` + security/CI/release `T0`.
- **Repo scaffolding & hardening:** Delegate GitHub community-health files, CI, CodeQL, Dependabot, release workflow, rulesets, and live audits to `gh 4ndr0repo` (v1.4.0: `scaffold`, `harden`, `audit`, `init`).
- **Issue tracker:** `docs/agents/issue-tracker.md` — GitHub Issues (`gh` CLI on `theworkpc`; host-handoff commands from sandboxed runs).
- **Triage labels:** `docs/agents/triage-labels.md` — canonical 5 labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`).
- **Domain docs:** `docs/agents/domain.md` — single-context (`GLOSSARY.md` + `docs/adr/` at repo root, created lazily).
- **Build & verification:** Zero `node_modules`, zero build step; `README.md` is hand-maintained. Verify via `npm run verify:all`.
- **UI Parity baseline:** `3lectric6lass` **v1.3** (Canonical Baseline) — Gates 1–4 mandatory on `extension/sidepanel.*` and `extension/content.js` HUD (Gate 5 TUI is `N/A` for the MV3 extension). Zero `feGaussianBlur`/`drop-shadow()`, zero `border`+`clip-path` shortcuts, zero `alert/confirm/prompt`, zero external CDN frameworks, Font Delivery Mode A (embedded WOFF2) or Mode B (`JetBrains Mono` fallback, never `system-ui`/`Arial` on `--font-display`).
- **Hard security boundaries:** Fail-closed `0600` Unix socket + token, `Origin: chrome-extension://<ID>` pinning, pre-dehydration secret redaction, deterministic `dom_hash` drift check, Mode 1 DOM-first rule (never emit a relay packet before seeing a live DOM dump).
