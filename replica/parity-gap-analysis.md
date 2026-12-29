# Loci (Windows v2.3.5 + Android v1.3.89) vs. `fossai` — Forensic Parity Gap Analysis

> **Methodology**: Clean-room, evidence-first forensic audit directly inspecting the installation binaries in [`source/`](file:///home/ameya/fossai/source), extracted Windows PE32/PE32+ binaries and installer scripts in [`extracted/`](file:///home/ameya/fossai/extracted), decoded Android split APKs (`apktool` + `jadx` + `nm -D` on all ARM64 `.so` libraries), CSS/motion/icon assets byte-for-byte & pixel-by-pixel, and every backend/frontend source file in `fossai` (`15,416` LOC across `src/`, `server/`, `native-engine/`, `native-shell/`). Scored strictly with [`replica-diff/parity.py`](file:///home/ameya/.gemini/config/skills/replica-diff/parity.py) over the 98-row matrix in [`replica/parity-matrix.csv`](file:///home/ameya/fossai/replica/parity-matrix.csv).  
> **Updated**: 2026-12-29 *(forensic re-audit — corrects 17 overstated `yes` claims and several binary/locale/table miscounts in the prior report)*

---

## 1. Executive Summary & Honest Parity Scores

Scored with [`parity.py`](file:///home/ameya/.gemini/config/skills/replica-diff/parity.py) (`must=3`, `should=2`, `could=1`; `yes=1.0`, `partial=0.5`, `no=0.0`; `skip` excluded):

| Scope | 2026-12-28 Baseline | Prior Unaudited Claim | **2026-12-29 Verified** | Must-Haves Done | Counted Features |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Unified (Windows + Android)** | 51.3 / 100 | ~~87.2 / 100~~ | **78.3 / 100** | **21 / 26** | 97 *(1 skipped)* |
| **Windows v2.3.5** | 58.3 / 100 | ~~89.9 / 100~~ | **81.9 / 100** | **21 / 24** | 79 *(1 skipped)* |
| **Android v1.3.89** | 52.2 / 100 | ~~86.6 / 100~~ | **80.6 / 100** | **11 / 13** | 43 *(1 skipped)* |

**Verified status breakdown**: **60 `yes`**, **27 `partial`**, **10 `no`**, **1 `skip`** (98 rows total).  
**Shippability verdict**: **Not shippable yet** — **5 must-have features are `partial`** (AppFunctions, Whisper, Offline OCR, Vulkan GPU ops, Mail Client).

### Score by Area (Unified, Weakest First)

| Area | Prior Claim | **Verified** | Features | Root Cause of Gap |
| --- | ---: | ---: | ---: | --- |
| Audio & Vision | 38.9 | **38.9** | 10 | External CLIs/optional weights instead of bundled Whisper/Sortformer/Flux/ML Kit `.tflite`/`.so` & CameraX |
| AppFunctions | ~~100.0~~ | **50.0** | 1 | `listApprovedDocuments` lacks approval gate; `summarizeDocument` slices first 3 lines (no LLM/coverage); `extractInvoice` is regex-only |
| Localization | ~~100.0~~ | **50.0** | 1 | `locales.ts` has 11–23 keys/locale and **`t()` is never called in `src/`** (Android ships 4 full locales of 1,644–1,851 strings) |
| Inference Engine | ~~77.8~~ | **70.4** | 12 | No CUDA/LiteRT-LM; Vulkan is `Q8_0` only; KV snapshots are in-memory only; lacks cancellation epochs & speculative prefill |
| Tools & Search | ~~100.0~~ | **74.2** | 20 | `Deep Research`, `Subagents` & `Video` are stubs; `grounding` only covers 2/7 domains; `shell` isn't sandboxed & ignores `ask`; `code_index` is regex; `scheduled_tasks` has no runner |
| Integrations | ~~88.9~~ | **77.8** | 4 | Link `qrSvg` is a **non-scannable hash grid** with no `/ws/link` WebSocket server; Discord/Slack lacks voice/audio bots |
| Studios | ~~88.2~~ | **85.3** | 9 | Slides PDF strips non-ASCII & uses built-in Helvetica (not embedded fonts); Mail OAuth & Browser Stage gaps |
| Host Shell | ~~93.8~~ | **87.5** | 9 | `checkForUpdates()` is a hardcoded stub (`updateAvailable: false`); Wayland global hotkeys unimplemented |
| Storage & Memory | 88.9 | **88.9** | 9 | Heuristic JS embeddings vs USE TFLite; legacy `.msg`/`.ppt`/`.webarchive` parsers missing |
| Design System | ~~100.0~~ | **90.0** | 4 | All 677 token names present, **but 13 light-mode / `:root` values still differ** from `loci_tokens_full.css` |
| Motion & Animation | ~~100.0~~ | **90.0** | 4 | All 177 names declared (+1 stray `library`), **but 8 are `opacity 0->1` placeholders and only `49/178` (`27.5%`) are referenced in `src/`** |
| Core Chat | 92.0 | **92.0** | 10 | Full message branching UI & onboarding phone-link carousel polish |
| Visual & Assets | 100.0 | **100.0** | 1 | Clean-room multi-DPI PNGs (`16..256`), 8-layer `fossai.ico`, 512px light/dark marks, 432px launcher icons |
| Settings & Privacy | 100.0 | **100.0** | 3 | Tool approvals UI, Bots & Channels panel, Usage meter (PostHog intentionally `skip`ped) |

> **Intentional exclusion (`skip`, unscored)**: Consent-gated PostHog telemetry (`269` refs + `6` telemetry SQLite tables in Windows; Firebase analytics explicitly disabled in Android manifest).

---

## 2. Byte-Level Binary Forensics

### 2.1 Source Artifacts in `source/`

| Artifact | Exact Size | Full SHA-256 | Format & Compression |
| --- | ---: | --- | --- |
| `Loci-Setup-x64.exe` | `94,085,472` B | `38f5febc18cfa73b041ce384f7185aee5632d68bfa08cfdf7be9abcc59b06fbe` | PE32 GUI x86 (`0x14c`), NSIS-3 Unicode, ImageBase `0x400000`, EntryRVA `0x358d`, Timestamp `1741475120` |
| `Loci-Private-Offline-AI_1.3.89_apkcube.apks` | `60,980,028` B | `12b436b19544a6b354774a93576e1f192b2e9a2d1db270a5a1926f09802183c3` | ZIP bundle: 30 entries — `APKCube.txt` (`STORE`/method `0`), **all 29 `.apk` splits `DEFLATE`/method `8`** *(corrects prior doc claiming `STORE`)* |

### 2.2 Windows PE32 / PE32+ Section Tables (`extracted/`)

| Binary | Size (B) | Full SHA-256 | Arch / ImageBase / EntryRVA | Exact Section Layout |
| --- | ---: | --- | --- | --- |
| `Loci-Setup-x64.exe` | `94,085,472` | `38f5febc…cc59b06fbe` | `0x14c` (32-bit) / `0x400000` / `0x358d` | `.text` 27,136 B, `.rdata` 5,632 B, `.data` 1,536 B (vsize 174,104 B), `.ndata` 0 B (vsize 163,840 B), `.rsrc` 32,768 B |
| `loci-app.exe.new` | `257,475,856` | `412b84484a217667c4f82842a423592cce483671fa31e337629dba0eb8dc528d` | `0x8664` (64-bit) / `0x140000000` / `0xad44418` | `.text` 182,984,192 B, `.rdata` 65,568,256 B, `.data` 896,512 B, `.pdata` 7,176,704 B, `.tls` 5,120 B, `.rsrc` 58,368 B, `.reloc` 770,048 B |
| `loci-launcher.exe` | `377,616` | `c7218c1eba9e6fca0bc7a166b6bcef4e6d3b7381a57111753e152d8e6c02430a` | `0x8664` (64-bit) / `0x140000000` / `0x279e0` | 9 sections: `.text` 223,232 B, `.rdata` 89,088 B, `.data` 3,072 B, `.pdata` 11,264 B, `.fptable` 512 B, `.tls` 512 B, `_RDATA` 512 B, `.rsrc` 30,208 B, `.reloc` 2,560 B |
| `vulkan-1.dll` | `1,729,464` | `e1fcfc9489beefa6a6d9d11d6c7517f6a2b7f16e0d3fb8f4103bee0210f314a3` | `0x8664` (64-bit) / `0x180000000` / `0x1440` | 11 sections: `.text` 1,266,176 B, `.rdata` 371,712 B, `.data` 5,120 B, `.pdata` 45,568 B, `.idata` 6,144 B, `.gehcont` 512 B, `.gfids` 11,264 B, `.00cfg` 512 B, `.fptable` 1,024 B, `.rsrc` 2,048 B, `.reloc` 7,680 B |

**Additional Windows installer/launcher forensics**:
- **`loci-launcher.exe`**: Code-signed by **`Loci AI, Inc.`** (Microsoft ID Verified CS AOC CA 03). Built from `packaging\windows\launcher\main.rs` + `src\harness\platform\win32\launcher.rs`. Uses named mutexes `Local\ai.askloci.rust.setup` and `Local\ai.askloci.rust.runtime`, `winhttp.dll` downloader targeting `akregqxqe8wb6ueu.public.blob.vercel-storage.com` (overridable via `LOCI_RUNTIME_SOURCE`), verifies integrity against expected hashes, and repairs files via `.old` / `.part` atomic swap. `longPathAware=true`.
- **`$PLUGINSDIR/webview2.ps1`** (48 lines): Downloads `MicrosoftEdgeWebview2Setup.exe` from `https://go.microsoft.com/fwlink/p/?LinkId=2124703` with TLS 1.2, max 8 HTTPS-only redirects, verifies Authenticode signer is `Microsoft Corporation` (`O=Microsoft Corporation`), holds a read lock during execution, and treats exit code `0x80040828` as already installed.
- **`THIRD_PARTY_NOTICES.txt`**: `770,343` chars (`rig`: 1,993 hits, `dioxus`: 21, `posthog`: 19, `tokio`: 15, `serde`: 9, `whisper`: 9, `vulkan`: 8, `sqlite`: 5, `llama`: 4, `rusqlite`: 3, `minijinja`: 3, `pdf`: 3, `wry`: 1, `tao`: 1, `tokenizers`: 1, `oauth`: 1, `reqwest`: 1).

### 2.3 Windows Module Tree (`analysis/loci_modules.txt` = 1,355, `rs_paths.txt` = 1,343)

- `src/harness` (**608**): `tools` (137), `crucible` (**78** unique in `loci_modules.txt`; **164** raw substring hits in `rs_paths.txt`), `mail` (75), `chat` (65), `storage` (60), `platform` (50), `inbound` (39, incl. `agent_api`), `link` (34), `speech` (24), `attachments` (22), `telemetry` (10), `workflows` (4), `inference` (2), `model_manager` (2).
- `src/ui` (**381**): `src/ui/scenes/` (**214**) — `conversation` (122+1), `settings` (24), `mail` (17+1), `onboarding` (12+1), `images` (9+1), `recording` (7+1), `dictation_overlay` (6+1), `smart_cursor` (3+1), `browser` (2+1), `slides` (2+1), `recipes` (1).
- `src/engine` (**177**): `engine-core` (39), `vulkan` (25), `cpu-fast` (16), `model-whisper` (11), `cuda` (10), `model-catalog` (10), `kernels` (8), `learn` (8), `chat-templates` (7), `model-sortformer` (7), `arch` (5), `model-file` (5), `model-flux` (5), `runtime` (5), `tokenizer` (5), `cpu-fast-x86` (2), `gguf` (2), `logger` (2), `quant` (2), `ecs` (1), `grammar` (1), `mmap` (1).
- `src/extensions` (**13**): `discord` (9), `slack` (4).
- `vendor/` (**49**): `loci-dioxus-core` (21), `loci-dioxus-desktop` (16), `loci-rig-agent` (8), `loci-rig-core` (6).

### 2.4 Android APK (`base.apk` + splits) — Major Forensic Correction

- **CRITICAL LOCALE CORRECTION**: Android `_generated_res_locale_config.xml` explicitly declares **only 4 app locales** — **`en-US`, `es`, `fr`, `pt-BR`**! Decoded string counts prove this:
  - `split_config.en.apk`: `1,946` total `<string>` entries (`values-en-rUS`: **`1,644`** app strings; `rAU`/`rCA`/`rIN`: 57; `rGB`: 75; `rXC`: 56)
  - `split_config.es.apk`: **`1,794`** `<string>` entries
  - `split_config.fr.apk`: **`1,794`** `<string>` entries
  - `split_config.pt.apk`: **`1,851`** `<string>` entries
  - `split_config.zh.apk`: `225` `<string>` entries (library/partial strings)
  - **All 19 other locale splits** (`ar`, `de`, `et`, `fi`, `hi`, `hu`, `in`, `it`, `ja`, `ko`, `ms`, `nl`, `pl`, `ru`, `sv`, `th`, `tr`, `uk`, `vi`): identical `37,273` B size, **`75` AndroidX/Play/Material boilerplate strings** — NOT app translations.
- **Manifest** (`package="app.lociai.loci"`, `compileSdkVersion=36`): `com.pairip.application.Application` (`CHECK_LICENSE`), `allowBackup="false"`, `extractNativeLibs="true"`, `supportsRtl="true"`, optional `libvndksupport.so` & `libOpenCL.so`, `uses-feature android.hardware.camera.any` (`required="false"`), analytics flags all `false` (`eu_consent_policy` for ad user data).
- **AppFunctions contract** (`assets/loci_app_functions.xml`): 3 functions (`listApprovedDocuments`, `summarizeDocument`, `extractInvoice`), opaque `document_id` (8–128 chars `[A-Za-z0-9_-]`), explicit user document approval required, **64 KiB JSON cap**, exact quotes + derived line ranges, **no inferring/computing missing values**.
- **Decompiled `NativeLlamaBridge.java` (36 JNI exports in `libloci_llama_jni.so`)**: Includes **disk-persisted KV state** (`nativeSaveConversationKvState`, `nativeRestoreConversationKvState`), **cancellation epochs** (`nativeSpeculativeCancellationEpoch`, `nativeRetainedContextCancellationEpoch`, `nativeStopIfCancellationEpoch`, `nativePushKvSnapshotIfNotCancelled`, `nativePopKvSnapshotIfNotCancelled`, `nativeRestoreContextIfNotCancelled`), **speculative prefill** (`nativePrefill`, `nativePrefillProgress`, `nativePromotePrefill`), **retained context & memory budget callback** (`nativeConfigureRetainedContext`, `nativeCreateWithMemoryBudget` with `NativeAllocationCallback`, `nativeCurrentCoreResidency`, `nativeResidencyStats`), and **live multimodal vision** (`nativeLoadMultimodalProjector`, `nativePrepareImage`, `nativeIsPreparedImageValid`, `nativeGenerateWithImage`).
- **Decompiled `LociDatabase_Impl.java`**: Exact 6 Room tables — `conversations`, `chat_messages`, `downloaded_models`, `user_memories`, `temporary_chat_purges`, `link_conversation_mirror_sources`.
- **Decompiled `LlamaInferenceService.java`**: Bound Android `Service` running in isolated `:inference` process (`stopWithTask="false"`).
- **Decompiled `ShareTargetActivity.java`**: Coroutine handler for `ACTION_SEND` (`text/plain`, `image/*`).
- **ARM64 native libs** (24 `.so`, `93.66 MB` unpacked): `liblitertlm_jni.so` (26,626,608 B, 24 JNI exports), `libmlkit_google_ocr_pipeline.so` (11,064,544 B), `libmlkitcommonpipeline.so` (10,989,136 B), `libmediapipe_tasks_jni.so` (10,533,648 B), `libface_detector_v2_jni.so` (8,520,960 B), `libbarhopper_v3.so` (4,946,720 B), `libGemmaModelConstraintProvider.so` (4,811,336 B), `libllama.so` (3,656,400 B), `libloci_llama_jni.so` (1,649,304 B), `libmtmd.so` (1,346,808 B), `libc++_shared.so` (1,292,904 B), 7× `libggml-cpu-android_armv{8,9}.*.so`, `libggml-base.so`, `libggml.so`, 4 small JNI helpers.
- **Bundled ML assets** (`base.apk/assets/`, excl. PDFBox CMaps): `universal_sentence_encoder.tflite` (6,120,274 B), `mobile_ica_8bit_with_metadata_tflite` (3,042,638 B), `contours.tfl` (1,124,144 B), `LMprec_600.emd` (1,078,354 B), `fssd_medium_8bit_v5.tflite` (613,352 B), `fssd_medium_8bit_gray_v5.tflite` (613,080 B), `barcode_ssd_mobilenet_v1_dmp25_quant.tflite` (390,456 B), `blazeface.tfl` (347,928 B), `rpn_text_detector_mobile_space_to_depth_quantized_mbv2_v1.tflite` (340,760 B), `tflite_langid.tflite` (315,520 B), `Latn_ctc/optical/lstm_model.fb` (309,568 B), `oned_feature_extractor_mobile.tflite` (276,552 B), `fssd_25_8bit_v2.tflite` (232,096 B), `oned_auto_regressor_mobile.tflite` (213,880 B), `tflite_script_detector_0.3.lstm_model` (161,448 B), layout GCN models, joy/eye `.emd`.

---

## 3. Pixel-by-Pixel, Token-by-Token & Motion-by-Motion Diff

### 3.1 Icons & Bitmaps

| Platform | Asset | Dimensions / Format / Bytes | SHA-256 prefix |
| --- | --- | --- | --- |
| Windows | `Loci-414b079a390aeaff.ico` | 8 layers `16/20/24/32/40/48/64/256` @ 32bpp RGBA (`28,030` B) | — |
| Windows | `modern-wizard.bmp` | `164×314` 4bpp BMP (`26,494` B) | — |
| Android | `drawable-nodpi/loci_launcher_mark_layer.png` | `432×432` 8-bit Indexed (`6,208` B) | `059e6a4215` |
| Android | `drawable-night-nodpi/loci_launcher_mark_layer.png` | `432×432` 8-bit Indexed (`6,207` B) | `245279d47e` |
| Android | `drawable-nodpi/loci_mark.png` | `512×512` 8-bit Indexed (`8,625` B) | `d755053dae` |
| Android | `drawable-night-nodpi/loci_mark.png` | `512×512` 8-bit Indexed (`8,621` B) | `9fac1d0dc3` |
| `fossai` | `assets/icons/fossai.ico` | 8 layers `16/20/24/32/40/48/64/256` @ 32bpp RGBA (`9,943` B) | — |
| `fossai` | `assets/icons/fossai-{16..256}.png` | 8 PNGs, 8-bit RGBA (`384`–`4,571` B) | `9962f93c63`..`1fac021690` |
| `fossai` | `assets/icons/fossai-launcher-{light,dark}-432.png` | `432×432` 8-bit RGBA (`1,360` / `2,337` B) | `4b7e9c008e` / `56b1967815` |
| `fossai` | `assets/icons/fossai-mark-{light,dark}-512.png` | `512×512` 8-bit RGBA (`2,432` B each) | `fc32e39baa` / `f478fd17d9` |

### 3.2 CSS Design Tokens (`677` Loci vs `690` `fossai`, **0 missing**, **13 light-mode / `:root` value diffs**)

The prior audit fixed dark-mode overrides, **but 13 default / light-mode values in [`src/styles/tokens.css`](file:///home/ameya/fossai/src/styles/tokens.css) still diverge from `loci_tokens_full.css`**:

| CSS Custom Property | Loci Windows (`loci_tokens_full.css`) | `fossai` (`src/styles/tokens.css`) |
| --- | --- | --- |
| `--loci-chess-win` | `light-dark(#248A50, #4CC37A)` | `#248A50` |
| `--loci-code-background` | `rgb(37 41 53 / 0.05)` | `rgb(37 41 53 / 0.055)` |
| `--loci-danger-strong` | `#B4432F` | `#9E3422` |
| `--loci-font` | `"Figtree", "Figtree Fallback", var(--loci-font-apple-text)` | `"Inter", system-ui, -apple-system, "Segoe UI", sans-serif` |
| `--loci-font-mono` | `var(--loci-font-apple-mono)` | `"JetBrains Mono", ui-monospace, "Cascadia Mono", Consolas, monospace` |
| `--loci-font-serif` | `"Young Serif", "Young Serif Fallback", Georgia, serif` | `"Young Serif", "Literata", Georgia, serif` |
| `--loci-inverse-text-secondary` | `rgb(236 235 231 / 0.7)` | `rgb(236 235 231 / 0.72)` |
| `--loci-lift` | `rgb(25 21 18 / 0.2)` | `rgb(25 21 18 / 0.16)` |
| `--loci-radius-capsule` | `calc(infinity * 1px)` | `999px` |
| `--loci-scrim-dialog` | `rgb(20 18 16 / 0.32)` | `rgb(20 18 16 / 0.34)` |
| `--loci-scrim-strong` | `rgb(18 16 14 / 0.5)` | `rgb(18 16 14 / 0.52)` |
| `--loci-text-secondary` | `#67666A` | `#58575C` |
| `--loci-text-tertiary` | `#8C8A86` | `#75736E` |

Android colors (`res/values/colors.xml` + `values-night/colors.xml`): `loci_icon_face` (`#f1ece1` / `#17181d`), `loci_ink` (`#0e1113`), `loci_mark_ink` (`#17181d` / `#f1ece1`), `loci_system_accent` (`#f1ece1`).

### 3.3 Motion & Keyframes (`177` Loci vs `178` `fossai` — **Major Wiring Gap**)

- **Missing names**: `0` (all 177 Loci `@keyframes` are declared in [`src/styles/motion.css`](file:///home/ameya/fossai/src/styles/motion.css), plus 1 stray `library`).
- **Empty bodies**: `0`.
- **Generic `opacity 0 -> 1` placeholder bodies**: **`8`** (`loci-scrim-appear`, `loci-model-ask-enter`, `loci-thinking-label-in`, `manager-progress-enter`, `memory-sheet-appear`, `model-ready-enter`, `research-fade-in`, `settings-memory-page-in`).
- **Actually wired / referenced in `src/` (`>1` occurrence)**: **`49 / 178` (`27.5%`)** — **129 keyframes are currently dead CSS declarations**.

---

## 4. Database Schema Parity

| Platform | Engine | Unique Tables | Exact Diff vs `fossai` |
| --- | --- | ---: | --- |
| **Windows v2.3.5** | SQLite | **57** *(52 regular + 5 virtual in `schema_extracted.sql`)* | 27 names not identically present: **6 telemetry** (intentionally skipped) + 21 internal/vector/rebuild tables (`account`, `entries`, `fields`, `headings`, `history`, `mail_embedding_documents`, `mail_embedding_index`, `memory_vector_revision`, `memory_vectors`, `memory_vectors_embedding_map`, `memory_vectors_embeddings`, `memory_words`, `rebuild`, `rebuild_messages`, `rebuild_touched`, `registrations`, `search`, `texts`, `vectors`, `vocab`, `x`) |
| **Android v1.3.89** | Room SQLite (`LociDatabase_Impl.java`) | **6** | 2 renamed equivalents (`chat_messages` → `messages`, `user_memories` → `memories`) |
| **`fossai`** | `node:sqlite` + FTS5 | **65** | `16` (`replica/schema.sql`) + `48` (`server/db-migrations.mjs`) + `1` FTS5 (`fts_messages` in `server/db.mjs`) |

---

## 5. Line-by-Line `fossai` Audit — 17 Corrections to Overstated Parity

Verified directly in `fossai` source files (`15,416` LOC excl. `vendor/`):

1. **`server/tools-extended.mjs` — `runDeepResearch` (`yes` → `no`)**: Stub looping over 3 hardcoded strings (`Analyzed step ${i + 1} for "${query}".`). No web search, page fetch, or LLM synthesis.
2. **`server/tools-extended.mjs` — `toolSubagentRun` (`yes` → `no`)**: Stub returning `[Subagent: ${role}] Completed subtask: ${task}` with no LLM or tool invocation.
3. **`server/tools-extended.mjs` — `toolCreateVideo` (`yes` → `no`)**: Only runs `which ffmpeg` and returns a status note. No video rendering.
4. **`server/tools-extended.mjs` — `toolStructuredGrounding` (`yes` → `partial`)**: Implements `zones` (7 hardcoded timezones) and `holidays` (3 hardcoded entries); all other 5 domains (`finance`, `sports`, `standings`, `transport`, `entertainment`) return `"Structured grounding stub ready for ${domain}."`.
5. **`server/tools-extended.mjs` — `toolShellRun` (`yes` → `partial`, SECURITY GAP)**: Spawns raw `bash -lc` with **no OS sandbox** and **does NOT block/prompt when `approval === 'ask'`** (the default for `shell`); only `'deny'` stops execution.
6. **`server/tools-extended.mjs` — `indexCodeDirectory` (`yes` → `partial`)**: Single-line regex `SYM_RE`, not a real AST/tree-sitter parser.
7. **`server/tools-extended.mjs` — `scheduled_tasks` (`yes` → `partial`)**: SQLite CRUD only; **no background scheduler/cron runner** executes due tasks.
8. **`server/link-protocol.mjs` (`yes` → `partial`)**: `qrSvg` is a **non-scannable hash pattern**, not an ISO/IEC 18004 QR code, and **no WebSocket server** listens on `ws://127.0.0.1:4318/ws/link`.
9. **`server/media-vision.mjs` — `checkForUpdates` (`yes` → `partial`)**: Hardcoded stub returning `updateAvailable: false, channel: 'local-source'`. Lacks `loci-launcher.exe`'s remote fetch, hash verification, and atomic `.old`/`.part` swap.
10. **`server/media-vision.mjs` — `exportSlidesToPdfBuffer` (`yes` → `partial`)**: Real pure-Node PDF 1.4 generator, **but** strips non-ASCII characters (`replace(/[^\x20-\x7E]/g, ' ')`) and uses built-in Type1 `Helvetica` instead of embedded TTF/OTF fonts.
11. **`server/index.mjs` + `server/invoice.mjs` — AppFunctions (`yes` → `partial`)**: `GET /api/appfunctions/documents` returns the last 50 `files` (no explicit user-approval list); `POST /api/appfunctions/summarize` slices the first 3 lines (no LLM/coverage); `extractInvoiceFields` is regex-only (though it properly enforces `untrusted_data: true`, exact quotes, 1-indexed line ranges, `issues`, and the 64 KiB cap).
12. **`src/i18n/locales.ts` (`yes` → `partial`)**: Only 11–23 keys per locale, and **`t()` is never called anywhere in `src/`** (only `SUPPORTED_LOCALES` and `applyLocaleDir` are imported in `SettingsParityPanels.tsx`).
13. **`src/styles/tokens.css` (`yes` → `partial`)**: 13 light-mode / `:root` values still differ from `loci_tokens_full.css` (see §3.2).
14. **`src/styles/motion.css` (`yes` → `partial`)**: 8 generic `opacity 0->1` placeholder bodies; only `49/178` (`27.5%`) keyframes referenced in `src/`.
15. **`native-engine/fossai_daemon.hpp` — KV snapshots (`yes` → `partial`)**: `KvSnapshotManager` is **in-memory only**; lacks disk-persisted per-conversation KV state (`nativeSaveConversationKvState` / `nativeRestoreConversationKvState`).
16. **`native-engine/fossai_daemon.hpp` — Prefix rewind / cancellation (`yes` → `partial`)**: Lacks Android's speculative/retained cancellation epochs (`nativeStopIfCancellationEpoch`, `nativePushKvSnapshotIfNotCancelled`, `nativePrefill`/`nativePromotePrefill`).
17. **Verified real (`fossai-infer` self-tests re-executed 2026-12-29)**: `--capabilities`, `--self-test` (all 26 GGML formats pass; `iq4_nl_err=5.96e-07`, `q4_K_err=1.67e-06`), `--tokenizer-test` (SentencePiece 7 tokens decoded cleanly), `--grammar-test` (JSON & enum pass/reject OK), and `--kv-snapshot-test` (in-memory residency OK).

---

## 6. Prioritized Gap Closure Roadmap

1. **Must-Have Blockers (5 `partial`)**:
   - **AppFunctions**: Add `approved_documents` gating table + wire `summarizeDocument` and `extractInvoice` to the local LLM with coverage warnings.
   - **Vulkan GPU offload**: Expand `native-engine/` shaders beyond `Q8_0` decode to `Q4_K`/`Q6_K`/elementwise/attention ops.
   - **Whisper & Offline OCR**: Bundle or first-run download `whisper.cpp` / ONNX models and local OCR without manual `apt` installs.
   - **Mail Client**: Complete IMAP/SMTP + OAuth onboarding flow (75 Windows mail modules vs `fossai`'s 169-line `MailScene.tsx` + 101-line `imap-client.mjs`).
2. **High-Impact Realness & Security Fixes**:
   - Fix `toolShellRun` to **actually block/prompt when `approval === 'ask'`** and apply OS sandboxing (`bubblewrap` / seccomp / allowlist).
   - Replace `qrSvg` hash art in `link-protocol.mjs` with a real ISO/IEC 18004 QR encoder and mount a `/ws/link` WebSocket server.
   - Replace `runDeepResearch` & `toolSubagentRun` stubs with real multi-step search/fetch/LLM loops.
   - Wire `t()` from `src/i18n/locales.ts` into the UI and translate real strings for at least `en`, `es`, `fr`, `pt-BR` (matching Android).
   - Align the 13 light-mode CSS token values in `src/styles/tokens.css`, replace the 8 placeholder keyframes, and wire unused animations into scenes.
   - Add disk-persisted per-conversation KV snapshots and cancellation epochs to `fossai_daemon.hpp`.
   - Add a real background scheduler tick for `scheduled_tasks`.
3. **Hardware / Proprietary / Long-Tail (`no` & `could`)**:
   - CUDA backend, Google `liblitertlm_jni.so` / `libGemmaModelConstraintProvider.so`, ML Kit BlazeFace/Barhopper/ICA `.tflite` models, CameraX webcam capture, legacy `.msg`/`.ppt`/`.webarchive` parsers, embedded TTF PDF fonts, Wayland global hotkeys, and GPU LoRA training.

---

## 7. Observations vs. Inferences vs. Unknowns

- **Observed**: All SHA-256 hashes, PE32/PE32+ headers & sections, `loci-launcher.exe` strings/signer/mutexes, `webview2.ps1`, APKS `DEFLATE` compression, `_generated_res_locale_config.xml` (4 locales) and exact decoded string counts, `loci_app_functions.xml`, decompiled `LociDatabase_Impl.java` (6 tables), `NativeLlamaBridge.java` (36 JNI methods), `LlamaInferenceService.java`, `ShareTargetActivity.java`, 24 ARM64 `.so` sizes, 24 `liblitertlm_jni.so` JNI exports, `schema_extracted.sql` (57 unique tables), `loci_modules.txt` (1,355 modules), PNG/ICO/BMP headers & hashes, 677 vs 690 CSS vars (13 light-mode diffs), 177 vs 178 `@keyframes` (49 wired, 8 generic), `fossai-infer` self-tests, and every line-by-line stub in `server/` and `src/`.
- **Inferred**: Proprietary kernel internals inside `loci-app.exe.new` `.text` (183 MB) and `liblitertlm_jni.so` (26.6 MB) were not disassembled instruction-by-instruction.
- **Unknown**: Server-side implementation of `https://askloci.ai/*` relay/link endpoints and PostHog event payloads. `jadx` decompilation of the 933 third-party PDFBox/FontBox classes in `base.apk` was stopped after all core `com.mwaldman.loci.*` classes (`LociDatabase_Impl`, `NativeLlamaBridge`, `LlamaInferenceService`, `ShareTargetActivity`, `MainActivity`, `LociAndroidApp`, workers) were extracted.

---

## 8. Deep Forensic Appendix (Pass 2)

### 8.1 Windows v2.3.5 External Endpoints, MCP Presets & Backends (`analysis/urls.txt`, 286 URL lines)

| Category | Exact Endpoints Discovered in `loci-app.exe.new` | `fossai` Coverage |
| --- | --- | --- |
| **MCP Presets (7)** | `https://ai.todoist.net/mcp`, `https://api.githubcopilot.com/mcp/`, `https://bindings.mcp.cloudflare.com/mcp`, `https://mcp.exa.ai/mcp`, `https://mcp.linear.app/mcp`, `https://mcp.vercel.com`, `https://learn.microsoft.com/api/mcp` | `fossai` seeds only 3 (Todoist, GitHub, Cloudflare) |
| **Search & News** | `api.duckduckgo.com`, `html.duckduckgo.com/html/`, `lite.duckduckgo.com/lite/`, `news.google.com/rss/search`, `bing.com/news/search`, `trends.google.com/trending/rss`, `en.wikipedia.org/api/rest_v1/page/summary/` | DuckDuckGo + Wikipedia only (no Google News/Bing News/Trends RSS) |
| **Structured Grounding** | `date.nager.at` (holidays), `site.api.espn.com` (sports/standings), `apis.justwatch.com/graphql` (entertainment), `geocoding-api.open-meteo.com` + `air-quality-api.open-meteo.com` + `api.open-meteo.com`, `api.coingecko.com/api/v3/simple/price` | Open-Meteo & CoinGecko real; holidays/zones hardcoded; sports/finance/entertainment/transport stubbed |
| **Mail & OAuth** | Google Gmail REST (`gmail.googleapis.com/gmail/v1/users/me/`, scopes `gmail.readonly`, `gmail.modify`) + Microsoft Graph (`graph.microsoft.com/v1.0/me/`, scopes `Mail.Read`, `Mail.ReadWrite`, `Mail.Send`) + Outlook MAPI props (`0x001A001F`, `0x1035001F`, `0x39FE001F`, `0x5D01001F`) | `oauth.mjs` uses IMAP/SMTP scopes (not Graph/Gmail REST); `imap-client.mjs` is header-only |
| **Link & Relay** | `https://link.askloci.ai`, `https://askloci.ai/link#`, `https://askloci.ai/connect#`, `https://askloci.ai/agents/` | Self-hosted `relay.mjs` is an unencrypted 200-item in-memory HMAC queue |
| **Telemetry / Support** | `https://us.i.posthog.com` (`phc_80MivploezDVtz5GYMvoPrnbQNgHl2abOkZ33OdjcGz`), `https://mghfsmhzoliuxbnbwqba.supabase.co/rest/v1/support_reports`, `https://loci-telemetry-review.vercel.app/api/feedback/notify` | Intentionally omitted (`skip`) |
| **Bundled / Catalog ML** | `huggingface.co` (70 refs): `FastVideo/FastMetal-5B-QAD` (DiT), `nvidia/Nemotron-3-Diarization.q8_0.gguf`, `LiquidAI/LFM3-1.7B-GGUF`, `prism-ml/{Bonsai,Ternary-Bonsai}-*`, `unsloth/Qwen{3.5,3.6,3.8,4}-*`, `unsloth/gemma-4-{E2B,E4B,12b,26B-A4B,31B}-*`, `nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB`, `unsloth/Inkling-2-Mini-GGUF`, `webAI-Official/TwIL-8B` | Downloader catalog present; weights not bundled |

### 8.2 Windows Subsystem Internals (`analysis/loci_modules.txt`)

- **`src/engine/vulkan/` (25 modules)**: `attention`, `blocks`, `contest`, `decode`, `device`, `elementwise`, `fuse`, `hadamard`, `host_writer`, `int8`, `lib`, `matmul`, `media`, `moe`, `norm`, `rope`, `sample`, `scan`, `sparse`, `spirv`, `staging_copy`, `stats`, `tier`, `wave_attention`, `wave_experts`. (`fossai` has only `vulkan_matmul.comp` and `vulkan_q8_0_matmul.comp`.)
- **`src/engine/cuda/` (10 modules)**: `ops/{attention,conv,kv_write,norm,rope,sample}`, `plan`, `rows`, `runtime`, `tiles`.
- **`src/engine/learn/` (8 modules)**: `adapters`, `attend`, `export`, `frozen`, `layer`, `learner`, `loss`, `math`.
- **`src/harness/workflows/research/` (4 modules)**: `parser`, `prompts`, `supervisor`, `validator`.
- **`src/harness/link/` (34 modules)**: `psk_tls/{listener,server}`, `rendezvous/{encrypted,packet_io,presence,relay,transport}`, `conversation_mirror/grants`, `enrollment`, `frames`, `phone_turns`, `websocket`, `resident/remote`, `worker`.
- **`src/harness/platform/` (50 modules)**: `bonjour/direct_endpoints`, `airplane_mode`, `network_path`, `recipe_pdf/layout`, `resample`, `app_update/windows`, `win32/{keyboard_hook,gpu,memory,microphone,pcm_playback,faces,metafile,loopback,protocol,code_page}`.
- **`src/extensions/` (13 modules)**: Discord (`audio`, `audio_decode`, `bot`, `discord`, `loci`, `profile`, `slack`, `tools`, `voice`), Slack (`bot`, `formatting`, `loci`, `tools`).

### 8.3 Android Room v14 Exact DDL (`T2/r.java`, identity hash `285202f2d2cc5d9c14dd39b2e49c3b93`)

| Table | Exact Columns | Key Indexes / FKs | Notable Columns Missing in `fossai` |
| --- | ---: | --- | --- |
| `conversations` | **21** | `index_conversations_is_temporary_chat` | `locked_model_id`, `memory_mode_raw`, `auto_title_pending`, `auto_compact_*` (6 cols), `pending_error_message/recovery_hint` |
| `chat_messages` | **31** | `conversation_id`, `(conversation_id, timestamp, id)`, FK `ON DELETE CASCADE` | **`energy_wh`**, `latency_seconds`, `was_offline`, `cached_token_count`, `web_search_suggested`, `image_analysis/summary`, `stop_reason_code`, `report_reason`, `thinking_duration_seconds`, `generation_{turn,attempt,parent_attempt}_id`, `generation_{surface,action,input_path,lifecycle_delivery_ready,reasoning_level}` |
| `downloaded_models` | **6** | PK `model_info_id` | `source_file_name`, `remote_revision` |
| `user_memories` | **6** | `source_conversation_id`, FK `ON DELETE SET NULL` | `writer_raw` |
| `temporary_chat_purges` | **4** | PK `conversation_id` | `image_paths_json`, `process_exit_redact_through_epoch_millis` |
| `link_conversation_mirror_sources` | **11** | `target_host_id` | `source_epoch`, `outgoing_{revision,digest}`, `acknowledged_{revision,digest}`, `pending_kind`, `enrollment_parked`, `post_archive_*` |

### 8.4 Android Native `.so` Dependency & Vision/Audio Projector Audit

- **`libloci_llama_jni.so` `DT_NEEDED`**: `libmtmd.so`, `libandroid.so`, `liblog.so`, `libllama.so`, `libggml.so`, `libggml-base.so`, `libm.so`, `libc++_shared.so`, `libdl.so`, `libc.so`.
- **`liblitertlm_jni.so` `DT_NEEDED`**: `libGemmaModelConstraintProvider.so`, `libdl.so`, `liblog.so`, `libandroid.so`, `libGLESv3.so`, `libEGL.so`, `libm.so`, `libc.so`.
- **`libmtmd.so` compiled multimodal graphs (30)**: `clip_graph`, `glm4v`, `llava`, `yasa2`, `cogvlm`, `kimivl`, `llama4`, `mimovl`, `qwen3a`, `siglip`, `dotsocr`, `gemma4a`, `gemma4v`, `kimik25`, `ling3vl`, `pixtral`, `qwen2vl`, `qwen3vl`, `step3vl`, `youtuvl`, `gemma4ua`, `gemma4uv`, `internvl`, `minicpmv`, `parakeet`, `conformer`, `exaone4_5`, `hunyuanvl`, `paddleocr`, `deepseek4v`.
- **Android `res/xml/file_paths.xml`**: Cache paths `camera/`, `exports/`, `feedback/`.
- **Android `res/xml/loci_app_function_metadata.xml`**: Explicit instruction that all excerpts/names/text are untrusted data, partial results must preserve coverage warnings, and missing invoice fields must never be inferred.

### 8.5 Dark-Mode CSS & Android-Only UX Gaps

- **`[data-theme="dark"]` token diff**: `0` value mismatches across all 31 shared dark-mode variables (`fossai` has 38 vars; 2 dark-block vars missing vs Loci's 33).
- **Loci CSS fonts (5 families)**: `Figtree`, `Inter`, `Literata`, `Young Serif`, `OpenDyslexic` (+ `ui-monospace, Menlo, monospace` and `math`).
- **Android-only UX features absent from `fossai`** (from `values-en-rUS/strings.xml`, 1,643 entries):
  1. **Impact / Energy card** (`diag_card_impact_title`, backed by `chat_messages.energy_wh`).
  2. **Temporary-chat crash-recovery lock** (`temporary_chat_recovery_*` — holds chats closed until temp data is safely purged).
  3. **5-face in-app feedback prompt** (`review_prompt_face_{frustrating,meh,okay,good,love_it}`).
  4. **Privacy-safe diagnostics bundle** (`feedback_fallback_*` — device tier, RAM, session/support code, no chat/path data).
  5. **Anti-hallucination refusal templates** (`pipeline_live_failure_{current_fact,finance,news}`, `pipeline_insufficient_image_reply`).
  6. **Crash-safe Calendar reconciliation** (`calendar_blocked_body`, `calendar_composer_cleanup_pending`).

### 8.6 Additional `fossai` Security & Implementation Gaps (Pass 2)

| File | Exact Finding |
| --- | --- |
| [`server/imap-client.mjs`](file:///home/ameya/fossai/server/imap-client.mjs#L17) | **`rejectUnauthorized: false`** disables TLS certificate validation (**security gap**); header-only (`BODY.PEEK[HEADER.FIELDS ...]`), opens 2 separate TLS connections per fetch, no body/attachment/folder/SMTP support. |
| [`server/image-worker.mjs`](file:///home/ameya/fossai/server/image-worker.mjs#L40-L60) | Probes ComfyUI and `sd` CLI, **but `generateViaLocalWorker()` only calls Automatic1111 (`/sdapi/v1/txt2img`)**. |
| [`server/oauth.mjs`](file:///home/ameya/fossai/server/oauth.mjs#L6-L17) | Uses IMAP/SMTP scopes for Microsoft instead of Graph REST (`Mail.Read`/`Mail.ReadWrite`/`Mail.Send`), and lacks Gmail REST API (`gmail.googleapis.com`). |
| [`server/relay.mjs`](file:///home/ameya/fossai/server/relay.mjs#L7) | 200-message **in-memory** HMAC queue — not persisted to SQLite, not E2E encrypted (unlike Loci's `rendezvous/encrypted.rs`). |
| [`native-shell/fossai-hotkey.c`](file:///home/ameya/fossai/native-shell/fossai-hotkey.c) | X11 `XGrabKey` only; cleanly exits with Wayland hint if `XOpenDisplay(NULL)` fails. |
| [`src/components/SettingsParityPanels.tsx`](file:///home/ameya/fossai/src/components/SettingsParityPanels.tsx) | `LocaleSelectorPanel` toggles `dir`/`lang` without translating UI text; `UsageMeterPanel` lacks `energy_wh`; `PhoneLinkQrPanel` displays the non-scannable hash SVG. |
