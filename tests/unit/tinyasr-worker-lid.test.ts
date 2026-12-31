import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WorkerControlResponse } from '@shared/types/worker'
import type {
  ParsedTinyAsrEvents,
  TinyAsrRuntime,
  TinyAsrSessionHandle,
  TinyLidDetectionResult
} from '../../src/main/workers/tinyasr-runtime'
import { createTinyAsrWorkerController } from '../../src/main/workers/tinyasr-worker'

const EMPTY_EVENTS: ParsedTinyAsrEvents = {
  partialText: null,
  committedWords: [],
  replacedWords: null,
  eou: null
}

function makeToneChunk(samples: number, amplitude: number): Float32Array<ArrayBuffer> {
  const buf = new Float32Array(new ArrayBuffer(samples * 4))
  for (let i = 0; i < samples; i += 1) {
    buf[i] = amplitude * Math.sin((2 * Math.PI * 440 * i) / 16_000)
  }
  return buf
}

function makeTaggedSpeechChunk(samples: number, tag: number): Float32Array<ArrayBuffer> {
  const buf = new Float32Array(new ArrayBuffer(samples * 4))
  const amp = tag === 1 ? 0.1 : 0.25
  for (let i = 0; i < samples; i += 1) {
    buf[i] = amp * Math.sin((2 * Math.PI * (tag === 1 ? 300 : 700) * i) / 16_000)
  }
  return buf
}

function classifyTaggedAudio(pcm: Float32Array): {
  enSamples: number
  hiSamples: number
  speechSamples: number
} {
  let enSamples = 0
  let hiSamples = 0
  const frameSize = 1600
  for (let offset = 0; offset < pcm.length; offset += frameSize) {
    const end = Math.min(pcm.length, offset + frameSize)
    let peak = 0
    for (let i = offset; i < end; i += 1) {
      const a = Math.abs(pcm[i] ?? 0)
      if (a > peak) peak = a
    }
    if (peak >= 0.18) {
      hiSamples += end - offset
    } else if (peak >= 0.05) {
      enSamples += end - offset
    }
  }
  return { enSamples, hiSamples, speechSamples: enSamples + hiSamples }
}

const tempDirs: string[] = []

function createTempModelsDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pitchflow-lid-worker-'))
  tempDirs.push(dir)
  writeFileSync(join(dir, 'silero_vad.onnx'), Buffer.from([1, 2, 3, 4]))
  writeFileSync(join(dir, 'tinylid.bin'), Buffer.from([5, 6, 7, 8]))
  writeFileSync(join(dir, 'en-es-it-pt.tzf'), Buffer.from([9, 10, 11, 12]))
  writeFileSync(join(dir, 'hi-mr-ur.tzf'), Buffer.from([13, 14, 15, 16]))
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('TinyASR worker zero-lag auto-detect & mid-session language switching', () => {
  it('streams immediately from chunk 1 with zero initial freeze, never locks on leading silence, and switches cleanly to Hindi', async () => {
    const modelsDir = createTempModelsDir()
    const responses: WorkerControlResponse[] = []
    const loadedPacks = new Set<string>()
    const startedLanguages: string[] = []

    const mockRuntime: TinyAsrRuntime = {
      getVersion: () => 10,
      isMtEnabled: () => true,
      getThreads: () => 4,
      hasPack: (packKey) => loadedPacks.has(packKey),
      loadPack: (packKey) => {
        loadedPacks.add(packKey)
        return { languages: packKey.includes('hi') ? ['hi'] : ['en'] }
      },
      loadTinyLid: () => true,
      detectLanguage: () => null,
      detectLanguageDetailed: (pcm): TinyLidDetectionResult => {
        const stats = classifyTaggedAudio(pcm)
        if (stats.speechSamples === 0) {
          return { language: '', probability: 0, rawProbability: 0, speechSamples: 0, scores: [] }
        }
        return {
          language: 'hi',
          probability: 0.91,
          rawProbability: 0.33,
          speechSamples: stats.speechSamples,
          scores: [
            { language: 'hi', rawProbability: 0.33, normalizedProbability: 0.91 },
            { language: 'en', rawProbability: 0.03, normalizedProbability: 0.09 }
          ]
        }
      },
      startSession: (opts): TinyAsrSessionHandle => {
        startedLanguages.push(opts.language)
        let pushedHiSamples = 0
        return {
          push: (pcm) => {
            pushedHiSamples += classifyTaggedAudio(pcm).hiSamples
            return EMPTY_EVENTS
          },
          finish: () => ({
            ...EMPTY_EVENTS,
            committedWords:
              opts.language === 'hi' && pushedHiSamples > 0
                ? [{ text: 'नमस्ते' }, { text: 'भाई' }]
                : []
          }),
          free: () => undefined
        }
      },
      dispose: async () => undefined
    }

    const controller = createTinyAsrWorkerController(
      (res) => responses.push(res),
      undefined,
      () => mockRuntime
    )

    await controller.handleControlMessage({
      type: 'init',
      payload: {
        modelsDir,
        wasmDir: modelsDir,
        threads: 4,
        defaultPackFile: 'en-es-it-pt.tzf',
        enableTinyLid: true
      }
    })

    await controller.handleControlMessage({
      type: 'start_session',
      payload: {
        sessionId: 'sess-leading-silence-hi',
        packFile: 'en-es-it-pt.tzf',
        language: 'en',
        beam: 0,
        autoDetect: true,
        candidateLanguages: ['en', 'hi'],
        installedPacksByLang: {
          en: 'en-es-it-pt.tzf',
          hi: 'hi-mr-ur.tzf'
        }
      }
    })

    // Zero-lag: primary session opened immediately on start_session
    expect(startedLanguages).toEqual(['en'])

    // Feed 2.5s of pure silence — must NOT emit language_detected('en') on silence
    let seq = 0
    for (let i = 0; i < 25; i += 1) {
      const silence = new Float32Array(new ArrayBuffer(1600 * 4))
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-leading-silence-hi',
        seq: seq++,
        rms: 0,
        buffer: silence.buffer
      })
    }
    expect(responses.filter((r) => r.type === 'language_detected')).toEqual([])

    // Now speak 1.2s of Hindi -> switches cleanly to 'hi' and replays Hindi audio
    for (let i = 0; i < 12; i += 1) {
      const hiChunk = makeTaggedSpeechChunk(1600, 2)
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-leading-silence-hi',
        seq: seq++,
        rms: 0.15,
        buffer: hiChunk.buffer
      })
    }

    await controller.handleControlMessage({
      type: 'finish_session',
      payload: { sessionId: 'sess-leading-silence-hi' }
    })

    const finalMsg = responses.find((r) => r.type === 'final')
    expect(finalMsg?.type).toBe('final')
    if (finalMsg?.type === 'final') {
      expect(finalMsg.payload.language).toBe('hi')
      expect(finalMsg.payload.text).toBe('नमस्ते भाई')
    }
    expect(startedLanguages).toEqual(['en', 'hi'])
  })

  it('switches language mid-session with ZERO pause via rolling window and noisy-room adaptive pause', async () => {
    const modelsDir = createTempModelsDir()
    const responses: WorkerControlResponse[] = []
    const loadedPacks = new Set<string>()
    const startedLanguages: string[] = []

    const mockRuntime: TinyAsrRuntime = {
      getVersion: () => 10,
      isMtEnabled: () => true,
      getThreads: () => 4,
      hasPack: (packKey) => loadedPacks.has(packKey),
      loadPack: (packKey) => {
        loadedPacks.add(packKey)
        return { languages: packKey.includes('hi') ? ['hi'] : ['en'] }
      },
      loadTinyLid: () => true,
      detectLanguage: () => null,
      detectLanguageDetailed: (pcm): TinyLidDetectionResult => {
        const stats = classifyTaggedAudio(pcm)
        if (stats.speechSamples === 0) {
          return { language: '', probability: 0, rawProbability: 0, speechSamples: 0, scores: [] }
        }
        if (stats.hiSamples > stats.enSamples) {
          return {
            language: 'hi',
            probability: 0.94,
            rawProbability: 0.58,
            speechSamples: stats.speechSamples,
            scores: [
              { language: 'hi', rawProbability: 0.58, normalizedProbability: 0.94 },
              { language: 'en', rawProbability: 0.04, normalizedProbability: 0.06 }
            ]
          }
        }
        return {
          language: 'en',
          probability: 0.98,
          rawProbability: 0.72,
          speechSamples: stats.speechSamples,
          scores: [
            { language: 'en', rawProbability: 0.72, normalizedProbability: 0.98 },
            { language: 'hi', rawProbability: 0.01, normalizedProbability: 0.02 }
          ]
        }
      },
      startSession: (opts): TinyAsrSessionHandle => {
        startedLanguages.push(opts.language)
        let emitted = false
        return {
          push: (pcm) => {
            const stats = classifyTaggedAudio(pcm)
            if (opts.language === 'en' && stats.enSamples > 0 && !emitted) {
              emitted = true
              return {
                ...EMPTY_EVENTS,
                committedWords: [{ text: 'Hello' }, { text: 'team.' }]
              }
            }
            if (opts.language === 'hi' && stats.hiSamples > 0 && !emitted) {
              emitted = true
              return {
                ...EMPTY_EVENTS,
                committedWords: [{ text: 'कल' }, { text: 'मिलते' }, { text: 'हैं।' }]
              }
            }
            return EMPTY_EVENTS
          },
          finish: () => EMPTY_EVENTS,
          free: () => undefined
        }
      },
      dispose: async () => undefined
    }

    const controller = createTinyAsrWorkerController(
      (res) => responses.push(res),
      undefined,
      () => mockRuntime
    )

    await controller.handleControlMessage({
      type: 'init',
      payload: {
        modelsDir,
        wasmDir: modelsDir,
        threads: 4,
        defaultPackFile: 'en-es-it-pt.tzf',
        enableTinyLid: true
      }
    })

    await controller.handleControlMessage({
      type: 'start_session',
      payload: {
        sessionId: 'sess-zero-pause-switch',
        packFile: 'en-es-it-pt.tzf',
        language: 'en',
        beam: 0,
        autoDetect: true,
        candidateLanguages: ['en', 'hi'],
        installedPacksByLang: {
          en: 'en-es-it-pt.tzf',
          hi: 'hi-mr-ur.tzf'
        }
      }
    })

    let seq = 0
    // 1.2s of English speech (zero pause afterwards!)
    for (let i = 0; i < 12; i += 1) {
      const enChunk = makeTaggedSpeechChunk(1600, 1)
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-zero-pause-switch',
        seq: seq++,
        rms: 0.08,
        buffer: enChunk.buffer
      })
    }

    // Immediate live partial already streamed on chunk 1 with zero delay!
    expect(responses.some((r) => r.type === 'partial' && r.payload.text === 'Hello team.')).toBe(
      true
    )

    // Immediately switch to 1.6s of Hindi speech with ZERO silence gap!
    for (let i = 0; i < 16; i += 1) {
      const hiChunk = makeTaggedSpeechChunk(1600, 2)
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-zero-pause-switch',
        seq: seq++,
        rms: 0.16,
        buffer: hiChunk.buffer
      })
    }

    await controller.handleControlMessage({
      type: 'finish_session',
      payload: { sessionId: 'sess-zero-pause-switch' }
    })

    const langEvents = responses
      .filter((r) => r.type === 'language_detected')
      .map((r) => (r.type === 'language_detected' ? r.payload.language : ''))
    expect(langEvents).toEqual(['en', 'hi'])
    expect(startedLanguages).toEqual(['en', 'hi'])

    const finalMsg = responses.find((r) => r.type === 'final')
    expect(finalMsg?.type).toBe('final')
    if (finalMsg?.type === 'final') {
      expect(finalMsg.payload.language).toBe('hi')
      expect(finalMsg.payload.text).toBe('Hello team. कल मिलते हैं।')
    }
  })

  it('switches short post-pause English tail cleanly at finish even in a noisy room (RMS floor 0.015)', async () => {
    const modelsDir = createTempModelsDir()
    const responses: WorkerControlResponse[] = []
    const loadedPacks = new Set<string>()
    const startedLanguages: string[] = []

    const mockRuntime: TinyAsrRuntime = {
      getVersion: () => 10,
      isMtEnabled: () => true,
      getThreads: () => 4,
      hasPack: (packKey) => loadedPacks.has(packKey),
      loadPack: (packKey) => {
        loadedPacks.add(packKey)
        return { languages: packKey.includes('hi') ? ['hi'] : ['en'] }
      },
      loadTinyLid: () => true,
      detectLanguage: () => null,
      detectLanguageDetailed: (pcm): TinyLidDetectionResult => {
        const stats = classifyTaggedAudio(pcm)
        if (stats.speechSamples === 0) {
          return { language: '', probability: 0, rawProbability: 0, speechSamples: 0, scores: [] }
        }
        if (stats.hiSamples > stats.enSamples) {
          return {
            language: 'hi',
            probability: 0.93,
            rawProbability: 0.55,
            speechSamples: stats.speechSamples,
            scores: [
              { language: 'hi', rawProbability: 0.55, normalizedProbability: 0.93 },
              { language: 'en', rawProbability: 0.04, normalizedProbability: 0.07 }
            ]
          }
        }
        return {
          language: 'en',
          probability: 0.96,
          rawProbability: 0.68,
          speechSamples: stats.speechSamples,
          scores: [
            { language: 'en', rawProbability: 0.68, normalizedProbability: 0.96 },
            { language: 'hi', rawProbability: 0.02, normalizedProbability: 0.04 }
          ]
        }
      },
      startSession: (opts): TinyAsrSessionHandle => {
        startedLanguages.push(opts.language)
        let emitted = false
        return {
          push: (pcm) => {
            const stats = classifyTaggedAudio(pcm)
            if (opts.language === 'hi' && stats.hiSamples > 0 && !emitted) {
              emitted = true
              return {
                ...EMPTY_EVENTS,
                committedWords: [{ text: 'अब' }, { text: 'बताओ.' }]
              }
            }
            if (opts.language === 'en' && stats.enSamples > 0 && !emitted) {
              emitted = true
              return {
                ...EMPTY_EVENTS,
                committedWords: [{ text: 'So' }, { text: 'what' }, { text: 'the' }, { text: 'hell.' }]
              }
            }
            return EMPTY_EVENTS
          },
          finish: () => EMPTY_EVENTS,
          free: () => undefined
        }
      },
      dispose: async () => undefined
    }

    const controller = createTinyAsrWorkerController(
      (res) => responses.push(res),
      undefined,
      () => mockRuntime
    )

    await controller.handleControlMessage({
      type: 'init',
      payload: {
        modelsDir,
        wasmDir: modelsDir,
        threads: 4,
        defaultPackFile: 'en-es-it-pt.tzf',
        enableTinyLid: true
      }
    })

    await controller.handleControlMessage({
      type: 'start_session',
      payload: {
        sessionId: 'sess-noisy-tail-switch',
        packFile: 'en-es-it-pt.tzf',
        language: 'en',
        beam: 0,
        autoDetect: true,
        candidateLanguages: ['en', 'hi'],
        installedPacksByLang: {
          en: 'en-es-it-pt.tzf',
          hi: 'hi-mr-ur.tzf'
        }
      }
    })

    let seq = 0
    // Initial room noise at RMS 0.015 (higher than old hardcoded 0.008!)
    for (let i = 0; i < 4; i += 1) {
      const noise = makeToneChunk(1600, 0.02)
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-noisy-tail-switch',
        seq: seq++,
        rms: 0.015,
        buffer: noise.buffer
      })
    }

    // 1.2s of Hindi speech
    for (let i = 0; i < 12; i += 1) {
      const hiChunk = makeTaggedSpeechChunk(1600, 2)
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-noisy-tail-switch',
        seq: seq++,
        rms: 0.16,
        buffer: hiChunk.buffer
      })
    }

    // 0.4s room-noise pause (RMS 0.015 — adaptive noise floor detects this as quiet!)
    for (let i = 0; i < 4; i += 1) {
      const noise = makeToneChunk(1600, 0.02)
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-noisy-tail-switch',
        seq: seq++,
        rms: 0.015,
        buffer: noise.buffer
      })
    }

    // Short 0.7s English tail ("So what the hell.") then stop!
    for (let i = 0; i < 7; i += 1) {
      const enChunk = makeTaggedSpeechChunk(1600, 1)
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-noisy-tail-switch',
        seq: seq++,
        rms: 0.09,
        buffer: enChunk.buffer
      })
    }

    await controller.handleControlMessage({
      type: 'finish_session',
      payload: { sessionId: 'sess-noisy-tail-switch' }
    })

    const finalMsg = responses.find((r) => r.type === 'final')
    expect(finalMsg?.type).toBe('final')
    if (finalMsg?.type === 'final') {
      expect(finalMsg.payload.language).toBe('en')
      expect(finalMsg.payload.text).toBe('अब बताओ. So what the hell.')
    }
    expect(startedLanguages).toEqual(['en', 'hi', 'en'])
  })

  it('recovers empty transcript with runner-up language when VAD confirms speech was present', async () => {
    const modelsDir = createTempModelsDir()
    const responses: WorkerControlResponse[] = []
    const loadedPacks = new Set<string>()
    const startedLanguages: string[] = []

    const mockRuntime: TinyAsrRuntime = {
      getVersion: () => 10,
      isMtEnabled: () => true,
      getThreads: () => 4,
      hasPack: (packKey) => loadedPacks.has(packKey),
      loadPack: (packKey) => {
        loadedPacks.add(packKey)
        return { languages: packKey.includes('hi') ? ['hi'] : ['en'] }
      },
      loadTinyLid: () => true,
      detectLanguage: () => null,
      detectLanguageDetailed: (pcm): TinyLidDetectionResult => ({
        language: 'hi',
        probability: 0.52,
        rawProbability: 0.14,
        speechSamples: pcm.length,
        scores: [
          { language: 'hi', rawProbability: 0.14, normalizedProbability: 0.52 },
          { language: 'en', rawProbability: 0.13, normalizedProbability: 0.48 }
        ]
      }),
      startSession: (opts): TinyAsrSessionHandle => {
        startedLanguages.push(opts.language)
        return {
          push: () => EMPTY_EVENTS,
          finish: () => ({
            ...EMPTY_EVENTS,
            committedWords: opts.language === 'hi' ? [{ text: 'ठीक' }, { text: 'है' }] : []
          }),
          free: () => undefined
        }
      },
      dispose: async () => undefined
    }

    const controller = createTinyAsrWorkerController(
      (res) => responses.push(res),
      undefined,
      () => mockRuntime
    )

    await controller.handleControlMessage({
      type: 'init',
      payload: {
        modelsDir,
        wasmDir: modelsDir,
        threads: 4,
        defaultPackFile: 'en-es-it-pt.tzf',
        enableTinyLid: true
      }
    })

    await controller.handleControlMessage({
      type: 'start_session',
      payload: {
        sessionId: 'sess-empty-recovery',
        packFile: 'en-es-it-pt.tzf',
        language: 'en',
        beam: 0,
        autoDetect: true,
        candidateLanguages: ['en', 'hi'],
        installedPacksByLang: {
          en: 'en-es-it-pt.tzf',
          hi: 'hi-mr-ur.tzf'
        }
      }
    })

    for (let i = 0; i < 8; i += 1) {
      const tone = makeToneChunk(1600, 0.12)
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-empty-recovery',
        seq: i,
        rms: 0.08,
        buffer: tone.buffer
      })
    }

    await controller.handleControlMessage({
      type: 'finish_session',
      payload: { sessionId: 'sess-empty-recovery' }
    })

    expect(startedLanguages).toEqual(['en', 'hi'])
    const finalMsg = responses.find((r) => r.type === 'final')
    expect(finalMsg?.type).toBe('final')
    if (finalMsg?.type === 'final') {
      expect(finalMsg.payload.language).toBe('hi')
      expect(finalMsg.payload.text).toBe('ठीक है')
    }
  })

  it('re-decodes Hinglish utterance when early English word kept en but full turn is overwhelmingly hi', async () => {
    const modelsDir = createTempModelsDir()
    const responses: WorkerControlResponse[] = []
    const loadedPacks = new Set<string>()
    const startedLanguages: string[] = []

    const mockRuntime: TinyAsrRuntime = {
      getVersion: () => 10,
      isMtEnabled: () => true,
      getThreads: () => 4,
      hasPack: (packKey) => loadedPacks.has(packKey),
      loadPack: (packKey) => {
        loadedPacks.add(packKey)
        return { languages: packKey.includes('hi') ? ['hi'] : ['en'] }
      },
      loadTinyLid: () => true,
      detectLanguage: () => null,
      detectLanguageDetailed: (pcm): TinyLidDetectionResult => {
        const stats = classifyTaggedAudio(pcm)
        if (stats.hiSamples > stats.enSamples) {
          return {
            language: 'hi',
            probability: 0.92,
            rawProbability: 0.62,
            speechSamples: stats.speechSamples,
            scores: [
              { language: 'hi', rawProbability: 0.62, normalizedProbability: 0.92 },
              { language: 'en', rawProbability: 0.05, normalizedProbability: 0.08 }
            ]
          }
        }
        return {
          language: 'en',
          probability: 0.95,
          rawProbability: 0.65,
          speechSamples: stats.speechSamples,
          scores: [
            { language: 'en', rawProbability: 0.65, normalizedProbability: 0.95 },
            { language: 'hi', rawProbability: 0.03, normalizedProbability: 0.05 }
          ]
        }
      },
      startSession: (opts): TinyAsrSessionHandle => {
        startedLanguages.push(opts.language)
        return {
          push: () => EMPTY_EVENTS,
          finish: () => ({
            ...EMPTY_EVENTS,
            committedWords:
              opts.language === 'hi'
                ? [
                    { text: 'हेलो' },
                    { text: 'भाई' },
                    { text: 'code' },
                    { text: 'push' },
                    { text: 'करना' },
                    { text: 'है' }
                  ]
                : [{ text: 'Hello' }, { text: 'by' }, { text: 'code' }, { text: 'push' }]
          }),
          free: () => undefined
        }
      },
      dispose: async () => undefined
    }

    const controller = createTinyAsrWorkerController(
      (res) => responses.push(res),
      undefined,
      () => mockRuntime
    )

    await controller.handleControlMessage({
      type: 'init',
      payload: {
        modelsDir,
        wasmDir: modelsDir,
        threads: 4,
        defaultPackFile: 'en-es-it-pt.tzf',
        enableTinyLid: true
      }
    })

    await controller.handleControlMessage({
      type: 'start_session',
      payload: {
        sessionId: 'sess-hinglish-correction',
        packFile: 'en-es-it-pt.tzf',
        language: 'en',
        beam: 0,
        autoDetect: true,
        candidateLanguages: ['en', 'hi'],
        installedPacksByLang: {
          en: 'en-es-it-pt.tzf',
          hi: 'hi-mr-ur.tzf'
        }
      }
    })

    let seq = 0
    for (let i = 0; i < 10; i += 1) {
      const enChunk = makeTaggedSpeechChunk(1600, 1)
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-hinglish-correction',
        seq: seq++,
        rms: 0.08,
        buffer: enChunk.buffer
      })
    }
    for (let i = 0; i < 20; i += 1) {
      const hiChunk = makeTaggedSpeechChunk(1600, 2)
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-hinglish-correction',
        seq: seq++,
        rms: 0.16,
        buffer: hiChunk.buffer
      })
    }

    await controller.handleControlMessage({
      type: 'finish_session',
      payload: { sessionId: 'sess-hinglish-correction' }
    })

    expect(startedLanguages).toEqual(['en', 'hi'])
    const finalMsg = responses.find((r) => r.type === 'final')
    expect(finalMsg?.type).toBe('final')
    if (finalMsg?.type === 'final') {
      expect(finalMsg.payload.language).toBe('hi')
      expect(finalMsg.payload.text).toBe('हेलो भाई code push करना है')
    }
  })

  it('does not trigger runner-up recovery on pure silence', async () => {
    const modelsDir = createTempModelsDir()
    const responses: WorkerControlResponse[] = []
    const loadedPacks = new Set<string>()
    const startedLanguages: string[] = []

    const mockRuntime: TinyAsrRuntime = {
      getVersion: () => 10,
      isMtEnabled: () => true,
      getThreads: () => 4,
      hasPack: (packKey) => loadedPacks.has(packKey),
      loadPack: (packKey) => {
        loadedPacks.add(packKey)
        return { languages: ['en'] }
      },
      loadTinyLid: () => true,
      detectLanguage: () => null,
      detectLanguageDetailed: (): TinyLidDetectionResult => ({
        language: '',
        probability: 0,
        rawProbability: 0,
        speechSamples: 0,
        scores: []
      }),
      startSession: (opts): TinyAsrSessionHandle => {
        startedLanguages.push(opts.language)
        return {
          push: () => EMPTY_EVENTS,
          finish: () => EMPTY_EVENTS,
          free: () => undefined
        }
      },
      dispose: async () => undefined
    }

    const controller = createTinyAsrWorkerController(
      (res) => responses.push(res),
      undefined,
      () => mockRuntime
    )

    await controller.handleControlMessage({
      type: 'init',
      payload: {
        modelsDir,
        wasmDir: modelsDir,
        threads: 4,
        defaultPackFile: 'en-es-it-pt.tzf',
        enableTinyLid: true
      }
    })

    await controller.handleControlMessage({
      type: 'start_session',
      payload: {
        sessionId: 'sess-pure-silence',
        packFile: 'en-es-it-pt.tzf',
        language: 'en',
        beam: 0,
        autoDetect: true,
        candidateLanguages: ['en', 'hi'],
        installedPacksByLang: {
          en: 'en-es-it-pt.tzf',
          hi: 'hi-mr-ur.tzf'
        }
      }
    })

    for (let i = 0; i < 10; i += 1) {
      const silence = new Float32Array(new ArrayBuffer(1600 * 4))
      controller.handleAudioChunk({
        type: 'pcm',
        sessionId: 'sess-pure-silence',
        seq: i,
        rms: 0,
        buffer: silence.buffer
      })
    }

    await controller.handleControlMessage({
      type: 'finish_session',
      payload: { sessionId: 'sess-pure-silence' }
    })

    expect(startedLanguages).toEqual(['en'])
    const finalMsg = responses.find((r) => r.type === 'final')
    expect(finalMsg?.type).toBe('final')
    if (finalMsg?.type === 'final') {
      expect(finalMsg.payload.text).toBe('')
    }
  })
})
