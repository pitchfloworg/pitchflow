import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  biasStrengthToScore,
  createTinyAsrRuntime,
  formatTinyAsrWords,
  parseTinyAsrJsonEvents,
  parseWaveFloat32,
  type TinyAsrRuntime
} from '../../src/main/workers/tinyasr-runtime'

const WASM_DIR = join(process.cwd(), 'resources', 'wasm')
const HELLO_WAV_PATH = join(process.cwd(), 'tests', 'fixtures', 'hello-16k.wav')

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0
  let sumSquares = 0
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i]
    sumSquares += v * v
  }
  return Math.sqrt(sumSquares / samples.length)
}

function buildPcm16MonoWav(samples: Int16Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.byteLength
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const writeAscii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i))
    }
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(44 + i * 2, samples[i], true)
  }
  return new Uint8Array(buffer)
}

function resolveLocalModelsDir(): { dir: string; packFile: string } | null {
  const candidates = [
    process.env.PITCHFLOW_TEST_MODELS_DIR?.trim(),
    join(homedir(), 'Library', 'Application Support', 'PitchFlow', 'models'),
    join(homedir(), 'Library', 'Application Support', 'pitchflow', 'models')
  ].filter((dir): dir is string => Boolean(dir && dir.length > 0))

  for (const dir of candidates) {
    if (!existsSync(join(dir, 'silero_vad.onnx'))) continue
    if (existsSync(join(dir, 'en.tzf'))) {
      return { dir, packFile: 'en.tzf' }
    }
    if (existsSync(join(dir, 'en-es-it-pt.tzf'))) {
      return { dir, packFile: 'en-es-it-pt.tzf' }
    }
  }
  return null
}

describe('TinyASR WASM runtime & helpers', () => {
  let activeRuntime: TinyAsrRuntime | null = null

  afterEach(async () => {
    if (activeRuntime) {
      await activeRuntime.dispose()
      activeRuntime = null
    }
  })

  it('instantiates real tinyasr-relaxed.wasm and reports ABI version 11', () => {
    activeRuntime = createTinyAsrRuntime({
      wasmDir: WASM_DIR,
      threads: 1
    })

    expect(activeRuntime.getVersion()).toBe(11)
    expect(activeRuntime.isMtEnabled()).toBe(false)
    expect(activeRuntime.getThreads()).toBe(1)
  })

  it('falls back cleanly to single-threaded WASM when MT helper path is missing', () => {
    activeRuntime = createTinyAsrRuntime({
      wasmDir: WASM_DIR,
      threads: 4,
      mtHelperPath: join(process.cwd(), 'does-not-exist-mt-helper.js')
    })

    expect(activeRuntime.getVersion()).toBe(11)
    expect(activeRuntime.isMtEnabled()).toBe(false)
    expect(activeRuntime.getThreads()).toBe(1)
  })

  it('enforces strict single-language validation before calling WASM', () => {
    activeRuntime = createTinyAsrRuntime({
      wasmDir: WASM_DIR,
      threads: 1
    })

    expect(() =>
      activeRuntime?.startSession({
        packKey: 'en-es-it-pt.tzf',
        language: '',
        beam: 0
      })
    ).toThrow(/exactly one non-empty language code/i)

    expect(() =>
      activeRuntime?.startSession({
        packKey: 'en-es-it-pt.tzf',
        language: '   ',
        beam: 0
      })
    ).toThrow(/exactly one non-empty language code/i)

    expect(() =>
      activeRuntime?.startSession({
        packKey: 'en-es-it-pt.tzf',
        language: 'en,hi',
        beam: 0
      })
    ).toThrow(/exactly one non-empty language code/i)
  })

  it('formats TinyASR words preserving join newlines, contractions, and punctuation spacing', () => {
    expect(formatTinyAsrWords([{ text: 'Hello' }, { text: 'world' }])).toBe('Hello world')

    expect(
      formatTinyAsrWords([
        { text: 'First' },
        { text: 'line.' },
        { text: '\n', join: true },
        { text: 'Second' },
        { text: 'line.' },
        { text: '\n\n', join: true },
        { text: 'New' },
        { text: 'paragraph.' }
      ])
    ).toBe('First line.\nSecond line.\n\nNew paragraph.')

    expect(
      formatTinyAsrWords([
        { text: 'Hello' },
        { text: ',', join: true },
        { text: 'PitchFlow' },
        { text: '!' }
      ])
    ).toBe('Hello, PitchFlow!')

    expect(
      formatTinyAsrWords([{ text: 'don' }, { text: "'t", join: true }, { text: 'blink' }])
    ).toBe("don't blink")
  })

  it('parses TinyASR JSON arrays, objects, and NDJSON streaming events', () => {
    const arrayPayload = JSON.stringify([
      {
        type: 'partial',
        open: [{ text: 'Ship' }, { text: 'PitchFlow' }],
        tail: [{ text: 'fast' }]
      },
      {
        type: 'commit',
        words: [
          { text: 'Ship', start: 0.1, end: 0.35 },
          { text: 'PitchFlow.', start: 0.36, end: 0.9 }
        ]
      },
      {
        type: 'eou',
        at: 1.25,
        p: 0.94
      }
    ])

    const parsed = parseTinyAsrJsonEvents(arrayPayload)
    expect(parsed.partialText).toBe('Ship PitchFlow fast')
    expect(parsed.committedWords).toEqual([
      { text: 'Ship', start: 0.1, end: 0.35 },
      { text: 'PitchFlow.', start: 0.36, end: 0.9 }
    ])
    expect(parsed.replacedWords).toBeNull()
    expect(parsed.eou).toEqual({ at: 1.25, p: 0.94 })

    const ndjsonPayload = [
      JSON.stringify({
        type: 'replace',
        words: [
          { text: 'Line one.' },
          { text: '\n\n', join: true },
          { text: 'Line two.' }
        ]
      })
    ].join('\n')

    const parsedReplace = parseTinyAsrJsonEvents(ndjsonPayload)
    expect(parsedReplace.replacedWords).toHaveLength(3)
    expect(formatTinyAsrWords(parsedReplace.replacedWords ?? [])).toBe('Line one.\n\nLine two.')

    const empty = parseTinyAsrJsonEvents('   ')
    expect(empty).toEqual({
      partialText: null,
      committedWords: [],
      replacedWords: null,
      eou: null
    })
  })

  it('maps BPE bias strength to TinyASR context scores', () => {
    expect(biasStrengthToScore('subtle')).toBe(1.0)
    expect(biasStrengthToScore('balanced')).toBe(1.5)
    expect(biasStrengthToScore('strict')).toBe(2.2)
    expect(biasStrengthToScore(undefined)).toBe(1.5)
  })

  it('parses real tests/fixtures/hello-16k.wav (IEEE float32) and PCM16 WAV buffers', () => {
    const rawWav = readFileSync(HELLO_WAV_PATH)
    const wavBytes = new Uint8Array(rawWav.buffer, rawWav.byteOffset, rawWav.byteLength)
    const parsed = parseWaveFloat32(wavBytes)

    expect(parsed.sampleRate).toBe(16000)
    expect(parsed.channels).toBe(1)
    expect(parsed.samples.length).toBeGreaterThan(8000)
    expect(computeRms(parsed.samples)).toBeGreaterThan(0.01)

    const pcm16Samples = new Int16Array([0, 16384, -16384, 32767, -32768])
    const pcm16Wav = buildPcm16MonoWav(pcm16Samples, 16000)
    const parsedPcm16 = parseWaveFloat32(pcm16Wav)

    expect(parsedPcm16.sampleRate).toBe(16000)
    expect(parsedPcm16.channels).toBe(1)
    expect(parsedPcm16.samples.length).toBe(5)
    expect(parsedPcm16.samples[1]).toBeCloseTo(0.5, 4)
    expect(parsedPcm16.samples[2]).toBeCloseTo(-0.5, 4)
    expect(parsedPcm16.samples[4]).toBeCloseTo(-1.0, 4)
  })

  it('transcribes hello-16k.wav end-to-end when local TinyASR models are installed', () => {
    const resolved = resolveLocalModelsDir()
    if (!resolved) {
      // Local weights are optional in clean CI/dev before first-run download
      return
    }

    const { dir: modelsDir, packFile } = resolved

    activeRuntime = createTinyAsrRuntime({
      wasmDir: WASM_DIR,
      threads: 1
    })

    const asrBuf = readFileSync(join(modelsDir, packFile))
    const vadBuf = readFileSync(join(modelsDir, 'silero_vad.onnx'))
    const paraPath = join(modelsDir, 'tinypar.tpar')
    const paraBuf = existsSync(paraPath) ? readFileSync(paraPath) : null

    const loaded = activeRuntime.loadPack(
      packFile,
      new Uint8Array(asrBuf.buffer, asrBuf.byteOffset, asrBuf.byteLength),
      new Uint8Array(vadBuf.buffer, vadBuf.byteOffset, vadBuf.byteLength),
      paraBuf ? new Uint8Array(paraBuf.buffer, paraBuf.byteOffset, paraBuf.byteLength) : null
    )
    expect(loaded.languages.some((code) => code === 'en' || code.startsWith('en-'))).toBe(true)

    const rawWav = readFileSync(HELLO_WAV_PATH)
    const { samples } = parseWaveFloat32(
      new Uint8Array(rawWav.buffer, rawWav.byteOffset, rawWav.byteLength)
    )

    const session = activeRuntime.startSession({
      packKey: packFile,
      language: 'en',
      beam: 0,
      bpeTerms: ['PitchFlow'],
      bpeStrength: 'balanced'
    })

    try {
      let words: { text: string; start?: number; end?: number; join?: boolean }[] = []
      const chunkSize = 1600
      for (let off = 0; off < samples.length; off += chunkSize) {
        const chunk = samples.subarray(off, Math.min(off + chunkSize, samples.length))
        const ev = session.push(chunk)
        if (ev.replacedWords !== null) {
          words = [...ev.replacedWords]
        } else if (ev.committedWords.length > 0) {
          words.push(...ev.committedWords)
        }
      }

      const finalEv = session.finish()
      if (finalEv.replacedWords !== null) {
        words = [...finalEv.replacedWords]
      } else if (finalEv.committedWords.length > 0) {
        words.push(...finalEv.committedWords)
      }

      const transcript = formatTinyAsrWords(words).trim()
      expect(transcript.length).toBeGreaterThan(0)
      expect(/[a-zA-Z]/.test(transcript)).toBe(true)
    } finally {
      session.free()
    }
  })
})
