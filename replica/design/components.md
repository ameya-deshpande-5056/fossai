# fossai Component Specifications

Derived from Loci v2.3.5 extracted CSS (`base.css`, `sidebar.css`, `composer.css`, `messages_transcript.css`, `thinking_formations.css`).

1. **App Shell (`.loci-shell`)**:
   - Flex row, full viewport (`100dvh`), warm paper outer frame (`--loci-page`).
   - Collapsible sidebar (default `296px`, resizable `240px–460px`, rail `60px`).
   - Main workspace panel (`--loci-bg-primary`) with subtle corner radius and hairline separator.
2. **Sidebar (`.history`)**:
   - Top search bar trigger (`Ctrl/Cmd+K`) + workspace switcher pills (Chat, Images, Mail, Transcribe, Slides, Browser).
   - Full-width flat "New chat" action row with pen icon that tilts `translate(1px, -1px)` with spring easing on hover.
   - Grouped conversation list (Pinned, Today, Yesterday, Earlier) with hover `...` menu (Pin, Rename, Delete), selection checkboxes, and pulsing activity dot for background turns.
   - Footer: compact status pill, Settings gear (rotates on hover), Mic/Transcribe (leans `-14deg` on hover), Smart Cursor toggle, and theme toggle.
3. **Empty Chat Greeting**:
   - Centered 2-weight display heading (`32px`, `-0.02em` tracking): light secondary lead-in + bold primary keyword (e.g., *"What should we"* **build** *today?*).
   - Quick starter cards in a clean 2x2 grid with staggered rise-in animation.
4. **Composer (`.loci-composer`)**:
   - Floating glass/input pill (`border-radius: 22px`, `--loci-bg-input`) with CSS grid mirror auto-grow (`43px` rest height, `188px` max height).
   - Leading `+` attach button rotates `45deg` into `×` when attachment menu opens.
   - Slash `/` skill autocomplete popover anchored directly above the pill.
   - Trailing voice dictation trigger (opens floating 4-spot liquid voice orb pill) + Follow-up/Smart Cursor trigger.
   - External circular Send/Stop button (`--loci-send` / `--loci-accent`) with spring swap animation.
5. **Thinking Formation Glyph (`.loci-thinking-glyph`)**:
   - 12 orbiting dots driven by the exact extracted 3D keyframe curves (`loci-formation-0..11`) and tint pulses (`loci-formation-tint-0..11`).
6. **Message Rows & Tool Activity**:
   - User messages: compact right-aligned tactile bubble (`--loci-user-bubble`, `--loci-radius-lg`).
   - Assistant messages: unframed editorial prose on `--loci-bg-primary` with generous measure (`72ch`), syntax-highlighted code blocks with copy buttons, striped tables with edge fade, interactive checklists, and source citation chips.
   - Tool activity cards: collapsible hairline card showing tool icon, status spinner/check, arguments, duration, and structured output (including interactive Chess board card).
7. **Dictation Voice Pill**:
   - Deep obsidian pill (`#14121F`) with animated 4-spot radial gradient mesh (`#4A2FB0`, `#7B4FE0`, `#3E63E0`, `#D27BD6`), reactive audio bar peaks, live transcript preview, stop/insert controls.
8. **Settings Overlay**:
   - Modal sheet (`--loci-bg-card`, `--loci-radius-lg`, backdrop scrim) with left navigation rail covering General, Appearance & Fonts, Models & Providers, Voice & Dictation, Memories, Skills, Local Agents, MCP Servers, Mail Accounts, Data & Backup, Diagnostics.
