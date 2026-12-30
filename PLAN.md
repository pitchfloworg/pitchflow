# PitchFlow — 0-to-100 Master Execution Plan & Engineering Blueprint

> **Repository:** `https://github.com/pitchfloworg/pitchflow`
> **Target Platform (MVP):** macOS on Apple Silicon (`arm64`, macOS 13.0+ / verified on macOS 15.3.1 Sequoia)
> **Core Speech Engine:** [TelegramMessenger/TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) (`dkaraush/tinyasr`, Apache-2.0) running 100% locally via Relaxed SIMD WebAssembly in an Electron `utilityProcess`
> **Product Ethos:** Free forever · Zero login · Zero cloud · Sub-100ms local speech-to-text into any macOS app

---

## Table of Contents

- [0. Golden Rules, Host Baseline & Non-Negotiables](#0-golden-rules-host-baseline--non-negotiables)
- [1. Product Vision, MVP Scope & 5 Offline Differentiators](#1-product-vision-mvp-scope--5-offline-differentiators)
- [2. Brand Identity & Visual Design System](#2-brand-identity--visual-design-system)
- [3. System Architecture & Data Flow Diagrams](#3-system-architecture--data-flow-diagrams)
- [4. Verified Stack, Configs & Complete Directory Map](#4-verified-stack-configs--complete-directory-map)
- [5. TinyASR WASM Engine, Model Catalog & Offline Downloader](#5-tinyasr-wasm-engine-model-catalog--offline-downloader)
- [6. macOS Native Swift 5.7.2 Helpers, Floating Pill Window & Audio Pipeline](#6-macos-native-swift-572-helpers-floating-pill-window--audio-pipeline)
- [7. SQLite Data Layer, Typed IPC, SWR Integration & Post-Processor Pipeline](#7-sqlite-data-layer-typed-ipc-swr-integration--post-processor-pipeline)
- [8. Screen-by-Screen UI Specifications](#8-screen-by-screen-ui-specifications)
- [9. Phased 0-to-100 Execution Roadmap & Master TODO Checklist](#9-phased-0-to-100-execution-roadmap--master-todo-checklist)
- [10. Automated Testing (Vitest + Puppeteer E2E), Packaging & GitHub Release](#10-automated-testing-vitest--puppeteer-e2e-packaging--github-release)

---

## 0. Golden Rules, Host Baseline & Non-Negotiables

**Every agent executing any phase of this plan MUST obey these rules without exception.**

### 0.1 Verified Host Environment Baseline
Checked directly on this build machine:
- **Hardware / OS:** Apple Silicon `arm64`, macOS 15.3.1 (`24D70`)
- **Node / Package Managers:** `node v25.6.0`, `pnpm 11.25.0` (use **`pnpm`** exclusively for all installs & scripts)
- **Swift Toolchain:** Apple Swift `5.7.2` (`clang-1400.0.29.51`) with **macOS 13.1 SDK** (`/Applications/Xcode.app/Contents/Developer/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk`)
- **Rust Toolchain:** `rustc 1.64.0` (too old for TinyASR's Rust `edition = "2024"` — this is why PitchFlow uses TinyASR's official prebuilt Apache-2.0 Relaxed SIMD WASM binaries, achieving ~65×–90× realtime on Apple Silicon with zero Rust compilation!)
- **Git Config & Remote Status:** `aditya-pushkar` (`adityapushkar850@gmail.com`), `credential.helper=osxkeychain`; remote `https://github.com/pitchfloworg/pitchflow.git` verified **completely empty** (`git ls-remote` returns 0 refs — first `git push -u origin main` will fast-forward cleanly).
- **Available / Missing CLI Tools (Verified Live):**
  - Present: `swift`, `swiftc`, `sips`, `iconutil`, `codesign`, `say`, `curl`, `python3`
  - Missing: `gh` (GitHub CLI), `cmake`, `rsvg-convert`, `inkscape`, `magick` — **NEVER assume these exist!** Use our zero-dependency Swift/Node scripts for tray PNGs and `brew install gh` (or GitHub REST API `curl`) only in Phase 9.

### 0.2 Strict Coding, Optimization & Execution Rules
1. **100% TypeScript across the app (`src/**/*`)** — strictly typed, `strict: true`, zero `any` (use `unknown` + type guards).
2. **ZERO `class` Declarations or Expressions in `src/**/*`:**
   - Use **pure functions**, **React function components**, **custom React hooks**, **plain-object factory closures** (e.g., `createDatabase()`, `createAsrController()`), `utils/`, `libs/`, `fetchers/`, and dedicated `types/` files.
   - Enforced automatically via ESLint (`no-restricted-syntax`) AND TypeScript AST checker `pnpm run lint:no-classes` (`scripts/check-no-classes.mjs`).
   - **Single Browser-Spec Exception (explicitly outside `src/**/*.ts`):** `src/renderer/public/worklets/capture-worklet.js` is loaded directly by Chromium's `audioContext.audioWorklet.addModule()` in `AudioWorkletGlobalScope`, where the Web Audio WebIDL specification throws `TypeError: Illegal constructor` unless the processor inherits via `extends AudioWorkletProcessor`. Keep this file minimal (~95 lines, pure DSP) under `public/worklets/`, and keep **100% of `src/**/*.{ts,tsx}` completely class-free**.
   - **Why `trae-op/electron-modular-boilerplate` is rejected:** Built on `@devisfuture/electron-modular` with NestJS-style classes, decorators, and `reflect-metadata`, directly violating this rule. PitchFlow uses clean functional `electron-vite@6` instead.
3. **ZERO Copied Code:** Never copy a single line of code from `OpenWhispr/openwhispr`, Wispr Flow, or any proprietary repo. Every line of TypeScript, CSS, and Swift must be written fresh for PitchFlow.
4. **100% Offline & Zero Login:**
   - Never add authentication, accounts, telemetry, analytics, cloud API keys, or external CDN links (bundle all fonts locally via `@fontsource*` into Vite assets).
   - The **only** outbound runtime network calls allowed in the app are user-initiated downloads of official TinyASR model files from `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/*`. Once downloaded, PitchFlow must work with Wi-Fi completely turned off.
5. **Small-MB & Fast-Launch Engineering (NON-NEGOTIABLE):**
   - `src/main/`, `src/preload/`, and `src/main/workers/` MUST import **ONLY `electron` and Node built-ins (`node:*`)** — ZERO third-party runtime npm packages in Main! That lets `electron-builder` strip `node_modules/**/*` completely from `app.asar` (saving 25–45 MB!).
   - Strip non-English Chromium locales (`electronLanguages: ['en']`), use `compression: maximum`, keep `app.asar < 4 MB`, lazy-create the Dashboard window, and warm TinyASR WASM asynchronously after Tray + KeyHook boot (`< 350ms` cold launch to ready).
6. **Official Tailwind CSS v4 + Official `shadcn/ui` + SWR:**
   - Use `@tailwindcss/vite@^4.3.5` + `tailwindcss@^4.3.5` and official `shadcn/ui` CLI (`pnpm dlx shadcn@latest init` & `add`).
   - All Dashboard data reads go through pure IPC fetchers in `src/renderer/src/fetchers/` consumed by `swr` hooks in `src/renderer/src/hooks/`, synchronized via Main-to-Renderer `events:invalidate` events.
7. **Build in Chunks → Test in Intervals → Commit & Push Cadence:**
   - Work in small, verifiable chunks (Phases 0–9, with explicit sub-checkpoints).
   - After **every chunk**, run the exact Verification Gate (`typecheck`, `lint`, `lint:no-classes`, unit/integration tests, and `electron-vite build` where listed).
   - **STOP & FIX immediately** if any check fails — never carry red builds forward.
   - Immediately after each green gate, commit with the exact scoped commit message and **`git push origin main`** so progress is continuously backed up on `pitchfloworg/pitchflow`.

---

## 1. Product Vision, MVP Scope & 5 Offline Differentiators

### 1.1 Core Goal
Beat Wispr Flow on **speed** (sub-100ms local inference vs 1–2.5s cloud round-trips), **privacy** (0 bytes sent to the cloud), **cost** (free forever, open source, zero login), and **tactile craft** — while staying focused, compact, and rock-solid on macOS Apple Silicon.

### 1.2 Core MVP Features
1. **Universal System-Wide Dictation (Any macOS App):**
   - Hold global hotkey (`fn` default, or `Right ⌥`, `Right ⌘`, `⌥ Space`) to speak; release to inject clean formatted text into the active text box (Slack, Cursor, VS Code, Chrome, Arc, Mail, Notes, Terminal, Notion, WhatsApp, etc.).
   - Double-tap hotkey for **Hands-Free Lock** mode; tap again or click pill `✓` to finish; press `Esc` or click `✕` to cancel.
2. **Dark Floating "Resonance Pill" Overlay:**
   - Compact, anodized dark obsidian pill illuminated by **Signal Vermilion (`#FF5626`)** 60fps acoustic bars, non-activating (`focusable: false`, `showInactive()`), floats above fullscreen apps and anchors smartly near the text caret (with bottom-center dock fallback).
3. **Zero-Login 5-Step Onboarding:**
   - Welcome → macOS Permissions (Mic + Accessibility live poller) → Automatic TinyASR Engine Download (~35 MB verified SHA-256) → Live Mic VU + Interactive `fn` Keycap Tester → Live Dictation Sandbox with real Resonance Pill & latency celebration.
4. **Compact Desktop Studio Dashboard (`880×600`):**
   - `Home` (4-stat telemetry bar + searchable unlimited local SQLite history + source app badges + 1-click Copy / `+ Dictionary` / Delete), `Dictionary`, `Snippets`, `Tweaks`, `Models` (all 38 TinyASR packs / 75 languages + TinyLID), `Scratchpad`.
5. **Menu-Bar Tray Accessory Mode:**
   - Runs quietly in the macOS menu bar with monochrome template icon; Dock icon hides when Dashboard is closed to eliminate macOS Space-jump bugs.

### 1.3 Five "Wild & Wacky" 100%-Local Differentiators (Zero Cloud, Zero LLM)
Every one of these uses **TinyASR's native C/WASM features + macOS Accessibility + deterministic DSP/rules**:

| # | Differentiator | How It Works Locally | Why It Beats Wispr Flow |
| :--- | :--- | :--- | :--- |
| **1** | **App-Aware "Mind-Reader" BPE Context Biasing** | On hotkey press, `pitchflow-paste context` reads active app bundle ID, window title, and up to 300 chars around the cursor (strictly skipping `AXSecureTextField` password fields). A `<2ms` extractor pulls proper nouns, filenames (`ResonancePill.tsx`), camelCase/snake_case tokens, merges them with the user's Dictionary, and feeds them into `tinyasr_session_set_context(s, terms, 0, 0, score)`! | Wispr sends screenshots to a cloud LLM (slow + privacy risk). PitchFlow nails repo symbols & names at ~80ms with **0 bytes leaving the Mac**. History shows a `BPE +N` pill. |
| **2** | **Live Ghost Subtitles + Latency Speedometer Brag Badge** | While speaking, TinyASR streaming `partial` events render in a sleek dark **Ghost Subtitle Chip** `6px` above the Resonance Pill with a blinking Signal Vermilion caret. On finish, the pill flashes **`✓ 74ms`** (measured locally) and Home displays real WPM multiplier vs 45 WPM typing (`3.4× faster`). | Cloud tools hide lag behind spinners. PitchFlow turns ~65×–90× realtime Apple Silicon speed into a visceral hardware flex on every sentence. |
| **3** | **"Library Whisper Mode" (Adaptive DSP Auto-Gain + Gate)** | Toggleable (or auto-engaged when sustained RMS sits in `-45 to -24 dBFS`) right inside the `AudioWorklet`: noise floor gate (`< -55 dBFS` held at 1× so room hiss never hallucinates), adaptive AGC toward `-18 dBFS` (clamped `1×–6×`, 20ms attack / 300ms release), and `Math.tanh` soft limiter. Pill LED shifts to warm **Ember Amber (`#F59E0B`)**. | Speak barely above a whisper in a café, open office, or at midnight and still get clean transcription. |
| **4** | **Voice "Scratch That" Instant Rollback** | Main process caches the last injected character count & target PID for 15 seconds. Say *"scratch that"* (or *"scratch that, make it Thursday at four"*): deterministic prefix interceptor runs `pitchflow-paste rollback --count N` (`kVK_Delete` × `N`), flashes **`↩ Undone`** on the pill, and immediately injects the replacement if spoken in the same breath. | Instant hands-free editing at sub-100ms local latency without reaching for `⌘Z` or paying for an LLM rewrite. |
| **5** | **"Code Speak" Mode + Bilingual TinyLID Auto-Flow** | Auto-activates **`</>`** pill badge in IDEs/terminals (VS Code, Cursor, Zed, Xcode, Warp, Terminal, iTerm2, Ghostty): deterministic casing & syntax transforms (`"camel user auth"` → `userAuth`, `"snake sample rate"` → `sample_rate`, `"kebab pitch flow"` → `pitch-flow`, `"package dot json"` → `package.json`, `"git commit dash m"` → `git commit -m`). Paired with **TinyLID**, users with 2+ downloaded packs (e.g., `EN` + `HI` or `EN` + `ES`) can speak either language naturally and watch the pill tag flip `EN` ↔ `HI` automatically. | Developers get crisp identifiers without fighting autocorrect, and bilingual speakers never touch a language toggle. |

### 1.4 Explicit Non-Goals (Do NOT Build in MVP)
- No login, auth, cloud sync, subscriptions, or paywalls.
- No local LLM (Llama/Qwen) download or AI email/meeting summarizer / meeting notetaker.
- No Windows or Linux packaging/native hooks in MVP (macOS Apple Silicon first).
- No audio recording persistence to disk (raw PCM stays strictly in RAM and is discarded immediately after transcription).

---

## 2. Brand Identity & Visual Design System

### 2.1 Visual Direction — "Tactile Studio Editorial"
- **Light Mode ("Studio Paper"):** Warm unbleached archival paper (`#F7F5F0`), crisp `1px` hairline borders, physical keycaps (`fn`), editorial serif headlines, and tabular monospaced acoustic telemetry (`78ms`, `152 WPM`, `0 B CLOUD`).
- **Dark Mode ("Anodized Studio"):** Matte dark carbon (`#111110`) with warm parchment ink (`#F4F1EA`) and luminous **Signal Vermilion (`#FF5626`)**.
- **Floating Resonance Pill ("Anodized Obsidian"):** **ALWAYS dark** regardless of OS light/dark theme (`rgba(17, 17, 19, 0.90)` + `backdrop-filter: blur(20px)` + Signal Vermilion filament glow).
- **Primary Brand Color — Signal Vermilion:** Inspired by broadcast "ON AIR" studio lamps, Braun/Teenage Engineering hardware accents, and Swiss editorial ink. Zero overlap with Wispr Flow's violet or generic SaaS blue.

### 2.2 Exact CSS Tokens (`src/renderer/src/styles/globals.css`)
Import the 3 locally bundled `@fontsource` packages directly in `src/renderer/src/main.tsx` (and ONLY `plus-jakarta-sans` + `jetbrains-mono` in `src/renderer/src/pill.tsx` so the Pill never loads Instrument Serif!):
```ts
// In src/renderer/src/main.tsx (total ~150 KB local WOFF2 bundled by Vite — zero network requests)
import '@fontsource/instrument-serif/latin-400.css'
import '@fontsource/instrument-serif/latin-400-italic.css'
import '@fontsource-variable/plus-jakarta-sans/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
```
Paste these exact tokens into `globals.css` with Tailwind CSS v4 `@import "tailwindcss";` and `@theme inline`:

```css
@import "tailwindcss";

:root {
  /* Light Mode — "Studio Paper" */
  --bg-canvas: #F7F5F0;            /* oklch(0.968 0.008 85) */
  --bg-sidebar: #F1EEE7;           /* oklch(0.948 0.010 82) */
  --bg-surface: #FCFBF8;           /* oklch(0.988 0.004 85) */
  --bg-surface-hover: #ECE8DF;     /* oklch(0.930 0.011 82) */
  --border-subtle: #E4DFD4;        /* oklch(0.902 0.013 82) */
  --border-strong: #CFC8BA;        /* oklch(0.832 0.016 80) */

  --ink-primary: #161513;          /* >15:1 contrast */
  --ink-secondary: #5C5850;        /* >6.3:1 contrast */
  --ink-tertiary: #8E887D;

  /* Brand — Signal Vermilion (WCAG AA 4.55:1 with white text) */
  --brand: #E64319;                /* oklch(0.618 0.214 33.8) */
  --brand-hover: #CC3610;
  --brand-soft: #FDECE6;
  --brand-foreground: #FFFDFB;

  /* Semantic */
  --success: #1E8E5A;
  --warning: #C97A10;
  --danger: #D12F2F;

  /* shadcn/ui token mapping */
  --background: var(--bg-canvas);
  --foreground: var(--ink-primary);
  --card: var(--bg-surface);
  --card-foreground: var(--ink-primary);
  --popover: var(--bg-surface);
  --popover-foreground: var(--ink-primary);
  --primary: var(--brand);
  --primary-foreground: var(--brand-foreground);
  --secondary: var(--bg-surface-hover);
  --secondary-foreground: var(--ink-primary);
  --muted: var(--bg-sidebar);
  --muted-foreground: var(--ink-secondary);
  --accent: var(--brand-soft);
  --accent-foreground: var(--brand);
  --destructive: var(--danger);
  --destructive-foreground: #FFFDFB;
  --border: var(--border-subtle);
  --input: var(--border-strong);
  --ring: var(--brand);
  --radius: 0.625rem;

  /* Floating Resonance Pill — ALWAYS Dark Obsidian */
  --pill-bg: rgba(17, 17, 19, 0.90);
  --pill-border: rgba(255, 255, 255, 0.11);
  --pill-rim-top: rgba(255, 255, 255, 0.15);
  --pill-brand-core: #FF5626;
  --pill-brand-peak: #FF8854;
  --pill-brand-glow: rgba(255, 86, 38, 0.34);
  --pill-brand-ring: rgba(255, 86, 38, 0.48);
  --pill-whisper-amber: #F59E0B;
  --pill-text: #F5F3EE;
  --pill-text-muted: #9B968E;
  --pill-shadow: 0 10px 28px -6px rgba(0, 0, 0, 0.58),
                 0 2px 6px rgba(0, 0, 0, 0.38),
                 0 0 0 0.5px rgba(0, 0, 0, 0.85);
}

.dark {
  /* Dark Mode — "Anodized Studio" */
  --bg-canvas: #111110;
  --bg-sidebar: #0C0C0B;
  --bg-surface: #191917;
  --bg-surface-hover: #232220;
  --border-subtle: #2A2926;
  --border-strong: #3D3B37;

  --ink-primary: #F4F1EA;
  --ink-secondary: #A6A096;
  --ink-tertiary: #6E6961;

  --brand: #FF5626;
  --brand-hover: #FF6D42;
  --brand-soft: rgba(255, 86, 38, 0.14);
  --brand-foreground: #121110;

  --success: #34D399;
  --warning: #F59E0B;
  --danger: #F87171;
}

@theme inline {
  --font-serif: "Instrument Serif", Georgia, serif;
  --font-sans: "Plus Jakarta Sans Variable", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --radius-sm: calc(var(--radius) - 4px);
  --radius-md: calc(var(--radius) - 2px);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) + 4px);
}
```

### 2.3 Logo, App Icon, Favicon & DMG Assets ("The Vermilion Caret Chord")
5 vertical rounded pill bars in an asymmetric harmonic chord (`heights: 24% · 62% · 100% · 54% · 20%`). The tallest center bar in Signal Vermilion (`#FF5626`) doubles as vocal pitch peak + blinking text cursor caret (`|`).

#### A. `generate_image` Prompt — macOS App Icon (`build/icon-1024.png`, `AspectRatio: "1:1"`)
> Studio industrial product design macOS app icon centered on a full-bleed matte anodized obsidian black squircle background (#121214) with a subtle circular machined dark-aluminum recessed acoustic well in the center. Inside the well are five sculptural vertical pill-shaped rounded bars arranged horizontally in an asymmetric harmonic waveform (short, medium-tall, tallest center, medium, short). The four flanking bars are satin brushed warm titanium silver (#EAE6DF) with fine chamfered edges; the single tallest central bar is luminous Signal Vermilion orange-red (#FF5626) glowing softly like a precision studio ON-AIR filament and casting a subtle warm vermilion reflection onto the dark anodized metal cavity below. Inspired by Dieter Rams Braun audio hardware and Teenage Engineering industrial craft. Ultra-clean macro lighting, razor-sharp geometry, zero text, zero letters, minimalist iconic silhouette.

#### B. `generate_image` Prompt — DMG Installer Backdrop (`build/dmg-background@2x.png`, `AspectRatio: "3:2"` resized to `1320×800` & `660×400`)
> Minimalist Swiss editorial macOS DMG installer background on warm archival matte studio paper (#F5F2EB) with an ultra-subtle micro-dot acoustic grid texture (#E6E1D6). Clean uncluttered center canvas designed for two app icons positioned horizontally at left and right: between the left and right center areas is a single crisp minimalist geometric dashed acoustic flow line ending in a refined thin arrowhead in Signal Vermilion (#E64319) pointing left to right. Subtle refined dark charcoal caption centered near the very bottom edge reading "Drag PitchFlow to Applications · 100% Offline". Ultra-clean studio aesthetic, generous whitespace, no app icons drawn, no clutter, no gradients.

#### C. `.icns` + Favicon Generation Script (macOS Built-In `sips` + `iconutil`, zero external deps)
```bash
# Given build/icon-1024.png (1024x1024 PNG):
mkdir -p build/icon.iconset
for size in 16 32 128 256 512; do
  sips -z $size $size build/icon-1024.png --out build/icon.iconset/icon_${size}x${size}.png
  double=$((size * 2))
  sips -z $double $double build/icon-1024.png --out build/icon.iconset/icon_${size}x${size}@2x.png
done
iconutil -c icns build/icon.iconset -o build/icon.icns
sips -z 64 64 build/icon-1024.png --out src/renderer/public/favicon.png
rm -rf build/icon.iconset

# Resize DMG backdrop to exact 2x (1320x800) and 1x (660x400):
sips -z 800 1320 build/dmg-raw.png --out build/dmg-background@2x.png
sips -z 400 660 build/dmg-background@2x.png --out build/dmg-background.png
```

#### D. Monochrome macOS Menu-Bar Template Icon (`resources/tray/`)
> **HOST VERIFIED NOTE:** `rsvg-convert`, `inkscape`, and `magick` are NOT installed on this Mac, and `sips` cannot rasterize SVG cleanly. Use a zero-dependency **macOS CoreGraphics Swift script (`scripts/render-tray-icons.swift`)** run via `swift scripts/render-tray-icons.swift` (`NSBitmapImageRep` + `NSBezierPath(roundedRect:xRadius:yRadius:)`) to render crisp anti-aliased Retina PNGs directly!

- **Output files:** `resources/tray/trayTemplate.png` (`18×18`), `resources/tray/trayTemplate@2x.png` (`36×36`), `resources/tray/trayActive.png` (`18×18`), `resources/tray/trayActive@2x.png` (`36×36`), plus reference `resources/tray/trayTemplate.svg`.
- **Exact bar coordinates on an `18×18` logical grid** (scaled `×2` for `@2x`; note CoreGraphics Y-axis is bottom-up, so `yCG = 18 - ySVG - h`):
  - Bar 1: `x=1.0, ySVG=7.0, w=2.0, h=4.0, r=1.0`, alpha `0.72`
  - Bar 2: `x=4.5, ySVG=4.5, w=2.0, h=9.0, r=1.0`, alpha `0.88`
  - Bar 3 (Center): `x=8.0, ySVG=2.0, w=2.0, h=14.0, r=1.0`, alpha `1.00` (Black `#000000` for `trayTemplate`, Signal Vermilion `#FF5626` for `trayActive`)
  - Bar 4: `x=11.5, ySVG=5.0, w=2.0, h=8.0, r=1.0`, alpha `0.88`
  - Bar 5: `x=15.0, ySVG=7.5, w=2.0, h=3.0, r=1.0`, alpha `0.72`
  - Active Recording Dot (`trayActive` only): circle at `cx=15.5, cySVG=3.5, radius=1.6` in `#FF5626`.
- In Electron `tray.ts`: load `trayTemplate.png` (Electron automatically picks `@2x` on Retina displays when named `trayTemplate.png` / `trayTemplate@2x.png`!) and call `img.setTemplateImage(true)`. Swap to non-template `trayActive.png` while actively recording.

### 2.4 Dark Floating Resonance Pill Micro-States
Static transparent window size: **`388 × 112 px`** (accommodates `340×26` ghost chip + `6px` gap + `186×34` max pill + shadow buffer; pill anchored bottom-center inside canvas). All transitions use `cubic-bezier(0.22, 1, 0.36, 1)`.

| State | Pill Dimensions | Exact Composition |
| :--- | :--- | :--- |
| `idle` | **Slim Notch:** `46×8 px` (`opacity 0.6`, 4px dormant `#6E6961` center dot; hover `54×10 px` with `#FF5626` glint)<br>**Hidden (optional):** `0 px` (window hidden) | Minimal calm presence; never distracts. |
| `listening` | **`118 × 32 px`** (`1px solid rgba(255,86,38,0.36)`) | Left: `7×7px` pulsing `#FF5626` LED (or `#F59E0B` Amber when Whisper Mode active). Center: **9 live 60fps acoustic bars** (`2.5px` wide, `3px` gap, `rx 99px`, `scaleY` driven by audio RMS; center 5 `#FF5626 → #FF8854`, outer 4 `rgba(255,136,84,0.5)`). Right: `10px` JetBrains Mono tag (`EN`, `HI`, `</>`), swapping to `0:04` timer after 3s. |
| `ghost-chip` | `min 80px`, `max 340px` × `26px`, `radius 9px`, `6px` above pill | Optional live TinyASR partial transcript (`12px` Plus Jakarta Sans `#F5F3EE`) with CSS left-edge fade mask (`linear-gradient(90deg, transparent, black 18px)`) + blinking `2×12px` `#FF5626` caret. |
| `handsfree` | **`156 × 34 px`** (`1px solid var(--pill-brand-ring)`) | Left: `22×22px` circle `✕` Cancel button. Center: 7 live Vermilion bars + mono timer `0:12`. Right: `22×22px` solid `#FF5626` `✓` Confirm button (`#121110` check). Clickable without stealing focus! |
| `processing` | **`90 × 32 px`** | `38×3px` track with `#FF5626 → #FF9A6C` comet sweep (`420ms`) + `10px` mono `ASR`. Enforce `110ms` min display floor so 40ms finishes don't flicker. |
| `injected` | **`102 × 32 px`** (auto-fades after `950ms`) | Animated `#FF5626` checkmark (`14×14px`) + tabular mono latency badge **`78ms`** (or **`↩ Undone`** on Scratch That). |
| `copied-fallback` | **`186 × 34 px`** (`2.8s`) | Amber rim `rgba(245,158,11,0.38)` + clipboard icon + `Copied · ⌘V to paste`. |
| `error` | **`178 × 34 px`** (`2.8s`) | Crimson `#F87171` LED + concise reason (`No speech heard` / `Model not ready` / `Mic blocked`). |

---

## 3. System Architecture & Data Flow Diagrams

### 3.1 Multi-Process Topology
```mermaid
flowchart LR
  subgraph Native["macOS Native Swift 5.7.2 Helpers (resources/bin/)"]
    KH["pitchflow-key-hook\n(Dual CGEventTap -> JSON-lines)"]
    PA["pitchflow-paste\n(context | inject | rollback)"]
  end

  subgraph Main["Electron Main Process (src/main/)"]
    CTRL["dictation-controller.ts\n(State Machine + Rollback Cache)"]
    DB["db.ts\n(node:sqlite WAL)"]
    MM["model-manager.ts\n(HF Atomic Downloader)"]
    IPC["ipc/*\n(Typed Handlers + Invalidation)"]
    TRAY["tray.ts + windows.ts"]
  end

  subgraph Worker["Electron UtilityProcess (src/main/workers/)"]
    ASR["tinyasr-worker.ts\n(tinyasr-relaxed / mt-relaxed WASM\n+ Silero VAD + TinyPar + TinyLID)"]
    MT["tinyasr-mt-helper.ts\n(Optional 1-4 worker_threads)"]
  end

  subgraph Renderers["Electron Renderers (React 19 + Tailwind v4 + shadcn/ui)"]
    PILL["Pill Window (pill.html)\nAudioWorklet + Resonance Pill\n(focusable:false, type:panel)"]
    DASH["Dashboard / Onboarding (index.html)\nSWR Fetchers + 6 Studio Views"]
  end

  KH -- "stdout JSON-lines" --> CTRL
  CTRL -- "stdin JSON commands" --> KH
  CTRL -- "execFile context/inject/rollback" --> PA
  PILL -- "Direct MessagePort\n(Zero-copy 16kHz Float32 PCM)" --> ASR
  CTRL <-- "parentPort control & partial/final JSON" --> ASR
  ASR <-- "SharedArrayBuffer Atomics" --> MT
  CTRL -- "pill state & ghost text" --> PILL
  IPC <--> DB
  IPC <--> MM
  DASH <-- "window.pitchflow IPC + SWR" --> IPC
  CTRL -- "events:invalidate" --> DASH
```

### 3.2 End-to-End Dictation Lifecycle
```mermaid
sequenceDiagram
  participant User
  participant KeyHook as pitchflow-key-hook
  participant Main as Main Controller
  participant Paste as pitchflow-paste
  participant Pill as Pill + AudioWorklet
  participant ASR as TinyASR UtilityProcess

  User->>KeyHook: Press & hold [fn]
  KeyHook-->>Main: {"event":"hotkey_down","key":"fn"}
  par Parallel Warmup (<30ms)
    Main->>Paste: pitchflow-paste context --wake-electron
    Main->>Pill: start-capture (whisperMode, deviceId)
  end
  Paste-->>Main: {app, window, caret, nearbyText}
  Main->>Main: Extract BPE terms (App context + Dictionary)
  Main->>ASR: session-start {lang/auto, bpeTerms, codeSpeak}
  Main->>Pill: showInactive() at caret/dock + state="listening"
  loop Every 100ms (1,600 Float32 samples @ 16kHz)
    Pill-->>ASR: MessagePort transfer Float32Array (zero-copy)
    Pill->>Pill: Update 9-bar 60fps waveform from RMS
    ASR-->>Main: {"type":"partial","open":[...],"tail":[...]}
    Main-->>Pill: Update Ghost Subtitle chip
  end
  User->>KeyHook: Release [fn]
  KeyHook-->>Main: {"event":"hotkey_up","durationMs":1840}
  Main->>Pill: stop-capture + state="processing"
  Main->>ASR: session-finish
  ASR-->>Main: {"type":"commit"/"replace", text, words, lang, inferMs}
  Main->>Main: Run deterministic post-processor\n(Scratch That? -> Code Speak -> Snippets -> Fillers -> Dictionary)
  alt "Scratch That" Rollback
    Main->>Paste: pitchflow-paste rollback --count N
    opt Has replacement text
      Main->>Paste: pitchflow-paste inject --mode auto (stdin)
    end
  else Normal Injection
    Main->>Paste: pitchflow-paste inject --mode auto (stdin)
  end
  Paste-->>Main: {"ok":true,"method":"type|paste","elapsedMs":...}
  Main->>Main: Save to node:sqlite + emit events:invalidate ['history','stats']
  Main->>Pill: state="injected", latencyMs=inferMs (auto-fade 950ms)
```

---

## 4. Verified Stack, Configs & Complete Directory Map

### 4.1 Exact Verified `package.json`
> **CRITICAL VERSION PINS (EVERY VERSION VERIFIED LIVE ON NPM):**
> 1. **Pin `"typescript": "^5.9.3"`** — DO NOT use `latest` (`7.1.2` breaks `typescript-eslint@8.79.0`).
> 2. **Pin `"@eslint/js": "^10.0.1"`** — `10.17.0` does NOT exist on npm (`eslint` is `10.17.0`, `@eslint/js` is `10.0.1`).
> 3. **Pin `"@tailwindcss/vite": "^4.3.5"`** — `<= 4.2.1` fails `vite@8.4.6` peer deps.
> 4. **Pin `"@types/node": "^24.0.0"`** — matches Electron 45.8.3's embedded Node 24.24.0 runtime (prevents accidentally calling Node 25/26-only APIs).
> 5. **Use built-in `node:sqlite`** — zero native SQLite compilation needed.
> 6. **Zero runtime `node_modules` in Main:** All UI/font deps are bundled into `out/renderer/` by Vite, and Main/Preload/Workers import ONLY `electron` + `node:*`. In `electron-builder.yml`, `'!node_modules/**/*'` keeps `app.asar < 4 MB` even after `shadcn add` installs Radix/cmdk!

```json
{
  "name": "pitchflow",
  "version": "0.1.0",
  "description": "Free, 100% offline macOS voice-to-text powered by TinyASR",
  "main": "./out/main/index.js",
  "author": "PitchFlow Contributors",
  "license": "MIT",
  "homepage": "https://github.com/pitchfloworg/pitchflow",
  "repository": {
    "type": "git",
    "url": "https://github.com/pitchfloworg/pitchflow.git"
  },
  "scripts": {
    "setup:wasm": "node scripts/download-wasm.mjs",
    "build:tray": "swift scripts/render-tray-icons.swift",
    "build:swift": "bash scripts/build-swift.sh",
    "dev": "pnpm run build:swift && electron-vite dev",
    "build": "pnpm run build:swift && electron-vite build",
    "preview": "electron-vite preview",
    "typecheck": "tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.web.json",
    "lint": "eslint src tests",
    "lint:no-classes": "node scripts/check-no-classes.mjs",
    "test": "vitest run",
    "test:watch": "vitest",
    "test:e2e": "pnpm run build && vitest run --config vitest.e2e.config.ts",
    "verify": "pnpm run typecheck && pnpm run lint && pnpm run lint:no-classes && pnpm run test",
    "dist:mac": "pnpm run build && electron-builder --mac --arm64"
  },
  "dependencies": {
    "@fontsource-variable/jetbrains-mono": "^6.0.2",
    "@fontsource-variable/plus-jakarta-sans": "^6.0.2",
    "@fontsource/instrument-serif": "^6.0.1",
    "class-variance-authority": "^0.7.1",
    "clsx": "^2.1.1",
    "lucide-react": "^1.97.0",
    "react": "^19.3.1",
    "react-dom": "^19.3.1",
    "swr": "^2.5.1",
    "tailwind-merge": "^3.7.3"
  },
  "devDependencies": {
    "@eslint/js": "^10.0.1",
    "@tailwindcss/vite": "^4.3.5",
    "@types/node": "^24.0.0",
    "@types/react": "^19.3.4",
    "@types/react-dom": "^19.3.0",
    "@vitejs/plugin-react": "^6.4.0",
    "electron": "^45.8.3",
    "electron-builder": "^26.18.0",
    "electron-vite": "^6.0.0",
    "eslint": "^10.17.0",
    "jsdom": "^26.1.0",
    "puppeteer-core": "^26.3.0",
    "tailwindcss": "^4.3.5",
    "typescript": "^5.9.3",
    "typescript-eslint": "^8.79.0",
    "vite": "^8.4.6",
    "vitest": "^5.1.2"
  }
}
```

### 4.2 Exact `electron.vite.config.ts`
> Do NOT import deprecated `externalizeDepsPlugin()` (`electron-vite@6` externalizes deps automatically). Still explicitly externalize `'node:sqlite'`.

```ts
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    build: {
      rollupOptions: {
        external: ['node:sqlite'],
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          'workers/tinyasr-worker': resolve(__dirname, 'src/main/workers/tinyasr-worker.ts'),
          'workers/tinyasr-mt-helper': resolve(__dirname, 'src/main/workers/tinyasr-mt-helper.ts')
        }
      }
    }
  },
  preload: {
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          pill: resolve(__dirname, 'src/preload/pill.ts')
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: {
          main: resolve(__dirname, 'src/renderer/index.html'),
          pill: resolve(__dirname, 'src/renderer/pill.html')
        }
      }
    }
  }
})
```

### 4.3 Exact `eslint.config.mjs` (Zero-Class Enforcement)
```js
import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['out/**', 'dist/**', 'node_modules/**', 'src/renderer/public/worklets/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ClassDeclaration, ClassExpression',
          message:
            'Classes are strictly forbidden in PitchFlow TypeScript code. Use pure functions, React hooks, and closure factories.'
        }
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }]
    }
  }
)
```

### 4.4 `shadcn/ui` Init Note with `electron-vite`
Because `shadcn@4.x` looks for a root `vite.config.ts` during `init`:
1. Temporarily create a 10-line root `vite.config.ts` with `plugins: [react(), tailwindcss()]` and `resolve.alias: { '@': resolve(__dirname, 'src/renderer/src') }` plus root `tsconfig.json` with `"paths": { "@/*": ["./src/renderer/src/*"], "@shared/*": ["./src/shared/*"] }`.
2. Run `pnpm dlx shadcn@latest init` (select Neutral base color, CSS variables = yes, Tailwind v4 mode — no `tailwind.config.js`).
3. Ensure `components.json` points `tailwind.css` to `src/renderer/src/styles/globals.css` and aliases to `@/components`, `@/libs/cn`, `@/components/ui`, `@/hooks`.
4. Install needed official components:
   ```bash
   pnpm dlx shadcn@latest add button card input switch tabs select progress badge tooltip scroll-area dialog command separator textarea
   ```
5. Delete the temporary root `vite.config.ts` after `shadcn` init/add completes.

### 4.5 Complete Project Directory Map
```text
pitchflow/
├── PLAN.md
├── README.md
├── LICENSE                              # MIT
├── package.json
├── electron.vite.config.ts
├── electron-builder.yml
├── components.json                      # shadcn/ui config
├── eslint.config.mjs
├── tsconfig.json
├── tsconfig.node.json                   # moduleResolution: "bundler"
├── tsconfig.web.json
├── vitest.config.ts
├── vitest.e2e.config.ts
├── .gitignore
├── scripts/
│   ├── download-wasm.mjs                # Fetches + SHA-256 verifies tinyasr-relaxed.wasm + tinyasr-mt-relaxed.wasm
│   ├── build-swift.sh                   # Compiles Swift 5.7.2 helpers -> resources/bin/
│   ├── build-icons.sh                   # icon-1024.png -> icon.icns + favicon.png + DMG 1x/2x
│   ├── render-tray-icons.swift          # Zero-dep CoreGraphics script -> resources/tray/{trayTemplate,trayActive}{,@2x}.png
│   └── check-no-classes.mjs             # TypeScript AST check: fails CI on any ClassDeclaration/ClassExpression in src/
├── build/                               # electron-builder buildResources
│   ├── icon-1024.png                    # Generated via generate_image
│   ├── icon.icns                        # Built via iconutil
│   ├── dmg-background.png               # 660x400
│   └── dmg-background@2x.png            # 1320x800
├── resources/                           # Bundled via extraResources (outside app.asar)
│   ├── wasm/
│   │   ├── tinyasr-relaxed.wasm         # 881,201 bytes
│   │   └── tinyasr-mt-relaxed.wasm      # 935,138 bytes
│   ├── bin/                             # Gitignored compiled arm64 Mach-O binaries
│   │   ├── pitchflow-key-hook
│   │   └── pitchflow-paste
│   └── tray/
│       ├── trayTemplate.svg
│       ├── trayTemplate.png             # 18x18
│       ├── trayTemplate@2x.png          # 36x36
│       ├── trayActive.png               # 18x18 (Signal Vermilion active)
│       └── trayActive@2x.png            # 36x36
├── native/macos/
│   ├── pitchflow-key-hook.swift         # Dual CGEventTap + chord guard + double-tap hands-free
│   └── pitchflow-paste.swift            # context | inject | rollback CLI
├── src/
│   ├── shared/
│   │   ├── types/
│   │   │   ├── dictation.ts             # DictationRecord, DictationStats, PillState, GhostUpdate
│   │   │   ├── dictionary.ts            # DictionaryEntry, BiasStrength
│   │   │   ├── snippet.ts               # SnippetEntry
│   │   │   ├── settings.ts              # AppSettings, HotkeyId, PillPositionMode, ThemeMode
│   │   │   ├── model.ts                 # ModelPackMeta, InstalledModel, DownloadProgress
│   │   │   ├── native.ts                # KeyHookEvent, PasteContext, PasteInjectResult
│   │   │   ├── worker.ts                # WorkerRequest, WorkerResponse
│   │   │   └── ipc.ts                   # PitchFlowApi, PillApi, InvalidationPayload
│   │   └── constants/
│   │       ├── channels.ts              # All IPC channel string literals
│   │       ├── models.ts                # Verified 41-file HuggingFace TinyASR catalog
│   │       └── ide-apps.ts              # Bundle IDs for Code Speak & Terminal denylist
│   ├── main/
│   │   ├── index.ts                     # App lifecycle, single-instance lock, bootstrap
│   │   ├── libs/
│   │   │   ├── db.ts                    # createDatabase() over node:sqlite (WAL + toPlainRow)
│   │   │   ├── windows.ts               # createWindowManager(): Dashboard + Pill NSPanel + Dock logic
│   │   │   ├── tray.ts                  # createTrayController()
│   │   │   ├── swift-key-hook.ts        # createKeyHookBridge(): spawns pitchflow-key-hook + JSON-lines
│   │   │   ├── swift-paste.ts           # createPasteBridge(): context(), inject(), rollback()
│   │   │   ├── model-manager.ts         # createModelManager(): atomic HF stream + SHA-256 + gunzip
│   │   │   ├── asr-controller.ts        # createAsrController(): spawns UtilityProcess + MessageChannelMain
│   │   │   ├── dictation-controller.ts  # Orchestrates hotkey -> context -> capture -> ASR -> postprocess -> inject
│   │   │   └── permissions.ts           # checkPermissions(), requestMicrophone(), openAccessibilitySettings()
│   │   ├── utils/
│   │   │   ├── paths.ts                 # Dev vs packaged resource/userData/models/bin resolvers
│   │   │   ├── bpe-context.ts           # Extracts proper nouns/camelCase/filenames from PasteContext
│   │   │   ├── text-postprocessor.ts    # Pure pipeline: Scratch That -> Code Speak -> Snippets -> Fillers -> Dict
│   │   │   ├── code-speak.ts            # Deterministic camel/snake/kebab/dot/flag transforms
│   │   │   └── pill-geometry.ts         # Caret proximity + screen clamping + dock fallback math
│   │   ├── ipc/
│   │   │   ├── register-all-ipc.ts
│   │   │   ├── register-history-ipc.ts
│   │   │   ├── register-dictionary-ipc.ts
│   │   │   ├── register-snippets-ipc.ts
│   │   │   ├── register-settings-ipc.ts
│   │   │   ├── register-models-ipc.ts
│   │   │   ├── register-system-ipc.ts   # Permissions, mic test, hotkey test, E2E triggers
│   │   │   └── register-pill-ipc.ts     # Hover click-through toggle, handsfree cancel/confirm
│   │   └── workers/
│   │       ├── tinyasr-worker.ts        # UtilityProcess hosting TinyASR WASM + Silero VAD + TinyPar + TinyLID
│   │       └── tinyasr-mt-helper.ts     # node:worker_threads SharedArrayBuffer Atomics helper
│   ├── preload/
│   │   ├── index.ts                     # Exposes typed window.pitchflow for Dashboard/Onboarding
│   │   └── pill.ts                      # Exposes minimal typed window.pitchflowPill + audio MessagePort forwarder
│   └── renderer/
│       ├── index.html                   # Main Dashboard/Onboarding HTML
│       ├── pill.html                    # Transparent Resonance Pill HTML
│       ├── public/
│       │   ├── favicon.png
│       │   └── worklets/
│       │       └── capture-worklet.js   # Minimal WebIDL AudioWorkletProcessor (16kHz downsample + Whisper AGC + RMS)
│       └── src/
│           ├── main.tsx                 # SWRConfig + ThemeProvider + App
│           ├── pill.tsx                 # ResonancePillRoot + AudioCaptureBridge
│           ├── App.tsx                  # Routes between Onboarding (if !onboardingCompleted) and DashboardShell
│           ├── styles/
│           │   └── globals.css          # Tailwind v4 + Signal Vermilion tokens (fonts imported via @fontsource/* in main.tsx)
│           ├── types/
│           │   └── window.d.ts          # Window.pitchflow & Window.pitchflowPill declarations
│           ├── libs/
│           │   ├── cn.ts                # clsx + tailwind-merge
│           │   └── formatters.ts        # formatLatency, formatWpm, formatBytes, formatRelativeTime
│           ├── utils/
│           │   ├── audio-capture.ts     # On-demand getUserMedia + AudioWorklet + MessagePort sender
│           │   └── sound-chimes.ts      # Optional subtle Web Audio micro-chimes (start/stop ticks)
│           ├── fetchers/
│           │   ├── history.ts
│           │   ├── dictionary.ts
│           │   ├── snippets.ts
│           │   ├── settings.ts
│           │   ├── models.ts
│           │   └── system.ts
│           ├── hooks/
│           │   ├── use-ipc-sync.ts      # Subscribes to events:invalidate -> global SWR mutate
│           │   ├── use-history.ts
│           │   ├── use-stats.ts
│           │   ├── use-dictionary.ts
│           │   ├── use-snippets.ts
│           │   ├── use-settings.ts
│           │   ├── use-models.ts
│           │   ├── use-permissions.ts
│           │   ├── use-theme.ts
│           │   └── use-pill-state.ts
│           ├── components/
│           │   ├── ui/                  # Official shadcn/ui components
│           │   ├── brand/
│           │   │   ├── pitchflow-mark.tsx     # Vermilion Caret Chord SVG component
│           │   │   └── keycap-badge.tsx       # Tactile Mac keycap ([fn], [⌥], [⌘])
│           │   ├── layout/
│           │   │   ├── dashboard-shell.tsx    # 212px sidebar + 38px drag bar + hardware footer strip
│           │   │   └── sidebar-nav.tsx
│           │   ├── pill/
│           │   │   ├── resonance-pill.tsx     # All 8 micro-states + 9-bar 60fps waveform
│           │   │   └── ghost-subtitle.tsx     # Floating streaming partial chip
│           │   └── onboarding/
│           │       ├── step-welcome.tsx
│           │       ├── step-permissions.tsx
│           │       ├── step-model-download.tsx
│           │       ├── step-mic-hotkey.tsx
│           │       └── step-sandbox.tsx
│           └── pages/
│               ├── onboarding-page.tsx
│               ├── home-page.tsx        # 4-stat bar + searchable unlimited history
│               ├── dictionary-page.tsx  # Native BPE biasing manager
│               ├── snippets-page.tsx    # Voice trigger -> expansion manager
│               ├── tweaks-page.tsx      # Hotkey, Pill, Speech, Whisper, Code Speak, Theme
│               ├── models-page.tsx      # 38 language packs + TinyLID + storage meter
│               └── scratchpad-page.tsx  # Local playground with live WPM/latency/BPE telemetry
└── tests/
    ├── unit/
    │   ├── smoke.test.ts                # Phase 0 baseline Vitest check
    │   ├── db.test.ts
    │   ├── text-postprocessor.test.ts
    │   ├── code-speak.test.ts
    │   ├── bpe-context.test.ts
    │   ├── pill-geometry.test.ts
    │   ├── model-manager.test.ts
    │   ├── ipc-handlers.test.ts
    │   └── tinyasr-wasm.test.ts         # Real TinyASR WASM load + audio inference test
    ├── e2e/
    │   └── app.e2e.ts                   # Puppeteer E2E against real compiled Electron app
    └── fixtures/
        └── hello-16k.wav                # Generated via macOS `say --file-format=WAVE` for real ASR test
```

### 4.6 Small-MB Footprint & Fast Cold-Launch Optimization Architecture
PitchFlow is engineered to stay lean in disk/download size and launch instantaneously:

#### A. App Size ("Small in MB") Optimizations & Hard Budgets
| Component | Optimization Strategy | Hard Budget |
| :--- | :--- | :--- |
| **`app.asar`** | Main/Preload/Workers import **ONLY `electron` + `node:*`**; Vite pre-bundles & tree-shakes Renderer; `electron-builder.yml` sets `'!node_modules/**/*'` and `'!**/*.map'`. | **`< 4 MB`** (target ~1.5 MB) |
| **Fonts** | Only `@fontsource/instrument-serif/latin-400{,-italic}.css` + variable `plus-jakarta-sans` & `jetbrains-mono` (`wght.css`) — zero unused weights/scripts. | **`< 250 KB`** |
| **TinyASR WASM** | Two official Apache-2.0 Relaxed SIMD binaries (`tinyasr-relaxed.wasm` 881 KB + `tinyasr-mt-relaxed.wasm` 935 KB). Zero Rust/C++ dylibs or ONNX Runtime binaries. | **`< 2 MB`** |
| **Swift Helpers** | Two stripped `-O` arm64 binaries (`pitchflow-key-hook`, `pitchflow-paste`), zero SwiftUI/third-party frameworks. | **`< 1 MB`** |
| **Chromium Locales** | `electronLanguages: ['en']` in `electron-builder.yml` strips 50+ `.lproj` locale directories (~20 MB saved inside `.app`). | English-only `.lproj` |
| **ASR Weights** | **NOT bundled in `.dmg`** — downloaded on-demand (~34.8 MB total for default English + Spanish + Italian + Portuguese + VAD + TinyPar) into `~/Library/Application Support/PitchFlow/models/`. | `0 MB` inside `.dmg` |
| **Final `.dmg`** | `compression: maximum` + `asar: true` + `arm64`-only (no Intel `x64` universal binary doubling!). | **`< 115 MB`** (floor of Electron arm64 runtime; compare 250–450 MB for typical local Whisper apps!) |

#### B. Cold-Launch & Runtime Speed Optimizations
1. **Immediate Single-Instance Guard:** Call `app.requestSingleInstanceLock()` at line 1 of `src/main/index.ts` before initializing DB/workers; exit immediately if a second instance launches.
2. **Critical-Path Boot Order (`< 350ms` to Ready):**
   - Step 1 (`< 5ms`): Open `node:sqlite` DB (`WAL` mode) and load cached `AppSettings`.
   - Step 2 (`< 15ms`): Spawn `pitchflow-key-hook` asynchronously and attach `Tray` icon.
   - Step 3 (`< 60ms`): Create pre-warmed hidden **Resonance Pill** `BrowserWindow` (`show: false`, loads lightweight `pill.html` with `< 80 KB` JS — NEVER imports Dashboard/shadcn dialogs/Instrument Serif!).
   - Step 4 (**Lazy Dashboard**): ONLY create the `880×600` Dashboard `BrowserWindow` if `!settings.onboardingCompleted` OR user clicks Tray → "Open PitchFlow Studio". When closed, destroy the Dashboard window and call `app.dock.hide()` (saves ~120ms cold start and ~80 MB idle RAM!).
   - Step 5 (**Background WASM Warmup**): On `setImmediate` after Tray + KeyHook are live, spawn `tinyasr-worker` `UtilityProcess`, compile WASM once, and preload the primary `.tzf` + `silero_vad.onnx` + `tinypar.tpar` into worker RAM so the very first `fn` press has **0ms model-load stall**.
3. **Zero Main-Thread Sync Blocking:** Never call `execFileSync` or `readFileSync` on multi-MB model files in `src/main/`; all Swift invocations use async `execFile`, all model I/O stays inside `tinyasr-worker` `UtilityProcess`, and all audio chunks flow zero-copy over a direct `MessageChannelMain` `MessagePort` (bypassing Main entirely!).

---

## 5. TinyASR WASM Engine, Model Catalog & Offline Downloader

### 5.1 Prebuilt WASM Binaries (`scripts/download-wasm.mjs`)
Fetch both Apache-2.0 binaries from `https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/` into `resources/wasm/`:

| File | Exact URL | Verified Bytes | Verified SHA-256 | Imports |
| :--- | :--- | ---: | :--- | :--- |
| `tinyasr-relaxed.wasm` | `https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr-relaxed.wasm` | `881,201` | `02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d` | `{ env: { now: () => performance.now() / 1000 } }` |
| `tinyasr-mt-relaxed.wasm` | `https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/tinyasr-mt-relaxed.wasm` | `935,138` | `a129bb4e1eb5beabd3bdf544fc0491c7d3231d2f01aad5d1273eeb960dc4923f` | `{ env: { memory: sharedMem, now, parallel_for } }` |

`scripts/download-wasm.mjs` MUST:
1. Skip download if file already exists AND its byte length + SHA-256 match.
2. Download atomically to `<file>.part`, verify exact byte length + exact SHA-256 + `WebAssembly.validate(buf) === true`, then rename into `resources/wasm/<file>`.

### 5.2 Exact Verified TinyASR WASM C-ABI Wrapper Rules (`src/main/workers/tinyasr-worker.ts`)
1. **NEVER cache `new Uint8Array(MEM.buffer)`** — always read fresh `const u8 = () => new Uint8Array(MEM.buffer)` because `WebAssembly.Memory.grow()` detaches old typed array views!
2. **ALWAYS `.slice()` before `TextDecoder.decode()`:** `decoder.decode(u8().slice(ptr, end))` — V8 throws `TypeError` when decoding directly from a `SharedArrayBuffer`-backed view.
3. **Always free WASM heap allocations in `finally`:** Implement pure helpers `withBytes(ex, bytes, fn)`, `withCString(ex, str, fn)`, `withFloat32(ex, pcm, fn)` using `tinyasr_alloc` / `tinyasr_dealloc` (and `tinylid_alloc` / `tinylid_dealloc` for LID).
4. **STRICT Single-Language Rule (TinyASR v10):**
   - `tinyasr_session_new(m, langPtr, clockFnPtr, beam, lowCpu, errPtr, errLen)` MUST receive **EXACTLY ONE** language code (e.g., `"en"`, `"hi"`, `"es"`). Passing `""` or `"en,hi"` returns `0` (`NULL`)!
   - `beam`: pass `0` (default beam 4 — highest accuracy) or `1` (greedy, fastest). Default to `0`.
   - `lowCpu`: pass `0` on Apple Silicon.
   - `clockFnPtr`: pass `ex.tinyasr_clock()` (returns WASM function-table index for wall clock).
5. **BPE Context Biasing:**
   - Immediately after `tinyasr_session_new`, if `bpeTerms.length > 0`, join terms with `", "` (capped at 1200 chars) and call `tinyasr_session_set_context(s, titlePtr, 0, 0, score)` where `score` maps from Bias Strength: `subtle = 1.0`, `balanced = 1.5`, `strict = 2.2`.
6. **Streaming Events from `tinyasr_session_push` & `tinyasr_session_finish`:**
   - Each call returns a pointer to a null-terminated JSON string (or `0`). Parse JSON array/object events:
     - `{"type":"partial","open":[...],"tail":[...]}` → emit live Ghost Subtitle string to Main → Pill.
     - `{"type":"commit","words":[{"text":"Hello,","start":0.52,"end":0.9}, ...]}` → append to committed word buffer.
     - `{"type":"replace","words":[...]}` → emitted when `tinypar.tpar` is loaded on `finish()`; replaces committed buffer with paragraph-formatted words (respect `word.join === true` for `\n` / `\n\n` without adding extra spaces).
     - `{"type":"eou","at":3.1,"p":0.93}` → optional end-of-utterance telemetry.
7. **Auto-Language Mode with `tinylid`:**
   - When `settings.autoDetectLanguage === true` AND `tinylid.bin` is installed AND `>= 2` packs are downloaded:
   - Buffer the initial `<= 2.0s` (32,000 samples) of speech PCM while running `tinylid_detect(lidM, pcmPtr, n, candidateCodesCStr, langOutPtr, 32, probOutPtr)` (with `tinylid_set_vad` attached).
   - Once detected (or on `finish` if utterance `< 2.0s`), pick the winning installed language (falling back to primary language if confidence `< 0.45`), load that `.tzf` pack if not currently active (caching up to 2 loaded packs in RAM for instant switching), start `tinyasr_session_new(m, detectedLang, ...)`, replay buffered PCM, and stream the rest!
8. **Multi-Threaded Pool (`tinyasr-mt-helper.ts`):**
   - If `threads > 1`: create `sharedMem = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true })` and `ctl = new Int32Array(new SharedArrayBuffer(64))` (`[step, n, nextTask, doneCount, taskFn, ctxPtr]`), spawn `threads - 1` `node:worker_threads`, initialize `__stack_pointer` and `__wasm_init_tls`, and call `ex.tinyasr_set_parallel_for(m, ex.tinyasr_web_parallel_for(), 0, threads)` after `tinyasr_load`.
   - Wrap MT bootstrap in `try/catch` and fall back cleanly to single-threaded `tinyasr-relaxed.wasm` (already ~65× realtime!).

### 5.3 Verified 41-File HuggingFace TinyASR Model Catalog (`src/shared/constants/models.ts`)
Base URL: `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/<file>`
Store uncompressed files in `join(app.getPath('userData'), 'models')`.

#### Core Auxiliary Models (3 files)
| File | Raw Filename | Purpose | Gzipped Bytes | Verified LFS SHA-256 | Required |
| :--- | :--- | :--- | ---: | :--- | :--- |
| `silero_vad.onnx.gz` | `silero_vad.onnx` | Voice Activity Detection | `1,936,861` | `4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13` | **Yes** |
| `tinypar.tpar.gz` | `tinypar.tpar` | Smart paragraph & line breaks | `714,826` | `cc84c450dd4e4fd84932e09f1e4154cced22ce2026a2e949d26ceeca072a4d50` | **Yes (Default)** |
| `tinylid.bin.gz` | `tinylid.bin` | 78-language spoken LID | `3,877,996` | `40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876` | Optional (Auto-Lang) |

#### Featured & Complete Language Packs (38 `.tzf.gz` packs, verified live from HuggingFace API)
Default onboarding pack: **`en-es-it-pt.tzf.gz`** (`32,201,841` bytes — English + Spanish + Italian + Portuguese in 30.7 MiB; total first-run download with VAD + TinyPar = **34.85 MB**!).

| Pack File | Languages | Gzipped Bytes | Verified LFS SHA-256 |
| :--- | :--- | ---: | :--- |
| `en-es-it-pt.tzf.gz` **(Default)** | `en, es, it, pt` | `32,201,841` | `7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20` |
| `en-ru-uk.tzf.gz` | `en, ru, uk` | `33,400,935` | `5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53` |
| `hi-mr-ur.tzf.gz` | `hi, hi-Deva, mr, mr-Deva, ur` | `31,845,582` | `e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed` |
| `fr-de.tzf.gz` | `fr, de` | `32,274,593` | `bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226` |
| `ja.tzf.gz` | `ja` | `38,764,152` | `a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7` |
| `ko.tzf.gz` | `ko` | `37,771,646` | `90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0` |
| `zh.tzf.gz` | `zh` | `37,248,428` | `533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59` |
| `yue.tzf.gz` | `yue` | `39,728,127` | `8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e` |
| `ar.tzf.gz` | `ar` | `31,288,180` | `ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3` |
| `nl-sv-no-da-is-af.tzf.gz` | `nl, sv, no, da, is, af` | `38,278,216` | `f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234` |
| `pl-cs-sk.tzf.gz` | `pl, cs, sk` | `31,813,763` | `66ecf9a7b787e9dc77e8b1eb56357e38f309101ea8c531825b34961f8da891fd` |
| `tr-az.tzf.gz` | `tr, az` | `31,313,496` | `8c24de3262e4615cb0734a32be7ebf9e48eaddf60d9a9bfd4f95d16bb0691a78` |
| `id-ms.tzf.gz` | `id, ms` | `31,307,736` | `5f4dc3a9a59b4ffbac3dfcef3cbd487c1859cb3967f38c1400e7a85230ae7eac` |
| `vi.tzf.gz` | `vi` | `36,794,068` | `57435cb0ccc03aabd571b15fe550dcb5474f7abc75d4e7f541aaa7d5cf6d25fe` |
| `ta-te-kn-ml.tzf.gz` | `ta, te, kn, ml` | `38,749,394` | `650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853` |
| `gu-bn-pa-si-or-as.tzf.gz` | `gu, bn, pa, si, or, as` | `38,290,793` | `5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d` |
| `bn.tzf.gz` | `bn` | `35,834,382` | `acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791` |
| `bg-sr-hr-bs-sl-mk.tzf.gz` | `bg, sr, hr, bs, sl, mk` | `36,792,910` | `5a0818f88129b4ca15a6e5684901329a056661d9b8b8025d69ac8bb242d9d189` |
| `hu-fi-et.tzf.gz` | `hu, fi, et` | `37,774,766` | `1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353` |
| `ro-sq.tzf.gz` | `ro, sq` | `36,809,390` | `3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91` |
| `el.tzf.gz` | `el` | `35,845,004` | `d3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361` |
| `he.tzf.gz` | `he` | `37,799,563` | `dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365` |
| `fa.tzf.gz` | `fa` | `35,815,690` | `88dce8f9af55e337f325834222808017fe5764a35e5a8ac52375b47779808e71f` |
| `en-fa.tzf.gz` | `en, fa` | `30,111,631` | `026ec5da9f9eede7619f2c18e1fe2766a389dd6368f998572d2edc7cb9e36411` |
| `en-km.tzf.gz` | `en, km` | `30,127,841` | `3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590` |
| `th-lo.tzf.gz` | `th, lo` | `36,804,870` | `0293cfe94a3a344c308365e348570427d6436f7bcc737da961d69eedc4c2b7d8` |
| `am.tzf.gz` | `am` | `36,730,123` | `51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827` |
| `be.tzf.gz` | `be` | `36,771,925` | `550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744` |
| `ka-hy.tzf.gz` | `ka, hy` | `36,813,389` | `28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b` |
| `kk-ky.tzf.gz` | `kk, ky` | `37,766,858` | `9af0bc3bb49824d7c5e02a9f81118b19d5d8984af75479a8ab18e8e0ccc7bd12` |
| `ku.tzf.gz` | `ku` | `36,787,158` | `142e1985f19571e75761fecd7d40d27d67f6c21090e4245cdebbb28205b08ae8` |
| `lt-lv.tzf.gz` | `lt, lv` | `36,807,639` | `908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991` |
| `mn.tzf.gz` | `mn` | `36,715,471` | `4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295` |
| `my.tzf.gz` | `my` | `35,838,550` | `d0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce` |
| `tg.tzf.gz` | `tg` | `36,742,394` | `362f72d70df36b7c7dfeb78b440165d2c3035468dcb39eed0997aa371ebe2f69` |
| `tk.tzf.gz` | `tk` | `36,778,359` | `17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967` |
| `tt-ba.tzf.gz` | `tt, ba` | `37,754,681` | `3417ec872ce7cd9fff0935534a01d788d05b66d5c3e1b6c84f2b46d020442052` |
| `uz.tzf.gz` | `uz` | `34,192,838` | `28593eb4d94907077162a508c3953913e25ee1ae7e1c49888812e86e4a955546` |

### 5.4 Atomic Model Downloader Pipeline (`src/main/libs/model-manager.ts`)
1. Support `AbortController` per active download so users can cancel mid-flight cleanly.
2. Stream via Node built-in `fetch(url, { signal })` → write to `<rawName>.gz.part` while updating `crypto.createHash('sha256')` and emitting throttled (100ms) `models:progress` events (`{ id, phase: 'downloading'|'verifying'|'extracting'|'ready'|'error', downloadedBytes, totalBytes, speedBps, percent }`).
3. Verify `downloadedBytes === expectedGzipBytes` and `digest === expectedSha256` (on mismatch: unlink `.gz.part`, throw typed error).
4. Stream-gunzip `<rawName>.gz.part` → `<rawName>.part` via `stream/promises.pipeline(createReadStream, createGunzip, createWriteStream)`.
5. Atomically `fs.renameSync(<rawName>.part, <rawName>)`, delete `<rawName>.gz.part`, and update `models/manifest.json` (`{ id, rawName, rawBytes, gzipSha256, installedAt }`).
6. `checkModelsReady()` checks `manifest.json` + `fs.statSync(rawPath).size === rawBytes` locally with **zero network calls**.

### 5.5 Master Download, Build & Local Storage Manifest ("What, From Where, Where Saved, How Verified")
| Artifact | When Fetched / Built | Exact Source | Exact Local Path | Size | Integrity / Verification |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **npm & Fontsource packages** | Dev setup (Phase 0) | `pnpm install` (npm registry) | `node_modules/` (bundled into `out/renderer/` only; excluded from `app.asar`) | ~150 KB fonts bundled | `pnpm-lock.yaml` |
| **TinyASR WASM runtime** (2 files) | Build setup (Phase 3.1, committed to repo) | `https://raw.githubusercontent.com/dkaraush/tinyasr/main/web/{tinyasr-relaxed,tinyasr-mt-relaxed}.wasm` | `resources/wasm/` → packaged to `Contents/Resources/wasm/` | `1.82 MB` total | Exact bytes + SHA-256 + `WebAssembly.validate()` |
| **macOS Swift helpers** (2 binaries) | Build time (`pnpm run build:swift`, gitignored) | Compiled locally from `native/macos/*.swift` via Swift 5.7.2 | `resources/bin/` → packaged to `Contents/Resources/bin/` | `~350 KB` total | `--check-only` & `context` JSON exit `0` |
| **App Icon & DMG Backdrop** | Build setup (Phase 1, committed) | `generate_image` → `sips` + `iconutil` | `build/icon.icns`, `build/dmg-background{,@2x}.png`, `src/renderer/public/favicon.png` | `~1.2 MB` | File exists + `sips -g pixelWidth` |
| **Tray Retina PNGs** (4 files) | Build setup (Phase 1, committed) | `swift scripts/render-tray-icons.swift` | `resources/tray/{trayTemplate,trayActive}{,@2x}.png` | `< 10 KB` | File exists + exact `18×18` / `36×36` dims |
| **TinyASR Core Weights** (Default Onboarding) | First-run user download (Runtime) | `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/{en-es-it-pt.tzf,silero_vad.onnx,tinypar.tpar}.gz` | `~/Library/Application Support/PitchFlow/models/` (uncompressed) | `34.85 MB` download | LFS SHA-256 + byte length + atomic `.part` → gunzip → rename |
| **Optional Language Packs & TinyLID** | User click in `Models` view (Runtime) | `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/<pack>.gz` | `~/Library/Application Support/PitchFlow/models/` | `3.9 MB` (LID) + `30–40 MB` / pack | LFS SHA-256 + byte length + `manifest.json` |
| **SQLite Database** | Runtime auto-created | Local `node:sqlite` (`WAL`) | `~/Library/Application Support/PitchFlow/pitchflow.db` (or `$PITCHFLOW_USER_DATA` in E2E) | Starts `< 50 KB` | Schema migration + `PRAGMA foreign_keys = ON` |

---

## 6. macOS Native Swift 5.7.2 Helpers, Floating Pill Window & Audio Pipeline

### 6.1 Swift 5.7.2 Compiler Guardrails & Build Script (`scripts/build-swift.sh`)
```bash
#!/usr/bin/env bash
set -euo pipefail
mkdir -p resources/bin
SDK_PATH="$(xcrun --show-sdk-path)"

for name in pitchflow-key-hook pitchflow-paste; do
  swiftc -O \
    -target arm64-apple-macos13.0 \
    -sdk "$SDK_PATH" \
    -framework Cocoa \
    -framework CoreGraphics \
    -framework ApplicationServices \
    -framework Carbon \
    -o "resources/bin/$name" \
    "native/macos/$name.swift"
  chmod +x "resources/bin/$name"
done
```
**DO NOT USE** Swift 5.9+/6 syntax (`if`/`switch` expressions, `@Observable`, `consume`/`borrowing`, bare-slash regexes, typed throws) or macOS 14+ SDK APIs (`NSApp.activate()` no-arg).
**ALWAYS:** call `setbuf(stdout, nil)` on line 1 of `main`, check `CFGetTypeID(ref) == AXValueGetTypeID()` before casting `CFTypeRef`, use `kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String`, and keep `CGEventTapCallBack` strictly capture-free (state via `userInfo`).

### 6.2 `native/macos/pitchflow-key-hook.swift`
- **Architecture:** **Two** `CGEvent.tapCreate` taps on the **single main `CFRunLoop`**:
  1. `flagsTap`: `eventsOfInterest = 1 << CGEventType.flagsChanged.rawValue` (prevents macOS bug where combining `keyDown`/`keyUp` + `flagsChanged` drops `Fn`).
  2. `keyTap`: `eventsOfInterest = (1 << CGEventType.keyDown.rawValue) | (1 << CGEventType.keyUp.rawValue)`.
- Both callbacks re-enable their tap on `.tapDisabledByTimeout` / `.tapDisabledByUserInput` and emit `tap_reenabled`.
- **Supported Triggers:**
  - `fn`: `.flagsChanged`, `keyCode == 63`, `flags.contains(.maskSecondaryFn)` with NO `cmd`/`opt`/`ctrl`/`shift`. Swallow (`return nil`) when `swallowTrigger == true` to suppress Globe Emoji/Dictation popup. *(Never rely on `.maskSecondaryFn` alone — arrows & F-keys set it too!)*
  - `right_option`: `.flagsChanged`, `keyCode == 61`, `(flags.rawValue & 0x00000040) != 0` (`NX_DEVICERALTKEYMASK`).
  - `right_command`: `.flagsChanged`, `keyCode == 54`, `(flags.rawValue & 0x00000010) != 0` (`NX_DEVICERCMDKEYMASK`).
  - `option_space`: `.keyDown`/`.keyUp`, `keyCode == 49`, `flags.contains(.maskAlternate)` without `cmd`/`ctrl`. **Swallow (`return nil`)** on both down & up to prevent NBSP `U+00A0`.
  - `escape`: `.keyDown`, `keyCode == 53`, ONLY while `isRecording == true` → swallow & emit `{"event":"cancel","reason":"escape","ts":...}`.
- **Chord Guard + Double-Tap Hands-Free State Machine:**
  - Any other key or modifier while trigger is held marks `chordContaminated = true` and emits `hotkey_cancel` (`reason: "chord"`).
  - Clean release with `durationMs <= tapMaxMs` (default `300ms`) sets `lastCleanTapUpAt = nowMs`. A second clean press within `doubleTapGapMs` (`350ms`) promotes to `handsfree_toggle` (`active: true`); a subsequent clean press toggles `active: false`.
- **Graceful Permissions & Orphan Protection:**
  - If `!AXIsProcessTrusted()` on boot, emit `permission_denied` and poll every `1000ms` via `DispatchSourceTimer`; once granted, emit `permission_granted`, install taps, and emit `ready`.
  - Read JSON-line stdin commands (`configure`, `set_recording_state`, `check_permissions`, `quit`) on a background `DispatchQueue` dispatching mutations to `DispatchQueue.main`. Exit `0` immediately on stdin EOF so no orphan event tap ever lingers!

### 6.3 `native/macos/pitchflow-paste.swift`
Single fast CLI binary with **3 subcommands** (all stdout = single compact JSON line):
1. **`pitchflow-paste context [--wake-electron]`**
   - Reads `NSWorkspace.shared.frontmostApplication` (`bundleId`, `name`, `pid`).
   - If `--wake-electron` and bundle ID is Electron (`VSCode`, `Cursor`, `Slack`, `Notion`, `WhatsApp`, `Discord`, `Linear`, `Obsidian`, `Figma`), sets `"AXManualAccessibility" = kCFBooleanTrue` (never breaks window managers).
   - Reads focused window title & frame (fallback: `CGWindowListCopyWindowInfo` layer `0`).
   - **3-Tier Caret Cascade** (global top-left Quartz points — 1:1 with Electron `screen`):
     1. `kAXSelectedTextRangeAttribute` → `kAXBoundsForRangeParameterizedAttribute` (with zero-length `loc-1` fallback).
     2. `"AXSelectedTextMarkerRange"` → `"AXBoundsForTextMarkerRange"` (Chromium/Electron/WebKit `contentEditable`).
     3. Focused editable element frame (`kAXPositionAttribute` + `kAXSizeAttribute`).
   - **Safe `nearbyText` for BPE Context Biasing:** ONLY if focused element role is editable AND `role != "AXSecureTextField"` AND `subrole != "AXSecureTextField"`, read up to 300 characters around `AXSelectedTextRange` (otherwise `nearbyText: null`).
2. **`pitchflow-paste inject --mode auto|paste|type [--restore-delay-ms 280] [--type-threshold 120] [--key-delay-us 1500]`**
   - Reads UTF-8 text from **stdin** (never CLI args — avoids `ARG_MAX` & `ps` privacy leaks).
   - **`auto` rule:** Uses Unicode typing (`type`) when no `\n`/`\r`, `text.utf16.count <= 120`, and frontmost app is NOT in terminal/IDE denylist (`Terminal`, `iTerm2`, `kitty`, `Ghostty`, `Alacritty`, `Warp`, `WezTerm`, `JetBrains`, `Vim`). Otherwise uses clipboard-preserving `paste`.
   - **Path `paste`:** Snapshots `NSPasteboard.general` (capped `<= 64 MB`), calls `prepareForNewContents(with: .currentHostOnly)` (blocks Universal Clipboard), writes string + `org.nspasteboard.TransientType` + `org.nspasteboard.AutoGeneratedType`, resolves layout-aware `'v'` via `UCKeyTranslate` (fallback `kVK_ANSI_V`), posts `Cmd+V` via `.cghidEventTap`, waits `280ms` (`350ms` for Electron/Chromium), checks `pasteboard.changeCount == injectedChangeCount`, and restores original items with `org.nspasteboard.TransientType` on item 0.
   - **Path `type`:** Iterates Swift `Character` (grapheme clusters) → emits 1 grapheme per event (`<= 20` `UniChar`), attaches `keyboardSetUnicodeString` **ONLY on `keyDown`** (NEVER `keyUp` — avoids double chars in Chromium/Electron!), forces `flags = []`, and paces with `usleep(1500)`.
3. **`pitchflow-paste rollback --count <N>`** *(for Voice "Scratch That")*
   - Validates `1 <= N <= 250` and `AXIsProcessTrusted()`.
   - Posts `N` synthetic `kVK_Delete` (`0x33`) `keyDown`/`keyUp` pairs with `flags = []` via `.cghidEventTap` at `1500µs` pacing, returning `{"ok":true,"deleted":N}`.

### 6.4 Non-Activating Floating Pill `BrowserWindow` (`src/main/libs/windows.ts`)
- Exact config: `width: 388, height: 112, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false, acceptFirstMouse: false, type: 'panel'`, `webPreferences: { preload: ..., contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false }`.
- macOS calls:
  - `pillWindow.setAlwaysOnTop(true, 'screen-saver', 1)`
  - `pillWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })`
  - `pillWindow.setHiddenInMissionControl(true)`
  - `pillWindow.setIgnoreMouseEvents(true, { forward: true })` (toggled to `false` ONLY while pointer hovers interactive `handsfree` `✕`/`✓` buttons!)
- **NEVER call `pillWindow.show()` or `.focus()` — ALWAYS call `pillWindow.showInactive()`.**
- **Dock & Space-Jump Hygiene:** Hide Dock (`app.dock.hide()`) when Dashboard is closed; call `app.dock.show()` only when Dashboard opens. Never animate `setBounds` per frame — position once before `showInactive()` and animate purely in CSS GPU transforms.

### 6.5 Renderer Audio Capture (`src/renderer/public/worklets/capture-worklet.js` + `src/renderer/src/utils/audio-capture.ts`)
- Hosted inside the Pill renderer (`backgroundThrottling: false`) — zero extra Chromium renderer process!
- **CRITICAL `contextIsolation` + `MessagePort` Preload Rule (`src/preload/pill.ts`):**
  `contextBridge.exposeInMainWorld` CANNOT transfer `MessagePort` objects directly (it strips/fails with `DataCloneError`). You MUST forward the port from `src/preload/pill.ts` into the Pill renderer via `window.postMessage`:
  ```ts
  // src/preload/pill.ts
  ipcRenderer.on('asr-audio-port', (event) => {
    window.postMessage({ type: 'asr-audio-port' }, '*', event.ports)
  })
  // src/renderer/src/utils/audio-capture.ts receives event.ports[0] via window.addEventListener('message', ...)
  ```
- **On-Demand Lifecycle:** Open `getUserMedia` ONLY on `hotkey_down` and stop tracks + `audioCtx.close()` immediately on `hotkey_up`/`cancel` (keeps macOS orange mic dot off when idle and preserves AirPods 48kHz A2DP playback!).
- **Constraints:** `channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false` (disables WebRTC latency and prevents clipping whispered speech).
- **DSP inside `capture-worklet.js`:**
  1. Anti-aliased downsampler from hardware `sampleRate` (e.g., `48000` / `44100`) → exact `16000` Hz mono `Float32Array`.
  2. **Whisper Mode AGC:** if RMS `< 0.0018` (`-55 dBFS`) hold gain `1.0`; else smoothly adapt gain in `[1.0, 6.0]` toward target RMS `0.12` (`20ms` attack / `300ms` release) + `Math.tanh(sample * gain)` soft limiter.
  3. Compute 9-band visual envelope + RMS every `~33ms` → post to Pill React UI.
  4. Accumulate `1600`-sample (`100ms`) `Float32Array` chunks → transfer zero-copy via direct `MessageChannelMain` `MessagePort` (`port.postMessage({ type: 'pcm', seq, rms, buffer: chunk.buffer }, [chunk.buffer])`) straight to TinyASR `UtilityProcess`!

---

## 7. SQLite Data Layer, Typed IPC, SWR Integration & Post-Processor Pipeline

### 7.1 SQLite Schema (`src/main/libs/db.ts` using built-in `node:sqlite`)
Database location: `join(app.getPath('userData'), 'pitchflow.db')` (or `:memory:` in unit tests).
Pragmas on boot: `PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;`.

> **CRITICAL `node:sqlite` GOTCHA (verified on Node 25.6):** `stmt.get()` and `stmt.all()` return `[Object: null prototype]`. Always pass every row through `const toPlainRow = <T>(row: Record<string, unknown>): T => ({ ...row }) as T` before returning!

```sql
CREATE TABLE IF NOT EXISTS dictations (
  id              TEXT PRIMARY KEY,
  text            TEXT NOT NULL,
  raw_text        TEXT NOT NULL,
  language        TEXT NOT NULL DEFAULT 'en',
  word_count      INTEGER NOT NULL DEFAULT 0,
  audio_ms        INTEGER NOT NULL DEFAULT 0,
  inference_ms    INTEGER NOT NULL DEFAULT 0,
  wpm             INTEGER NOT NULL DEFAULT 0,
  app_bundle_id   TEXT,
  app_name        TEXT,
  bpe_terms_count INTEGER NOT NULL DEFAULT 0,
  code_speak_used INTEGER NOT NULL DEFAULT 0,
  whisper_used    INTEGER NOT NULL DEFAULT 0,
  inject_method   TEXT NOT NULL DEFAULT 'auto',
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dictations_created_at ON dictations(created_at DESC);

CREATE TABLE IF NOT EXISTS dictionary_entries (
  id              TEXT PRIMARY KEY,
  term            TEXT NOT NULL UNIQUE,
  replacement     TEXT,
  category        TEXT NOT NULL DEFAULT 'general',
  created_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS snippets (
  id              TEXT PRIMARY KEY,
  trigger_phrase  TEXT NOT NULL UNIQUE,
  expansion       TEXT NOT NULL,
  use_count       INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key             TEXT PRIMARY KEY,
  value_json      TEXT NOT NULL
);
```

### 7.2 Default `AppSettings` (`src/shared/types/settings.ts`)
```ts
export type HotkeyId = 'fn' | 'right_option' | 'right_command' | 'option_space'
export type PillPositionMode = 'caret' | 'bottom-center'
export type PillIdleMode = 'slim-notch' | 'hidden'
export type BiasStrength = 'subtle' | 'balanced' | 'strict'
export type CodeSpeakMode = 'off' | 'auto-ide' | 'always'
export type InjectMode = 'auto' | 'paste' | 'type'
export type ThemeMode = 'light' | 'dark' | 'system'

export interface AppSettings {
  onboardingCompleted: boolean
  hotkey: HotkeyId
  doubleTapHandsFree: boolean
  swallowTriggerKey: boolean
  primaryLanguage: string          // Default: 'en'
  autoDetectLanguage: boolean      // Default: false (requires TinyLID + 2 packs)
  asrThreads: number               // Default: 4 on Apple Silicon (1..4)
  asrBeamMode: 'accurate' | 'fast' // 'accurate' -> beam=0 (4), 'fast' -> beam=1 (greedy)
  pillPosition: PillPositionMode   // Default: 'caret'
  pillIdleMode: PillIdleMode       // Default: 'slim-notch'
  showGhostSubtitles: boolean      // Default: true
  showLatencyBadge: boolean        // Default: true
  whisperMode: 'off' | 'auto' | 'always' // Default: 'auto'
  stripFillerWords: boolean        // Default: true
  smartPunctuation: boolean        // Default: true
  voiceScratchThat: boolean        // Default: true
  codeSpeakMode: CodeSpeakMode     // Default: 'auto-ide'
  appAwareBpeBiasing: boolean      // Default: true
  bpeBiasStrength: BiasStrength    // Default: 'balanced'
  injectMode: InjectMode           // Default: 'auto'
  preferredMicDeviceId: string | null
  smartAirpodsMicFallback: boolean // Default: true
  soundChimes: boolean             // Default: true
  theme: ThemeMode                 // Default: 'light'
  launchAtLogin: boolean           // Default: false
}
```

### 7.3 Typed IPC Contract (`window.pitchflow`) & SWR Integration
- **Preload (`src/preload/index.ts`)** exposes strictly typed methods grouped by namespace:
  - `window.pitchflow.history`: `list(query)`, `stats()`, `remove(id)`, `clearAll()`, `copy(text)`
  - `window.pitchflow.dictionary`: `list()`, `upsert(entry)`, `remove(id)`
  - `window.pitchflow.snippets`: `list()`, `upsert(snippet)`, `remove(id)`
  - `window.pitchflow.settings`: `get()`, `update(patch)`
  - `window.pitchflow.models`: `catalog()`, `installed()`, `download(packId)`, `cancelDownload(packId)`, `remove(packId)`, `onProgress(cb)`
  - `window.pitchflow.system`: `getPermissions()`, `requestMicrophone()`, `openAccessibilitySettings()`, `getEngineStatus()`, `startHotkeyTest()`, `stopHotkeyTest()`, `onHotkeyTestEvent(cb)`, `onInvalidate(cb)`
  - `window.pitchflow.e2e` *(ONLY registered when `process.env.PITCHFLOW_E2E === '1'`)**: `simulateDictation(text, latencyMs)`, `setPillState(payload)`, `completeOnboarding()`
- **SWR Configuration (`src/renderer/src/main.tsx`):**
  ```tsx
  <SWRConfig value={{ revalidateOnFocus: false, revalidateOnReconnect: false, shouldRetryOnError: false }}>
  ```
- **Push Invalidation (`src/renderer/src/hooks/use-ipc-sync.ts`):** Mounted once at root. Listens to `events:invalidate` (`{ keys: Array<'history'|'stats'|'dictionary'|'snippets'|'settings'|'models'|'engine'> }`) and calls `mutate((key) => Array.isArray(key) ? keys.includes(key[0]) : keys.includes(key))`.

### 7.4 Deterministic Post-Processor Pipeline (`src/main/utils/text-postprocessor.ts`)
Pure function `postProcessTranscript(input: PostProcessInput): PostProcessOutput` executed in exact order:
1. **Normalize Whitespace:** Collapse accidental double spaces while preserving `\n` / `\n\n` emitted by `tinypar`.
2. **Voice "Scratch That" Check** *(if `settings.voiceScratchThat` AND `lastInjection` within 15s & same `pid`)*:
   - Matches `/^(?:scratch that|undo that|delete that|never mind)[,.!?\s]*(.*)$/i`.
   - Returns `{ action: 'rollback', rollbackCount: lastInjection.chars, text: remainderText }`.
3. **Filler Word Stripping** *(if `settings.stripFillerWords`)*:
   - Removes isolated spoken hesitations (`\b(um+|uh+|er+|ah+|hmm+)\b[,.]?`) and conservative clause fillers (`\byou know,\s*` / `^like,\s*`), preserving capitalization and punctuation cleanly.
4. **Snippet Trigger Expansion:**
   - Exact-utterance match (case-insensitive, stripped outer punctuation) OR explicit prefix `"insert <trigger>"` expands to `snippet.expansion` and increments `use_count`.
5. **Personal Dictionary Exact Replacement:**
   - For entries with explicit `replacement` (or exact casing overrides like `tinyasr` → `TinyASR`, `shadcn` → `shadcn/ui`), applies word-boundary regex replacement.
6. **Code Speak Transforms** *(if `codeSpeakActive`)*:
   - `"camel <words>"` → `camelCase`, `"pascal <words>"` → `PascalCase`, `"snake <words>"` → `snake_case`, `"kebab <words>"` → `kebab-case`, `"constant <words>"` → `UPPER_SNAKE`, `"<word> dot <ext>"` → `word.ext`, `"dash dash <flag>"` → `--flag`, `"dash <char>"` → `-c`, spoken symbols (`"open paren"`, `"close brace"`, `"fat arrow"` → `=>`).
7. **Final Punctuation Polish:** Trim trailing whitespace, ensure clean spacing after punctuation.

---

## 8. Screen-by-Screen UI Specifications

### 8.1 5-Step Zero-Login Onboarding (`620 × 500 px`, `src/renderer/src/pages/onboarding-page.tsx`)
Top `2px` segmented Signal Vermilion progress bar (`5` segments). Zero login, zero email, zero upsell.
1. **Step 1 — Welcome (`step-welcome.tsx`):** `44×44` Vermilion Caret Chord mark + `Instrument Serif` headline *"Speak once. Land everywhere."* + 3 hairline badges (`100% Offline · 0 B Cloud`, `~35 MB TinyASR Engine`, `Free Forever · Open Source`) + Signal Vermilion CTA `Set Up PitchFlow →`.
2. **Step 2 — Permissions (`step-permissions.tsx`):** Single `shadcn/ui` Card with 2 rows:
   - **Microphone** (`Granted ✓` / `Allow Microphone`)
   - **Accessibility** (`Granted ✓` / `Open Settings`) with `500ms` live poller so row flips green the instant macOS System Settings is toggled.
3. **Step 3 — TinyASR Engine Download (`step-model-download.tsx`):** Pre-selected `English (+ ES/IT/PT) · 34.8 MB` (downloads `en-es-it-pt.tzf.gz` + `silero_vad.onnx.gz` + `tinypar.tpar.gz`) + optional language selector. Signal Vermilion progress bar + tabular mono telemetry (`26.4 / 34.8 MB · 21.8 MB/s · SHA-256 Verified`) + local warmup check (`Ready on Apple Silicon · 42ms`).
4. **Step 4 — Mic & Hotkey Check (`step-mic-hotkey.tsx`):** Input device `Select` + live **24-bar horizontal Signal Vermilion VU meter** + interactive physical Mac Keycap Tester (`[ fn ]` with Change Hotkey selector for `Right ⌥`, `Right ⌘`, `⌥ Space`). Pressing hotkey depresses keycap visually + flips green `Verified ✓`.
5. **Step 5 — Live Dictation Sandbox (`step-sandbox.tsx`):** Warm-paper textarea with prompt *"Hold `fn` and say: 'Ship PitchFlow at eighty milliseconds flat — zero cloud, zero lag.'"* Holding `fn` spawns the real Dark Resonance Pill. After injection (or skip), displays celebratory mono telemetry (`⚡ 78 ms local · 152 WPM`) + CTA `Open PitchFlow Studio →` (sets `onboardingCompleted: true`).

### 8.2 6-View Compact Studio Dashboard (`880 × 600 px`, min `760 × 520 px`)
- **Chrome:** macOS `titleBarStyle: 'hiddenInset'`, `38px` `-webkit-app-region: drag` top bar, `212px` fixed left sidebar (`--bg-sidebar`) + fluid right viewport (`--bg-canvas`).
- **Sidebar Header:** `16px` Vermilion Caret Chord mark + `Pitch` (600 sans) `Flow` (italic Instrument Serif).
- **Sidebar Nav (`32px` compact rows, active = `--brand-soft` + `2.5px` left Vermilion bar):**
  1. **`Home` (`home-page.tsx`):**
     - Top 4-stat hairline strip (`JetBrains Mono` `tabular-nums`): `Words Today`, `Avg Latency (ms)`, `Voice Speed (WPM & × vs typing)`, `Time Saved`.
     - Search bar (`⌘K` focus) + unlimited chronological dictation feed (paginated/virtualized cleanly). Each hairline card shows timestamp, source app badge, mono latency badge (`78ms`), optional `BPE +N` / `</>` / `Whisper` tags, transcript text, and hover actions: `Copy`, `+ Dictionary` (quick-add selected or clicked word), `Delete`.
  2. **`Dictionary` (`dictionary-page.tsx`):**
     - Fast inline add form (`Term` + optional `Replacement` + `Add`), Bias Strength segmented control (`Subtle · Balanced · Strict`), `App-Aware Auto-Biasing` toggle, searchable term table with 1-click delete.
  3. **`Snippets` (`snippets-page.tsx`):**
     - Clean 2-column table (`When I say…` → `Insert…` + use count) + inline `+ New Snippet` dialog/form + edit & delete.
  4. **`Tweaks` (`tweaks-page.tsx`):**
     - Stacked compact cards: **Trigger & Hotkeys** (`fn` / `Right ⌥` / `Right ⌘` / `⌥ Space`, Double-Tap Hands-Free, Swallow Globe popup), **Resonance Pill** (`Smart Caret` / `Bottom-Center`, `Slim Notch` / `Hidden`, `Live Ghost Subtitles`, `Latency Brag Badge`), **Speech & Formatting** (`Whisper Mode`, `Strip Fillers`, `Smart Punctuation`, `Voice Scratch That`, `Code Speak`, `Inject Mode`), **Audio & Appearance** (Mic picker, `Smart AirPods Fallback`, `Sound Chimes`, `Theme: Studio Paper / Anodized / System`, `Launch at Login`, `Re-run Onboarding`).
  5. **`Models` (`models-page.tsx`):**
     - Top **Local Storage Meter** (`35.2 MB used · 100% Local`).
     - **TinyLID Auto-Language Detection** card (1-click download `3.9 MB` + toggle).
     - Searchable list of all 38 TinyASR packs showing language tags, exact MB size, `Download` (with live progress + Cancel), `Primary` badge / `Set Primary`, and `Delete`.
  6. **`Scratchpad` (`scratchpad-page.tsx`):**
     - Distraction-free warm-paper editorial textarea + footer live telemetry bar (`WPM`, `Last Latency ms`, `Active BPE Terms`, `Copy All`, `Clear`).
- **Sidebar Footer (Hardware Telemetry Strip):**
  - Pinned compact card: pulsing `--success` dot + `TinyASR Ready · 35 MB` + mono subline `Hold [fn] · 0 B cloud`.

---

## 9. Phased 0-to-100 Execution Roadmap & Master TODO Checklist

> **CHUNKED EXECUTION, INTERVAL TESTING & GIT PUSH DISCIPLINE:**
> 1. Work **strictly in order** — one Phase (and sub-chunk `A` → `B`) at a time.
> 2. **Test at EVERY interval:** Never write more than one vertical slice without running `pnpm run verify` (typecheck + ESLint + AST no-classes + Vitest) and the phase's smoke/build check.
> 3. **STOP & FIX immediately:** If ANY check fails, diagnose and fix the root cause before continuing. Never silence errors with `any`, `@ts-ignore`, or skipped tests.
> 4. **Push after EVERY green checkpoint:** Run the exact `git add` + `git commit` + `git push origin main` at the end of every phase/chunk so `https://github.com/pitchfloworg/pitchflow` always holds a clean, compiling, tested history.

---

### Phase 0 — Repository Bootstrap, Tooling, Local Fonts & AST Zero-Class Guardrails
**Goal:** Empty repo → compiling, linting, AST zero-class-enforced `electron-vite@6` + React 19 + Tailwind v4 + `shadcn/ui` + `@fontsource` skeleton pushed to `origin/main`.

- [ ] **0.1** Initialize git in `/Users/aditya/Desktop/utils/pitchflow/pitchflow`, set branch `main`, add remote `origin https://github.com/pitchfloworg/pitchflow.git`, and run `git ls-remote origin` to confirm connectivity.
- [ ] **0.2** Create `.gitignore` (ignore `node_modules/`, `out/`, `dist/`, `resources/bin/`, `tests/e2e/screenshots/`, `.DS_Store`, `*.db*`, `*.part`), `LICENSE` (MIT), and starter `README.md`.
- [ ] **0.3** Create `package.json` with exact live-verified versions from Section 4.1 (`typescript@^5.9.3`, `@eslint/js@^10.0.1`, `@tailwindcss/vite@^4.3.5`, `@types/node@^24.0.0`, `@fontsource/*`, `electron@^45.8.3`, `electron-vite@^6.0.0`, `swr@^2.5.1`) and run `pnpm install`.
- [ ] **0.4** Create `electron.vite.config.ts`, `tsconfig.json`, `tsconfig.node.json` (`"moduleResolution": "bundler"`), `tsconfig.web.json`, `eslint.config.mjs`, `vitest.config.ts`, `vitest.e2e.config.ts`, and AST-based `scripts/check-no-classes.mjs` (Section 10.1).
- [ ] **0.5** Initialize official `shadcn/ui` (Section 4.4 temporary `vite.config.ts` trick) and add components (`button card input switch tabs select progress badge tooltip scroll-area dialog command separator textarea`), then delete temporary `vite.config.ts`.
- [ ] **0.6** Create `src/renderer/src/styles/globals.css` with Section 2.2 Signal Vermilion tokens (`@theme inline` using `"Plus Jakarta Sans Variable"`, `"JetBrains Mono Variable"`, `"Instrument Serif"`) and wire `@fontsource*` imports in `main.tsx` / `pill.tsx`.
- [ ] **0.7** Create minimal compiling entry stubs (`src/main/index.ts`, `src/preload/index.ts`, `src/preload/pill.ts`, `src/renderer/index.html`, `src/renderer/pill.html`, `src/renderer/src/main.tsx`, `src/renderer/src/pill.tsx`) + one baseline sanity unit test (`tests/unit/smoke.test.ts`).

**Verification Gate 0 (MUST ALL PASS):**
```bash
pnpm run verify
pnpm exec electron-vite build
```
**Git Commit & Push 0:**
```bash
git add -A
git commit -m "chore: bootstrap functional electron-vite, react 19, tailwind v4, shadcn/ui, and local fonts"
git push -u origin main
```

---

### Phase 1 — Brand Identity Assets (Icon, Favicon, DMG Backdrop & CoreGraphics Tray Icons)
**Goal:** Generate PitchFlow's Signal Vermilion + Obsidian brand visuals and zero-dependency Retina macOS tray PNGs.

- [ ] **1.1** Call `generate_image` with exact Prompt A (Section 2.3) → save to `build/icon-1024.png`.
- [ ] **1.2** Call `generate_image` with exact Prompt B (Section 2.3) → save to `build/dmg-raw.png`.
- [ ] **1.3** Create and run `scripts/build-icons.sh` (`sips` + `iconutil`) → generates `build/icon.icns`, `src/renderer/public/favicon.png`, `build/dmg-background@2x.png` (`1320×800`), and `build/dmg-background.png` (`660×400`).
- [ ] **1.4** Create `scripts/render-tray-icons.swift` (Section 2.3D — macOS native CoreGraphics `NSBitmapImageRep` + `NSBezierPath`, zero external tools) and run `pnpm run build:tray` → emits `resources/tray/{trayTemplate,trayActive}{,@2x}.png` (`18×18` and `36×36`), plus reference `resources/tray/trayTemplate.svg`.
- [ ] **1.5** Create `src/renderer/src/components/brand/pitchflow-mark.tsx` (Vermilion Caret Chord SVG component) and `keycap-badge.tsx`.

**Verification Gate 1:**
```bash
test -f build/icon.icns && test -f build/dmg-background.png && test -f build/dmg-background@2x.png
test -f resources/tray/trayTemplate.png && test -f resources/tray/trayTemplate@2x.png
test -f resources/tray/trayActive.png && test -f resources/tray/trayActive@2x.png
sips -g pixelWidth -g pixelHeight resources/tray/trayTemplate@2x.png build/dmg-background.png
pnpm run verify
```
**Git Commit & Push 1:**
```bash
git add build/ resources/tray/ scripts/build-icons.sh scripts/render-tray-icons.swift src/renderer/public/favicon.png src/renderer/src/components/brand/
git commit -m "feat(brand): add PitchFlow Vermilion Caret Chord icon, Retina tray assets, and DMG backdrop"
git push origin main
```

---

### Phase 2 — macOS Native Swift 5.7.2 Helpers (`pitchflow-key-hook` & `pitchflow-paste`)
**Goal:** Build and test Apple Silicon native global hotkey hook, caret/context reader, smart text injector, and rollback CLI in 2 small verified chunks.

#### Chunk 2A — Global Hotkey Hook (`pitchflow-key-hook.swift`)
- [ ] **2.1** Create `scripts/build-swift.sh` (Section 6.1, Swift 5.7.2 `-target arm64-apple-macos13.0`).
- [ ] **2.2** Implement `native/macos/pitchflow-key-hook.swift` (Section 6.2: dual `CGEventTap`, `setbuf(stdout, nil)`, `fn`/`right_option`/`right_command`/`option_space`/`escape`, chord guard, double-tap hands-free lock, stdin JSON commands, permission poller, EOF auto-exit).
- [ ] **2.3** Compile & smoke-test immediately: `pnpm run build:swift && ./resources/bin/pitchflow-key-hook --check-only` (must output single-line JSON and exit `0`).

#### Chunk 2B — Smart Paste/Context/Rollback CLI + TS Bridges & Unit Tests
- [ ] **2.4** Implement `native/macos/pitchflow-paste.swift` (Section 6.3: `context [--wake-electron]` with safe `nearbyText` excluding `AXSecureTextField`, `inject --mode auto|paste|type` reading stdin with `.currentHostOnly` + `TransientType` + `keyDown`-only Unicode typing, and `rollback --count N`).
- [ ] **2.5** Implement `src/shared/types/native.ts`, `src/shared/constants/ide-apps.ts`, `src/main/libs/swift-key-hook.ts`, `src/main/libs/swift-paste.ts`, `src/main/utils/pill-geometry.ts`, and `src/main/utils/bpe-context.ts`.
- [ ] **2.6** Write unit tests `tests/unit/pill-geometry.test.ts` and `tests/unit/bpe-context.test.ts`.

**Verification Gate 2:**
```bash
pnpm run build:swift
./resources/bin/pitchflow-key-hook --check-only
./resources/bin/pitchflow-paste context
du -sh resources/bin/   # Verify < 1 MB total
pnpm run verify
```
**Git Commit & Push 2:**
```bash
git add native/ scripts/build-swift.sh src/shared/ src/main/libs/swift-*.ts src/main/utils/pill-geometry.ts src/main/utils/bpe-context.ts tests/unit/
git commit -m "feat(native): implement Swift 5.7.2 global hotkey hook and smart paste/context/rollback CLI"
git push origin main
```

---

### Phase 3 — TinyASR WASM Engine, Model Catalog & Atomic Offline Downloader
**Goal:** Download & SHA-256 verify Apache-2.0 WASM binaries, build atomic HuggingFace model manager, build `UtilityProcess` TinyASR streaming + BPE + TinyLID worker, and prove **real offline speech-to-text** in Vitest (2 verified chunks).

#### Chunk 3A — WASM Runtime Download, 41-File Catalog & Atomic Model Manager
- [ ] **3.1** Create `scripts/download-wasm.mjs` (verifies exact byte sizes, verified SHA-256 hashes from Section 5.1, and `WebAssembly.validate(buf) === true`) and run `pnpm run setup:wasm`.
- [ ] **3.2** Populate `src/shared/constants/models.ts` (all 41 verified HuggingFace files + byte sizes + LFS SHA-256 hashes from Section 5.3) and `src/shared/types/model.ts`, `src/shared/types/worker.ts`.
- [ ] **3.3** Implement `src/main/utils/paths.ts` and `src/main/libs/model-manager.ts` (Section 5.4: `AbortController`, streaming SHA-256, throttled progress, stream-gunzip, atomic rename, `manifest.json`, zero-network `checkModelsReady()`).
- [ ] **3.4** Write & run `tests/unit/model-manager.test.ts` (local `node:http` server serving gzipped fixtures: progress events, SHA-256 mismatch rejection leaves zero `.part` files, atomic gunzip + rename, offline `checkModelsReady()`).

**Interim Checkpoint 3A (run before Chunk 3B):** `pnpm run verify` + commit & push Chunk 3A:
```bash
git add scripts/download-wasm.mjs resources/wasm/ src/shared/ src/main/utils/paths.ts src/main/libs/model-manager.ts tests/unit/model-manager.test.ts
git commit -m "feat(models): add verified TinyASR WASM binaries, 41-file catalog, and atomic downloader"
git push origin main
```

#### Chunk 3B — TinyASR UtilityProcess Worker, MT Pool & Real Audio Inference Test
- [ ] **3.5** Implement `src/main/workers/tinyasr-worker.ts` and `src/main/workers/tinyasr-mt-helper.ts` (Section 5.2: single-threaded + optional 4-thread `SharedArrayBuffer` pool with auto-fallback, `tinyasr_load`, `tinyasr_set_para`, `tinyasr_session_set_context`, `tinyasr_session_push`, `tinyasr_session_finish`, `tinylid_detect`, zero cached `Uint8Array` views, `.slice()` before `TextDecoder`).
- [ ] **3.6** Implement `src/main/libs/asr-controller.ts` (spawns `utilityProcess.fork`, wires `MessageChannelMain` direct audio port, supports background non-blocking warmup).
- [ ] **3.7** Generate verified 16kHz IEEE Float WAVE test fixture via macOS `say` (**MUST include `--file-format=WAVE`**!):
  ```bash
  mkdir -p tests/fixtures
  say -o tests/fixtures/hello-16k.wav --file-format=WAVE --data-format=LEF32@16000 "Hello PitchFlow testing fast offline transcription"
  file tests/fixtures/hello-16k.wav   # MUST report: RIFF (little-endian) data, WAVE audio, IEEE Float, mono 16000 Hz
  ```
- [ ] **3.8** Write `tests/unit/tinyasr-wasm.test.ts` (real WASM instantiation, alloc/dealloc safety, strict single-language rejection check, plus real `hello-16k.wav` transcription assertion when local models are cached).

**Verification Gate 3B:**
```bash
pnpm run verify
pnpm exec electron-vite build
```
**Git Commit & Push 3B:**
```bash
git add src/main/workers/ src/main/libs/asr-controller.ts tests/unit/tinyasr-wasm.test.ts tests/fixtures/hello-16k.wav
git commit -m "feat(asr): add TinyASR WASM utility worker, BPE biasing, TinyLID, and WASM audio tests"
git push origin main
```

---

### Phase 4 — SQLite Data Layer (`node:sqlite`), Post-Processor & Typed IPC + SWR
**Goal:** Build local persistence, deterministic post-processing, typed IPC handlers, preloads, and SWR fetchers/hooks (2 verified chunks).

#### Chunk 4A — SQLite Repositories & Deterministic Post-Processor
- [ ] **4.1** Implement `src/shared/types/{dictation,dictionary,snippet,settings,ipc}.ts` and `src/shared/constants/channels.ts`.
- [ ] **4.2** Implement `src/main/libs/db.ts` (`createDatabase(dbPath)` over `node:sqlite`, WAL mode, migrations, `toPlainRow` spread guard, unlimited history search/pagination, stats aggregation, dictionary CRUD, snippets CRUD, settings JSON store).
- [ ] **4.3** Implement `src/main/utils/code-speak.ts` and `src/main/utils/text-postprocessor.ts` (Section 7.4 exact 7-step deterministic pipeline).
- [ ] **4.4** Write unit tests `tests/unit/db.test.ts` (including `Object.getPrototypeOf(row) === Object.prototype` assertion!), `tests/unit/code-speak.test.ts`, and `tests/unit/text-postprocessor.test.ts`.

**Interim Checkpoint 4A:** `pnpm run verify` + commit & push:
```bash
git add src/shared/ src/main/libs/db.ts src/main/utils/code-speak.ts src/main/utils/text-postprocessor.ts tests/unit/
git commit -m "feat(data): add node:sqlite WAL repositories and deterministic post-processor pipeline"
git push origin main
```

#### Chunk 4B — Typed IPC Registrars, Preloads & Renderer SWR Fetchers/Hooks
- [ ] **4.5** Implement `src/main/libs/permissions.ts` and all IPC registrars under `src/main/ipc/` (`register-all-ipc.ts`, `history`, `dictionary`, `snippets`, `settings`, `models`, `system`, `pill`).
- [ ] **4.6** Implement `src/preload/index.ts` (`window.pitchflow`) and `src/preload/pill.ts` (`window.pitchflowPill` + `window.postMessage` `MessagePort` forwarder from Section 6.5).
- [ ] **4.7** Implement `src/renderer/src/types/window.d.ts`, `src/renderer/src/libs/{cn,formatters}.ts`, `src/renderer/src/fetchers/*.ts`, and `src/renderer/src/hooks/*.ts` (including `use-ipc-sync.ts`).
- [ ] **4.8** Write `tests/unit/ipc-handlers.test.ts`.

**Verification Gate 4B:**
```bash
pnpm run verify
pnpm exec electron-vite build
```
**Git Commit & Push 4B:**
```bash
git add src/main/libs/permissions.ts src/main/ipc/ src/preload/ src/renderer/src/ tests/unit/ipc-handlers.test.ts
git commit -m "feat(ipc): wire typed Electron IPC handlers, sandboxed preloads, and SWR fetchers/hooks"
git push origin main
```

---

### Phase 5 — AudioWorklet Capture, Floating Resonance Pill & Full Dictation Orchestrator
**Goal:** Wire live audio capture → Whisper AGC → zero-copy `MessagePort` → TinyASR → Dark Resonance Pill + Ghost Subtitles → macOS Text Injection + Fast-Boot Tray/Main lifecycle (2 verified chunks).

#### Chunk 5A — AudioWorklet DSP & Dark Floating Resonance Pill UI
- [ ] **5.1** Implement `src/renderer/public/worklets/capture-worklet.js` (16kHz anti-aliased downsampler, Whisper Mode noise gate + AGC + `tanh` limiter, 9-band RMS envelope, 1600-sample transferable chunks).
- [ ] **5.2** Implement `src/renderer/src/utils/audio-capture.ts` (receives forwarded `MessagePort` from `window.addEventListener('message')`, on-demand `getUserMedia`, AirPods smart fallback, zero-copy chunk transfer) and `src/renderer/src/utils/sound-chimes.ts` (synthesized <1 KB oscillator ticks).
- [ ] **5.3** Implement `src/renderer/src/components/pill/resonance-pill.tsx`, `ghost-subtitle.tsx`, and `src/renderer/src/pill.tsx` (all 8 micro-states from Section 2.4; keep Pill bundle ultra-light — NO Dashboard/shadcn dialog/Instrument Serif imports!).

#### Chunk 5B — Fast-Boot Windows, Tray & Dictation State Machine
- [ ] **5.4** Implement `src/main/libs/windows.ts` (non-activating `type: 'panel'` Pill `388×112` + `showInactive()` + hover click-through toggle + **lazy-created** Dashboard `880×600` + `app.dock.hide()`/`show()` Space-jump hygiene) and `src/main/libs/tray.ts` (`trayTemplate.png` + `trayActive.png` + quick menu).
- [ ] **5.5** Implement `src/main/libs/dictation-controller.ts` & wire fast-boot startup in `src/main/index.ts` (Section 4.6B order: single-instance lock → DB → KeyHook + Tray → pre-warmed Pill → lazy Dashboard → `setImmediate` background TinyASR warmup; plus `PITCHFLOW_USER_DATA` and `PITCHFLOW_E2E` support).

**Verification Gate 5:**
```bash
pnpm run verify
pnpm run build
```
**Git Commit & Push 5:**
```bash
git add src/main/ src/renderer/public/worklets/ src/renderer/src/pill.tsx src/renderer/src/utils/ src/renderer/src/components/pill/
git commit -m "feat(core): wire AudioWorklet capture, dark Resonance Pill, Ghost Subtitles, and fast-boot orchestrator"
git push origin main
```

---

### Phase 6 — Zero-Login 5-Step Onboarding & 6-View Compact Studio Dashboard
**Goal:** Build all user-facing React screens with Tactile Studio Editorial craft, Tailwind v4 + `shadcn/ui`, and SWR reactivity (2 verified chunks).

#### Chunk 6A — Zero-Login 5-Step Onboarding
- [ ] **6.1** Implement `src/renderer/src/pages/onboarding-page.tsx` and `src/renderer/src/components/onboarding/{step-welcome,step-permissions,step-model-download,step-mic-hotkey,step-sandbox}.tsx` (Section 8.1: 500ms Accessibility poller, live download progress + SHA-256 badge, 24-bar VU meter + physical Mac keycap tester, live dictation sandbox).

**Interim Checkpoint 6A:** `pnpm run verify && pnpm run build` + commit & push:
```bash
git add src/renderer/src/pages/onboarding-page.tsx src/renderer/src/components/onboarding/
git commit -m "feat(ui): build zero-login 5-step PitchFlow onboarding flow"
git push origin main
```

#### Chunk 6B — 6-View Compact Studio Dashboard
- [ ] **6.2** Implement `src/renderer/src/components/layout/{dashboard-shell,sidebar-nav}.tsx` (`212px` sidebar, `38px` `hiddenInset` drag bar, hardware telemetry footer strip).
- [ ] **6.3** Implement all 6 Studio views under `src/renderer/src/pages/`: `home-page.tsx`, `dictionary-page.tsx`, `snippets-page.tsx`, `tweaks-page.tsx`, `models-page.tsx`, and `scratchpad-page.tsx` (Section 8.2).
- [ ] **6.4** Wire `src/renderer/src/App.tsx` and `src/renderer/src/main.tsx` (`SWRConfig` + `useIpcSync` + `useTheme` + local `@fontsource*` imports).

**Verification Gate 6B:**
```bash
pnpm run verify
pnpm run build
```
**Git Commit & Push 6B:**
```bash
git add src/renderer/src/
git commit -m "feat(ui): build 6-view PitchFlow Studio dashboard with SWR reactivity"
git push origin main
```

---

### Phase 7 — End-to-End Integration Audit of All 5 Offline Differentiators
**Goal:** Verify every one of the 5 killer offline differentiators is wired end-to-end with unit tests and visible UI telemetry.

- [ ] **7.1** **Mind-Reader BPE Biasing:** `pitchflow-paste context` → `extractBpeTerms` → `tinyasr_session_set_context` → `bpe_terms_count` persisted & displayed as `BPE +N` in `Home` + `Scratchpad`.
- [ ] **7.2** **Live Ghost Subtitles + Latency Brag Badge:** streaming `partial` → `GhostSubtitle`; `injected` displays real `inferenceMs`; `Home` shows real WPM multiplier vs 45 WPM typing.
- [ ] **7.3** **Library Whisper Mode:** `AudioWorklet` AGC triggers in `'auto'`/`'always'`, pill LED switches to `#F59E0B` Amber, history row tagged `Whisper`.
- [ ] **7.4** **Voice "Scratch That" Rollback:** 15s span cache + `pitchflow-paste rollback --count N` + pill **`↩ Undone`** flash + replacement injection.
- [ ] **7.5** **Code Speak + Bilingual TinyLID:** IDE bundle detection flips pill tag to `</>` and runs `code-speak.ts`; TinyLID flips pill language tag (`EN` ↔ `HI`/`ES`) when 2+ packs exist.

**Verification Gate 7:**
```bash
pnpm run verify
pnpm run build
```
**Git Commit & Push 7:**
```bash
git add -A
git commit -m "feat(polish): verify and tighten BPE biasing, Ghost Subtitles, Whisper Mode, Scratch That, and Code Speak"
git push origin main
```

---

### Phase 8 — Full Automated Verification Loop (Vitest + Puppeteer E2E on Real Electron App)
**Goal:** Run all unit/WASM tests + full Puppeteer E2E against the real compiled Electron app, visually inspect screenshots of every single screen, verify fast launch & zero console errors, and loop until 100% green.

- [ ] **8.1** Implement `tests/e2e/app.e2e.ts` (Section 10.2) launching compiled Electron (`--remote-debugging-port=9222`, isolated `PITCHFLOW_USER_DATA`).
- [ ] **8.2** Assert **zero `console.error` / `pageerror`** across BOTH `index.html` and `pill.html`, and assert cold launch to CDP pages ready completes cleanly.
- [ ] **8.3** Exercise and screenshot every route into `tests/e2e/screenshots/`:
  - Onboarding steps 1–5 → complete onboarding
  - Dashboard `Home` (after `window.pitchflow.e2e.simulateDictation(...)`, asserting live SWR invalidation & stats update!)
  - `Dictionary` (add & persist term across reload)
  - `Snippets` (add & delete snippet)
  - `Tweaks` (toggle Dark/Light theme, verify `.dark` class & persistence)
  - `Models` (verify all 38 packs render & search filters cleanly)
  - `Scratchpad`
  - Floating Resonance Pill (`listening` + Ghost Subtitle, `handsfree`, `processing`, `injected` `78ms`)
- [ ] **8.4** Visually inspect every screenshot (`view_file`), fix any layout/spacing/overflow/contrast defect, and re-run `pnpm run verify && pnpm run test:e2e` until 100% green.

**Verification Gate 8 (HARD STOP — ZERO ERRORS ALLOWED):**
```bash
pnpm run verify
pnpm run test:e2e
```
**Git Commit & Push 8:**
```bash
git add tests/ vitest*.config.ts src/
git commit -m "test: add Vitest WASM/unit tests and Puppeteer Electron E2E verification suite"
git push origin main
```

---

### Phase 9 — Small-MB macOS Apple Silicon Packaging (`.dmg` + `.zip`), Signing & GitHub Release
**Goal:** Package lean ad-hoc signed `arm64` `.dmg` & `.zip`, verify strict size & signature budgets, publish GitHub Release on `pitchfloworg/pitchflow`, and update `README.md` + repo description with direct downloads.

- [ ] **9.1** Create `electron-builder.yml` (Section 10.3: `compression: maximum`, `electronLanguages: ['en']`, `'!node_modules/**/*'`, `660×400` DMG, `identity: '-'`, `hardenedRuntime: false`, `extraResources` for `wasm`, `bin`, `tray`).
- [ ] **9.2** Run `pnpm run dist:mac`.
- [ ] **9.3** Run the **Hard Packaging, Signature & Small-MB Budget Gate**:
  ```bash
  codesign --verify --deep --strict dist/mac-arm64/PitchFlow.app
  ls -lh dist/PitchFlow-0.1.0-arm64.dmg dist/PitchFlow-0.1.0-arm64.zip dist/mac-arm64/PitchFlow.app/Contents/Resources/app.asar
  # Enforce hard size budgets (app.asar < 4 MB, .dmg < 115 MB, zero node_modules in asar):
  node -e "
    const { statSync } = require('node:fs');
    const asarMB = statSync('dist/mac-arm64/PitchFlow.app/Contents/Resources/app.asar').size / 1e6;
    const dmgMB = statSync('dist/PitchFlow-0.1.0-arm64.dmg').size / 1e6;
    console.log({ asarMB: +asarMB.toFixed(2), dmgMB: +dmgMB.toFixed(2) });
    if (asarMB > 4) throw new Error('app.asar exceeded 4 MB budget: ' + asarMB);
    if (dmgMB > 115) throw new Error('DMG exceeded 115 MB budget: ' + dmgMB);
  "
  # Verify packaged native Swift helpers & WASM work outside app.asar:
  ./dist/mac-arm64/PitchFlow.app/Contents/Resources/bin/pitchflow-key-hook --check-only
  ./dist/mac-arm64/PitchFlow.app/Contents/Resources/bin/pitchflow-paste context
  test -f dist/mac-arm64/PitchFlow.app/Contents/Resources/wasm/tinyasr-relaxed.wasm
  ```
- [ ] **9.4** Write polished `README.md` with PitchFlow branding, direct macOS Apple Silicon `.dmg` download link (`https://github.com/pitchfloworg/pitchflow/releases/latest/download/PitchFlow-0.1.0-arm64.dmg`), feature highlights, TinyASR Apache-2.0 attribution, local dev build instructions, and ad-hoc Gatekeeper first-launch note (`xattr -cr /Applications/PitchFlow.app` or *System Settings → Privacy & Security → Open Anyway*).
- [ ] **9.5** Commit, tag `v0.1.0`, push `main` + tags, and publish the GitHub Release + repo description:
  - **Option A (preferred — install `gh` if absent):** `brew install gh && gh auth status` → run `gh release create` & `gh repo edit`.
  - **Option B (zero-install fallback if `gh` unavailable):** Use GitHub REST API via `curl` (`POST /repos/pitchfloworg/pitchflow/releases`, upload `.dmg` & `.zip` to `uploads.github.com`, `PATCH /repos/pitchfloworg/pitchflow` to update `description` & `homepage`).

**Verification Gate 9:**
```bash
codesign --verify --deep --strict dist/mac-arm64/PitchFlow.app
git status --short
```
**Git Commit, Tag & Release Push 9:**
```bash
git add electron-builder.yml README.md
git commit -m "release: package optimized macOS arm64 DMG and add release download docs"
git tag -a v0.1.0 -m "PitchFlow v0.1.0 (macOS Apple Silicon)"
git push origin main --tags
# Publish release (after `brew install gh` if needed, or via GitHub REST API fallback):
gh release create v0.1.0 \
  dist/PitchFlow-0.1.0-arm64.dmg \
  dist/PitchFlow-0.1.0-arm64.zip \
  --repo pitchfloworg/pitchflow \
  --title "PitchFlow v0.1.0 (macOS Apple Silicon)" \
  --notes "First public release of PitchFlow — free, 100% offline macOS voice-to-text powered by TinyASR."
gh repo edit pitchfloworg/pitchflow \
  --description "Free, 100% offline macOS voice-to-text powered by TinyASR — faster & cleaner Wispr Flow alternative" \
  --homepage "https://github.com/pitchfloworg/pitchflow/releases/latest"
```

---

## 10. Automated Testing (Vitest + Puppeteer E2E), Packaging & GitHub Release

### 10.1 AST-Accurate Zero-Class Enforcement Script (`scripts/check-no-classes.mjs`)
Uses the already-installed `typescript` compiler AST — **0% false positives on comments or UI strings**, **0% escapes**:
```js
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

const violations = []
const inspectFile = (filePath) => {
  const source = readFileSync(filePath, 'utf8')
  const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind)
  const visit = (node) => {
    if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
      violations.push(`${filePath}:${line + 1}: Class syntax is forbidden in PitchFlow`)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (full.includes('public/worklets')) continue
    if (statSync(full).isDirectory()) walk(full)
    else if (/\.(ts|tsx)$/.test(entry)) inspectFile(full)
  }
}

walk('src')
if (violations.length > 0) {
  console.error(violations.join('\n'))
  process.exit(1)
}
console.log('✓ Zero classes found in src/**/*.{ts,tsx} (TypeScript AST verified)')
```

### 10.2 Puppeteer E2E Harness Rules (`tests/e2e/app.e2e.ts`)
- Launch compiled Electron binary (`electronPath` from `require('electron')`) with:
  ```ts
  spawn(electronPath, [
    'out/main/index.js',
    '--remote-debugging-port=9222',
    '--remote-debugging-address=127.0.0.1'
  ], {
    env: { ...process.env, PITCHFLOW_E2E: '1', PITCHFLOW_USER_DATA: tmpDir }
  })
  ```
- Poll `puppeteer.connect({ browserURL: 'http://127.0.0.1:9222', defaultViewport: null, protocolTimeout: 60_000 })` (250ms retry, 20s timeout).
- **CRITICAL:** **NEVER call `browser.newPage()`** (fails in Electron with `Target.createTarget: Not supported`). Discover existing windows via `const pages = await browser.pages()` matching `page.url().includes('index.html')` and `page.url().includes('pill.html')`.
- Attach `console` (`error`) and `pageerror` listeners to EVERY page and assert `errors.length === 0`.
- Always clean up in `finally`: `await browser?.disconnect(); proc.kill('SIGTERM'); rmSync(tmpDir, { recursive: true, force: true })`.

### 10.3 Exact Size-Optimized `electron-builder.yml`
```yaml
appId: com.pitchflow.app
productName: PitchFlow
copyright: Copyright © 2026 PitchFlow Contributors
compression: maximum
electronLanguages:
  - en
directories:
  buildResources: build
  output: dist
files:
  - out/**/*
  - package.json
  - '!node_modules/**/*'
  - '!**/*.map'
asar: true
extraResources:
  - from: resources/wasm
    to: wasm
    filter:
      - '*.wasm'
  - from: resources/bin
    to: bin
    filter:
      - '**/*'
  - from: resources/tray
    to: tray
    filter:
      - '*.png'
      - '*.svg'
mac:
  category: public.app-category.productivity
  icon: build/icon.icns
  target:
    - target: dmg
      arch: [arm64]
    - target: zip
      arch: [arm64]
  identity: '-'
  hardenedRuntime: false
  gatekeeperAssess: false
  extendInfo:
    NSMicrophoneUsageDescription: PitchFlow needs microphone access to transcribe your speech locally on your Mac.
    NSAppleEventsUsageDescription: PitchFlow uses Accessibility to insert dictated text into your active application and position the floating pill near your cursor.
    NSSpeechRecognitionUsageDescription: PitchFlow performs speech-to-text completely offline on your Mac.
dmg:
  title: PitchFlow
  background: build/dmg-background.png
  iconSize: 108
  window:
    width: 660
    height: 400
  contents:
    - x: 185
      y: 195
      type: file
    - x: 475
      y: 195
      type: link
      path: /Applications
artifactName: '${productName}-${version}-${arch}.${ext}'
```

### 10.4 Critical Pitfalls Quick-Reference (Read Before Coding!)
1. **TinyASR WASM `Memory.grow()`:** Never cache `Uint8Array(memory.buffer)`; always `.slice()` before `TextDecoder.decode()`.
2. **TinyASR v10 Single Language:** `tinyasr_session_new` takes **1** language code (`"en"`), NEVER `""` or `"en,hi"`. Use `tinylid_detect` first for auto-detect.
3. **`node:sqlite` Null-Prototype Rows:** Always shallow-spread rows (`{ ...row }`) before IPC or Vitest assertions.
4. **Swift `stdout` Buffering:** Call `setbuf(stdout, nil)` immediately in both Swift CLIs or Electron receives nothing.
5. **Swift Dual `CGEventTap`:** Keep `flagsChanged` and `keyDown`/`keyUp` in two separate taps on the same main `CFRunLoop`, and check `keyCode == 63` for `Fn`.
6. **Unicode Typing Double-Char Bug:** Set `keyboardSetUnicodeString` ONLY on `keyDown`, NEVER on `keyUp`, and force `flags = []`.
7. **Clipboard Privacy & Restore:** Use `.currentHostOnly` + `org.nspasteboard.TransientType` on BOTH the injected paste AND the restored original clipboard; wait `280–350ms` and check `changeCount`.
8. **Floating Pill Focus:** Always `pillWindow.showInactive()` (never `.show()`), `type: 'panel'`, `focusable: false`, `skipTransformProcessType: true`.
9. **Preload `MessagePort` Transfer:** Never return a `MessagePort` via `contextBridge` — forward it in `src/preload/pill.ts` with `window.postMessage({ type: 'asr-audio-port' }, '*', event.ports)`.
10. **AirPods & Mic Privacy Dot:** Open `getUserMedia` ONLY while recording and immediately stop tracks + close `AudioContext` on release.
11. **macOS `say` WAV Fixture:** Always pass `--file-format=WAVE` (`say -o ... --file-format=WAVE --data-format=LEF32@16000`) — without it `say` writes AIFF!
12. **Fontsource Variable Font Names:** `@fontsource-variable/plus-jakarta-sans` registers `'Plus Jakarta Sans Variable'` and `@fontsource-variable/jetbrains-mono` registers `'JetBrains Mono Variable'` — keep both in `@theme inline`.
13. **Zero Runtime `node_modules` in Main:** Never import third-party npm packages in `src/main/`, `src/preload/`, or `src/main/workers/` so `'!node_modules/**/*'` keeps `app.asar < 4 MB`.
14. **Ad-Hoc Apple Silicon Signing:** Always `identity: '-'` + `hardenedRuntime: false` (never `identity: null`, which causes macOS "App is damaged").

