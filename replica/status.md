# fossai — Honest Project Status & Architecture Summary

Last updated: 2026-12-28

## Three Native Linux Binaries Installed (`~/.local/bin/`)
| Binary | Source | Purpose |
| --- | --- | --- |
| `fossai` (`fossai-desktop`) | `native-shell/fossai-shell.c` | ELF64 **GTK3 + WebKitGTK 4.1 + Ayatana AppIndicator3** tray shell, `--dictate` & `--smart-cursor` floating always-on-top windows, `F12` DevTools |
| `fossai-infer` | `native-engine/fossai_infer.cpp` | ELF64 **C++20/OpenMP + Vulkan 1.4 quantized Transformer & GGUF engine** (`--run-gguf <model.gguf> <prompt> <max_tokens>`, zero-copy `mmap` tensor binding, `tokenizer.ggml.tokens`/`merges`, `F32`/`F16`/`Q8_0`/`Q4_0`, `RMSNorm`, `RoPE`, `KV-Cache`, `GQA-Attention`, `SwiGLU`, `TopK-TopP-Sampler`, `BPETokenizer`, **live-verified Vulkan 1.4 GPU matmul** `vulkan_matmul.spv` on AMD Radeon RADV RENOIR; wired into `server/providers.mjs`) |
| `fossai-hotkey` | `native-shell/fossai-hotkey.c` | ELF64 **X11 global hotkey daemon** (`Ctrl+Shift+Space` → dictate, `Ctrl+Shift+K` → smart-cursor) |

## Backend Subsystems (`server/`)
- **Storage & Search**: `node:sqlite` + **FTS5 triggers** (`fts_messages`) + 256-dim local vector similarity ranking (`embeddings.mjs`)
- **OAuth2 PKCE Mail Login**: `oauth.mjs` — real Google & Microsoft OAuth2 + PKCE (`S256`) loopback flow
- **TLS IMAP Sync & Probe**: `imap-client.mjs`, `mail-probe.mjs` — zero-dependency IMAP/SMTP TLS capability checks & inbox envelope fetch
- **Speech & Diarization**: `audio.mjs`, `diarize.mjs` — `ffmpeg` 16 kHz mono WAV normalization, `ffmpeg-silencedetect` VAD speaker-turn segmentation, `whisper`/`whisper-cli` detection, Nemotron-3 model directory scanner
- **Local Image Worker**: `image-worker.mjs` — detects ComfyUI (`:8188`), Automatic1111/Forge (`:7860`), `stable-diffusion.cpp` (`sd`), OpenAI DALL·E 3, with local SVG fallback
- **Discord & Slack Bot Gateway**: `bot-gateway.mjs` — Slack `url_verification` challenge & event intake, Discord `PING`→`PONG` & interaction intake
- **Self-Hosted Relay**: `relay.mjs` — HMAC-SHA256 signed LAN/Tailscale companion relay (clean-room replacement for proprietary `askloci.ai`)
- **MCP Client**: `mcp.mjs` — Streamable HTTP/SSE + stdio JSON-RPC (`initialize`, `tools/list`, `tools/call`)
- **Binary Document Import**: `attachments.mjs` — PDF (`pdftotext`), DOCX/XLSX/ODT (`unzip` + XML), EML/text/code
- **GGUF Parser & Engine Manager**: `gguf.mjs`, `local-engine.mjs` — GGUF v2/v3 parser + `llama-server` launcher + `fossai-infer` integration
- **Diagnostics**: `diagnostics.mjs`

## Unified Cross-Platform Parity (Windows v2.3.5 + Android v1.3.89 → Linux `fossai`)
- **From Windows v2.3.5**: Warm paper/obsidian design tokens, 5-font typography, 12-dot orbital glyph, 4-spot voice orb, Chat/Images/Mail/Recording/Slides/Browser scenes, Command Palette, Smart Cursor, MCP HTTP/stdio client, TLS IMAP/SMTP probe & sync, Discord/Slack webhook & bot gateway, self-hosted HMAC relay, `fossai-desktop` (GTK3 + WebKitGTK 4.1 + tray + `--dictate`/`--smart-cursor`), `fossai-hotkey` (X11 global hotkeys), `fossai-infer` (C++20/OpenMP quantized kernels).
- **From Android v1.3.89** (`recon-android.md`): `FocusMode` (`general`/`writing`/`code`/`research`), `ReasoningLevel` (`off`/`low`/`medium`/`high`), `ResponseLengthPreference` (`concise`/`balanced`/`detailed`), AppFunctions (`GET /api/appfunctions/documents`, `POST /api/appfunctions/summarize`, `POST /api/documents/invoice`), and local OCR hook (`POST /api/documents/ocr` via `tesseract`).

## Remaining External-Weight / Proprietary Notes
- `fossai-infer` now includes a BPE tokenizer, zero-copy `mmap` GGUF v2/v3 tensor & vocab binding (`--run-gguf`), multi-layer autoregressive generation loop, **26 bit-exact native CPU/OpenMP tensor formats** (`F32`, `F16`, `BF16`, `Q1_0`, `TQ1_0`, `TQ2_0`, `MXFP4`, `Q4_0`, `Q4_1`, `Q5_0`, `Q5_1`, `Q8_0`, `Q2_K`, `Q3_K`, `Q4_K`, `Q5_K`, `Q6_K`, `IQ4_NL`, `IQ4_XS`, `IQ1_S`, `IQ1_M`, `IQ2_XXS`, `IQ2_XS`, `IQ2_S`, `IQ3_XXS`, `IQ3_S` — using official MIT-licensed `ggml-org/llama.cpp` codebook tables in `native-engine/vendor/ggml/iq_tables.hpp`), `server/providers.mjs` integration, and a live-verified Vulkan 1.4 compute shader (`vulkan_matmul.spv` dispatched on AMD Radeon RADV RENOIR, `max_abs_err: 2.38e-06`).
- On-demand model weight catalog & streaming downloader (`server/model-downloader.mjs`: `GET /api/weights/catalog`, `POST /api/weights/download`, `DELETE /api/weights/:kind/:file`) downloads **Whisper Tiny/Base** directly into `~/.local/share/fossai/models/whisper/` and surfaces manual license-gated links for **Nemotron 3 Diarization** and **FLUX.1-schnell** (large third-party weights are never committed to the repo).
- Google/Microsoft OAuth2 requires your own OAuth Client ID.
- On Wayland desktops, bind `fossai --dictate` and `fossai --smart-cursor` in your desktop environment's shortcut settings instead of `fossai-hotkey`.
