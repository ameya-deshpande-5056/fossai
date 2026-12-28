# Loci (Windows v2.3.5 + Android v1.3.89) vs. `fossai` — Deep Parity Gap Analysis

> **Methodology**: Clean-room binary, resource, token, schema, and source-code audit combining REA static analysis (`readelf`, `nm`, `strings`, `apktool`, `jadx`, PE32/PE32+ header parsing, `.rdata` extraction, PNG/ICO/BMP header parsing) with `replica-diff/parity.py` scoring over a 98-row cross-platform matrix ([`replica/parity-matrix.csv`](file:///home/ameya/fossai/replica/parity-matrix.csv)).  
> **Date**: 2026-12-28

---

## 1. Executive Summary & Honest Parity Scores

Scored with [`parity.py`](file:///home/ameya/.gemini/config/skills/replica-diff/parity.py) (weights: `must=3`, `should=2`, `could=1`; credit: `yes=1.0`, `partial=0.5`, `no=0.0`; `skip` excluded):

| Scope | Score | Counted Features | Must-Haves Done | Verdict |
| --- | ---: | ---: | ---: | --- |
| **Unified (Windows + Android)** | **51.3 / 100** | 97 *(1 skipped)* | **16 / 26** | **Not shippable** (10 must-have gaps) |
| **Windows v2.3.5 only** | **58.3 / 100** | 79 *(1 skipped)* | **16 / 24** | **Not shippable** (8 must-have gaps) |
| **Android v1.3.89 only** | **52.2 / 100** | 43 *(1 skipped)* | **8 / 13** | **Not shippable** (5 must-have gaps) |

### Score by Area (Unified, Weakest First)

| Area | Score | Features | Key Deficit |
| --- | ---: | ---: | --- |
| Localization | **0.0** | 1 | Android ships 23 language splits; `fossai` is English-only |
| Settings & Privacy | **25.0** | 3 | Missing Bots/Channels tabs, Usage meter, granular tool approval enforcement |
| Inference Engine | **25.9** | 12 | One-shot CLI (no daemon), Q8_0-only Vulkan, no CUDA/LiteRT-LM/KV-snap/GBNF/SentencePiece/LoRA |
| Audio & Vision | **33.3** | 10 | External CLIs instead of embedded Whisper/Sortformer/Flux/ML Kit OCR/BlazeFace/Barhopper |
| Host Shell | **34.4** | 9 | No auto-updater, login item, `loci://` deep links, share target, Wayland global hotkeys |
| Tools & Search | **42.4** | 20 | Missing Calendar, Code index, Shell, Subagents, Deep Research, Structured Grounding, Exa, Device Control |
| Visual & Assets | **50.0** | 1 | Single purple `f` SVG vs multi-resolution monochrome mark (ICO 8 sizes / Android 432–512 px) |
| AppFunctions | **50.0** | 1 | Regex extractor vs on-device LLM extraction with exact quotes & line-range excerpts |
| Integrations | **55.6** | 4 | No local OpenAI/MCP Agent API server, no PSK-TLS/WebSocket/QR Link, partial Discord/Slack |
| Design System | **65.0** | 4 | `86 / 677` (`12.7%`) CSS vars, dark-mode color drift, `296px` vs `308px` sidebar |
| Storage & Memory | **66.7** | 9 | `15` tables vs `58` Windows tables, heuristic JS embeddings vs USE TFLite, no Bring Memories |
| Motion & Animation | **75.0** | 4 | `29 / 177` (`16.4%`) `@keyframes`; **ThinkingGlyph dots 6–12 have no keyframes** |
| Studios | **76.5** | 9 | Missing Recipes scene, Slide PDF export, browser driver swarm; Mail OAuth needs user ID |
| Core Chat | **80.0** | 10 | Missing Temporary Chat, inline Composer Focus/Reasoning/Length toggles, message branching |

> **Intentional exclusion (`skip`, unscored)**: PostHog telemetry (`269` refs + `6` SQLite telemetry tables in Windows; Firebase analytics explicitly disabled in Android manifest). Omitted in `fossai` for strict local-only privacy.

---

## 2. Byte-Level Binary Forensics

### 2.1 Source Artifacts in `source/`

| Artifact | Exact Size | SHA-256 (prefix) | Format |
| --- | ---: | --- | --- |
| `Loci-Setup-x64.exe` | `94,085,472` B | `38f5febc18cfa73b…` | PE32 GUI x86 (`0x14c`), NSIS-3 Unicode, 5 sections (`.text`, `.rdata`, `.data`, `.ndata`, `.rsrc`) |
| `Loci-Private-Offline-AI_1.3.89_apkcube.apks` | `60,980,028` B | `12b436b19544a6b3…` | ZIP bundle (`STORE`), 30 entries: `base.apk` + `split_config.arm64_v8a.apk` + 23 locale splits + 3 density splits (`tvdpi`, `xhdpi`, `xxxhdpi`) |

### 2.2 Extracted Windows PE Binaries (`extracted/`)

| Binary | Size | Arch / Format | Entry RVA | Key Sections |
| --- | ---: | --- | --- | --- |
| `loci-app.exe.new` | `257,475,856` B | PE32+ x64 (`0x8664`), 7 sections | `0xad44418` | `.text` 182.98 MB, `.rdata` 65.57 MB, `.data` 896 KB, `.pdata` 7.18 MB, `.tls` 5 KB, `.rsrc` 58 KB, `.reloc` 770 KB |
| `loci-launcher.exe` | `377,616` B | PE32+ x64, 9 sections | `0x279e0` | `.text` 223 KB, `.rdata` 89 KB, `.rsrc` 30 KB (updater/launcher shim) |
| `vulkan-1.dll` | `1,729,464` B | PE32+ DLL x64, 11 sections | `0x1440` | `.text` 1.27 MB, `.rdata` 372 KB |

**Windows `.rdata` stats**: `308,614` ASCII strings (`len 6..180`). Notable keyword counts:
`mcp` (727), `posthog` (269), `qwen` (257), `gemma` (234), `F32` (175), `F16` (172), `flux` (100), `cuda` (86), `vulkan` (86), `lfm` (69), `llama` (64), `whisper` (63), `nemotron` (60), `askloci.ai` (39), `Q8_0` (30), `mistral` (29), `Q4_K_M` (26), `BF16` (26), `MXFP4` (22), `sortformer` (18), `duckduckgo` (17), `slack.com` (11), `justwatch` (10), `open-meteo` (9), `mmproj` (8), `cloudflare` (8), `phi-` (7), `coingecko` (6), `discord.com` (4), `todoist` (2), `deepseek` (2), `githubcopilot` (1).

### 2.3 Extracted Android Package (`base.apk` + `split_config.arm64_v8a.apk`)

- **Manifest**: `package="app.lociai.loci"`, `versionCode=98`, `versionName="1.3.89"`, `minSdkVersion=28`, `targetSdkVersion=36`, `compileSdkVersion=36`.
- **Application wrapper**: `com.pairip.application.Application` (Play Integrity / licensing check `com.android.vending.CHECK_LICENSE`).
- **Analytics flags**: `firebase_analytics_collection_enabled=false`, `google_analytics_adid_collection_enabled=false`, `google_analytics_automatic_screen_reporting_enabled=false`, `google_analytics_default_allow_ad_personalization_signals=false`, `google_analytics_default_allow_ad_storage=false`, `google_analytics_default_allow_ad_user_data=eu_consent_policy`.
- **Permissions**: `INTERNET`, `RECORD_AUDIO`, `READ_CALENDAR`, `WRITE_CALENDAR`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `RUN_USER_INITIATED_JOBS`, `RECEIVE_BOOT_COMPLETED`, `POST_NOTIFICATIONS`, `ACCESS_NETWORK_STATE`, `ACCESS_COARSE_LOCATION`, `ACCESS_FINE_LOCATION`, `CAMERA`, `WAKE_LOCK`, `CHECK_LICENSE`.
- **Components**:
  - `MainActivity` (`loci://`, `https://askloci.ai/link`, `@xml/shortcuts` with `new_chat` → `loci://compose` and `voice` → `loci://voice`).
  - `ShareTargetActivity` (`ACTION_SEND` for `text/plain` and `image/*`).
  - `LlamaInferenceService` running in isolated `:inference` process (`stopWithTask="false"`).
  - `ModelDownloadUidtJobService` (`BIND_JOB_SERVICE`, User-Initiated Data Transfer).
  - `GenerationForegroundService` (`foregroundServiceType="shortService"`).
  - `LociAppFunctionService` (`BIND_APP_FUNCTION_SERVICE`, `loci_app_functions_v1.xml` & `loci_app_functions.xml`).
- **UI Framework**: Jetpack Compose + Material 3 + Navigation Compose + Hilt + Room + DataStore + CameraX + WorkManager.
- **String Resources**: `1,725` total (`1,658` app-owned), top prefixes: `home` (300), `prompt` (270), `settings` (202), `picker` (157), `onboarding` (125), `vm` (79), `link` (72), `import` (62), `calendar` (52), `voice` (46), `catalog` (32), `pipeline` (25), `chat` (22), `memory` (21), `assistants` (20), `runtime` (19), `diag` (18), `markdown` (15), `memories` (15), `notice` (14), `temporary` (14).
- **Locale Splits (23)**: `ar`, `de`, `en`, `es`, `et`, `fi`, `fr`, `hi`, `hu`, `in`, `it`, `ja`, `ko`, `ms`, `nl`, `pl`, `pt`, `ru`, `sv`, `th`, `tr`, `uk`, `vi`, `zh`.

#### Android ARM64 Native Libraries (24 `.so`, `93.66 MB` unpacked)

| Library | Exact Size | Purpose |
| --- | ---: | --- |
| `liblitertlm_jni.so` | `26,626,608` B | LiteRT-LM runtime (links `GLESv3`, `EGL`, `libGemmaModelConstraintProvider.so`; 24 JNI exports) |
| `libmlkit_google_ocr_pipeline.so` | `11,064,544` B | Offline Google ML Kit OCR pipeline |
| `libmlkitcommonpipeline.so` | `10,989,136` B | ML Kit shared vision pipeline |
| `libmediapipe_tasks_jni.so` | `10,533,648` B | MediaPipe Tasks JNI |
| `libface_detector_v2_jni.so` | `8,520,960` B | BlazeFace on-device face/contour detector |
| `libbarhopper_v3.so` | `4,946,720` B | Offline QR & barcode scanner |
| `libGemmaModelConstraintProvider.so` | `4,811,336` B | Gemma constrained decoding provider |
| `libllama.so` | `3,656,400` B | `llama.cpp` core |
| `libloci_llama_jni.so` | `1,649,304` B | Custom Loci JNI bridge (36 JNI exports — see §6) |
| `libmtmd.so` | `1,346,808` B | Multimodal vision projector (`mmproj`) |
| `libc++_shared.so` | `1,292,904` B | C++ shared runtime |
| `libggml-cpu-android_armv{8,9}.*.so` (×7) | `7,438,312` B | Multi-ISA SIMD backends (`armv8.0_1`, `8.2_1`, `8.2_2`, `8.6_1`, `9.0_1`, `9.2_1`, `9.2_2`) |
| `libggml-base.so` + `libggml.so` | `726,976` B | GGML base & dispatcher |
| Others (4 small JNI helpers) | `51,048` B | `graphics.path`, `datastore_shared_counter`, `image_processing_util_jni`, `surface_util_jni` |

#### Bundled Android ML Assets (`base.apk/assets/`, excluding PDFBox CMaps)
- `embedding/universal_sentence_encoder.tflite` (`6,120,274` B)
- `mlkit_label_default_model/mobile_ica_8bit_with_metadata_tflite` (`3,042,638` B)
- `models_bundled/contours.tfl` (`1,124,144` B), `LMprec_600.emd` (`1,078,354` B), `fssd_medium_8bit_v5.tflite` (`613,352` B), `blazeface.tfl` (`347,928` B), `fssd_25_8bit_v2.tflite` (`232,096` B), joy/eye `.emd`
- `mlkit_barcode_models/barcode_ssd_mobilenet_v1_dmp25_quant.tflite` (`390,456` B), `oned_feature_extractor_mobile.tflite` (`276,552` B), `oned_auto_regressor_mobile.tflite` (`213,880` B)
- `mlkit-google-ocr-models/` — Aksara layout GCN, Latin CTC conv/LSTM, TFLite langid, RPN text detector, script segmenter

### 2.4 `fossai` Installed ELF64 Binaries

| Binary | Size | Format | Role |
| --- | ---: | --- | --- |
| `fossai-desktop` | `27` KB | ELF64 PIE x86-64 | GTK3 + WebKitGTK 4.1 + Ayatana AppIndicator3 shell |
| `fossai-hotkey` | `17` KB | ELF64 PIE x86-64 | X11 `XGrabKey` daemon (`Ctrl+Shift+Space`, `Ctrl+Shift+K`) |
| `fossai-infer` | `309` KB | ELF64 PIE x86-64 | C++20 + OpenMP + Vulkan quantized GGUF engine (`2,980` LOC) |

Total `fossai` source code audited (excl. `vendor/`): **`12,122` lines** across `src/`, `server/`, `native-engine/`, `native-shell/`.

---

## 3. Pixel-by-Pixel, Token-by-Token & Motion-by-Motion Diff

### 3.1 Icons & Brand Assets

| Asset | Dimensions & Color Format | Notes |
| --- | --- | --- |
| Windows `Loci-414b079a390aeaff.ico` | 8 embedded PNG layers: `16×16`, `20×20`, `24×24`, `32×32`, `40×40`, `48×48`, `64×64`, `256×256` (all 32bpp RGBA) | Sharp native icon at every DPI |
| Windows `modern-wizard.bmp` | `164×314` 4bpp (`26,494` B) | NSIS installer sidebar |
| Android `loci_launcher_mark_layer.png` (light & night) | `432×432` 8-bit indexed (`6,208` / `6,207` B) | Adaptive icon foreground |
| Android `loci_mark.png` (light & night) | `512×512` 8-bit indexed (`8,625` / `8,621` B) | Monochrome mark (`#f1ece1` / `#17181d`) |
| `fossai.svg` | `128×128` vector SVG (`509` B) | Purple rounded-square `#A79FD0→#6E62B8` with white lowercase `f` |

**Gap**: `fossai` uses a single SVG instead of multi-resolution PNG/desktop icons with light/dark adaptive variants. (Brand difference is intentional for clean-room rebrand.)

### 3.2 Color & CSS Design Token Diff

- **Loci Windows** (`theme_blocks.css` + `loci_tokens_full.css`): **`677`** unique CSS custom properties across 14 `:root`/`[data-theme]` blocks.
- **Loci Android** (`res/values/colors.xml` + `values-night/colors.xml`): `loci_icon_face` (`#f1ece1` light / `#17181d` dark), `loci_ink` (`#0e1113`), `loci_mark_ink` (`#17181d` light / `#f1ece1` dark), `loci_system_accent` (`#f1ece1`).
- **`fossai`** (`src/styles/tokens.css`): **`86`** unique CSS custom properties (**12.7%** token coverage).

Exact mismatches found between `fossai` dark mode and Loci Windows dark mode:

| CSS Variable | `fossai` Value | Loci Windows Value |
| --- | --- | --- |
| `--loci-accent-ink` | `#17181D` | `#FFFFFF` |
| `--loci-status-green` | `#4CC37A` | `#3F9A63` |
| `--loci-text-secondary` | `#A6A094` | `#9B968A` |
| `--loci-text-tertiary` | `#847F76` | `#77736B` |
| `--loci-inverse-text-secondary` | `rgb(23 24 29 / 0.72)` | `rgb(23 24 29 / 0.7)` |
| `--loci-lift` | `rgb(0 0 0 / 0.56)` | `rgb(0 0 0 / 0.6)` |
| `--loci-scrim-dialog` | `rgb(0 0 0 / 0.52)` | `rgb(20 18 16 / 0.32)` |
| `--loci-scrim-strong` | `rgb(0 0 0 / 0.72)` | `rgb(18 16 14 / 0.5)` |
| `--loci-table-stripe` | `rgb(241 236 225 / 0.03)` | `rgb(241 236 225 / 0.025)` |
| `--loci-glass-blur` | `blur(18px) saturate(1.4)` | `none` |
| `--loci-glass-material` | `rgb(33 35 41 / 0.78)` | `var(--loci-bg-card)` |
| `--loci-z-popover` | `100` | `10` |
| `--loci-z-panel` | `200` | `20` |
| `--loci-sidebar-width` | `296px` | `308px` *(documented)* |

### 3.3 Motion & Keyframes Diff (Critical Bug Found)

- **Loci Windows**: **`177`** `@keyframes` in `analysis/css/keyframes.txt`.
- **`fossai`**: **`29`** `@keyframes` across `motion.css` + `app.css` (**16.4%** coverage).
- **Concrete bug verified in [`ThinkingGlyph.tsx`](file:///home/ameya/fossai/src/components/ThinkingGlyph.tsx) + [`motion.css`](file:///home/ameya/fossai/src/styles/motion.css)**:
  - `ThinkingGlyph.tsx` renders **12** `<span className="loci-thinking-dot" />` elements.
  - `motion.css` ONLY defines `loci-formation-0` through `loci-formation-4` (and `loci-formation-tint-0..4`) — **5 of the 12 dots!**
  - Dots 6–12 have **no `animation-name`**, so they sit stacked at the center of the glyph. This is visually confirmed in [`replica/screens/fossai-final.png`](file:///home/ameya/fossai/replica/screens/fossai-final.png) (`1320×840`, 8-bit RGB).

---

## 4. Database Schema Parity

| Platform | Engine | Tables | Notable Tables Missing in `fossai` |
| --- | --- | ---: | --- |
| **Windows v2.3.5** | SQLite | **58** *(extracted from `.rdata`)* | `checkpoints`, `streams`, `run_parts`, `drafts`, `draft_actions`, `draft_attachments`, `draft_preparations`, `native_send_attempts`, `pending_hf`, `chunks`, `chunk_words`, `chunk_vectors`, `containers`, `memberships`, `roots`, `mail_changes`, `mail_embedding_*`, `folder_creations`, `memory_grams`, `memory_meta`, `memory_native_origins`, `memory_text_scrubbed`, `memory_vector_*`, `tombstones`, `rebuild*`, `telemetry_*` (6) |
| **Android v1.3.89** | Room SQLite (`LociDatabase_Impl`) | **6** | `temporary_chat_purges`, `link_conversation_mirror_sources`, `downloaded_models` *(mapped partially in `fossai` settings)* |
| **`fossai`** | `node:sqlite` + FTS5 | **15 + FTS5** | `meta`, `conversations`, `messages`, `message_parts`, `memories`, `skills`, `agents`, `mcp_servers`, `files`, `images`, `mail_accounts`, `mail_messages`, `recordings`, `slide_decks`, `smart_cursor_history`, `settings`, `fts_messages` (with AI/AD/AU triggers) |

---

## 5. Architecture & Module Gap Breakdown

### 5.1 Windows `loci-app.exe.new` (1,355+ Rust Modules)
- `src/engine/` (**162**): `engine-core` (34), `vulkan` (22), `cpu-fast` (16), `model-whisper` (10), `cuda` (9), `kernels` (8), `learn` (7 — LoRA training/export), `chat-templates` (7), `model-sortformer` (7), `model-catalog` (7), `model-flux` (5), `tokenizer` (5), `model-file` (5), `runtime` (5), `arch` (4), `cpu-fast-x86` (2), `gguf` (2), `logger` (2), `quant` (2), `mmap` (1), `grammar` (1), `ecs` (1).
- `src/ui/scenes/` (**217**): `conversation` (124), `settings` (24), `mail` (17), `onboarding` (12), `images` (9), `recording` (7), `dictation_overlay` (6), `smart_cursor` (3), `browser` (2), `slides` (2), **`recipes` (1 — previously undocumented!)**.
- `src/harness/` (**657**): `crucible` (164 — previously understated as 78!), `tools` (129), `mail` (73), `chat` (58), `platform` (48), `storage` (43), `inbound` (39), `link` (33), `speech` (26), `attachments` (20), `telemetry` (10), `workflows` (4 — Deep Research), `inference` (2), `model_manager` (2).
- `src/extensions/` (**15**): Discord (10 incl. audio/voice/slack/profile/tools), Slack (5).
- `vendor/` (**119**): `loci-dioxus-desktop` (44), `loci-dioxus-core` (39), `loci-rig-agent` (23), `loci-rig-core` (13).

### 5.2 Key Functional Gaps vs. `fossai`

1. **Inference Runtime (Both Platforms)**:
   - `fossai-infer` passes all **26 GGML quantization formats** in `--self-test` (`iq4_nl_err: 5.96e-07`, `q4_K_err: 1.67e-06`, `q6_K_err: 9.54e-07`).
   - **Critical gap**: `server/providers.mjs` invokes `fossai-infer --run-gguf` **one-shot per message** (512 tok cap, 180 s timeout) — no persistent loaded daemon, no streaming IPC, cold reload every turn.
   - **Missing Android `libloci_llama_jni.so` capabilities** (36 JNI exports): `nativeCreateWithMemoryBudget`, `nativeCanRewindPrefix`, `nativeCanResume`/`nativeResumeGeneration`, `nativePushKvSnapshot`/`Pop`/`SaveConversationKvState`/`RestoreConversationKvState`, `nativeShedContext`/`RestoreContext`/`ResidencyStats`, `nativePrefillProgress`/`PromotePrefill`, `nativeRenderChat`, live `nativeGenerateWithImage`.
   - **Missing Windows engine capabilities**: CUDA backend (9 modules), full Vulkan op coverage (22 modules vs `Q8_0`-only), GBNF grammar (`src/engine/grammar`), MiniJinja templates (7 modules), SentencePiece tokenizer (`▁`), LoRA adapter training/loading (`src/engine/learn`, 7 modules).
2. **Tools & Workflows**:
   - `fossai` implements **7** built-in tools (`web_search`, `wikipedia`, `weather`, `crypto`, `calculator`, `web_fetch`, `chess`) + MCP client.
   - **Missing from Windows (`129` tool modules)**: `calendar`, `code`/`code_index`, `shell`/`background`, `device/{apps,control,files,status}`, `scheduled_tasks`, `day_plan`, `subagents`, `places`, `units`, `scratchpad`, `video_creation`, `nudges`, `consent_gate`, `structured_grounding` (13 modules: finance/sports/standings/holidays/transport/entertainment/zones), `search_engine/exa`, `browser/chat/swarm`, `slide_deck/pdf/fonts`, `workflows/research` (4-module Deep Research supervisor).
   - **Missing from Android**: Native Calendar read/write/verify/undo/dedup/recovery workflow (52 strings + `READ_CALENDAR`/`WRITE_CALENDAR`).
3. **AppFunctions & Document Intelligence (Android)**:
   - Android `loci_app_functions.xml` strictly mandates: opaque `document_id` (8–128 chars), max 64 KiB JSON response, **exact source quotes & derived line ranges**, untrusted-data framing, and local-model extraction (returning `null` + `issues` for missing fields).
   - `fossai` exposes `/api/appfunctions/documents`, `/api/appfunctions/summarize`, and `/api/documents/invoice` — **but** `server/invoice.mjs` is regex-based and lacks exact source-quote line-range provenance and 64 KiB bounds.
4. **Link / Companion Sync (Both Platforms)**:
   - Windows (`src/harness/link/`, 33 modules): **PSK-TLS listener/server**, **WebSocket transport**, **encrypted rendezvous relay**, **read-only conversation mirror with grants**, **QR enrollment**.
   - Android (72 `link_*` strings): QR scanner + manual code pairing + read-only copy disclosure + remote model invocation on desktop host.
   - `fossai` (`server/relay.mjs`): Basic HMAC-SHA256 LAN push/message relay (52 lines).
5. **Local Agent API & Extensions (Windows)**:
   - Windows (`src/harness/inbound/`, 39 modules): Local OpenAI-compatible + MCP + HTTP Agent API with structured `extract/{evidence,report,table}`.
   - `fossai` (`server/bot-gateway.mjs`, 51 lines): Minimal webhook verification/event intake only (missing Discord/Slack voice/audio/formatting bots).
6. **Settings & Composer UX**:
   - `fossai` has **14** Settings tabs (`SettingsModal.tsx`); missing `Voice & Custom Voices`, `Dictation Controls`, `Bots`, `Channels`, `Smart Cursor Controls/History`, `Bring Memories`, `Login Item`, `App Update`, `Usage`, `Recovery`, `Feedback`, `Help`.
   - Android prefs `focusMode`, `reasoningLevel`, `responseLength` are wired in `SettingsModal.tsx` and `server/providers.mjs`, **not** exposed as quick toggles in `Composer.tsx`.
   - **Temporary Chat** (Android `temporary_chat_purges`) is absent.

---

## 6. Discrepancies Found in Existing `replica/` Docs

1. **`replica/features.csv`** is stale: only 40 rows (38 marked `done`), missing Android-exclusive features, Recipes, Deep Research, Calendar, KV-cache snapshots, CUDA, LoRA, Agent API, and 23 locales. Use [`replica/parity-matrix.csv`](file:///home/ameya/fossai/replica/parity-matrix.csv) (98 rows) as the updated source of truth.
2. **`replica/recon.md`** understated `src/harness/crucible` as 78 modules (actual `.rdata` count: **164**), omitted `src/ui/scenes/recipes/`, `src/harness/telemetry/`, `src/harness/inbound/agent_api/`, and reported 56 SQLite tables (actual extracted `CREATE TABLE` count: **58**).
3. **`replica/recon.md` / `features.csv`** claimed sidebar width `308px`; actual `fossai` CSS (`--loci-sidebar-width`) is **`296px`**.
4. **`replica/features.csv`** marked `F06` (12-dot orbital Thinking Formation glyph) as `done` citing `loci-formation-0..11`; actual `src/styles/motion.css` only includes **`loci-formation-0..4`**.

---

## 7. Prioritized Remediation Roadmap

### P0 — Close the 10 Remaining Must-Have Gaps
1. **Persistent `fossai-infer` daemon** (stdin/stdout or Unix socket JSON-RPC streaming server) to eliminate per-turn model reloads and remove the 512-token / 180 s cap.
2. **Fix `ThinkingGlyph` animation**: restore `loci-formation-5..11` and `loci-formation-tint-5..11` keyframes from `analysis/css/thinking_formations.css` into `src/styles/motion.css`.
3. **Align dark-mode design tokens** (`--loci-accent-ink`, `--loci-status-green`, `--loci-text-secondary`, `--loci-text-tertiary`, `--loci-scrim-*`, `--loci-sidebar-width`) and expand token coverage beyond 86 vars.
4. **Add SentencePiece (`▁`) tokenizer** + per-architecture RoPE (`NEOX` vs `NORM`) gating to `fossai-infer`.
5. **Expand Vulkan offload** beyond `Q8_0` decode (`Q4_K`, `Q6_K`, `F16` + attention/norm kernels).
6. **Upgrade AppFunctions** (`/api/documents/invoice`, `/api/appfunctions/summarize`) to return LLM-grounded quotes + line ranges + 64 KiB cap.
7. **Enforce granular per-tool approval levels** in `server/index.mjs` + `server/tools.mjs`.
8. **Bundle/automate offline STT & OCR** integration (first-run setup for `whisper.cpp` + `tesseract` / PP-OCR).
9. **Polish Mail Client** OAuth2 setup UX & IMAP/SMTP sync reliability.

### P1 — High-Value Should-Have Parity
10. **Temporary Chat mode** (auto-purge SQLite table + Composer toggle) & **inline Composer Focus / Reasoning / ResponseLength pills**.
11. **Persistent KV-cache snapshots** & **prefix rewind / resumable generation** in `fossai-infer`.
12. **GBNF grammar decoding** + **MiniJinja chat template engine**.
13. **Calendar integration** (CalDAV / `.ics` / local event ledger with verify/undo/dedup).
14. **Local OpenAI-compatible + MCP Agent API server** (`/v1/chat/completions`, `/v1/models`, `/mcp`).
15. **Link QR pairing + PSK-TLS/WebSocket** + read-only conversation mirror grants.
16. **Code index, Shell (sandboxed), Subagents, and Deep Research supervisor workflow**.
17. **i18n framework** supporting multi-language locales (starting with English + top Android splits).
18. **Linux packaging polish**: `.desktop` actions (`New Chat`, `Voice Chat`), `loci://` / `fossai://` URI handler, Wayland portal global shortcuts, and auto-updater.

### P2 — Could-Have & Long-Tail
- Recipes scene & export, Slide Deck PDF export, Usage meter card, Bring Memories import, legacy attachment formats (`.msg`/`.ppt`/`.webarchive`), On-device LoRA (`src/engine/learn`), CUDA backend, webcam/QR/face detection, custom voice cloning, full Discord/Slack voice bots.

---

## 8. Observations vs. Inferences vs. Unknowns

- **Observed**: All PE32/PE32+ headers/sections/hashes, APK manifest/permissions/components/splits, 24 ARM64 `.so` sizes & `DT_NEEDED`, 36 `libloci_llama_jni.so` JNI exports, 24 `liblitertlm_jni.so` JNI exports, 6 Android Room tables, 58 Windows SQLite tables, `308,614` `.rdata` strings, exact module counts, `677` vs `86` CSS tokens, `177` vs `29` `@keyframes`, `ThinkingGlyph` 5/12 bug, `fossai-infer --self-test` results, `12,122` `fossai` LOC.
- **Inferred**: Exact proprietary kernel algorithms inside `loci-app.exe.new` `.text` (183 MB) and `liblitertlm_jni.so` (26.6 MB) were not decompiled instruction-by-instruction. Exact Windows sidebar width (`308px`) was taken from earlier CSS extraction notes since the compiled stylesheet minifies layout rules dynamically.
- **Unknown**: Server-side implementation of `https://askloci.ai/*` relay/link endpoints and PostHog event schemas. JADX decompilation of `base.apk` was cancelled at 95% after all 24 `com.mwaldman.loci.*` core classes (incl. `MainActivity`, `ShareTargetActivity`, `LociDatabase_Impl`, `NativeLlamaBridge`) were already extracted.
