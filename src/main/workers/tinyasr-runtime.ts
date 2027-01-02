import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { Worker } from 'node:worker_threads'
import type { BiasStrength } from '@shared/types/settings'
import type { WorkerWord } from '@shared/types/worker'
import {
  getWebAssembly,
  MT_CTL_CTX_PTR,
  MT_CTL_DONE_WORKERS,
  MT_CTL_ERROR_FLAG,
  MT_CTL_NEXT_TASK,
  MT_CTL_READY_WORKERS,
  MT_CTL_STEP,
  MT_CTL_TASK_COUNT,
  MT_CTL_TASK_FN,
  type TinyAsrMtWorkerData,
  type WasmExports,
  type WasmGlobal,
  type WasmMemory
} from './tinyasr-mt-helper'

const MAX_CACHED_PACKS = 3
const MAX_BPE_CONTEXT_CHARS = 1200
const ERR_BUF_LEN = 512
const LID_LANG_BUF_LEN = 32
const MT_MEMORY_INITIAL_PAGES = 1024
const MT_MEMORY_MAX_PAGES = 16384
const MT_WORKER_STACK_BYTES = 1024 * 1024
const MT_READY_TIMEOUT_MS = 5000
const MT_SHUTDOWN_TIMEOUT_MS = 1500

const ATTACHED_CLOSING_PUNCTUATION_RE = /^[,.;:!?)\]}]+$/
const OPENING_PUNCTUATION_RE = /[([{]$/

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder('utf-8')

export interface TinyAsrRuntimeOptions {
  wasmDir: string
  threads?: number
  mtHelperPath?: string
}

export interface TinyAsrStartSessionOptions {
  packKey: string
  language: string
  beam: 0 | 1
  lowCpu?: 0 | 1
  bpeTerms?: string[]
  bpeStrength?: BiasStrength
}

export interface TinyAsrEouEvent {
  at: number
  p: number
}

export interface ParsedTinyAsrEvents {
  partialText: string | null
  committedWords: WorkerWord[]
  replacedWords: WorkerWord[] | null
  eou: TinyAsrEouEvent | null
}

export interface TinyAsrSessionHandle {
  push: (pcm: Float32Array) => ParsedTinyAsrEvents
  finish: () => ParsedTinyAsrEvents
  free: () => void
}

export interface TinyLidCandidateScore {
  language: string
  rawProbability: number
  normalizedProbability: number
}

export interface TinyLidDetectionResult {
  language: string
  /** Normalized probability among the candidate languages (0..1, excluding "other"). */
  probability: number
  /** Raw model probability before removing "other" mass (0..1). */
  rawProbability: number
  /** Number of 16 kHz speech samples confirmed by Silero VAD. */
  speechSamples: number
  /** Ranked candidate scores, highest first. */
  scores: TinyLidCandidateScore[]
}

export interface TinyAsrRuntime {
  getVersion: () => number
  isMtEnabled: () => boolean
  getThreads: () => number
  hasPack: (packKey: string) => boolean
  loadPack: (
    packKey: string,
    asrBytes: Uint8Array,
    vadBytes: Uint8Array,
    paraBytes?: Uint8Array | null
  ) => { languages: string[] }
  loadTinyLid: (lidBytes: Uint8Array, vadBytes?: Uint8Array | null) => boolean
  detectLanguage: (
    pcm: Float32Array,
    candidates: string[]
  ) => { language: string; probability: number } | null
  detectLanguageDetailed: (
    pcm: Float32Array,
    candidates: string[]
  ) => TinyLidDetectionResult | null
  startSession: (opts: TinyAsrStartSessionOptions) => TinyAsrSessionHandle
  dispose: () => Promise<void>
}

export interface ParsedWaveAudio {
  sampleRate: number
  channels: number
  samples: Float32Array
}

interface TinyAsrWasmExports {
  memory?: WasmMemory
  __tls_size?: WasmGlobal
  __tls_align?: WasmGlobal
  tinyasr_version: () => number
  tinyasr_alloc: (len: number) => number
  tinyasr_dealloc: (ptr: number, len: number) => void
  tinyasr_clock: () => number
  tinyasr_load: (
    asrPtr: number,
    asrLen: number,
    vadPtr: number,
    vadLen: number,
    errPtr: number,
    errLen: number
  ) => number
  tinyasr_set_para: (
    m: number,
    paraPtr: number,
    paraLen: number,
    errPtr: number,
    errLen: number
  ) => number
  tinyasr_free: (m: number) => void
  tinyasr_lang_count: (m: number) => number
  tinyasr_lang: (m: number, index: number) => number
  tinyasr_set_parallel_for: (m: number, fnPtr: number, userPtr: number, threads: number) => void
  tinyasr_web_parallel_for?: () => number
  tinyasr_web_task?: (taskFn: number, ctxPtr: number, index: number) => void
  tinyasr_session_new: (
    m: number,
    langPtr: number,
    clockFnPtr: number,
    beam: number,
    lowCpu: number,
    errPtr: number,
    errLen: number
  ) => number
  tinyasr_session_set_context: (
    s: number,
    titlePtr: number,
    descPtr: number,
    captionPtr: number,
    score: number
  ) => void
  tinyasr_session_push: (s: number, pcmPtr: number, n: number) => number
  tinyasr_session_finish: (s: number) => number
  tinyasr_session_free: (s: number) => void
  tinylid_alloc: (len: number) => number
  tinylid_dealloc: (ptr: number, len: number) => void
  tinylid_load: (modelPtr: number, len: number) => number
  tinylid_free: (m: number) => void
  tinylid_set_vad: (m: number, vadPtr: number, len: number) => number
  tinylid_detect: (
    m: number,
    pcmPtr: number,
    n: number,
    candidatesPtr: number,
    langOutPtr: number,
    langLen: number,
    probOutPtr: number
  ) => number
  tinylid_num_languages?: (m: number) => number
  tinylid_language?: (m: number, index: number) => number
  tinylid_speech?: (m: number, audioPtr: number, n: number, outPtr: number) => number | bigint
  tinylid_predict?: (
    m: number,
    audioPtr: number,
    n: number,
    sampleRate: number,
    exact: number,
    probsOutPtr: number
  ) => number
  tinylid_predict_parallel?: (
    m: number,
    audioPtr: number,
    n: number,
    sampleRate: number,
    exact: number,
    probsOutPtr: number
  ) => number
  tinylid_restrict?: (
    m: number,
    probsPtr: number,
    langsPtr: number,
    outPtr: number
  ) => number
  tinylid_set_parallel_for?: (m: number, fnPtr: number, userPtr: number, threads: number) => void
}

interface LoadedPackEntry {
  packKey: string
  handle: number
  languages: string[]
  hasPara: boolean
  activeSessions: number
}

interface MtWorkerAllocation {
  worker: Worker
  stackPtr: number
  stackLen: number
  tlsPtr: number
  tlsLen: number
}

interface MtPoolState {
  ctl: Int32Array
  allocations: MtWorkerAllocation[]
  dispose: (dealloc: (ptr: number, len: number) => void) => Promise<void>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function biasStrengthToScore(strength?: BiasStrength): number {
  switch (strength) {
    case 'subtle':
      return 1.0
    case 'strict':
      return 2.2
    case 'balanced':
    default:
      return 1.5
  }
}

export function validateSingleLanguage(language: string): string {
  const trimmed = language.trim()
  if (trimmed.length === 0 || /[,\s;]/.test(trimmed)) {
    throw new Error(
      `TinyASR requires exactly one non-empty language code without separators; received "${language}"`
    )
  }
  return trimmed
}

export function formatTinyAsrWords(words: WorkerWord[]): string {
  let output = ''

  for (const word of words) {
    const text = word.text
    if (text.length === 0) continue

    if (word.join === true) {
      output += text
      continue
    }

    if (output.length === 0) {
      output += text
      continue
    }

    if (
      text.startsWith('\n') ||
      output.endsWith('\n') ||
      /\s$/.test(output) ||
      OPENING_PUNCTUATION_RE.test(output) ||
      ATTACHED_CLOSING_PUNCTUATION_RE.test(text)
    ) {
      output += text
    } else {
      output += ` ${text}`
    }
  }

  return output
}

function parseWordItem(item: unknown): WorkerWord | null {
  if (typeof item === 'string') {
    return item.length > 0 ? { text: item } : null
  }
  if (!isRecord(item) || typeof item.text !== 'string') {
    return null
  }
  const word: WorkerWord = { text: item.text }
  if (typeof item.start === 'number' && Number.isFinite(item.start)) {
    word.start = item.start
  }
  if (typeof item.end === 'number' && Number.isFinite(item.end)) {
    word.end = item.end
  }
  if (typeof item.join === 'boolean') {
    word.join = item.join
  }
  return word
}

function extractWordList(value: unknown): WorkerWord[] {
  if (typeof value === 'string') {
    return value.length > 0 ? [{ text: value }] : []
  }
  if (!Array.isArray(value)) {
    return []
  }
  const words: WorkerWord[] = []
  for (const item of value) {
    const parsed = parseWordItem(item)
    if (parsed !== null) {
      words.push(parsed)
    }
  }
  return words
}

function parseRawEventObjects(rawJson: string): Record<string, unknown>[] {
  const trimmed = rawJson.trim()
  if (trimmed.length === 0) return []

  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (Array.isArray(parsed)) {
      return parsed.filter(isRecord)
    }
    if (isRecord(parsed)) {
      return [parsed]
    }
    return []
  } catch {
    const events: Record<string, unknown>[] = []
    for (const line of trimmed.split('\n')) {
      const candidate = line.trim()
      if (candidate.length === 0) continue
      try {
        const parsedLine: unknown = JSON.parse(candidate)
        if (Array.isArray(parsedLine)) {
          for (const entry of parsedLine) {
            if (isRecord(entry)) events.push(entry)
          }
        } else if (isRecord(parsedLine)) {
          events.push(parsedLine)
        }
      } catch {
        // Ignore malformed partial line safely
      }
    }
    return events
  }
}

export function parseTinyAsrJsonEvents(rawJson: string): ParsedTinyAsrEvents {
  const events = parseRawEventObjects(rawJson)
  let partialText: string | null = null
  const committedWords: WorkerWord[] = []
  let replacedWords: WorkerWord[] | null = null
  let eou: TinyAsrEouEvent | null = null

  for (const event of events) {
    const eventType = event.type
    if (eventType === 'partial') {
      const openWords = extractWordList(event.open)
      const tailWords = extractWordList(event.tail)
      const combined = [...openWords, ...tailWords]
      if (combined.length > 0) {
        partialText = formatTinyAsrWords(combined)
      } else if (typeof event.text === 'string') {
        partialText = event.text
      } else {
        partialText = ''
      }
    } else if (eventType === 'commit') {
      const words = extractWordList(event.words)
      if (words.length > 0) {
        committedWords.push(...words)
      } else if (typeof event.text === 'string' && event.text.length > 0) {
        committedWords.push({ text: event.text })
      }
    } else if (eventType === 'replace') {
      const words = extractWordList(event.words)
      replacedWords = words
    } else if (eventType === 'eou') {
      if (
        typeof event.at === 'number' &&
        Number.isFinite(event.at) &&
        typeof event.p === 'number' &&
        Number.isFinite(event.p)
      ) {
        eou = { at: event.at, p: event.p }
      }
    }
  }

  return {
    partialText,
    committedWords,
    replacedWords,
    eou
  }
}

function readAsciiTag(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  )
}

export function parseWaveFloat32(wavBuffer: Uint8Array): ParsedWaveAudio {
  if (wavBuffer.byteLength < 44) {
    throw new Error(`Invalid WAV buffer: expected at least 44 bytes, got ${wavBuffer.byteLength}`)
  }

  const view = new DataView(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength)
  if (readAsciiTag(view, 0) !== 'RIFF' || readAsciiTag(view, 8) !== 'WAVE') {
    throw new Error('Invalid WAV header: missing RIFF/WAVE signature')
  }

  let audioFormat = 0
  let channels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let dataOffset = -1
  let dataSize = 0

  let offset = 12
  while (offset + 8 <= wavBuffer.byteLength) {
    const chunkId = readAsciiTag(view, offset)
    const chunkSize = view.getUint32(offset + 4, true)
    const chunkDataStart = offset + 8

    if (chunkDataStart > wavBuffer.byteLength) break

    if (chunkId === 'fmt ') {
      if (chunkSize < 16 || chunkDataStart + 16 > wavBuffer.byteLength) {
        throw new Error('Invalid WAV fmt chunk: truncated header')
      }
      audioFormat = view.getUint16(chunkDataStart, true)
      channels = view.getUint16(chunkDataStart + 2, true)
      sampleRate = view.getUint32(chunkDataStart + 4, true)
      bitsPerSample = view.getUint16(chunkDataStart + 14, true)

      if (audioFormat === 0xfffe && chunkSize >= 40 && chunkDataStart + 26 <= wavBuffer.byteLength) {
        // WAVE_FORMAT_EXTENSIBLE: subFormat GUID starts with the 16-bit format tag
        audioFormat = view.getUint16(chunkDataStart + 24, true)
      }
    } else if (chunkId === 'data') {
      dataOffset = chunkDataStart
      dataSize = Math.min(chunkSize, wavBuffer.byteLength - chunkDataStart)
      break
    }

    offset = chunkDataStart + chunkSize + (chunkSize & 1)
  }

  if (channels <= 0 || sampleRate <= 0 || bitsPerSample <= 0) {
    throw new Error('Invalid WAV file: missing or invalid fmt chunk')
  }
  if (dataOffset < 0) {
    throw new Error('Invalid WAV file: missing data chunk')
  }

  const bytesPerSample = bitsPerSample / 8
  if (!Number.isInteger(bytesPerSample) || bytesPerSample <= 0) {
    throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`)
  }

  const totalSampleCount = Math.floor(dataSize / bytesPerSample)
  const frameCount = Math.floor(totalSampleCount / channels)
  const samples = new Float32Array(frameCount)

  const readSampleAt = (bytePos: number): number => {
    if (audioFormat === 3 && bitsPerSample === 32) {
      return view.getFloat32(bytePos, true)
    }
    if (audioFormat === 1 && bitsPerSample === 16) {
      return view.getInt16(bytePos, true) / 32768
    }
    if (audioFormat === 1 && bitsPerSample === 32) {
      return view.getInt32(bytePos, true) / 2147483648
    }
    if (audioFormat === 1 && bitsPerSample === 8) {
      return (view.getUint8(bytePos) - 128) / 128
    }
    throw new Error(
      `Unsupported WAV encoding: format=${audioFormat}, bitsPerSample=${bitsPerSample}`
    )
  }

  if (channels === 1) {
    for (let i = 0; i < frameCount; i += 1) {
      samples[i] = readSampleAt(dataOffset + i * bytesPerSample)
    }
  } else {
    const frameBytes = channels * bytesPerSample
    for (let f = 0; f < frameCount; f += 1) {
      let sum = 0
      const frameStart = dataOffset + f * frameBytes
      for (let ch = 0; ch < channels; ch += 1) {
        sum += readSampleAt(frameStart + ch * bytesPerSample)
      }
      samples[f] = sum / channels
    }
  }

  return {
    sampleRate,
    channels,
    samples
  }
}

function assertTinyAsrExports(rawExports: WasmExports): TinyAsrWasmExports {
  const requiredFns = [
    'tinyasr_version',
    'tinyasr_alloc',
    'tinyasr_dealloc',
    'tinyasr_clock',
    'tinyasr_load',
    'tinyasr_set_para',
    'tinyasr_free',
    'tinyasr_lang_count',
    'tinyasr_lang',
    'tinyasr_set_parallel_for',
    'tinyasr_session_new',
    'tinyasr_session_set_context',
    'tinyasr_session_push',
    'tinyasr_session_finish',
    'tinyasr_session_free',
    'tinylid_alloc',
    'tinylid_dealloc',
    'tinylid_load',
    'tinylid_free',
    'tinylid_set_vad',
    'tinylid_detect'
  ] as const

  for (const name of requiredFns) {
    if (typeof rawExports[name] !== 'function') {
      throw new Error(`TinyASR WASM missing required export "${name}"`)
    }
  }

  return rawExports as unknown as TinyAsrWasmExports
}

function formatBpeContextString(terms: string[]): string {
  const seen = new Set<string>()
  const cleaned: string[] = []
  for (const rawTerm of terms) {
    const trimmed = rawTerm.trim()
    if (trimmed.length === 0 || seen.has(trimmed)) continue
    seen.add(trimmed)
    cleaned.push(trimmed)
  }
  const joined = cleaned.join(', ')
  if (joined.length <= MAX_BPE_CONTEXT_CHARS) {
    return joined
  }
  return joined.slice(0, MAX_BPE_CONTEXT_CHARS)
}

function tryBootstrapMtInstance(
  mtWasmPath: string,
  mtHelperPath: string,
  requestedThreads: number
): {
  exports: TinyAsrWasmExports
  memory: WasmMemory
  mtPool: MtPoolState
  threads: number
} {
  const wasm = getWebAssembly()
  const rawBuffer = readFileSync(mtWasmPath)
  const wasmBytes = new Uint8Array(rawBuffer.byteLength)
  wasmBytes.set(rawBuffer)

  const sharedMemory = new wasm.Memory({
    initial: MT_MEMORY_INITIAL_PAGES,
    maximum: MT_MEMORY_MAX_PAGES,
    shared: true
  })

  const ctl = new Int32Array(new SharedArrayBuffer(64))
  const workerCount = Math.max(1, requestedThreads - 1)
  let stepCounter = 0
  let poolDisposed = false
  let webTaskFn: ((taskFn: number, ctxPtr: number, index: number) => void) | null = null

  const parallelFor = (n: number, taskFn: number, ctxPtr: number): void => {
    const runTask = webTaskFn
    if (runTask === null || n <= 0) return

    if (n === 1 || poolDisposed || workerCount === 0) {
      for (let i = 0; i < n; i += 1) {
        runTask(taskFn, ctxPtr, i)
      }
      return
    }

    Atomics.store(ctl, MT_CTL_TASK_COUNT, n)
    Atomics.store(ctl, MT_CTL_NEXT_TASK, 0)
    Atomics.store(ctl, MT_CTL_DONE_WORKERS, 0)
    Atomics.store(ctl, MT_CTL_TASK_FN, taskFn)
    Atomics.store(ctl, MT_CTL_CTX_PTR, ctxPtr)

    stepCounter += 1
    Atomics.store(ctl, MT_CTL_STEP, stepCounter)
    Atomics.notify(ctl, MT_CTL_STEP)

    for (;;) {
      const idx = Atomics.add(ctl, MT_CTL_NEXT_TASK, 1)
      if (idx >= n) break
      runTask(taskFn, ctxPtr, idx)
    }

    for (;;) {
      const done = Atomics.load(ctl, MT_CTL_DONE_WORKERS)
      if (done >= workerCount) break
      Atomics.wait(ctl, MT_CTL_DONE_WORKERS, done)
    }
  }

  const wasmModule = new wasm.Module(wasmBytes)
  const instance = new wasm.Instance(wasmModule, {
    env: {
      memory: sharedMemory,
      now: (): number => performance.now() / 1000,
      parallel_for: parallelFor
    }
  })

  const exports = assertTinyAsrExports(instance.exports)
  if (
    typeof exports.tinyasr_web_task !== 'function' ||
    typeof exports.tinyasr_web_parallel_for !== 'function'
  ) {
    throw new Error('TinyASR MT WASM missing tinyasr_web_task / tinyasr_web_parallel_for exports')
  }
  webTaskFn = exports.tinyasr_web_task

  const tlsSizeRaw = exports.__tls_size ? Number(exports.__tls_size.value) : 64
  const tlsAlignRaw = exports.__tls_align ? Number(exports.__tls_align.value) : 16
  const tlsSize = Math.max(64, Number.isFinite(tlsSizeRaw) ? tlsSizeRaw : 64)
  const tlsAlign = Math.max(16, Number.isFinite(tlsAlignRaw) ? tlsAlignRaw : 16)
  const tlsAllocLen = tlsSize + tlsAlign

  const allocations: MtWorkerAllocation[] = []

  const cleanupFailedSpawn = (): void => {
    poolDisposed = true
    Atomics.store(ctl, MT_CTL_STEP, -1)
    Atomics.notify(ctl, MT_CTL_STEP)
    for (const item of allocations) {
      void item.worker.terminate()
    }
  }

  try {
    for (let i = 0; i < workerCount; i += 1) {
      const stackPtr = exports.tinyasr_alloc(MT_WORKER_STACK_BYTES)
      if (stackPtr === 0) {
        throw new Error('Failed to allocate MT worker stack in WASM memory')
      }
      const stackTop = (stackPtr + MT_WORKER_STACK_BYTES) & ~15

      const tlsPtr = exports.tinyasr_alloc(tlsAllocLen)
      if (tlsPtr === 0) {
        exports.tinyasr_dealloc(stackPtr, MT_WORKER_STACK_BYTES)
        throw new Error('Failed to allocate MT worker TLS block in WASM memory')
      }
      const tlsBase = (tlsPtr + tlsAlign - 1) & ~(tlsAlign - 1)

      const workerDataPayload: TinyAsrMtWorkerData = {
        wasmBytes,
        memory: sharedMemory,
        ctl,
        stackTop,
        tlsBase
      }

      const worker = new Worker(mtHelperPath, {
        workerData: workerDataPayload
      })

      worker.on('error', () => {
        Atomics.store(ctl, MT_CTL_ERROR_FLAG, 1)
        Atomics.notify(ctl, MT_CTL_READY_WORKERS)
      })

      allocations.push({
        worker,
        stackPtr,
        stackLen: MT_WORKER_STACK_BYTES,
        tlsPtr,
        tlsLen: tlsAllocLen
      })
    }

    const deadline = performance.now() + MT_READY_TIMEOUT_MS
    for (;;) {
      if (Atomics.load(ctl, MT_CTL_ERROR_FLAG) !== 0) {
        throw new Error('TinyASR MT helper worker reported an initialization error')
      }
      const ready = Atomics.load(ctl, MT_CTL_READY_WORKERS)
      if (ready >= workerCount) break
      const remainingMs = Math.max(1, Math.ceil(deadline - performance.now()))
      const waitResult = Atomics.wait(ctl, MT_CTL_READY_WORKERS, ready, remainingMs)
      if (waitResult === 'timed-out' && Atomics.load(ctl, MT_CTL_READY_WORKERS) < workerCount) {
        throw new Error('Timed out waiting for TinyASR MT helper workers to initialize')
      }
    }
  } catch (err) {
    cleanupFailedSpawn()
    throw err
  }

  const dispose = async (dealloc: (ptr: number, len: number) => void): Promise<void> => {
    if (poolDisposed) return
    poolDisposed = true
    Atomics.store(ctl, MT_CTL_STEP, -1)
    Atomics.notify(ctl, MT_CTL_STEP)

    await Promise.allSettled(
      allocations.map(
        (item) =>
          new Promise<void>((resolve) => {
            let settled = false
            const finish = (): void => {
              if (settled) return
              settled = true
              clearTimeout(timer)
              resolve()
            }
            const timer = setTimeout(() => {
              void item.worker.terminate().finally(finish)
            }, MT_SHUTDOWN_TIMEOUT_MS)
            item.worker.once('exit', finish)
          })
      )
    )

    for (const item of allocations) {
      dealloc(item.stackPtr, item.stackLen)
      dealloc(item.tlsPtr, item.tlsLen)
    }
    allocations.length = 0
  }

  return {
    exports,
    memory: sharedMemory,
    mtPool: { ctl, allocations, dispose },
    threads: workerCount + 1
  }
}

function bootstrapStInstance(stWasmPath: string): {
  exports: TinyAsrWasmExports
  memory: WasmMemory
} {
  const wasm = getWebAssembly()
  const rawBuffer = readFileSync(stWasmPath)
  const wasmBytes = new Uint8Array(rawBuffer.byteLength)
  wasmBytes.set(rawBuffer)

  const wasmModule = new wasm.Module(wasmBytes)
  const instance = new wasm.Instance(wasmModule, {
    env: {
      now: (): number => performance.now() / 1000
    }
  })

  const exports = assertTinyAsrExports(instance.exports)
  if (!(exports.memory instanceof wasm.Memory)) {
    throw new Error('TinyASR ST WASM missing exported linear memory')
  }

  return {
    exports,
    memory: exports.memory
  }
}

export function createTinyAsrRuntime(options: TinyAsrRuntimeOptions): TinyAsrRuntime {
  const requestedThreads = Math.max(1, Math.min(8, Math.floor(options.threads ?? 1)))
  const mtWasmPath = join(options.wasmDir, 'tinyasr-mt-relaxed.wasm')
  const stWasmPath = join(options.wasmDir, 'tinyasr-relaxed.wasm')

  let exports: TinyAsrWasmExports
  let memory: WasmMemory
  let mtPool: MtPoolState | null = null
  let mtEnabled = false
  let effectiveThreads = 1

  const canTryMt =
    requestedThreads > 1 &&
    typeof options.mtHelperPath === 'string' &&
    options.mtHelperPath.length > 0 &&
    existsSync(options.mtHelperPath) &&
    existsSync(mtWasmPath)

  if (canTryMt && options.mtHelperPath) {
    try {
      const mtBoot = tryBootstrapMtInstance(mtWasmPath, options.mtHelperPath, requestedThreads)
      exports = mtBoot.exports
      memory = mtBoot.memory
      mtPool = mtBoot.mtPool
      mtEnabled = true
      effectiveThreads = mtBoot.threads
    } catch {
      const stBoot = bootstrapStInstance(stWasmPath)
      exports = stBoot.exports
      memory = stBoot.memory
      mtPool = null
      mtEnabled = false
      effectiveThreads = 1
    }
  } else {
    const stBoot = bootstrapStInstance(stWasmPath)
    exports = stBoot.exports
    memory = stBoot.memory
  }

  let disposed = false
  let lidHandle = 0
  let lidHasVad = false
  let lidLanguages: string[] = []
  const loadedPacks = new Map<string, LoadedPackEntry>()
  const activeSessions = new Map<number, LoadedPackEntry>()

  // CRITICAL WASM SAFETY: ALWAYS fetch fresh Uint8Array(memory.buffer) on every access.
  const u8 = (): Uint8Array => new Uint8Array(memory.buffer)

  // CRITICAL WASM SAFETY: ALWAYS .slice() before TextDecoder.decode() (SharedArrayBuffer safety).
  const readCString = (ptr: number): string => {
    if (ptr === 0) return ''
    const view = u8()
    let end = ptr
    while (end < view.byteLength && view[end] !== 0) {
      end += 1
    }
    return textDecoder.decode(view.slice(ptr, end))
  }

  const withBytes = <T>(
    alloc: (len: number) => number,
    dealloc: (ptr: number, len: number) => void,
    bytes: Uint8Array,
    fn: (ptr: number, len: number) => T
  ): T => {
    const len = bytes.byteLength
    const allocLen = Math.max(1, len)
    const ptr = alloc(allocLen)
    if (ptr === 0) {
      throw new Error(`WASM byte allocation failed (${allocLen} bytes)`)
    }
    try {
      if (len > 0) {
        u8().set(bytes, ptr)
      }
      return fn(ptr, len)
    } finally {
      dealloc(ptr, allocLen)
    }
  }

  const withCString = <T>(
    alloc: (len: number) => number,
    dealloc: (ptr: number, len: number) => void,
    str: string,
    fn: (ptr: number) => T
  ): T => {
    const encoded = textEncoder.encode(str)
    const allocLen = encoded.byteLength + 1
    const ptr = alloc(allocLen)
    if (ptr === 0) {
      throw new Error(`WASM C-string allocation failed (${allocLen} bytes)`)
    }
    try {
      const view = u8()
      view.set(encoded, ptr)
      view[ptr + encoded.byteLength] = 0
      return fn(ptr)
    } finally {
      dealloc(ptr, allocLen)
    }
  }

  const withFloat32 = <T>(
    alloc: (len: number) => number,
    dealloc: (ptr: number, len: number) => void,
    pcm: Float32Array,
    fn: (ptr: number, count: number) => T
  ): T => {
    const byteLen = pcm.byteLength
    const allocLen = Math.max(4, byteLen)
    const ptr = alloc(allocLen)
    if (ptr === 0) {
      throw new Error(`WASM Float32 allocation failed (${allocLen} bytes)`)
    }
    try {
      if (byteLen > 0) {
        const src = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
        u8().set(src, ptr)
      }
      return fn(ptr, pcm.length)
    } finally {
      dealloc(ptr, allocLen)
    }
  }

  const withErrorBuffer = <T>(fn: (errPtr: number, errLen: number) => T): T => {
    const errPtr = exports.tinyasr_alloc(ERR_BUF_LEN)
    if (errPtr === 0) {
      throw new Error('WASM error buffer allocation failed')
    }
    try {
      u8()[errPtr] = 0
      return fn(errPtr, ERR_BUF_LEN)
    } finally {
      exports.tinyasr_dealloc(errPtr, ERR_BUF_LEN)
    }
  }

  const assertNotDisposed = (): void => {
    if (disposed) {
      throw new Error('TinyASR runtime has been disposed')
    }
  }

  const evictOldestPacksIfNeeded = (preserveKey: string): void => {
    if (loadedPacks.size <= MAX_CACHED_PACKS) return

    for (const [key, entry] of loadedPacks) {
      if (loadedPacks.size <= MAX_CACHED_PACKS) break
      if (key === preserveKey || entry.activeSessions > 0) continue
      loadedPacks.delete(key)
      exports.tinyasr_free(entry.handle)
    }
  }

  const attachParaToHandle = (handle: number, paraBytes: Uint8Array): void => {
    withErrorBuffer((errPtr, errLen) => {
      withBytes(exports.tinyasr_alloc, exports.tinyasr_dealloc, paraBytes, (paraPtr, paraLen) => {
        const ok = exports.tinyasr_set_para(handle, paraPtr, paraLen, errPtr, errLen)
        if (ok !== 1) {
          const detail = readCString(errPtr) || 'tinyasr_set_para returned failure'
          throw new Error(`Failed to attach TinyPar model: ${detail}`)
        }
      })
    })
  }

  const loadPack = (
    packKey: string,
    asrBytes: Uint8Array,
    vadBytes: Uint8Array,
    paraBytes?: Uint8Array | null
  ): { languages: string[] } => {
    assertNotDisposed()

    const existing = loadedPacks.get(packKey)
    if (existing) {
      // Refresh LRU order
      loadedPacks.delete(packKey)
      loadedPacks.set(packKey, existing)
      if (paraBytes && paraBytes.byteLength > 0 && !existing.hasPara) {
        attachParaToHandle(existing.handle, paraBytes)
        existing.hasPara = true
      }
      return { languages: [...existing.languages] }
    }

    const handle = withErrorBuffer((errPtr, errLen) =>
      withBytes(exports.tinyasr_alloc, exports.tinyasr_dealloc, asrBytes, (asrPtr, asrLen) =>
        withBytes(exports.tinyasr_alloc, exports.tinyasr_dealloc, vadBytes, (vadPtr, vadLen) => {
          const m = exports.tinyasr_load(asrPtr, asrLen, vadPtr, vadLen, errPtr, errLen)
          if (m === 0) {
            const detail = readCString(errPtr) || 'tinyasr_load returned NULL'
            throw new Error(`Failed to load TinyASR pack "${packKey}": ${detail}`)
          }
          return m
        })
      )
    )

    let hasPara = false
    try {
      if (paraBytes && paraBytes.byteLength > 0) {
        attachParaToHandle(handle, paraBytes)
        hasPara = true
      }

      if (mtEnabled && typeof exports.tinyasr_web_parallel_for === 'function') {
        exports.tinyasr_set_parallel_for(
          handle,
          exports.tinyasr_web_parallel_for(),
          0,
          effectiveThreads
        )
      }

      const langCount = exports.tinyasr_lang_count(handle)
      const languages: string[] = []
      for (let i = 0; i < langCount; i += 1) {
        const code = readCString(exports.tinyasr_lang(handle, i))
        if (code.length > 0) {
          languages.push(code)
        }
      }

      loadedPacks.set(packKey, {
        packKey,
        handle,
        languages,
        hasPara,
        activeSessions: 0
      })

      evictOldestPacksIfNeeded(packKey)

      return { languages: [...languages] }
    } catch (err) {
      exports.tinyasr_free(handle)
      throw err
    }
  }

  const loadTinyLid = (lidBytes: Uint8Array, vadBytes?: Uint8Array | null): boolean => {
    assertNotDisposed()

    if (lidHandle !== 0) {
      exports.tinylid_free(lidHandle)
      lidHandle = 0
      lidHasVad = false
      lidLanguages = []
    }

    if (lidBytes.byteLength === 0) {
      return false
    }

    const handle = withBytes(
      exports.tinylid_alloc,
      exports.tinylid_dealloc,
      lidBytes,
      (ptr, len) => exports.tinylid_load(ptr, len)
    )

    if (handle === 0) {
      return false
    }

    let hasVadAttached = false
    if (vadBytes && vadBytes.byteLength > 0) {
      const vadStatus = withBytes(
        exports.tinylid_alloc,
        exports.tinylid_dealloc,
        vadBytes,
        (vadPtr, vadLen) => exports.tinylid_set_vad(handle, vadPtr, vadLen)
      )
      if (vadStatus !== 0) {
        exports.tinylid_free(handle)
        return false
      }
      hasVadAttached = true
    }

    if (
      mtEnabled &&
      typeof exports.tinyasr_web_parallel_for === 'function' &&
      typeof exports.tinylid_set_parallel_for === 'function'
    ) {
      exports.tinylid_set_parallel_for(handle, exports.tinyasr_web_parallel_for(), 0, effectiveThreads)
    }

    const languages: string[] = []
    if (
      typeof exports.tinylid_num_languages === 'function' &&
      typeof exports.tinylid_language === 'function'
    ) {
      const count = exports.tinylid_num_languages(handle)
      for (let i = 0; i < count; i += 1) {
        languages.push(readCString(exports.tinylid_language(handle, i)))
      }
    }

    lidHandle = handle
    lidHasVad = hasVadAttached
    lidLanguages = languages
    return true
  }

  const detectLanguageFallback = (
    pcm: Float32Array,
    candidatesCsv: string
  ): TinyLidDetectionResult | null =>
    withFloat32(exports.tinylid_alloc, exports.tinylid_dealloc, pcm, (pcmPtr, count) => {
      const langOutPtr = exports.tinylid_alloc(LID_LANG_BUF_LEN)
      const probOutPtr = exports.tinylid_alloc(4)
      if (langOutPtr === 0 || probOutPtr === 0) {
        if (langOutPtr !== 0) exports.tinylid_dealloc(langOutPtr, LID_LANG_BUF_LEN)
        if (probOutPtr !== 0) exports.tinylid_dealloc(probOutPtr, 4)
        throw new Error('Failed to allocate TinyLID output buffers')
      }

      try {
        u8()[langOutPtr] = 0
        const runDetect = (candPtr: number): number =>
          exports.tinylid_detect(
            lidHandle,
            pcmPtr,
            count,
            candPtr,
            langOutPtr,
            LID_LANG_BUF_LEN,
            probOutPtr
          )

        const status =
          candidatesCsv.length > 0
            ? withCString(exports.tinylid_alloc, exports.tinylid_dealloc, candidatesCsv, runDetect)
            : runDetect(0)

        if (status === 0) {
          return {
            language: '',
            probability: 0,
            rawProbability: 0,
            speechSamples: 0,
            scores: []
          }
        }
        if (status !== 1) {
          return null
        }

        const language = readCString(langOutPtr)
        if (language.length === 0) {
          return null
        }
        const rawProbability = new DataView(memory.buffer).getFloat32(probOutPtr, true)
        return {
          language,
          probability: rawProbability,
          rawProbability,
          speechSamples: count,
          scores: [
            {
              language,
              rawProbability,
              normalizedProbability: 1
            }
          ]
        }
      } finally {
        exports.tinylid_dealloc(langOutPtr, LID_LANG_BUF_LEN)
        exports.tinylid_dealloc(probOutPtr, 4)
      }
    })

  const detectLanguageDetailed = (
    pcm: Float32Array,
    candidates: string[]
  ): TinyLidDetectionResult | null => {
    assertNotDisposed()

    if (lidHandle === 0 || pcm.length === 0) {
      return null
    }

    const cleanedCandidates = candidates
      .map((code) => code.trim())
      .filter((code) => code.length > 0 && !/[,\s;]/.test(code))
    const candidatesCsv = cleanedCandidates.join(',')

    const canPredictDetailed =
      lidLanguages.length > 0 &&
      typeof exports.tinylid_predict === 'function' &&
      typeof exports.tinylid_restrict === 'function'

    if (!canPredictDetailed) {
      return detectLanguageFallback(pcm, candidatesCsv)
    }

    const numLanguages = lidLanguages.length
    const predictFn =
      mtEnabled && typeof exports.tinylid_predict_parallel === 'function'
        ? exports.tinylid_predict_parallel
        : exports.tinylid_predict!

    return withFloat32(exports.tinylid_alloc, exports.tinylid_dealloc, pcm, (pcmPtr, count) => {
      const speechBufBytes = Math.max(4, count * 4)
      const probsBufBytes = numLanguages * 4
      const speechOutPtr =
        lidHasVad && typeof exports.tinylid_speech === 'function'
          ? exports.tinylid_alloc(speechBufBytes)
          : 0
      const probsPtr = exports.tinylid_alloc(probsBufBytes)
      const restrictedPtr = exports.tinylid_alloc(probsBufBytes)

      if (
        (lidHasVad && typeof exports.tinylid_speech === 'function' && speechOutPtr === 0) ||
        probsPtr === 0 ||
        restrictedPtr === 0
      ) {
        if (speechOutPtr !== 0) exports.tinylid_dealloc(speechOutPtr, speechBufBytes)
        if (probsPtr !== 0) exports.tinylid_dealloc(probsPtr, probsBufBytes)
        if (restrictedPtr !== 0) exports.tinylid_dealloc(restrictedPtr, probsBufBytes)
        throw new Error('Failed to allocate TinyLID prediction buffers')
      }

      try {
        let evalPtr = pcmPtr
        let speechSamples = count

        if (speechOutPtr !== 0 && typeof exports.tinylid_speech === 'function') {
          const extracted = Number(exports.tinylid_speech(lidHandle, pcmPtr, count, speechOutPtr))
          if (extracted < 0) {
            return detectLanguageFallback(pcm, candidatesCsv)
          }
          speechSamples = extracted
          if (speechSamples === 0) {
            return {
              language: '',
              probability: 0,
              rawProbability: 0,
              speechSamples: 0,
              scores: []
            }
          }
          evalPtr = speechOutPtr
        }

        const predictStatus = predictFn(lidHandle, evalPtr, speechSamples, 16_000, 0, probsPtr)
        if (predictStatus !== 0) {
          return null
        }

        const restrictStatus =
          candidatesCsv.length > 0
            ? withCString(exports.tinylid_alloc, exports.tinylid_dealloc, candidatesCsv, (candPtr) =>
                exports.tinylid_restrict!(lidHandle, probsPtr, candPtr, restrictedPtr)
              )
            : exports.tinylid_restrict!(lidHandle, probsPtr, 0, restrictedPtr)

        if (restrictStatus !== 0) {
          return null
        }

        // Map each requested candidate (preserving exact script tag when given) to its restricted probability
        const dv = new DataView(memory.buffer)
        const probByModelCode = new Map<string, number>()
        for (let i = 0; i < numLanguages; i += 1) {
          const code = lidLanguages[i]
          if (!code || code === 'other' || code === 'nospeech') continue
          const p = dv.getFloat32(restrictedPtr + i * 4, true)
          if (Number.isFinite(p) && p > 0) {
            probByModelCode.set(code.toLowerCase(), p)
          }
        }

        const rawScores: Array<{ language: string; rawProbability: number }> = []
        if (cleanedCandidates.length > 0) {
          const seen = new Set<string>()
          for (const candidate of cleanedCandidates) {
            const lower = candidate.toLowerCase()
            const base = lower.split('-')[0] ?? lower
            if (seen.has(lower)) continue
            seen.add(lower)
            const rawProbability = probByModelCode.get(lower) ?? probByModelCode.get(base) ?? 0
            rawScores.push({ language: candidate, rawProbability })
          }
        } else {
          for (const [code, rawProbability] of probByModelCode) {
            rawScores.push({ language: code, rawProbability })
          }
        }

        const candidateTotal = rawScores.reduce((sum, item) => sum + item.rawProbability, 0)
        if (candidateTotal <= 0) {
          return {
            language: '',
            probability: 0,
            rawProbability: 0,
            speechSamples,
            scores: []
          }
        }

        const scores: TinyLidCandidateScore[] = rawScores
          .map((item) => ({
            language: item.language,
            rawProbability: item.rawProbability,
            normalizedProbability: item.rawProbability / candidateTotal
          }))
          .sort((a, b) => b.rawProbability - a.rawProbability)

        const top = scores[0]
        return {
          language: top.language,
          probability: top.normalizedProbability,
          rawProbability: top.rawProbability,
          speechSamples,
          scores
        }
      } finally {
        if (speechOutPtr !== 0) exports.tinylid_dealloc(speechOutPtr, speechBufBytes)
        exports.tinylid_dealloc(probsPtr, probsBufBytes)
        exports.tinylid_dealloc(restrictedPtr, probsBufBytes)
      }
    })
  }

  const detectLanguage = (
    pcm: Float32Array,
    candidates: string[]
  ): { language: string; probability: number } | null => {
    const detailed = detectLanguageDetailed(pcm, candidates)
    if (!detailed || detailed.speechSamples <= 0 || detailed.language.length === 0) {
      return null
    }
    return {
      language: detailed.language,
      probability: detailed.probability
    }
  }

  const startSession = (opts: TinyAsrStartSessionOptions): TinyAsrSessionHandle => {
    assertNotDisposed()

    // Strict TinyASR single-language validation before any WASM call
    const singleLanguage = validateSingleLanguage(opts.language)

    const packEntry = loadedPacks.get(opts.packKey)
    if (!packEntry) {
      throw new Error(`TinyASR pack "${opts.packKey}" is not loaded`)
    }

    // Resolve base language tags (e.g. 'en' from TinyLID or settings) against the pack's
    // native language list (e.g. ['en-US', 'en-CA', 'en-GB', 'en-AU'] in en.tzf v11).
    let resolvedLanguage = singleLanguage
    if (packEntry.languages.length > 0) {
      const requestedLower = singleLanguage.toLowerCase()
      const requestedBase = requestedLower.split('-')[0] ?? requestedLower
      const exactMatch = packEntry.languages.find((l) => l.toLowerCase() === requestedLower)
      if (exactMatch) {
        resolvedLanguage = exactMatch
      } else {
        const baseMatch = packEntry.languages.find(
          (l) => (l.toLowerCase().split('-')[0] ?? l.toLowerCase()) === requestedBase
        )
        if (baseMatch) {
          resolvedLanguage = baseMatch
        }
      }
    }

    // Touch LRU order
    loadedPacks.delete(opts.packKey)
    loadedPacks.set(opts.packKey, packEntry)

    const clockFnPtr = exports.tinyasr_clock()
    const beam = opts.beam
    const lowCpu = opts.lowCpu ?? 0

    const sessionPtr = withErrorBuffer((errPtr, errLen) =>
      withCString(exports.tinyasr_alloc, exports.tinyasr_dealloc, resolvedLanguage, (langPtr) => {
        const s = exports.tinyasr_session_new(
          packEntry.handle,
          langPtr,
          clockFnPtr,
          beam,
          lowCpu,
          errPtr,
          errLen
        )
        if (s === 0) {
          const detail = readCString(errPtr) || 'tinyasr_session_new returned NULL'
          throw new Error(`Failed to open TinyASR session for "${resolvedLanguage}": ${detail}`)
        }
        return s
      })
    )

    try {
      if (opts.bpeTerms && opts.bpeTerms.length > 0) {
        const contextStr = formatBpeContextString(opts.bpeTerms)
        if (contextStr.length > 0) {
          const score = biasStrengthToScore(opts.bpeStrength)
          withCString(exports.tinyasr_alloc, exports.tinyasr_dealloc, contextStr, (titlePtr) => {
            exports.tinyasr_session_set_context(sessionPtr, titlePtr, 0, 0, score)
          })
        }
      }
    } catch (err) {
      exports.tinyasr_session_free(sessionPtr)
      throw err
    }

    packEntry.activeSessions += 1
    activeSessions.set(sessionPtr, packEntry)

    let freed = false

    const free = (): void => {
      if (freed) return
      freed = true
      activeSessions.delete(sessionPtr)
      packEntry.activeSessions = Math.max(0, packEntry.activeSessions - 1)
      exports.tinyasr_session_free(sessionPtr)
    }

    const push = (pcm: Float32Array): ParsedTinyAsrEvents => {
      assertNotDisposed()
      if (freed) {
        throw new Error('Cannot push PCM to a freed TinyASR session')
      }
      if (pcm.length === 0) {
        return { partialText: null, committedWords: [], replacedWords: null, eou: null }
      }

      const rawJson = withFloat32(
        exports.tinyasr_alloc,
        exports.tinyasr_dealloc,
        pcm,
        (pcmPtr, count) => {
          const outPtr = exports.tinyasr_session_push(sessionPtr, pcmPtr, count)
          return readCString(outPtr)
        }
      )

      return parseTinyAsrJsonEvents(rawJson)
    }

    const finish = (): ParsedTinyAsrEvents => {
      assertNotDisposed()
      if (freed) {
        throw new Error('Cannot finish a freed TinyASR session')
      }
      const outPtr = exports.tinyasr_session_finish(sessionPtr)
      const rawJson = readCString(outPtr)
      return parseTinyAsrJsonEvents(rawJson)
    }

    return {
      push,
      finish,
      free
    }
  }

  const dispose = async (): Promise<void> => {
    if (disposed) return
    disposed = true

    for (const [sessionPtr, entry] of activeSessions) {
      entry.activeSessions = Math.max(0, entry.activeSessions - 1)
      exports.tinyasr_session_free(sessionPtr)
    }
    activeSessions.clear()

    for (const entry of loadedPacks.values()) {
      exports.tinyasr_free(entry.handle)
    }
    loadedPacks.clear()

    if (lidHandle !== 0) {
      exports.tinylid_free(lidHandle)
      lidHandle = 0
    }
    lidHasVad = false
    lidLanguages = []

    if (mtPool) {
      await mtPool.dispose(exports.tinyasr_dealloc)
      mtPool = null
    }
  }

  return {
    getVersion: () => exports.tinyasr_version(),
    isMtEnabled: () => mtEnabled,
    getThreads: () => effectiveThreads,
    hasPack: (packKey: string) => loadedPacks.has(packKey),
    loadPack,
    loadTinyLid,
    detectLanguage,
    detectLanguageDetailed,
    startSession,
    dispose
  }
}
