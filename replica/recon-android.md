# Loci Android v1.3.89 — Reverse Engineering & Comparison Report

> Source artifact: `/home/ameya/fossai/source/Loci-Private-Offline-AI_1.3.89_apkcube.apks` (59 MB split APK bundle, `vc=98`, `pkg=app.lociai.loci` / internal package `com.mwaldman.loci`).

## 1. Bundle Identity (Observed)
- **Splits**: `base.apk` (34 MB), `split_config.arm64_v8a.apk` (37 MB), 23 language splits (`ar, de, en, es, et, fi, fr, hi, hu, in, it, ja, ko, ms, nl, pl, pt, ru, sv, th, tr, uk, vi, zh`), and 3 density splits (`tvdpi, xhdpi, xxxhdpi`).
- **DEX files**: `classes.dex`, `classes2.dex` (76 `com.mwaldman.loci.*` classes, 933 PDFBox/FontBox classes, 35 PostHog classes).

## 2. Native ARM64 Libraries (`split_config.arm64_v8a.apk`)
| Library | Size | Purpose |
| --- | --- | --- |
| `liblitertlm_jni.so` | 26.6 MB | Google LiteRT-LM on-device LLM runtime |
| `libmlkit_google_ocr_pipeline.so` | 11.1 MB | Offline Google ML Kit OCR |
| `libmlkitcommonpipeline.so` | 11.0 MB | ML Kit shared pipeline |
| `libmediapipe_tasks_jni.so` | 10.5 MB | MediaPipe Tasks |
| `libface_detector_v2_jni.so` | 8.5 MB | BlazeFace on-device face detection |
| `libbarhopper_v3.so` | 4.9 MB | QR & barcode scanning |
| `libGemmaModelConstraintProvider.so` | 4.8 MB | Gemma constrained decoding |
| `libllama.so` + `libggml.so` + `libggml-base.so` | 4.4 MB | `llama.cpp` core runtime |
| `libggml-cpu-android_armv8.* / armv9.*` (×7) | ~7.4 MB | Multi-ISA SIMD CPU backends |
| `libloci_llama_jni.so` | 1.6 MB | JNI bridge to `llama.cpp` |
| `libmtmd.so` | 1.3 MB | Multimodal vision projector support |

## 3. Bundled ML Assets (`base.apk/assets/`)
- `embedding/universal_sentence_encoder.tflite` — on-device semantic embeddings
- `mlkit-google-ocr-models/` — offline Latin CTC/layout OCR models
- `mlkit_barcode_models/` — offline QR/barcode SSD models
- `models_bundled/` — BlazeFace, eye/smile/contour models
- `loci_app_functions.xml` & `loci_app_functions_v1.xml` — official Android AppFunctions declarations

## 4. AppFunctions & Domain Classes Discovered
- **AppFunctions** (`com.mwaldman.loci.data.appfunctions.LociAppFunctionService`):
  1. `listApprovedDocuments` — opaque document IDs (no raw file paths)
  2. `summarizeDocument` — grounded summary with excerpts and line ranges
  3. `extractInvoice` — extracts `vendor`, `invoice_number`, `date`, `currency`, `subtotal`, `tax`, `total` (returns `null` for missing fields)
- **Preference & Mode Enums**:
  - `AppAppearancePreference`
  - `ConversationMemoryPreference` / `MemoryProfilePreference`
  - `ResponseLengthPreference`
  - `WebSearchFreshnessPreference` / `WebSearchSourcePreference`
  - `FocusMode`, `ReasoningLevel`, `ThermalProfile`
- **Model Import**: `HuggingFaceImportPin`, `HuggingFaceModelRequest`, `ImportedFitPreset`, `ImportedModelFit`
- **Diagnostics**: `CrashMarker`, `HangEpisodeMarker`, `LogCategory`, `LogEvent`

## 5. Android v1.3.89 vs Windows v2.3.5 Comparison
| Aspect | Windows v2.3.5 | Android v1.3.89 |
| --- | --- | --- |
| UI Shell | Rust + Dioxus Desktop + `wry` (WebView2) | Native Android (`MainActivity`, Room DB `LociDatabase`) |
| LLM Runtime | Custom `loci-engine` (CPU/CUDA/Vulkan) | `llama.cpp` (`libllama.so`, 7 ARM SIMD libs) + LiteRT-LM (`Gemma`) |
| Vision / OCR | Document import + Flux image worker | `libmtmd.so` + ML Kit OCR + BlazeFace + Barcode/QR |
| Embeddings | SQLite vector tables | `universal_sentence_encoder.tflite` |
| AppFunctions | Desktop MCP + Skills + Tools | Android `LociAppFunctionService` (`listApprovedDocuments`, `summarizeDocument`, `extractInvoice`) |
| Mail / Discord / Slack | Full Mail client + Discord/Slack extensions | Not present (focused on offline chat, docs, OCR, share target) |

## 6. Features Folded Into `fossai` from Android Recon
- **`POST /api/documents/invoice`** (`server/invoice.mjs`) — clean-room structured invoice extractor matching `extractInvoice`'s exact field contract (`vendor`, `invoice_number`, `date`, `currency`, `subtotal`, `tax`, `total`, `issues`).
- **Response Length, Reasoning Level & Focus Mode** preferences in `server/providers.mjs` + `server/db.mjs`.
