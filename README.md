<div align="center">

# Pitch*Flow*

**Speak once. Land everywhere.**

Free, 100% offline, zero-login macOS Apple Silicon voice-to-text powered by [TinyASR](https://github.com/TelegramMessenger/TinyASR) — a faster, leaner, completely private alternative to Wispr Flow.

[![Download for macOS (Apple Silicon)](https://img.shields.io/badge/Download-macOS%20Apple%20Silicon%20(.dmg)-F04B24?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/pitchfloworg/pitchflow/releases/latest/download/PitchFlow-0.1.0-arm64.dmg)
[![Latest Release](https://img.shields.io/github/v/release/pitchfloworg/pitchflow?style=for-the-badge&color=111111)](https://github.com/pitchfloworg/pitchflow/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-18A36E?style=for-the-badge)](./LICENSE)

**Zero accounts · Zero cloud audio · Zero subscriptions · `1.9 MB` app bundle (`108 MiB` DMG)**

</div>

---

## Download & Install (macOS Apple Silicon — M1 / M2 / M3 / M4)

- **Installer (`.dmg`):** [PitchFlow-0.1.0-arm64.dmg](https://github.com/pitchfloworg/pitchflow/releases/latest/download/PitchFlow-0.1.0-arm64.dmg)
- **Archive (`.zip`):** [PitchFlow-0.1.0-arm64.zip](https://github.com/pitchfloworg/pitchflow/releases/latest/download/PitchFlow-0.1.0-arm64.zip)
- **All releases:** [GitHub Releases](https://github.com/pitchfloworg/pitchflow/releases/latest)

### How to Open PitchFlow for the First Time

Because PitchFlow is a free, independent open-source app (not yet registered with Apple's paid Developer Program), macOS shows a one-time security warning the first time you open it. Here is how to allow it in 10 seconds:

1. Open the downloaded `.dmg` file and **drag PitchFlow into your Applications folder**.
2. Open **PitchFlow** from **Applications**.
3. If macOS shows a popup saying **"PitchFlow" Not Opened**, click **Done**.
4. Open **System Settings** → **Privacy & Security** in the left sidebar.
5. Scroll down to the **Security** section — you will see *"PitchFlow" was blocked to protect your Mac.*
6. Click **Open Anyway**, confirm **Open Anyway**, and enter your Mac password (or use Touch ID).

![How to open PitchFlow on macOS for the first time](./docs/images/macos-first-launch.png)

> You only need to do this **once**. After that, PitchFlow opens normally every time. During the quick setup, allow **Microphone** and **Accessibility** so PitchFlow can hear your voice and type into any app.

<details>
<summary>Prefer Terminal? (Optional 1-line alternative)</summary>

After dragging **PitchFlow.app** into **Applications**, run this once in Terminal:

```bash
xattr -dr com.apple.quarantine /Applications/PitchFlow.app
```

</details>

---

## Why PitchFlow

- **100% Offline, Forever Free:** Every phoneme is transcribed locally on Apple Silicon inside an isolated Electron `UtilityProcess` running TinyASR WebAssembly (`~40–100 ms` end-to-end latency). Zero bytes of audio or text ever leave your Mac.
- **Dark Floating Resonance Pill + Live Ghost Subtitles:** A non-activating macOS `panel` overlay (`388 × 112 px`) anchors beside your active text caret (or docks bottom-center) with a 9-bar Signal Vermilion waveform, live streaming ghost transcript chip, and post-injection latency badge (`✓ 78ms`). Never steals window focus.
- **Native BPE Vocabulary Biasing + App-Aware Auto-Biasing:** Your Personal Dictionary terms — plus identifiers, filenames, and camelCase/snake_case symbols visible in your active IDE window — are injected directly into TinyASR's native BPE decoder before inference.
- **Code Speak + IDE Auto-Mode:** Automatically activates in VS Code, Cursor, Windsurf, Xcode, JetBrains IDEs, Zed, Terminal, iTerm2, Ghostty, Warp, and Neovim. Say `"camel user profile"` → `userProfile`, `"snake api key"` → `api_key`, `"kebab pitch flow"` → `pitch-flow`, `"dash dash force"` → `--force`, `"fat arrow"` → `=>`.
- **Voice "Scratch That" Rollback:** Say `"scratch that"`, `"undo that"`, or `"never mind"` within 15 seconds to delete your last dictated utterance in-place via native `CGEvent` backspace rollback.
- **Whisper Mode (Quiet-Room Boost):** Dedicated AudioWorklet noise gate, automatic gain control (`+16 dB` ceiling), and `tanh` soft limiter for dictating in libraries, cafés, or late at night.
- **38 Language Packs + Automatic Language Switching:** Pick your primary and optional secondary languages (or add more packs anytime) — PitchFlow downloads ~32–39 MB Apache-2.0 voice packs (SHA-256 verified, atomic install, zero telemetry) and automatically switches languages as you speak.
- **AirPods & Bluetooth Friendly:** Opens the microphone strictly on demand while recording and releases it immediately on key-up so Bluetooth A2DP music playback stays crisp.
- **Clipboard Privacy Safe:** Temporarily writes to the pasteboard with `.currentHostOnly` + `org.nspasteboard.TransientType` so clipboard managers ignore transient dictation pastes, then restores your original clipboard automatically.

---

## Architecture & Size Optimization

| Component | Implementation | Footprint |
| --- | --- | --- |
| **App Bundle (`app.asar`)** | Zero runtime `node_modules` in main/preload/workers (`'!node_modules/**/*'`) | **`1.90 MB`** |
| **macOS Installer (`.dmg`)** | Electron 45 `arm64`, English-only lproj, maximum compression | **`108 MiB`** (`113.66 MB`) |
| **Native macOS Helpers** | Standalone Swift 5.7.2 `arm64` binaries (`pitchflow-key-hook`, `pitchflow-paste`) | **`396 KB`** |
| **ASR Runtime** | TinyASR WASM (`tinyasr-relaxed.wasm` + `tinyasr-mt-relaxed.wasm`) | **`1.8 MB`** |
| **Local Storage** | Built-in Node `node:sqlite` (WAL mode) — zero native C++ addons | **`0 KB`** extra |
| **Pill Renderer Bundle** | Isolated `pill.html` entry with zero dashboard/dialog imports | **`30.3 KB`** JS |

---

## Local Development

### Prerequisites

- macOS 13+ on Apple Silicon (`arm64`)
- Xcode Command Line Tools (`swiftc`, `sips`, `iconutil`)
- Node.js 22.5+ (for built-in `node:sqlite`) and `pnpm`

### Setup & Run

```bash
git clone https://github.com/pitchfloworg/pitchflow.git
cd pitchflow
pnpm install
pnpm run setup:wasm     # Downloads & SHA-256 verifies TinyASR WASM binaries
pnpm run dev            # Compiles Swift helpers & launches Electron in dev mode
```

### Verification & Packaging

```bash
pnpm run verify         # TypeScript + ESLint + AST zero-class check + 72 Vitest unit tests
pnpm run test:e2e       # Real Electron Puppeteer E2E suite (10 tests, 0 console/page errors)
pnpm run dist:mac       # Builds ad-hoc signed dist/PitchFlow-0.1.0-arm64.{dmg,zip}
```

---

## Attribution & License

- **PitchFlow** is licensed under the [MIT License](./LICENSE).
- **Speech Recognition Engine:** Powered by [TelegramMessenger/TinyASR](https://github.com/TelegramMessenger/TinyASR) (`dkaraush/tinyasr`), licensed under the **Apache License 2.0**. All model weights are downloaded directly from the official HuggingFace repository (`dkaraush/tinyasr`) and verified locally via SHA-256 checksums.
