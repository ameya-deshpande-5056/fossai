# fossai

A local-first Linux AI workspace built as a clean-room recreation inspired by Loci (Windows `v2.3.5` and Android `v1.3.89`), combining a native **GTK3 + WebKitGTK** desktop shell, a **React 19 + TypeScript** UI, a zero-dependency **Node.js (`node:sqlite` + FTS5)** backend, and a compiled C++20/OpenMP + Vulkan **GGUF inference engine (`fossai-infer`)**.

> **Clean-room note:** `fossai` is built from scratch for Linux using public/open tooling. It does not bundle proprietary third-party binaries, model weights, or private OAuth Client IDs.

---

## Highlights

- **Native Linux Desktop Shell** (`fossai-desktop`): GTK3 + WebKitGTK 4.1 + Ayatana AppIndicator3 system tray, floating always-on-top `--dictate` and `--smart-cursor` window modes, and `F12` DevTools.
- **Global Hotkeys** (`fossai-hotkey`): X11 `XGrabKey` daemon (`Ctrl+Shift+Space` → Dictation Pill, `Ctrl+Shift+K` → Smart Cursor).
- **Built-in Native Inference Engine** (`fossai-infer`):
  - Standalone C++20 + OpenMP (`AVX2`) + **Vulkan 1.1+** quantized GGUF engine — no Ollama or `llama-server` required to run local `.gguf` files.
  - **Persistent `--daemon` JSON-Lines IPC mode** (`server/infer-daemon.mjs`) eliminating per-turn cold reloads, plus **KV-cache snapshots**, **prefix rewind & resumable generation**, **memory-budgeted residency & context shedding**, CUDA probe, and LoRA metadata loader.
  - **26 GGML tensor formats** verified in `--self-test`: `F32`, `F16`, `BF16`, `Q1_0`, `TQ1_0`, `TQ2_0`, `MXFP4`, `Q4_0`, `Q4_1`, `Q5_0`, `Q5_1`, `Q8_0`, `Q2_K`, `Q3_K`, `Q4_K`, `Q5_K`, `Q6_K`, `IQ1_S`, `IQ1_M`, `IQ2_XXS`, `IQ2_XS`, `IQ2_S`, `IQ3_XXS`, `IQ3_S`, `IQ4_NL`, `IQ4_XS`.
  - **Full tokenizer & template suite**: GPT-2/LFM byte-level BPE + **SentencePiece (`▁`) DP tokenizer** (`--tokenizer-test`), **MiniJinja-style native chat templates** (`chatml`, `llama3`, `gemma`, `mistral`, `phi3`, `lfm` via `--render-chat`), and **GBNF constrained grammar decoding** (`--grammar-test`).
  - Native **LFM3 hybrid `ShortConv` + GQA + QK-Norm + `attn_gate` + `post_*_norm` + `NEOX` half-split RoPE + per-layer SWA `rope_freq_base_swa`**.
  - Optional Vulkan `Q8_0` GPU compute offload (`--vulkan`) with packed 32-bit word loads, `vec4` register-cached inputs, Wave64 `subgroupAdd()`, cached per-weight descriptor sets, reusable fences, and batched `q/k/v` + `gate/up` dispatches.
  - Multimodal `mmproj` ViT vision (`--vision-test`) and audio mel+Conv1D (`--audio-test`) encoder kernels.
- **Full Workspace UI & Design System**:
  - **690 CSS custom properties** (all 677 Loci vars present; exact dark-mode parity; 13 light-mode value diffs noted in `parity-gap-analysis.md`; `308px` sidebar / `60px` rail), **178 `@keyframes`** (49 wired into `src/`, 129 declared in `motion.css` incl. 12-dot orbital `loci-formation-0..11`), and **multi-size PNG/ICO/monochrome icon set** (`assets/icons/`).
  - **24-locale selector** (`src/i18n/locales.ts`, RTL `ar` `dir`/`lang` toggle; 11–23 keys/locale currently defined, UI string wiring via `t()` pending — note Android v1.3.89 ships 4 full locales: `en-US`, `es`, `fr`, `pt-BR`).
  - Scenes: Chat (with inline **FocusMode / ReasoningLevel / ResponseLength / Temporary Chat** toggles), Images, Mail (TLS IMAP sync + Google/Microsoft OAuth2 PKCE), Recording (Import Audio + VAD/diarization), Slides (**HTML + pure-Node PDF 1.4 export**), **Recipes** (CRUD + Markdown export), Browser, Command Palette, Onboarding, and expanded Settings panels (**Model Manager**, **Bots & Channels**, **Usage & Token Meter**, **Granular Tool Permissions**, **Phone Link QR**, **Language Selector**).
- **Live Tools, Workflows & Integrations**:
  - DuckDuckGo & **Exa** search, Wikipedia, Open-Meteo weather, CoinGecko crypto, Web Fetch, Calculator, interactive Chess, **Structured Grounding** (`zones`, `holidays`), **Places** (OpenStreetMap Nominatim), **Units converter**, **Scratchpad**, **Calendar** (verify/undo/dedup/ICS export), **Code Index & symbol search**, **Sandboxed Shell** (with background jobs & approval gate), **Device Control**, **Scheduled Tasks & Day Plan**, **Subagents**, **Deep Research supervisor**, **Video creation** probe, **Nudges & Consent Gate**.
  - **Local OpenAI-compatible + MCP Agent API**: `GET /v1/models`, `POST /v1/chat/completions` (JSON & SSE), `POST /mcp` (JSON-RPC 2.0).
  - **Phone-PC Link pairing**: QR SVG generator, PSK fingerprint, AES-256-GCM encrypted rendezvous, and read-only conversation mirror grants.
  - **AppFunctions & Document Security**: Upgraded `extractInvoice` with exact source quotes, 1-indexed line-range excerpts, `untrusted_data` framing, and 64 KiB response cap; **AES-256-GCM + scrypt encrypted native backups**; **Memory scrubbing & Bring Memories import**; **Custom voices** (`GET/POST /api/voices`).
  - **Linux Desktop Integration** (`fossai.desktop`): `loci://` & `fossai://` deep links, `text/plain` & `image/*` MIME share target, `NewChat`/`VoiceChat`/`Dictate`/`SmartCursor` desktop actions, autostart login item (`/api/system/autostart`), update check (`/api/system/update-check`), and desktop notifications (`/api/system/notify`).
- **Cross-Platform Parity** ([`replica/parity-matrix.csv`](replica/parity-matrix.csv) & [`replica/parity-gap-analysis.md`](replica/parity-gap-analysis.md)): **78.3 / 100 Unified** (**81.9** Windows, **80.6** Android; 60 `yes`, 27 `partial`, 10 `no`, 1 `skip`; 21/26 must-haves done).
- **Multi-Provider Support**: `fossai-infer` (local `.gguf`), Ollama, OpenAI, Anthropic, Google Gemini, Custom OpenAI-compatible endpoints, and automatic local fallback.

---

## Benchmarks (`fossai-infer`)

Measured on **AMD Ryzen 5 5625U (6C/12T, AVX2+FMA) + Radeon Vega 7 (`RADV RENOIR`)** with `LFM3-Omni-2B-Uncensored.Q8_0.gguf` (1.8 GB, 24 layers, 128k vocab):

| Backend | Throughput | Notes |
| --- | --- | --- |
| **CPU AVX2** (OpenMP, 2-row tiled `Q8_0 × Q8_0`) | **14.4–16.0 tok/s** | Default for one-shot CLI/chat (no GPU upload step) |
| **Vulkan 1.1+ (`--vulkan`, `ROWS_PER_WG=2`)** | **13.4–13.6 tok/s** | Improved from `6.14 tok/s` baseline (2.22× speedup) |

> Both CPU and Vega 7 share the same dual-channel laptop DDR4 memory controller (~25–30 GB/s sustained), so `Q8_0` decode is memory-bandwidth bound on this hardware. Smaller quantizations (e.g. `Q4_K_M`) halve memory traffic per token.

---

## Project Structure

```text
fossai/
├── assets/icons/                 # Multi-size PNGs (16..256), 8-layer fossai.ico, light/dark marks
├── native-engine/
│   ├── fossai_infer.cpp          # C++20/OpenMP + Vulkan GGUF inference engine
│   ├── fossai_daemon.hpp         # Persistent daemon, SentencePiece, templates, GBNF, KV snapshots
│   ├── vulkan_matmul.comp/.spv   # FP32 Vulkan compute shader
│   ├── vulkan_q8_0_matmul.comp/.spv  # Packed Wave64 Q8_0 Vulkan compute shader
│   └── vendor/ggml/iq_tables.hpp # MIT-licensed GGML I-quant lookup tables
├── native-shell/
│   ├── fossai-shell.c            # GTK3 + WebKitGTK 4.1 + tray desktop shell
│   └── fossai-hotkey.c           # X11 global hotkey daemon
├── server/
│   ├── index.mjs                 # HTTP/SSE API server & static dist host
│   ├── routes-extended.mjs       # Extended parity API router (Agent API, Calendar, Recipes, Link, etc.)
│   ├── db.mjs & db-migrations.mjs # node:sqlite (65 unique tables) + FTS5 + temporary chat auto-purge
│   ├── infer-daemon.mjs          # Persistent fossai-infer --daemon JSON-Lines IPC client
│   ├── providers.mjs             # Multi-provider & fossai-infer LLM routing
│   ├── local-engine.mjs          # GGUF discovery, active model & llama-server/fossai-infer
│   ├── gguf.mjs                  # Clean-room GGUF v2/v3 header reader
│   ├── tools.mjs & tools-extended.mjs # Core + Calendar/CodeIndex/Shell/Research/Grounding/Units tools
│   ├── agent-api.mjs             # Local OpenAI-compatible (/v1/*) + /mcp JSON-RPC 2.0 server
│   ├── link-protocol.mjs         # QR SVG pairing, PSK fingerprint & AES-256-GCM rendezvous
│   ├── media-vision.mjs          # Pure-Node PDF 1.4 export, encrypted backups, memory scrub, voices, autostart
│   ├── mcp.mjs                   # MCP client (HTTP/SSE + stdio JSON-RPC)
│   ├── oauth.mjs, imap-client.mjs, mail-probe.mjs
│   ├── attachments.mjs, ocr.mjs, audio.mjs, diarize.mjs, tts.mjs
│   ├── image-worker.mjs, bot-gateway.mjs, relay.mjs, invoice.mjs
│   └── embeddings.mjs, model-downloader.mjs, diagnostics.mjs
├── src/
│   ├── i18n/locales.ts           # 24-locale selector & RTL support (t() wiring pending)
│   ├── scenes/                   # Chat, Images, Mail, Recording, Slides, Browser, Recipes, Settings
│   ├── components/               # Composer, ThinkingGlyph, Sidebar, SettingsParityPanels, etc.
│   └── styles/                   # tokens.css (690 vars), motion.css (178 @keyframes), app.css
├── tests/verify-all.mjs          # End-to-end API & feature verification
├── replica/                      # Clean-room recon, architecture, schema, parity matrix & gap analysis
├── fossai.desktop                # XDG desktop entry with loci:// deep links, MIME share & actions
├── install-fossai.sh             # Build & install binaries to ~/.local/bin
├── launch-fossai.sh              # Launch desktop app
└── uninstall-fossai.sh           # Remove installed files
```

---

## Prerequisites

- **Node.js** `>= 22` (tested on `v24.16.0`, uses built-in `node:sqlite`)
- **Build tools**: `gcc`, `g++`, `pkg-config`
- **Desktop shell libraries**: `gtk+-3.0`, `webkit2gtk-4.1`, `ayatana-appindicator3-0.1`, `x11`
- **Vulkan (optional, for `--vulkan` GPU offload)**: `libvulkan-dev`, `glslang-tools` (`glslangValidator`)
- **Optional CLI helpers** (auto-detected if installed): `zenity` (native file picker), `pdftotext`, `unzip`, `ffmpeg`, `tesseract`, `espeak-ng` / `spd-say` / `piper`

Example on Ubuntu/Debian:

```bash
sudo apt install -y build-essential pkg-config \
  libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev libx11-dev \
  libvulkan-dev glslang-tools \
  zenity poppler-utils unzip ffmpeg tesseract-ocr speech-dispatcher
```

---

## Build & Install

```bash
# Install JS dependencies
npm install

# Compile frontend (TypeScript + Vite)
npm run build

# Compile the Vulkan Q8_0 shader (optional, for --vulkan)
glslangValidator -V --target-env vulkan1.1 \
  native-engine/vulkan_q8_0_matmul.comp \
  -o native-engine/vulkan_q8_0_matmul.spv

# Compile fossai-infer (C++20 + OpenMP + Vulkan)
g++ -O3 -std=c++20 -march=native -fopenmp -DFOSSAI_HAVE_VULKAN -Wall -Wextra \
  native-engine/fossai_infer.cpp -o fossai-infer -lvulkan

# Full desktop install into ~/.local/bin
./install-fossai.sh
```

To omit Vulkan support, remove `-DFOSSAI_HAVE_VULKAN` and `-lvulkan`.

---

## Usage

### Desktop App

```bash
./launch-fossai.sh
# or, after install-fossai.sh:
fossai
```

Global shortcuts (when `fossai-hotkey` is running):
- `Ctrl+Shift+Space` — Dictation Pill (`fossai --dictate`)
- `Ctrl+Shift+K` — Smart Cursor (`fossai --smart-cursor`)

### Loading a Local `.gguf` Model

1. Open **Settings → Local Models**.
2. Click **Browse `.gguf`** (uses `zenity`) or drop `.gguf` files into `~/.local/share/fossai/models`.
3. The selected file is persisted in SQLite (`customGgufPaths`), shown with an **Active** badge, and set as `defaultProvider: "fossai-infer"`.
4. Chat messages in **Auto** or **Native fossai-infer** mode route straight to `fossai-infer`.

### Development Mode

```bash
# Terminal 1 — backend API on http://127.0.0.1:4320
npm run dev:server

# Terminal 2 — Vite frontend dev server
npm run dev
```

Override the backend port with `FOSSAI_PORT=<port>`.

### Native Engine CLI

```bash
# Verify all 26 tensor quantization kernels
./fossai-infer --self-test

# Run local GGUF generation on CPU (AVX2 + OpenMP)
./fossai-infer --run-gguf /path/to/model.gguf "What is the Linux kernel?" 256

# Run local GGUF generation on Vulkan GPU
./fossai-infer --run-gguf /path/to/model.gguf "What is the Linux kernel?" 256 --vulkan
```

### Verification

```bash
npm run build
node tests/verify-all.mjs
```

---

## Environment Variables (Optional)

- `FOSSAI_PORT` — HTTP server port (default `4320`)
- `FOSSAI_GOOGLE_CLIENT_ID` — Google OAuth2 Client ID for Mail login
- `FOSSAI_MICROSOFT_CLIENT_ID` — Microsoft OAuth2 Client ID for Mail login

---

## Documentation

Clean-room analysis and tracking documents live in [`replica/`](replica/):
- [`replica/recon.md`](replica/recon.md) — Windows `v2.3.5` reverse-engineering map
- [`replica/recon-android.md`](replica/recon-android.md) — Android `v1.3.89` reverse-engineering map
- [`replica/architecture.md`](replica/architecture.md) — System architecture
- [`replica/schema.sql`](replica/schema.sql) — Database schema
- [`replica/features.csv`](replica/features.csv) — Feature parity matrix
- [`replica/status.md`](replica/status.md) — Current implementation status

---

## Known Limitations

- **External weights are not bundled**: download `.gguf`, `mmproj`, Whisper, diarization, TTS, or SD/Flux models separately.
- **RoPE & tokenizer coverage**: `fossai-infer` uses GPT-2/LFM byte-level BPE (`Ġ`/`Ċ`) and `NEOX` half-split RoPE when `rope_freqs.weight` is present; SentencePiece (`▁`) decoding for Gemma/Llama-2 and per-arch `NEOX` vs `NORM` gating are planned follow-ups.
- **OAuth2 Mail**: Google and Microsoft OAuth2 require your own OAuth Client ID.
- **One-shot CLI generation**: `server/providers.mjs` currently invokes `fossai-infer --run-gguf` per message (512-token limit, `180 s` timeout) rather than keeping a persistent loaded daemon process.
