# Loci v2.3.5 — Reverse Engineering & Recon Report

> Clean-room recon generated for **fossai** (Linux 1:1 recreation).
> Source artifact: `/home/ameya/fossai/source/Loci-Setup-x64.exe` (94,085,472 bytes, NSIS-3 Unicode PE32 installer).

## 1. Binary & Packaging Identity (Observed)

| Artifact | Size | Type | Notes |
| --- | --- | --- | --- |
| `Loci-Setup-x64.exe` | 94,085,472 B | PE32 GUI x86 NSIS-3 Unicode | `ProductName: Loci`, `FileVersion: 2.3.5.0`, `CompanyName: Loci` |
| `loci-app.exe.new` | 257,475,856 B | PE32+ GUI x86-64 (7 sections) | `.text` 183 MB, `.rdata` 65.5 MB, `.data` 0.9 MB, `.pdata` 7.1 MB, `.rsrc` 58 KB |
| `loci-launcher.exe` | 377 KB | PE32+ GUI x86-64 (9 sections) | Process launcher / updater shim |
| `vulkan-1.dll` | 1.7 MB | PE32+ DLL | Vulkan GPU backend for local inference |
| `THIRD_PARTY_NOTICES.txt` | 753 KB | Text | Full crate/model/font attributions |
| `webview2.ps1` | 1.1 KB | PowerShell | Installs/checks Microsoft Edge WebView2 runtime |
| MSVC runtimes | ~1.6 MB | DLLs | `vcruntime140*`, `msvcp140*`, `concrt140`, `vcomp140` |

## 2. Technology Stack (Observed)

- **Host shell**: Rust + custom forked **Dioxus Desktop** (`vendor/loci-dioxus-core`, `vendor/loci-dioxus-desktop`) + `wry` + WebView2.
- **Agent runtime**: `vendor/loci-rig-core`, `vendor/loci-rig-agent` (8 modules).
- **Local inference engine**: `src/engine/*` — custom GGUF ECS runtime (`loci-engine`) with:
  - CPU-fast (`src/engine/cpu-fast`, `cpu-fast-x86`), CUDA (`src/engine/cuda`), Vulkan (`src/engine/vulkan`)
  - Whisper 1.9.5 (`src/engine/model-whisper`) for speech-to-text
  - Nemotron 3 Diarization / Sortformer (`src/engine/model-sortformer`) for speaker diarization
  - Flux (`src/engine/model-flux`) for local image generation
  - Chat templates (MiniJinja), grammar, tokenizer, LoRA/adapters (`src/engine/learn`)
- **Database**: SQLite (**57 unique tables** extracted from `.rdata` DDL: 52 regular + 5 virtual, incl. 6 telemetry tables; full-text search + vector embeddings).
- **Typography**: Inter, Figtree, Literata, Young Serif, OpenDyslexic (OFL), JetBrains Mono.
- **Session replay / telemetry**: PostHog (`posthog-js 1.435.8`) with consent gating tables. *(Omitted/opt-in local-only in fossai for privacy.)*

## 3. Source Architecture Map (Observed — 1,355 Loci modules)

| Subsystem | Files | Responsibility |
| --- | --- | --- |
| `src/ui/scenes` | 214 | All app views & workspaces (see §4) |
| `src/ui/components_core` | 74 | Shared design-system cards, buttons, markdown, checklists, trace timeline |
| `src/ui/settings_core` | 47 | Settings logic: cloud, voice, MCP, skills, backups, memories, link, permissions |
| `src/ui/components` | 14 | Chess, tool activity, thinking formations, notices, system meter, readings |
| `src/ui/behavior` + `behavior_core` | 18 | Window lifecycle, tray, scroll, view transitions, focus, launch order |
| `src/ui/model_manager` | 9 | Local model setup, picker, preparation, add/download cards |
| `src/harness/tools` | 137 | Web search, fetch, MCP client, chess, email, files, market/weather/wiki, extensions |
| `src/harness/crucible` | 78 | Model manager, compatibility, image worker recovery, runtime lifecycle |
| `src/harness/mail` | 75 | Full mail client: IMAP/SMTP, OAuth (Google/Microsoft), folders, drafts, attachments |
| `src/harness/chat` | 65 | Streaming turns, tool-call parsing, web turn skip logic, message output |
| `src/harness/storage` | 60 | SQLite stores: conversations, messages, memories, preferences, MCP, dictation audio |
| `src/harness/platform` | 50 | OS integration, updates, window activation, mailbox |
| `src/harness/inbound` | 39 | Gateway, plugin client, Discord/Slack events, inbound requests |
| `src/harness/link` | 34 | Phone/companion pairing (QR code + encrypted sync) |
| `src/harness/speech` | 24 | Dictation, Whisper transcription, audio playback |
| `src/harness/attachments` | 22 | PDF, DOCX, mail, spreadsheet, and text document import |
| `src/extensions` | 13 | Discord (9) and Slack (4) extensions |
| `src/harness/workflows` | 4 | Workflow automation |

## 4. Screen Inventory (Observed)

| ID | Scene Path | Title / Purpose | Key Sub-features |
| --- | --- | --- | --- |
| S01 | `scenes/conversation` (122 files) | Primary Chat Workspace | Empty greeting (2-weight lead/key word), starter chips, streaming markdown/code/math/tables, thinking glyph (12-dot 3D formation), tool activity cards, answer sources, chess board card, email/skill draft cards, follow-up button, sidebar (308px / 60px rail), search, pin/rename/delete/multi-select, activity dot (generating/completed/failed), model picker, first-chat tour |
| S02 | `scenes/images` (10 files) | Image Generation Studio | Mode selector, prompt composer, aspect/model picker, shimmer generation tiles, photo viewer, lightbox, export |
| S03 | `scenes/mail` (18 files) | Mail Client | Folder sidebar, thread list, reader pane, native composer, attachment preview, AI draft/reply chat, Google/Microsoft OAuth + IMAP/SMTP connection setup, recovery |
| S04 | `scenes/recording` (8 files) | Voice Recording & Transcribe | Input device selector, live waveform & timeline, Whisper transcription, speaker diarization, local AI summary, export |
| S05 | `scenes/dictation_overlay` (7 files) | Floating Dictation Pill | Live voice pill with 4-spot animated gradient blob, bar peaks, audio library, refinement, hotkey preferences |
| S06 | `scenes/slides` (3 files) | Slides / Presentations | Slide deck workspace, live preview, outline editor, HTML/PDF export |
| S07 | `scenes/browser` (3 files) | Built-in Browser Stage | Driver controls, page preview stage, driving animation |
| S08 | `scenes/smart_cursor` (4 files) | Smart Cursor Assistant | Context listening ring, quick action turns, action history |
| S09 | `scenes/onboarding` (13 files) | First-Run Onboarding | Welcome, benefits carousel, phone link step, model picker/download ring, preparation animation, "continue without model" |
| S10 | `scenes/settings` (24 files) | Settings Overlay & Window | General, Appearance & Fonts (Inter/Figtree/Literata/Young Serif/OpenDyslexic, Light/Dark/System, Reduce Motion), Models & Cloud (OpenAI/Anthropic/Gemini/Ollama/Custom), Voice & Custom Voices, Dictation, Memories (with editor & scope), Skills, Local Agents, Bots, Channels, Connectors & MCP Servers, Mail Connections, Extensions (Discord/Slack), Link / Pairing (QR), Tool Permissions & Approval Levels, Smart Cursor, Data & Backup, Diagnostics & Recovery, Usage |
| S11 | `model_manager` (9 files) | Model Manager | Installed/catalog models, HuggingFace import/search, compatibility check, assembly ring progress animation |
| S12 | `components/chess` | Interactive Chess Widget | Full playable board with legal move dots, last move highlight, check pulse, ledger, warm wood palette |

## 5. External Integrations & Built-In Tools (Observed from `.rdata` URLs)

- **LLM APIs**: OpenAI (`https://api.openai.com`), Anthropic (`https://api.anthropic.com`), Google Gemini (`https://generativelanguage.googleapis.com`), local GGUF / Ollama-compatible.
- **Search & Knowledge**: DuckDuckGo (`https://api.duckduckgo.com/`), Wikipedia (`https://en.wikipedia.org/w/api.php`), RSS feeds (Ars Technica, etc.).
- **Weather & Markets**: Open-Meteo Forecast & Air Quality (`https://api.open-meteo.com/v1/forecast`, `https://air-quality-api.open-meteo.com/v1/air-quality`), CoinGecko (`https://api.coingecko.com/api/v3/simple/price`).
- **Media**: JustWatch GraphQL (`https://apis.justwatch.com/graphql`).
- **MCP Connectors**: Todoist (`https://ai.todoist.net/mcp`), GitHub Copilot (`https://api.githubcopilot.com/mcp/`), Cloudflare (`https://bindings.mcp.cloudflare.com/mcp`), Slack, Discord, custom HTTP/stdio MCP servers.
- **Mail OAuth**: Google OAuth2, Microsoft OAuth2, IMAP/SMTP.

## 6. Design System & Motion (Observed)

- **14 `:root` / `[data-theme]` blocks**, **1,453 unique CSS custom property assignments**, **177 `@keyframes`** extracted to `/home/ameya/fossai/analysis/css/`.
- Warm tactile paper light mode (`#DCDBD5` / `#ECEBE7` / `#F5F4F1` / `#252935` / `#7F75AE`) and deep obsidian dark mode (`#0D0E11` / `#17181D` / `#212329` / `#F1ECE1` / `#A79FD0`).
- Signature easing: `--loci-ease: cubic-bezier(.23, 1, .32, 1)`.
- Signature animations: 12-dot 3D orbital thinking formation (`loci-formation-0..11`), 4-spot liquid voice orb (`loci-lv-spot-1..4`), spring pen/mic hover micro-interactions, attach `+`→`×` 45° rotation, send/stop spring morph, streaming pulse dots, shimmer tiles, swarm animations, view transitions, reduced-motion override.

## 7. Database Schema (Observed)

57 unique tables extracted to `/home/ameya/fossai/analysis/schema_extracted.sql` (52 regular + 5 virtual), covering:
- `conversations`, `messages`, `message_parts`, `streams`, `checkpoints`, `run_parts`
- `drafts`, `draft_actions`, `draft_attachments`, `draft_preparations`
- `memories`, `memory_grams`, `memory_words`, `memory_vectors`, `memory_native_origins`
- `files`, `chunks`, `chunk_words`, `chunk_vectors`, `containers`, `memberships`, `roots`
- `mail_changes`, `mail_embedding_documents`, `mail_embedding_index`, `mail_embedding_vectors`, `folder_creations`
- `account`, `registrations`, `history`, `search`, `meta`, `tombstones`

## 8. Observations vs Inferences vs Unknowns

- **Observed**: Complete PE layout, crate/module tree (1,355 Loci modules), CSS tokens, 177 keyframes, SQLite DDL (56 tables), embedded third-party notices, and external URLs.
- **Inferred**: Exact proprietary GGUF/ECS kernel math in `.text` (183 MB machine code) is not decompiled line-by-line; instead, **fossai** targets Linux compatibility with Ollama / llama.cpp / OpenAI / Anthropic / Gemini / OpenAI-compatible backends plus an intelligent local fallback.
- **Unknown**: Exact server-side contracts for `https://askloci.ai/*` proprietary cloud relay and PostHog event payloads. In **fossai**, all storage and telemetry stay strictly local-first.
