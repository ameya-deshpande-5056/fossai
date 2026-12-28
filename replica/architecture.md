# fossai Architecture (Linux 1:1 Clone of Loci v2.3.5)

## Stack Decision

| Layer | Technology | Rationale |
| --- | --- | --- |
| Frontend UI | React 19 + TypeScript + Vite | Fast, maintainable component architecture mirroring `src/ui/*`; exact CSS custom properties and keyframes extracted from Loci |
| Design System | Pure CSS (`tokens.css`, `motion.css`, `app.css`) | Zero framework bloat; 1:1 fidelity with Loci's CSS variable system (`--loci-*`), light/dark themes, and 177 animations |
| Backend API | Node.js 24 (`node:http` + `node:sqlite`) | Built-in zero-dependency SQLite & fast streaming SSE server; runs cleanly on any Linux machine |
| AI Providers | Ollama, OpenAI, Anthropic, Gemini, Custom OpenAI-compatible, Built-in Local Fallback | Full real LLM streaming + zero-config offline demo experience |
| Live Tools | DuckDuckGo, Wikipedia, Open-Meteo, CoinGecko, Web Fetch, Chess, Calculator, Memory | Real server-side tool execution with structured activity timeline |
| Linux Desktop Shell | Native GTK3 + WebKitGTK (`webkit2gtk-4.1`) or Chrome App Mode launcher | Opens `fossai` in a dedicated frameless Linux desktop window |
| Typography | Google Fonts (Inter, Figtree, Literata, Young Serif, JetBrains Mono) + OpenDyslexic fallback | Matches Loci's exact font stack with local system fallbacks |

## Directory Structure

```
/home/ameya/fossai/
├── source/                 # Original Windows installer (reference only)
├── extracted/              # Extracted installer contents (reference only)
├── analysis/               # Static RE dumps (modules, CSS, SQL, URLs)
├── replica/                # Replica methodology docs (recon, arch, design, status, parity)
├── server/                 # Node.js 24 + SQLite backend & streaming AI/tools engine
│   ├── index.mjs           # HTTP + SSE API server + static serving
│   ├── db.mjs              # SQLite schema & CRUD repositories
│   ├── providers.mjs       # OpenAI, Anthropic, Gemini, Ollama, Custom & Fallback LLM
│   ├── tools.mjs           # DuckDuckGo, Wikipedia, Open-Meteo, CoinGecko, Web Fetch, Math
│   └── seed.mjs            # Initial welcome data (mail, memories, skills, agents, MCP presets)
├── src/                    # React + TypeScript frontend
│   ├── main.tsx            # Entry point
│   ├── App.tsx             # App shell, routing across scenes, overlays & shortcuts
│   ├── types.ts            # Shared TypeScript interfaces
│   ├── api.ts              # Typed API & SSE streaming client
│   ├── styles/
│   │   ├── tokens.css      # Exact Loci light/dark tokens, typography, spacing, radii
│   │   ├── motion.css      # Keyframes (thinking formation, voice orb, springs, transitions)
│   │   └── app.css         # Shell, sidebar, composer, messages, scenes, settings, responsive
│   ├── components/
│   │   ├── Icons.tsx       # Clean original SVG icon set (matching Loci symbol roles)
│   │   ├── ThinkingGlyph.tsx   # 12-dot 3D orbital thinking formation glyph
│   │   ├── MarkdownView.tsx    # Streaming markdown, code copy, tables, checklists, math
│   │   ├── Sidebar.tsx         # 308px / 60px collapsible rail, search, pin/rename/delete, footer
│   │   ├── Composer.tsx        # Auto-grow field, + attach, / skills, voice pill, send/stop
│   │   ├── ChessCard.tsx       # Interactive playable chess board widget
│   │   ├── ToolActivity.tsx    # Expandable tool call & source timeline
│   │   ├── CommandPalette.tsx  # Ctrl/Cmd+K instant search & action switcher
│   │   ├── DictationPill.tsx   # Floating animated 4-spot voice orb pill
│   │   └── SmartCursor.tsx     # Floating quick-action context assistant
│   └── scenes/
│       ├── ChatScene.tsx       # Primary conversation workspace + empty greeting
│       ├── ImagesScene.tsx     # Image studio + gallery + lightbox
│       ├── MailScene.tsx       # Mail client + folders + reader + composer + AI draft
│       ├── RecordingScene.tsx  # Audio recording + waveform + transcript + summary
│       ├── SlidesScene.tsx     # Presentation workspace + live preview + HTML export
│       ├── BrowserScene.tsx    # Built-in browser preview stage
│       ├── SettingsModal.tsx   # Full multi-section settings overlay
│       └── OnboardingModal.tsx # First-run setup & model preparation ring
├── launch-fossai.sh        # One-command Linux desktop launcher
└── package.json
```

## Build Order (Vertical Slice First)

1. **Docs & Tokens** (`replica/*`, `tokens.css`, `motion.css`)
2. **Backend + SQLite** (`server/db.mjs`, `server/tools.mjs`, `server/providers.mjs`, `server/index.mjs`)
3. **App Shell & Core Chat Slice** (`App.tsx`, `Sidebar.tsx`, `ChatScene.tsx`, `Composer.tsx`, `ThinkingGlyph.tsx`, `MarkdownView.tsx`, `ToolActivity.tsx`)
4. **Interactive Widgets & Overlays** (`ChessCard.tsx`, `CommandPalette.tsx`, `DictationPill.tsx`, `SmartCursor.tsx`)
5. **Secondary Workspaces** (`ImagesScene.tsx`, `MailScene.tsx`, `RecordingScene.tsx`, `SlidesScene.tsx`, `BrowserScene.tsx`)
6. **Settings & Onboarding** (`SettingsModal.tsx`, `OnboardingModal.tsx`)
7. **Linux Launcher, Build, Live Verification & Parity Report**
