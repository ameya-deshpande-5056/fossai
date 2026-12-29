# fossai — Honest Project Status & Architecture Summary

Last updated: 2026-12-29

## Parity Scores ([`replica/parity-matrix.csv`](parity-matrix.csv))
| Scope | Score | Must-Haves Done | Counted Features |
| --- | ---: | ---: | ---: |
| **Unified (Windows + Android)** | **78.3 / 100** | **21 / 26** | 97 *(1 skipped)* |
| **Windows v2.3.5** | **81.9 / 100** | **21 / 24** | 79 *(1 skipped)* |
| **Android v1.3.89** | **80.6 / 100** | **11 / 13** | 43 *(1 skipped)* |

Breakdown: **60 `yes`**, **27 `partial`**, **10 `no`**, **1 `skip`** (PostHog telemetry intentionally omitted for local-only privacy). See [`replica/parity-gap-analysis.md`](parity-gap-analysis.md) for the full forensic audit.

## Native Linux Binaries
| Binary | Source | Purpose |
| --- | --- | --- |
| `fossai` (`fossai-desktop`) | `native-shell/fossai-shell.c` | ELF64 **GTK3 + WebKitGTK 4.1 + Ayatana AppIndicator3** tray shell, `--dictate` & `--smart-cursor` floating always-on-top windows, `F12` DevTools |
| `fossai-infer` | `native-engine/fossai_infer.cpp` + `native-engine/fossai_daemon.hpp` | ELF64 **C++20/OpenMP + Vulkan 1.1+ GGUF engine & persistent `--daemon` IPC** (26 GGML formats, SentencePiece `▁` tokenizer, GPT-2/LFM BPE, MiniJinja chat templates, GBNF grammar constraints, KV-cache snapshots, prefix rewind, resumable generation, memory-budgeted residency/context shedding, CUDA probe, LoRA metadata loader, Vulkan `Q8_0` compute offload) |
| `fossai-hotkey` | `native-shell/fossai-hotkey.c` | ELF64 **X11 global hotkey daemon** (`Ctrl+Shift+Space` → dictate, `Ctrl+Shift+K` → smart-cursor) |

## Backend Subsystems (`server/`)
- **Storage & Search**: `node:sqlite` (**65 unique tables** via `schema.sql` + `db-migrations.mjs` + `fts_messages`) + **FTS5 triggers** (`fts_messages`) + `temporary_chat_purges` auto-purge + 256-dim local vector similarity (`embeddings.mjs`)
- **Persistent Inference Daemon**: `infer-daemon.mjs` — manages `fossai-infer --daemon` over JSON-Lines stdin/stdout IPC (wired into `providers.mjs`)
- **Extended Router**: `routes-extended.mjs` — mounts Agent API, Calendar, Recipes, Slides PDF, Encrypted Backups, Memory Scrubbing/Import, Link QR, Tools, Deep Research, Usage, Bots/Channels, Voices, Autostart, Update Check, and Desktop Notifications
- **Extended Tools & Workflows**: `tools-extended.mjs` — Calendar (verify/undo/dedup/ICS), Exa search, Structured Grounding, Places (Nominatim), Code Index & symbol search, Sandboxed Shell (with background jobs & approval gate), Device Control, Scheduled Tasks, Day Plan, Subagents, Deep Research supervisor, Units converter, Scratchpad, Video creation probe, Nudges & Consent Gate
- **Local Agent API**: `agent-api.mjs` — OpenAI-compatible (`/v1/models`, `/v1/chat/completions` JSON & SSE) + `/mcp` JSON-RPC 2.0
- **Phone-PC Link Pairing**: `link-protocol.mjs` — QR SVG pairing, PSK fingerprint, AES-256-GCM encrypted rendezvous, read-only conversation mirror grants
- **Media, Security & Shell**: `media-vision.mjs` — pure-Node PDF 1.4 slide export, AES-256-GCM + scrypt encrypted backup export/import, memory scrubbing & Bring Memories import, custom voices, barcode/QR probe, `notify-send` notifications, `~/.config/autostart/fossai.desktop`, update check
- **AppFunctions Invoice Extractor**: `invoice.mjs` — exact source quotes, 1-indexed line-range excerpts, `untrusted_data` framing, and 64 KiB JSON response cap
- **Core Integrations**: `oauth.mjs`, `imap-client.mjs`, `mail-probe.mjs`, `audio.mjs`, `diarize.mjs`, `tts.mjs`, `ocr.mjs`, `image-worker.mjs`, `bot-gateway.mjs`, `relay.mjs`, `mcp.mjs`, `attachments.mjs`, `gguf.mjs`, `local-engine.mjs`, `model-downloader.mjs`, `diagnostics.mjs`

## Frontend, Design System & Desktop Shell
- **Design Tokens & Motion**: `src/styles/tokens.css` (**690 unique CSS custom properties**, dark-mode exact parity across 31 shared vars, 13 light-mode value diffs, `308px` sidebar / `60px` rail), `src/styles/motion.css` (**178 `@keyframes`**, 49 wired in `src/`, 8 generic `opacity 0->1` placeholders, complete **12-dot orbital Thinking Formation glyph** `loci-formation-0..11`).
- **Icons**: `assets/icons/` (8-size PNGs `16..256`, 8-layer `fossai.ico`, 512px light/dark monochrome marks, 432px adaptive launcher icons).
- **i18n**: `src/i18n/locales.ts` (24-locale selector incl. RTL `ar`; 11–23 keys/locale, `t()` not yet wired into UI).
- **Composer UX**: Inline `FocusMode`, `ReasoningLevel`, `ResponseLength`, and `Temporary Chat` quick toggles.
- **New Scenes & Settings Panels**: `src/scenes/RecipesScene.tsx`, **Export PDF** in `SlidesScene.tsx`, and `src/components/SettingsParityPanels.tsx` (Bots & Channels, Usage Meter, Granular Tool Permissions, 24-Locale selector, Phone Link QR).
- **XDG Desktop Integration**: `fossai.desktop` registers `loci://` & `fossai://` deep links, `text/plain` & `image/*` MIME share target, and `NewChat` / `VoiceChat` / `Dictate` / `SmartCursor` actions.

## Verification Status (2026-12-29)
- `fossai-infer` compiled cleanly (`g++ -O3 -std=c++20 -fopenmp -mavx2 -mfma -DFOSSAI_HAVE_VULKAN`): `--self-test`, `--tokenizer-test`, `--grammar-test`, `--kv-snapshot-test`, `--capabilities`, and `--render-chat` all pass.
- `npm run build` (`tsc --noEmit && vite build`): **0 errors** (`index-BBm7Aany.css` 154.18 kB, `index-CCOv94Fd.js` 431.18 kB).
- Live end-to-end HTTP + daemon verification suite: **22/22 checks passed**.

## Remaining Gaps (10 `no`, 27 `partial`)
See [`replica/parity-gap-analysis.md`](parity-gap-analysis.md) for the complete line-by-line, byte-by-byte forensic breakdown (incl. 5 must-have partials: AppFunctions, Whisper, Offline OCR, Vulkan ops, Mail Client; plus stubs in `Deep Research`/`Subagents`/`Video`, `shell` approval/sandbox gap, `imap-client.mjs` `rejectUnauthorized: false`, fake QR SVG & missing `/ws/link`, un-wired `t()` i18n, and hardware/proprietary gaps like CUDA, LiteRT-LM, ML Kit `.tflite`, CameraX, and legacy `.msg`/`.ppt`/`.webarchive` parsers).
- **Wayland global hotkeys**: bind `fossai-desktop --dictate` and `fossai-desktop --smart-cursor` in your DE shortcut settings (`fossai-hotkey` covers X11).
