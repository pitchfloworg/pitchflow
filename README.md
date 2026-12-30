# PitchFlow

Free, 100% offline macOS voice-to-text powered by [TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) — a faster, private, open-source Wispr Flow alternative.

> **Status:** under active construction — see [PLAN.md](/Users/aditya/Desktop/utils/pitchflow/pitchflow/PLAN.md) for the 0-to-100 master execution plan.

## Principles

- **Free forever** — zero login, zero paywall, MIT licensed.
- **100% offline** — every byte of speech stays on your Mac.
- **Sub-100ms local inference** on Apple Silicon via TinyASR Relaxed SIMD WebAssembly.
- **Functional TypeScript only** — no classes in `src/`, enforced by AST checks.

## Development

```bash
pnpm install
pnpm run dev
```

## License

MIT — see [LICENSE](/Users/aditya/Desktop/utils/pitchflow/pitchflow/LICENSE).
