<div align="center">

# Pitch*Flow*

**Speak once. Land everywhere.**

Free, 100% offline, zero-login **macOS (Apple Silicon)** & **Windows (x64)** voice-to-text powered by [TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) — a faster, leaner, completely private alternative to Wispr Flow.

[![Download for macOS (Apple Silicon)](https://img.shields.io/badge/Download-macOS%20Apple%20Silicon%20(.dmg)-F04B24?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/pitchfloworg/pitchflow/releases/latest/download/PitchFlow-0.1.3-arm64.dmg)
[![Download for Windows (x64)](https://img.shields.io/badge/Download-Windows%20x64%20(.exe)-0078D4?style=for-the-badge&logo=data:image/svg%2Bxml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCIgZmlsbD0id2hpdGUiPjxwYXRoIGQ9Ik0wIDMuNDQ5TDkuNzUgMi4xdjkuNDUxSDBtMTAuOTQ5LTkuNjAyTDI0IDB2MTEuNEgxMC45NDlNMCAxMi42aDkuNzV2OS40NTFMMCAyMC42OTlNMTAuOTQ5IDEyLjZIMjRWMjRsLTEyLjktMS44MDEiLz48L3N2Zz4=)](https://github.com/pitchfloworg/pitchflow/releases/latest/download/PitchFlow-0.1.3-x64.exe)
[![Latest Release](https://img.shields.io/github/v/release/pitchfloworg/pitchflow?style=for-the-badge&color=111111)](https://github.com/pitchfloworg/pitchflow/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-18A36E?style=for-the-badge)](./LICENSE)

**Zero accounts · Zero cloud audio · Zero subscriptions · `119 MB` macOS DMG · `110 MB` Windows Installer · `~35 MB` per language pack**

**macOS (Apple Silicon — M1–M4):** [Download `.dmg`](https://github.com/pitchfloworg/pitchflow/releases/latest/download/PitchFlow-0.1.3-arm64.dmg) · [Download `.zip`](https://github.com/pitchfloworg/pitchflow/releases/latest/download/PitchFlow-0.1.3-arm64.zip)<br/>
**Windows (64-bit — Win 10 / 11):** [Download `.exe` Installer](https://github.com/pitchfloworg/pitchflow/releases/latest/download/PitchFlow-0.1.3-x64.exe) · [Download `.zip` Portable](https://github.com/pitchfloworg/pitchflow/releases/latest/download/PitchFlow-0.1.3-x64.zip)<br/>
[All Releases & SHA-256 Checksums](https://github.com/pitchfloworg/pitchflow/releases/latest) · [Or Build from Source](#build-it-yourself-from-source)

</div>

> [!IMPORTANT]
> **First-Time Open on macOS (One-Time Step)**
>
> Because PitchFlow is a free, independent open-source app (not yet registered with Apple's paid Developer Program), macOS shows a one-time security warning when you open a pre-built release.
>
> **Prefer not to run an unsigned binary?** You can verify the release SHA-256 checksum on the [Releases page](https://github.com/pitchfloworg/pitchflow/releases/latest), inspect the code, or **[build PitchFlow yourself from source](#build-it-yourself-from-source)** in ~2 minutes (local builds require no quarantine bypass).
>
> **Option 1 — Using System Settings (Easy):**
> 1. Open the downloaded `.dmg` file and **drag PitchFlow into your Applications folder**.
> 2. Open **PitchFlow** from **Applications**.
> 3. If macOS shows a popup saying **"PitchFlow" Not Opened**, click **Done**.
> 4. Open **System Settings** → **Privacy & Security** in the left sidebar.
> 5. Scroll down to the **Security** section — you will see *"PitchFlow" was blocked to protect your Mac.*
> 6. Click **Open Anyway**, confirm **Open Anyway**, and enter your Mac password (or use Touch ID).
>
> **Option 2 — Using Terminal (Fastest, 1 command):**
>
> After dragging **PitchFlow** into **Applications**, run this once in Terminal:
> ```bash
> xattr -dr com.apple.quarantine /Applications/PitchFlow.app
> ```
>
> ![How to open PitchFlow on macOS for the first time](./docs/images/macos-first-launch.png)
>
> You only need to do this **once**. After that, PitchFlow opens normally every time. During setup, allow **Microphone** and **Accessibility** so PitchFlow can hear your voice and type into any app.

> [!NOTE]
> **First-Time Open on Windows (One-Time SmartScreen Step)**
>
> Because the Windows installer is unsigned, Microsoft Defender SmartScreen may show *"Windows protected your PC"* on first run:
> 1. Click **More info** → **Run anyway** to run `PitchFlow-0.1.3-x64.exe` (or extract the portable `.zip`).
> 2. No Administrator rights or Accessibility permission toggle are required on Windows — just allow **Microphone** access when prompted.
> 3. Hold **Right Alt** (customizable in Settings) anywhere on Windows to dictate.
>
> ![How to open PitchFlow on Windows for the first time](./docs/images/windows-first-launch.png)

---

## Why PitchFlow

- **100% Offline, Forever Free:** Every phoneme is transcribed locally inside an isolated Electron `UtilityProcess` running **TinyASR v11 WebAssembly** (`~40–100 ms` end-to-end latency). Zero bytes of audio or text ever leave your machine.
- **New Dedicated High-Accuracy English Model (`en.tzf.gz`) + 39 Language Packs:** Ships with Telegram's new v11 English-dedicated ASR pack as the default download alongside 38 additional Apache-2.0 language packs (SHA-256 verified, atomic install, automatic language switching, zero telemetry).
- **Dark Floating Resonance Pill + Live Ghost Subtitles:** A non-activating overlay (`388 × 112 px`) anchors beside your active text caret (or docks bottom-center) with a 9-bar Signal Vermilion waveform, live streaming ghost transcript chip, and post-injection latency badge (`✓ 78ms`). Never steals window focus on macOS or Windows.
- **Native BPE Vocabulary Biasing + App-Aware Auto-Biasing:** Your Personal Dictionary terms — plus identifiers, filenames, and camelCase/snake_case symbols visible in your active IDE window — are injected directly into TinyASR's native BPE decoder before inference.
- **Code Speak + IDE Auto-Mode:** Automatically activates in VS Code, Cursor, Windsurf, Xcode, Visual Studio, JetBrains IDEs, Zed, Terminal, Windows Terminal, PowerShell, iTerm2, Ghostty, Warp, and Neovim. Say `"camel user profile"` → `userProfile`, `"snake api key"` → `api_key`, `"kebab pitch flow"` → `pitch-flow`, `"dash dash force"` → `--force`, `"fat arrow"` → `=>`.
- **Voice "Scratch That" Rollback:** Say `"scratch that"`, `"undo that"`, or `"never mind"` within 15 seconds to delete your last dictated utterance in-place via native `CGEvent` (macOS) or Win32 `SendInput` (Windows) backspace rollback.
- **Whisper Mode (Quiet-Room Boost):** Dedicated AudioWorklet noise gate, automatic gain control (`+16 dB` ceiling), and `tanh` soft limiter for dictating in libraries, cafés, or late at night.
- **AirPods & Bluetooth Friendly:** Opens the microphone strictly on demand while recording and releases it immediately on key-up so Bluetooth A2DP music playback stays crisp.
- **Clipboard Privacy Safe:** Uses transient/no-history clipboard hints (`org.nspasteboard.TransientType` on macOS, `ExcludeClipboardContentFromMonitorProcessing` + `CanIncludeInClipboardHistory` on Windows) so clipboard managers ignore transient dictation pastes, then restores your original clipboard automatically.

---

## Architecture & Size Optimization

| Component | Implementation | Footprint |
| --- | --- | --- |
| **App Bundle (`app.asar`)** | Zero runtime `node_modules` in main/preload/workers (`'!node_modules/**/*'`) | **`3.39 MB`** |
| **macOS Installer (`.dmg`)** | Electron 45 `arm64`, English-only lproj, ad-hoc designated signature | **`119 MB`** |
| **Windows Installer (`.exe`)** | Electron 45 `x64` NSIS per-user installer (plus `138 MB` portable `.zip`) | **`110 MB`** |
| **Native OS Helpers** | Standalone Swift `arm64` (macOS) / Win32 C++ `x64` (Windows) binaries | **`488 KB`** (macOS) / **`539 KB`** (Win) |
| **ASR Runtime** | TinyASR v11 WASM (`tinyasr-relaxed.wasm` + `tinyasr-mt-relaxed.wasm`) | **`2.22 MB`** |
| **Local Storage** | Built-in Node `node:sqlite` (WAL mode) — zero native C++ addons | **`0 KB`** extra |
| **Pill Renderer Bundle** | Isolated `pill.html` entry with zero dashboard/dialog imports | **`33.6 KB`** JS |

---

## Build It Yourself (From Source)

If you prefer not to run an unsigned pre-built binary, you can inspect the code and compile your own PitchFlow installer locally. Locally built apps do **not** have a macOS quarantine flag or Windows Mark-of-the-Web warning.

### Prerequisites

- **Node.js 22.5+** (for built-in `node:sqlite`) and **`pnpm`** (`npm i -g pnpm`)
- **For macOS builds:** macOS 13+ on Apple Silicon (`arm64`) + Xcode Command Line Tools (`xcode-select --install`)
- **For Windows builds:**
  - **On Windows 10/11 (x64):** Visual Studio Build Tools (`cl.exe` — C++ desktop workload) or MinGW-w64 (`x86_64-w64-mingw32-g++`) or Zig (`zig c++`)
  - **Cross-compiling Windows from macOS:** Zig (`brew install zig`) or MinGW-w64 (`brew install mingw-w64`)

### 1. Clone & Build

```bash
git clone https://github.com/pitchfloworg/pitchflow.git
cd pitchflow
pnpm install
pnpm run setup:wasm     # Downloads & SHA-256 verifies TinyASR v11 WASM binaries
```

**Build for macOS (Apple Silicon):**
```bash
pnpm run dist:mac       # Compiles Swift helpers & builds dist/mac-arm64/PitchFlow.app + .dmg + .zip
cp -R dist/mac-arm64/PitchFlow.app /Applications/
open /Applications/PitchFlow.app
```

**Build for Windows (x64 — works on Windows OR cross-compiling from macOS):**
```bash
pnpm run dist:win       # Compiles Win32 C++ helpers & builds dist/PitchFlow-0.1.3-x64.exe + .zip
```

### 2. Run in Dev Mode or Test Suite

```bash
pnpm run dev            # Compiles macOS Swift helpers & launches Electron in dev mode
pnpm run verify         # TypeScript + ESLint + AST zero-class check + 85 Vitest unit tests
pnpm run test:e2e       # Real Electron Puppeteer E2E suite (10 tests, 0 console/page errors)
```

### 3. Verify Pre-Built Release Checksums & Audit Key Files

Every GitHub Release includes SHA-256 checksums for all macOS and Windows installers. Verify your download against the [Releases page](https://github.com/pitchfloworg/pitchflow/releases/latest):

```bash
# macOS
shasum -a 256 PitchFlow-0.1.3-arm64.dmg

# Windows (PowerShell)
Get-FileHash PitchFlow-0.1.3-x64.exe -Algorithm SHA256
```

Want to audit what handles hotkeys, text injection, or network downloads? The entire surface lives in five files:
- [`native/macos/pitchflow-key-hook.swift`](./native/macos/pitchflow-key-hook.swift) & [`native/windows/pitchflow-key-hook.cpp`](./native/windows/pitchflow-key-hook.cpp) — listen strictly for your configured push-to-talk hotkey
- [`native/macos/pitchflow-paste.swift`](./native/macos/pitchflow-paste.swift) & [`native/windows/pitchflow-paste.cpp`](./native/windows/pitchflow-paste.cpp) — check focused input context and inject dictated text
- [`src/main/libs/model-manager.ts`](./src/main/libs/model-manager.ts) — downloads & SHA-256 verifies TinyASR voice packs from HuggingFace (zero telemetry)

---

## Attribution & License

- **PitchFlow** is licensed under the [MIT License](./LICENSE).
- **Speech Recognition Engine:** Powered by [TelegramMessenger/TinyASR](https://huggingface.co/TelegramMessenger/TinyASR), licensed under the **Apache License 2.0**. All model weights are downloaded directly from the official HuggingFace model page ([`TelegramMessenger/TinyASR`](https://huggingface.co/TelegramMessenger/TinyASR)) and verified locally via SHA-256 checksums.
