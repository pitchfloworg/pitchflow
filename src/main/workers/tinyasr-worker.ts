import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { MessageEvent as ElectronMessageEvent, MessagePortMain, ParentPort } from 'electron'
import type { BiasStrength } from '@shared/types/settings'
import type {
  AudioPortChunkMessage,
  AudioPortEosMessage,
  WorkerControlRequest,
  WorkerControlResponse,
  WorkerStartSessionPayload,
  WorkerWord
} from '@shared/types/worker'
import {
  createTinyAsrRuntime,
  formatTinyAsrWords,
  type ParsedTinyAsrEvents,
  type TinyAsrRuntime,
  type TinyAsrSessionHandle,
  type TinyLidDetectionResult
} from './tinyasr-runtime'

const SAMPLE_RATE_HZ = 16_000
const PCM_REPLAY_SLICE_SAMPLES = 3_200 // 200ms slices for streaming-faithful replay

// Adaptive noise floor + turn boundary detection (works in noisy rooms, never freezes streaming)
const ADAPTIVE_NOISE_FLOOR_INIT = 0.006
const ADAPTIVE_NOISE_FLOOR_MIN = 0.002
const ADAPTIVE_NOISE_FLOOR_MAX = 0.035
const ADAPTIVE_SILENCE_MIN_RMS = 0.008
const ADAPTIVE_SILENCE_RATIO = 2.2
const BOUNDARY_SILENCE_SAMPLES = 4_800 // 300ms adaptive pause creates a zero-cost checkpoint
const BOUNDARY_EOU_THRESHOLD = 0.45
const SILENCE_TAIL_KEEP_SAMPLES = 8_000 // Keep 0.5s tail when trimming pure leading silence

// Zero-lag rolling-window TinyLID probe cadence & thresholds
const INITIAL_LID_PROBE_STEP_SAMPLES = 9_600 // Probe every ~0.6s of initial active speech
const MID_LID_PROBE_INTERVAL_SAMPLES = 14_400 // Probe every ~0.9s of active speech mid-session
const SWITCH_COOLDOWN_SAMPLES = 14_400 // 0.9s cooldown after switching to prevent thrashing
const ROLLING_WINDOW_MAX_SAMPLES = 35_200 // 2.2s sliding window for no-pause switches
const SINCE_BOUNDARY_MAX_SAMPLES = 64_000 // 4.0s cap on post-boundary replay buffer
const PRE_BOUNDARY_MAX_REDECODE_SAMPLES = 96_000 // 6.0s cap for clean pre-boundary finalization

const INITIAL_SWITCH_MIN_SPEECH_SAMPLES = 11_200 // 0.7s VAD speech
const INITIAL_SWITCH_NORM_PROB = 0.62
const INITIAL_SWITCH_MIN_RAW_PROB = 0.1
const INITIAL_CONFIRM_NORM_PROB = 0.72

const POST_BOUNDARY_MIN_SPEECH_SAMPLES = 11_200 // 0.7s VAD speech after pause/sentence end
const POST_BOUNDARY_NORM_PROB = 0.68
const POST_BOUNDARY_MIN_RAW_PROB = 0.1

const NO_PAUSE_MIN_SPEECH_SAMPLES = 14_400 // 0.9s VAD speech inside 2.2s rolling window
const NO_PAUSE_NORM_PROB = 0.78
const NO_PAUSE_MIN_RAW_PROB = 0.2

const FINISH_TAIL_MIN_SAMPLES = 6_400 // 0.4s audio after last boundary
const FINISH_TAIL_MIN_SPEECH_SAMPLES = 6_400 // 0.4s VAD speech on finish tail
const FINISH_TAIL_NORM_PROB = 0.6
const FINISH_TAIL_MIN_RAW_PROB = 0.08

const FULL_TURN_RECHECK_MIN_SAMPLES = 24_000 // 1.5s minimum turn length for Hinglish correction
const FULL_TURN_RECHECK_MIN_SPEECH_SAMPLES = 16_000 // 1.0s VAD speech
const FULL_TURN_RECHECK_NORM_PROB = 0.82
const FULL_TURN_RECHECK_RAW_PROB = 0.35
const MAX_REDECODE_SEGMENT_SAMPLES = 160_000 // 10.0s memory cap per turn for recovery/correction
const EMPTY_RECOVERY_MIN_SPEECH_SAMPLES = 3_200 // 0.2s VAD speech required to retry runner-up

const EOS_DRAIN_TIMEOUT_MS = 350
const PRE_SESSION_BUFFER_MAX_CHUNKS = 80 // ~5s of 100ms PCM chunks (~512 KB max)

const SILERO_VAD_FILE = 'silero_vad.onnx'
const TINYPAR_FILE = 'tinypar.tpar'
const TINYLID_FILE = 'tinylid.bin'

const SENTENCE_END_RE = /[.?!।۔]["'”’)\]]*$/

interface CandidateTarget {
  language: string
  packFile: string
}

interface ActiveSessionState {
  sessionId: string
  packFile: string
  language: string
  beam: 0 | 1
  lowCpu: 0 | 1
  bpeTerms?: string[]
  bpeStrength?: BiasStrength
  autoDetect: boolean
  candidateLanguages: string[]
  installedPacksByLang: Record<string, string>
  handle: TinyAsrSessionHandle | null
  completedSegmentsWords: WorkerWord[]
  currentSegmentWords: WorkerWord[]
  currentSegmentPartialText: string
  hadSpeechInCurrentSegment: boolean
  lastPartialText: string

  // Zero-lag auto-detect + turn checkpoint state
  initialLanguageConfirmed: boolean
  noiseFloorRms: number
  noiseFloorSamples: number
  consecutiveQuietSamples: number
  hadCheckpointInSegment: boolean
  checkpointWords: WorkerWord[]
  checkpointHadOpenPartial: boolean
  preBoundaryChunks: Float32Array[]
  preBoundarySamples: number
  preBoundaryOverflow: boolean
  sinceBoundaryChunks: Float32Array[]
  sinceBoundarySamples: number
  activeSpeechSinceBoundary: number
  sinceLastCommitChunks: Float32Array[]
  sinceLastCommitSamples: number
  rollingWindowChunks: Float32Array[]
  rollingWindowSamples: number
  activeSpeechSinceLastProbe: number
  samplesSinceLastSwitch: number
  currentSegmentChunks: Float32Array[]
  currentSegmentSamples: number
  segmentAudioOverflow: boolean

  totalSamples: number
  inferenceMs: number
  eosReceived: boolean
  finishRequested: boolean
  finishDrainTimer: ReturnType<typeof setTimeout> | null
}

export interface TinyAsrWorkerController {
  handleControlMessage: (message: WorkerControlRequest) => Promise<void>
  handleAudioChunk: (chunk: AudioPortChunkMessage) => void
  handleAudioEos: (eos: AudioPortEosMessage) => void
  attachAudioPort: (port: MessagePortMain) => void
  dispose: () => Promise<void>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isWorkerControlRequest(value: unknown): value is WorkerControlRequest {
  if (!isRecord(value) || typeof value.type !== 'string') return false
  switch (value.type) {
    case 'init':
    case 'warmup':
    case 'start_session':
    case 'finish_session':
    case 'cancel_session':
    case 'reload_models':
    case 'shutdown':
      return true
    default:
      return false
  }
}

function isAudioPortChunkMessage(value: unknown): value is AudioPortChunkMessage {
  if (!isRecord(value)) return false
  return (
    value.type === 'pcm' &&
    typeof value.seq === 'number' &&
    typeof value.rms === 'number' &&
    (value.buffer instanceof ArrayBuffer || ArrayBuffer.isView(value.buffer))
  )
}

function isAudioPortEosMessage(value: unknown): value is AudioPortEosMessage {
  if (!isRecord(value)) return false
  return (
    value.type === 'eos' && (value.sessionId === undefined || typeof value.sessionId === 'string')
  )
}

function readOptionalFileBytes(filePath: string): Uint8Array | null {
  if (!existsSync(filePath)) return null
  const buf = readFileSync(filePath)
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

function concatFloat32Chunks(chunks: Float32Array[], totalSamples: number): Float32Array {
  const combined = new Float32Array(totalSamples)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.length
  }
  return combined
}

function computePcmRms(pcm: Float32Array): number {
  if (pcm.length === 0) return 0
  let sumSq = 0
  for (let i = 0; i < pcm.length; i += 1) {
    const sample = pcm[i] ?? 0
    sumSq += sample * sample
  }
  return Math.sqrt(sumSq / pcm.length)
}

function pushToCappedRing(
  chunks: Float32Array[],
  currentSamples: number,
  pcm: Float32Array,
  maxSamples: number
): number {
  chunks.push(pcm)
  let total = currentSamples + pcm.length
  while (total > maxSamples && chunks.length > 1) {
    const dropped = chunks.shift()
    if (dropped) {
      total -= dropped.length
    }
  }
  if (total > maxSamples && chunks.length === 1) {
    const only = chunks[0]
    if (only && only.length > maxSamples) {
      chunks[0] = only.subarray(only.length - maxSamples)
      total = maxSamples
    }
  }
  return total
}

function endsWithSentencePunctuation(words: WorkerWord[]): boolean {
  for (let i = words.length - 1; i >= 0; i -= 1) {
    const text = words[i]?.text.trim() ?? ''
    if (text.length === 0) continue
    return SENTENCE_END_RE.test(text)
  }
  return false
}

function buildLivePartialText(committedWords: WorkerWord[], partialText: string | null): string {
  const committed = formatTinyAsrWords(committedWords)
  const partial = partialText?.trim() ?? ''
  if (committed.length === 0) return partial
  if (partial.length === 0) return committed
  if (committed.endsWith('\n') || /\s$/.test(committed)) {
    return `${committed}${partial}`
  }
  return `${committed} ${partial}`
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function resolveMtHelperPath(): string {
  return join(__dirname, 'tinyasr-mt-helper.js')
}

export function createTinyAsrWorkerController(
  postResponse: (response: WorkerControlResponse) => void,
  onShutdownExit?: () => void,
  runtimeFactory: typeof createTinyAsrRuntime = createTinyAsrRuntime
): TinyAsrWorkerController {
  let runtime: TinyAsrRuntime | null = null
  let modelsDir = ''
  let enableTinyPar = true
  let enableTinyLid = true
  let vadBytes: Uint8Array | null = null
  let paraBytes: Uint8Array | null = null
  let hasVad = false
  let hasTinyPar = false
  let hasTinyLid = false
  let loadedPack: string | null = null
  let activeSession: ActiveSessionState | null = null
  let audioPort: MessagePortMain | null = null
  let preSessionChunks: AudioPortChunkMessage[] = []

  const emitError = (code: string, message: string, sessionId?: string): void => {
    postResponse({
      type: 'error',
      payload: {
        ...(sessionId ? { sessionId } : {}),
        code,
        message
      }
    })
  }

  const resolveModelFilePath = (fileOrPath: string): string =>
    isAbsolute(fileOrPath) ? fileOrPath : join(modelsDir, fileOrPath)

  const clearSessionDrainTimer = (session: ActiveSessionState): void => {
    if (session.finishDrainTimer !== null) {
      clearTimeout(session.finishDrainTimer)
      session.finishDrainTimer = null
    }
  }

  const releaseActiveSession = (): void => {
    if (!activeSession) return
    clearSessionDrainTimer(activeSession)
    try {
      activeSession.handle?.free()
    } catch {
      // Ignore cleanup errors during forced release
    }
    activeSession = null
  }

  const loadAuxModelsFromDisk = (): void => {
    vadBytes = modelsDir ? readOptionalFileBytes(join(modelsDir, SILERO_VAD_FILE)) : null
    hasVad = vadBytes !== null

    paraBytes =
      modelsDir && enableTinyPar ? readOptionalFileBytes(join(modelsDir, TINYPAR_FILE)) : null
    hasTinyPar = paraBytes !== null

    if (runtime && modelsDir && enableTinyLid) {
      const lidBytes = readOptionalFileBytes(join(modelsDir, TINYLID_FILE))
      hasTinyLid = lidBytes !== null ? runtime.loadTinyLid(lidBytes, vadBytes) : false
    } else {
      hasTinyLid = false
    }
  }

  const ensurePackLoaded = (packFile: string): void => {
    if (!runtime) {
      throw new Error('TinyASR runtime is not initialized')
    }
    if (runtime.hasPack(packFile)) {
      loadedPack = packFile
      return
    }
    if (!vadBytes) {
      throw new Error('Silero VAD model (silero_vad.onnx) is not installed')
    }
    const packPath = resolveModelFilePath(packFile)
    const asrBytes = readOptionalFileBytes(packPath)
    if (!asrBytes) {
      throw new Error(`TinyASR model pack not found: ${packPath}`)
    }
    runtime.loadPack(packFile, asrBytes, vadBytes, paraBytes)
    loadedPack = packFile
  }

  const resolveCandidateTarget = (
    session: ActiveSessionState,
    rawLanguage: string
  ): CandidateTarget | null => {
    const trimmed = rawLanguage.trim()
    if (trimmed.length === 0) return null
    const lower = trimmed.toLowerCase()
    const base = lower.split('-')[0] ?? lower
    const mappedPack =
      session.installedPacksByLang[trimmed] ??
      session.installedPacksByLang[lower] ??
      session.installedPacksByLang[base]
    if (typeof mappedPack !== 'string' || mappedPack.length === 0) {
      return null
    }
    return { language: base, packFile: mappedPack }
  }

  const getAllCommittedWords = (session: ActiveSessionState): WorkerWord[] =>
    session.completedSegmentsWords.length === 0
      ? session.currentSegmentWords
      : [...session.completedSegmentsWords, ...session.currentSegmentWords]

  const recordSegmentAudio = (session: ActiveSessionState, pcm: Float32Array): void => {
    if (!session.autoDetect || session.segmentAudioOverflow || pcm.length === 0) return
    if (session.currentSegmentSamples + pcm.length > MAX_REDECODE_SEGMENT_SAMPLES) {
      session.segmentAudioOverflow = true
      session.currentSegmentChunks = []
      session.currentSegmentSamples = 0
      return
    }
    session.currentSegmentChunks.push(pcm)
    session.currentSegmentSamples += pcm.length
  }

  const applyParsedEvents = (session: ActiveSessionState, events: ParsedTinyAsrEvents): void => {
    if (events.replacedWords !== null) {
      session.currentSegmentWords = [...events.replacedWords]
    } else if (events.committedWords.length > 0) {
      session.currentSegmentWords.push(...events.committedWords)
    }

    if (events.partialText !== null) {
      session.currentSegmentPartialText = events.partialText.trim()
    } else if (events.committedWords.length > 0 || events.replacedWords !== null) {
      session.currentSegmentPartialText = ''
    }

    if (session.currentSegmentWords.length > 0 || session.currentSegmentPartialText.length > 0) {
      session.hadSpeechInCurrentSegment = true
    }

    if (
      events.partialText !== null ||
      events.committedWords.length > 0 ||
      events.replacedWords !== null
    ) {
      const liveText = buildLivePartialText(getAllCommittedWords(session), events.partialText).trim()
      if (liveText.length > 0 && liveText !== session.lastPartialText) {
        session.lastPartialText = liveText
        postResponse({
          type: 'partial',
          payload: {
            sessionId: session.sessionId,
            text: liveText,
            language: session.language
          }
        })
      }
    }
  }

  const pushPcmToOpenSession = (
    session: ActiveSessionState,
    pcm: Float32Array,
    recordForSegment = true
  ): ParsedTinyAsrEvents | null => {
    if (!session.handle || pcm.length === 0) return null
    if (recordForSegment) {
      recordSegmentAudio(session, pcm)
    }
    const startedAt = performance.now()
    const events = session.handle.push(pcm)
    if (session.finishRequested) {
      session.inferenceMs += performance.now() - startedAt
    }
    applyParsedEvents(session, events)
    return events
  }

  const replayPcmIntoOpenSession = (session: ActiveSessionState, pcm: Float32Array): void => {
    if (!session.handle || pcm.length === 0) return
    for (let offset = 0; offset < pcm.length; offset += PCM_REPLAY_SLICE_SAMPLES) {
      const end = Math.min(pcm.length, offset + PCM_REPLAY_SLICE_SAMPLES)
      const slice = pcm.subarray(offset, end)
      pushPcmToOpenSession(session, slice, true)
    }
  }

  const runLidDetailed = (
    session: ActiveSessionState,
    pcm: Float32Array
  ): TinyLidDetectionResult | null => {
    if (!runtime || !hasTinyLid || pcm.length === 0 || session.candidateLanguages.length < 2) {
      return null
    }
    const lidStart = performance.now()
    const result = runtime.detectLanguageDetailed(pcm, session.candidateLanguages)
    if (session.finishRequested) {
      session.inferenceMs += performance.now() - lidStart
    }
    return result
  }

  const decodeOneShotSegment = (
    session: ActiveSessionState,
    packFile: string,
    language: string,
    pcm: Float32Array
  ): WorkerWord[] => {
    if (!runtime || pcm.length === 0) return []
    ensurePackLoaded(packFile)
    const tempHandle = runtime.startSession({
      packKey: packFile,
      language,
      beam: session.beam,
      lowCpu: session.lowCpu,
      bpeTerms: session.bpeTerms,
      bpeStrength: session.bpeStrength
    })

    let words: WorkerWord[] = []
    const applyTempEvents = (events: ParsedTinyAsrEvents): void => {
      if (events.replacedWords !== null) {
        words = [...events.replacedWords]
      } else if (events.committedWords.length > 0) {
        words.push(...events.committedWords)
      }
    }

    try {
      const startedAt = performance.now()
      for (let offset = 0; offset < pcm.length; offset += PCM_REPLAY_SLICE_SAMPLES) {
        const end = Math.min(pcm.length, offset + PCM_REPLAY_SLICE_SAMPLES)
        applyTempEvents(tempHandle.push(pcm.subarray(offset, end)))
      }
      applyTempEvents(tempHandle.finish())
      if (session.finishRequested) {
        session.inferenceMs += performance.now() - startedAt
      }
      return words
    } finally {
      try {
        tempHandle.free()
      } catch {
        // Ignore cleanup errors on temporary handle
      }
    }
  }

  const openStreamingHandle = (
    session: ActiveSessionState,
    packFile: string,
    language: string,
    probability: number | null
  ): void => {
    if (!runtime) {
      throw new Error('TinyASR runtime is not initialized')
    }
    session.language = language
    session.packFile = packFile

    if (probability !== null) {
      postResponse({
        type: 'language_detected',
        payload: {
          sessionId: session.sessionId,
          language,
          probability
        }
      })
    }

    ensurePackLoaded(packFile)
    session.handle = runtime.startSession({
      packKey: packFile,
      language,
      beam: session.beam,
      lowCpu: session.lowCpu,
      bpeTerms: session.bpeTerms,
      bpeStrength: session.bpeStrength
    })
  }

  const markTurnBoundaryCheckpoint = (
    session: ActiveSessionState,
    keepLatestChunk?: Float32Array
  ): void => {
    session.hadCheckpointInSegment = true
    session.checkpointWords = [...session.currentSegmentWords]
    session.checkpointHadOpenPartial = session.currentSegmentPartialText.length > 0

    // Snapshot clean pre-boundary audio (only needed if the prior turn still had uncommitted partial text)
    if (session.checkpointHadOpenPartial && !session.segmentAudioOverflow) {
      if (session.currentSegmentSamples <= PRE_BOUNDARY_MAX_REDECODE_SAMPLES) {
        session.preBoundaryChunks = [...session.currentSegmentChunks]
        session.preBoundarySamples = session.currentSegmentSamples
        session.preBoundaryOverflow = false
      } else {
        session.preBoundaryChunks = []
        session.preBoundarySamples = 0
        session.preBoundaryOverflow = true
      }
    } else {
      session.preBoundaryChunks = []
      session.preBoundarySamples = 0
      session.preBoundaryOverflow = false
    }

    session.sinceBoundaryChunks = keepLatestChunk ? [keepLatestChunk] : []
    session.sinceBoundarySamples = keepLatestChunk ? keepLatestChunk.length : 0
    session.activeSpeechSinceBoundary = 0
    session.consecutiveQuietSamples = 0
  }

  const updateAdaptiveNoiseFloor = (session: ActiveSessionState, rms: number): boolean => {
    const silenceThreshold = Math.max(
      session.noiseFloorRms * ADAPTIVE_SILENCE_RATIO,
      ADAPTIVE_SILENCE_MIN_RMS
    )
    const isQuiet = rms < silenceThreshold

    if (session.noiseFloorSamples === 0) {
      if (rms > 0) {
        session.noiseFloorRms = Math.min(
          ADAPTIVE_NOISE_FLOOR_MAX,
          Math.max(ADAPTIVE_NOISE_FLOOR_MIN, rms)
        )
        session.noiseFloorSamples = 1
      }
    } else if (isQuiet || rms < session.noiseFloorRms) {
      // Track room noise floor smoothly without letting speech inflate it
      const alpha = rms < session.noiseFloorRms ? 0.25 : 0.08
      const updated = session.noiseFloorRms * (1 - alpha) + rms * alpha
      session.noiseFloorRms = Math.min(
        ADAPTIVE_NOISE_FLOOR_MAX,
        Math.max(ADAPTIVE_NOISE_FLOOR_MIN, updated)
      )
      session.noiseFloorSamples += 1
    }

    return isQuiet
  }

  const resetSegmentTrackingAfterSwitch = (session: ActiveSessionState): void => {
    session.currentSegmentWords = []
    session.currentSegmentPartialText = ''
    session.hadSpeechInCurrentSegment = false
    session.hadCheckpointInSegment = false
    session.checkpointWords = []
    session.checkpointHadOpenPartial = false
    session.preBoundaryChunks = []
    session.preBoundarySamples = 0
    session.preBoundaryOverflow = false
    session.sinceBoundaryChunks = []
    session.sinceBoundarySamples = 0
    session.activeSpeechSinceBoundary = 0
    session.sinceLastCommitChunks = []
    session.sinceLastCommitSamples = 0
    session.rollingWindowChunks = []
    session.rollingWindowSamples = 0
    session.activeSpeechSinceLastProbe = 0
    session.samplesSinceLastSwitch = 0
    session.consecutiveQuietSamples = 0
    session.currentSegmentChunks = []
    session.currentSegmentSamples = 0
    session.segmentAudioOverflow = false
  }

  const switchLanguageCleanly = (
    session: ActiveSessionState,
    target: CandidateTarget,
    probability: number,
    replayAudio: Float32Array,
    mode: 'replace_initial' | 'from_checkpoint' | 'from_rolling_window'
  ): void => {
    const oldLanguage = session.language
    const oldPackFile = session.packFile

    if (mode === 'replace_initial') {
      // Replacing the initial utterance before any prior turn existed:
      // simply drop the wrong-language handle (zero finish() lag!) and replay cleanly.
      try {
        session.handle?.free()
      } catch {
        // Ignore cleanup errors
      }
      session.handle = null
    } else if (mode === 'from_checkpoint') {
      // Preserve clean words from BEFORE the boundary without running a slow finish()
      // over polluted post-boundary audio.
      let preservedWords: WorkerWord[] = session.checkpointWords
      if (
        session.checkpointHadOpenPartial &&
        !session.preBoundaryOverflow &&
        session.preBoundarySamples > 0
      ) {
        const preAudio = concatFloat32Chunks(session.preBoundaryChunks, session.preBoundarySamples)
        const cleanPreWords = decodeOneShotSegment(session, oldPackFile, oldLanguage, preAudio)
        if (cleanPreWords.length > 0) {
          preservedWords = cleanPreWords
        }
      } else if (session.checkpointHadOpenPartial && session.handle) {
        const finishStart = performance.now()
        const finalEvents = session.handle.finish()
        if (session.finishRequested) {
          session.inferenceMs += performance.now() - finishStart
        }
        if (finalEvents.replacedWords !== null) {
          preservedWords = [...finalEvents.replacedWords]
        } else if (finalEvents.committedWords.length > 0) {
          preservedWords = [...session.currentSegmentWords, ...finalEvents.committedWords]
        }
      }

      try {
        session.handle?.free()
      } catch {
        // Ignore cleanup errors
      }
      session.handle = null

      if (preservedWords.length > 0) {
        session.completedSegmentsWords.push(...preservedWords)
      }
    } else {
      // Continuous no-pause switch via rolling window:
      // Preserve already-committed words in this segment and drop open wrong-language
      // partials (no slow finish() rescore, zero duplication of replayed speech).
      if (session.currentSegmentWords.length > 0) {
        session.completedSegmentsWords.push(...session.currentSegmentWords)
      } else if (session.hadCheckpointInSegment && session.checkpointWords.length > 0) {
        session.completedSegmentsWords.push(...session.checkpointWords)
      }
      try {
        session.handle?.free()
      } catch {
        // Ignore cleanup errors
      }
      session.handle = null
    }

    resetSegmentTrackingAfterSwitch(session)
    session.initialLanguageConfirmed = true
    session.lastPartialText = ''

    openStreamingHandle(session, target.packFile, target.language, probability)
    if (replayAudio.length > 0) {
      replayPcmIntoOpenSession(session, replayAudio)
      // Seed rolling window with the replayed audio so subsequent monitoring stays coherent
      session.rollingWindowSamples = pushToCappedRing(
        session.rollingWindowChunks,
        0,
        replayAudio,
        ROLLING_WINDOW_MAX_SAMPLES
      )
    }
  }

  const confirmInitialLanguageIfNeeded = (
    session: ActiveSessionState,
    probability: number
  ): void => {
    if (session.initialLanguageConfirmed || probability < INITIAL_CONFIRM_NORM_PROB) {
      return
    }
    session.initialLanguageConfirmed = true
    postResponse({
      type: 'language_detected',
      payload: {
        sessionId: session.sessionId,
        language: session.language,
        probability
      }
    })
  }

  const probeLiveAutoDetect = (session: ActiveSessionState): void => {
    if (!session.autoDetect || !hasTinyLid) return

    // Phase A: Initial utterance before first language confirmation or turn boundary
    if (!session.initialLanguageConfirmed && !session.hadCheckpointInSegment) {
      if (session.activeSpeechSinceLastProbe < INITIAL_LID_PROBE_STEP_SAMPLES) {
        return
      }
      session.activeSpeechSinceLastProbe = 0
      if (session.sinceBoundarySamples === 0) return

      const candidateAudio = concatFloat32Chunks(
        session.sinceBoundaryChunks,
        session.sinceBoundarySamples
      )
      const lid = runLidDetailed(session, candidateAudio)
      if (!lid || lid.speechSamples < INITIAL_SWITCH_MIN_SPEECH_SAMPLES) {
        return
      }

      const target = resolveCandidateTarget(session, lid.language)
      if (!target) return

      if (target.language === session.language) {
        confirmInitialLanguageIfNeeded(session, lid.probability)
        return
      }

      if (
        lid.probability >= INITIAL_SWITCH_NORM_PROB &&
        lid.rawProbability >= INITIAL_SWITCH_MIN_RAW_PROB
      ) {
        switchLanguageCleanly(session, target, lid.probability, candidateAudio, 'replace_initial')
      }
      return
    }

    // Phase B: Ongoing mid-session monitoring — always at most ONE freshest-window
    // TinyLID probe per interval so CPU cost stays minimal and switches never lag.
    if (
      session.samplesSinceLastSwitch < SWITCH_COOLDOWN_SAMPLES ||
      session.activeSpeechSinceLastProbe < MID_LID_PROBE_INTERVAL_SAMPLES
    ) {
      return
    }
    session.activeSpeechSinceLastProbe = 0

    // When a recent turn boundary exists inside the rolling window, probe only the
    // clean post-boundary audio (strictly fresher than the rolling window).
    const useCleanPostBoundaryWindow =
      session.hadCheckpointInSegment &&
      session.activeSpeechSinceBoundary >= POST_BOUNDARY_MIN_SPEECH_SAMPLES &&
      session.sinceBoundarySamples > 0 &&
      session.sinceBoundarySamples <= ROLLING_WINDOW_MAX_SAMPLES

    if (useCleanPostBoundaryWindow) {
      const boundaryAudio = concatFloat32Chunks(
        session.sinceBoundaryChunks,
        session.sinceBoundarySamples
      )
      const lid = runLidDetailed(session, boundaryAudio)
      if (!lid || lid.speechSamples < POST_BOUNDARY_MIN_SPEECH_SAMPLES) {
        return
      }
      const target = resolveCandidateTarget(session, lid.language)
      if (!target) return

      if (target.language === session.language) {
        confirmInitialLanguageIfNeeded(session, lid.probability)
        return
      }

      if (
        lid.probability >= POST_BOUNDARY_NORM_PROB &&
        lid.rawProbability >= POST_BOUNDARY_MIN_RAW_PROB
      ) {
        switchLanguageCleanly(session, target, lid.probability, boundaryAudio, 'from_checkpoint')
      }
      return
    }

    // Otherwise probe the freshest 2.2s rolling window to catch zero-pause language switches.
    if (session.rollingWindowSamples >= NO_PAUSE_MIN_SPEECH_SAMPLES) {
      const rollingAudio = concatFloat32Chunks(
        session.rollingWindowChunks,
        session.rollingWindowSamples
      )
      const lid = runLidDetailed(session, rollingAudio)
      if (!lid || lid.speechSamples < NO_PAUSE_MIN_SPEECH_SAMPLES) {
        return
      }
      const target = resolveCandidateTarget(session, lid.language)
      if (!target) return

      if (target.language === session.language) {
        confirmInitialLanguageIfNeeded(session, lid.probability)
        return
      }

      if (
        lid.probability >= NO_PAUSE_NORM_PROB &&
        lid.rawProbability >= NO_PAUSE_MIN_RAW_PROB
      ) {
        // Single uncommitted utterance (e.g. Hinglish that started with an English word):
        // replay the entire segment cleanly from the start instead of dropping early words.
        if (
          !session.hadCheckpointInSegment &&
          session.currentSegmentWords.length === 0 &&
          !session.segmentAudioOverflow &&
          session.currentSegmentSamples > 0
        ) {
          const fullSegmentAudio = concatFloat32Chunks(
            session.currentSegmentChunks,
            session.currentSegmentSamples
          )
          switchLanguageCleanly(
            session,
            target,
            lid.probability,
            fullSegmentAudio,
            'replace_initial'
          )
          return
        }

        // If no new words were committed since the last clean checkpoint, switch from checkpoint.
        if (
          session.hadCheckpointInSegment &&
          session.currentSegmentWords.length <= session.checkpointWords.length &&
          session.sinceBoundarySamples > 0
        ) {
          const replayAudio = concatFloat32Chunks(
            session.sinceBoundaryChunks,
            session.sinceBoundarySamples
          )
          switchLanguageCleanly(session, target, lid.probability, replayAudio, 'from_checkpoint')
          return
        }

        // Otherwise freeze already-committed words and replay only the uncommitted tail.
        const replayAudio =
          session.sinceLastCommitSamples > 0
            ? concatFloat32Chunks(session.sinceLastCommitChunks, session.sinceLastCommitSamples)
            : rollingAudio
        switchLanguageCleanly(session, target, lid.probability, replayAudio, 'from_rolling_window')
      }
    }
  }

  const checkPendingTailBeforeFinish = (session: ActiveSessionState): void => {
    if (!session.autoDetect || !hasTinyLid) return

    const hasCleanCheckpointTail =
      session.hadCheckpointInSegment &&
      session.currentSegmentWords.length <= session.checkpointWords.length &&
      session.sinceBoundarySamples >= FINISH_TAIL_MIN_SAMPLES

    const isFreshSegmentWithoutCommits =
      !session.hadCheckpointInSegment &&
      session.currentSegmentWords.length === 0 &&
      session.sinceBoundarySamples >= FINISH_TAIL_MIN_SAMPLES

    const hasUncommittedTailAfterCommits =
      !hasCleanCheckpointTail &&
      session.currentSegmentWords.length > 0 &&
      session.sinceLastCommitSamples >= FINISH_TAIL_MIN_SAMPLES

    if (
      !hasCleanCheckpointTail &&
      !isFreshSegmentWithoutCommits &&
      !hasUncommittedTailAfterCommits
    ) {
      return
    }

    const tailAudio = hasUncommittedTailAfterCommits
      ? concatFloat32Chunks(session.sinceLastCommitChunks, session.sinceLastCommitSamples)
      : concatFloat32Chunks(session.sinceBoundaryChunks, session.sinceBoundarySamples)

    const lid = runLidDetailed(session, tailAudio)
    if (!lid || lid.speechSamples < FINISH_TAIL_MIN_SPEECH_SAMPLES) {
      if (!session.initialLanguageConfirmed) {
        postResponse({
          type: 'language_detected',
          payload: {
            sessionId: session.sessionId,
            language: session.language,
            probability: lid?.probability ?? 0
          }
        })
      }
      return
    }

    const target = resolveCandidateTarget(session, lid.language)
    if (
      target &&
      target.language !== session.language &&
      lid.probability >= FINISH_TAIL_NORM_PROB &&
      lid.rawProbability >= FINISH_TAIL_MIN_RAW_PROB
    ) {
      if (isFreshSegmentWithoutCommits) {
        const fullReplay =
          !session.segmentAudioOverflow && session.currentSegmentSamples > 0
            ? concatFloat32Chunks(session.currentSegmentChunks, session.currentSegmentSamples)
            : tailAudio
        switchLanguageCleanly(session, target, lid.probability, fullReplay, 'replace_initial')
      } else if (hasCleanCheckpointTail) {
        switchLanguageCleanly(session, target, lid.probability, tailAudio, 'from_checkpoint')
      } else {
        switchLanguageCleanly(session, target, lid.probability, tailAudio, 'from_rolling_window')
      }
      return
    }

    if (!session.initialLanguageConfirmed) {
      session.initialLanguageConfirmed = true
      postResponse({
        type: 'language_detected',
        payload: {
          sessionId: session.sessionId,
          language: session.language,
          probability: lid.probability
        }
      })
    }
  }

  const maybeRecoverOrCorrectFinalSegment = (session: ActiveSessionState): void => {
    if (
      !session.autoDetect ||
      !hasTinyLid ||
      session.segmentAudioOverflow ||
      session.currentSegmentSamples === 0
    ) {
      return
    }

    const currentText = formatTinyAsrWords(session.currentSegmentWords).trim()
    const segmentAudio = concatFloat32Chunks(
      session.currentSegmentChunks,
      session.currentSegmentSamples
    )

    // Case 1: Active language returned empty transcript despite audio being present.
    // Verify with TinyLID/VAD that real speech exists, then retry with the best runner-up.
    if (currentText.length === 0) {
      const lid = runLidDetailed(session, segmentAudio)
      if (!lid || lid.speechSamples < EMPTY_RECOVERY_MIN_SPEECH_SAMPLES) {
        return
      }

      const fallbackTargets: Array<{ target: CandidateTarget; probability: number }> = []
      const seenLangs = new Set<string>([session.language])

      for (const score of lid.scores) {
        const target = resolveCandidateTarget(session, score.language)
        if (target && !seenLangs.has(target.language)) {
          seenLangs.add(target.language)
          fallbackTargets.push({ target, probability: score.normalizedProbability })
        }
      }
      for (const candidate of session.candidateLanguages) {
        const target = resolveCandidateTarget(session, candidate)
        if (target && !seenLangs.has(target.language)) {
          seenLangs.add(target.language)
          fallbackTargets.push({ target, probability: 0 })
        }
      }

      const bestFallback = fallbackTargets[0]
      if (!bestFallback) return

      const recoveredWords = decodeOneShotSegment(
        session,
        bestFallback.target.packFile,
        bestFallback.target.language,
        segmentAudio
      )
      if (formatTinyAsrWords(recoveredWords).trim().length > 0) {
        session.currentSegmentWords = recoveredWords
        session.language = bestFallback.target.language
        session.packFile = bestFallback.target.packFile
        postResponse({
          type: 'language_detected',
          payload: {
            sessionId: session.sessionId,
            language: bestFallback.target.language,
            probability: bestFallback.probability
          }
        })
      }
      return
    }

    // Case 2: Full-turn Hinglish / early-misclassification correction.
    if (session.currentSegmentSamples < FULL_TURN_RECHECK_MIN_SAMPLES) {
      return
    }

    const lid = runLidDetailed(session, segmentAudio)
    if (
      !lid ||
      lid.speechSamples < FULL_TURN_RECHECK_MIN_SPEECH_SAMPLES ||
      lid.probability < FULL_TURN_RECHECK_NORM_PROB ||
      lid.rawProbability < FULL_TURN_RECHECK_RAW_PROB
    ) {
      return
    }

    const target = resolveCandidateTarget(session, lid.language)
    if (!target || target.language === session.language) {
      return
    }

    const correctedWords = decodeOneShotSegment(
      session,
      target.packFile,
      target.language,
      segmentAudio
    )
    if (formatTinyAsrWords(correctedWords).trim().length > 0) {
      session.currentSegmentWords = correctedWords
      session.language = target.language
      session.packFile = target.packFile
      postResponse({
        type: 'language_detected',
        payload: {
          sessionId: session.sessionId,
          language: target.language,
          probability: lid.probability
        }
      })
    }
  }

  const startSession = (payload: WorkerStartSessionPayload): void => {
    releaseActiveSession()

    if (!runtime) {
      emitError('RUNTIME_NOT_READY', 'TinyASR runtime is not initialized', payload.sessionId)
      return
    }
    if (!hasVad) {
      emitError('VAD_MISSING', 'Silero VAD model is not loaded', payload.sessionId)
      return
    }

    const candidates = (payload.candidateLanguages ?? [])
      .map((lang) => lang.trim())
      .filter((lang) => lang.length > 0)
    const shouldAutoDetect = Boolean(payload.autoDetect && hasTinyLid && candidates.length >= 2)

    const session: ActiveSessionState = {
      sessionId: payload.sessionId,
      packFile: payload.packFile,
      language: payload.language,
      beam: payload.beam,
      lowCpu: payload.lowCpu ?? 0,
      bpeTerms: payload.bpeTerms,
      bpeStrength: payload.bpeStrength,
      autoDetect: shouldAutoDetect,
      candidateLanguages: candidates,
      installedPacksByLang: payload.installedPacksByLang ?? {},
      handle: null,
      completedSegmentsWords: [],
      currentSegmentWords: [],
      currentSegmentPartialText: '',
      hadSpeechInCurrentSegment: false,
      lastPartialText: '',
      initialLanguageConfirmed: !shouldAutoDetect,
      noiseFloorRms: ADAPTIVE_NOISE_FLOOR_INIT,
      noiseFloorSamples: 0,
      consecutiveQuietSamples: 0,
      hadCheckpointInSegment: false,
      checkpointWords: [],
      checkpointHadOpenPartial: false,
      preBoundaryChunks: [],
      preBoundarySamples: 0,
      preBoundaryOverflow: false,
      sinceBoundaryChunks: [],
      sinceBoundarySamples: 0,
      activeSpeechSinceBoundary: 0,
      sinceLastCommitChunks: [],
      sinceLastCommitSamples: 0,
      rollingWindowChunks: [],
      rollingWindowSamples: 0,
      activeSpeechSinceLastProbe: 0,
      samplesSinceLastSwitch: SWITCH_COOLDOWN_SAMPLES,
      currentSegmentChunks: [],
      currentSegmentSamples: 0,
      segmentAudioOverflow: false,
      totalSamples: 0,
      inferenceMs: 0,
      eosReceived: false,
      finishRequested: false,
      finishDrainTimer: null
    }

    // Zero-lag streaming: always open the initial session immediately so live subtitles
    // appear from the first word with zero initial buffering stall.
    openStreamingHandle(session, payload.packFile, payload.language, null)

    activeSession = session
    drainPreSessionChunks(session)
  }

  const finalizeSession = (session: ActiveSessionState): void => {
    clearSessionDrainTimer(session)
    if (activeSession === session) {
      activeSession = null
    }

    try {
      checkPendingTailBeforeFinish(session)

      if (session.handle) {
        const finishStart = performance.now()
        const events = session.handle.finish()
        session.inferenceMs += performance.now() - finishStart

        if (events.replacedWords !== null) {
          session.currentSegmentWords = [...events.replacedWords]
        } else if (events.committedWords.length > 0) {
          session.currentSegmentWords.push(...events.committedWords)
        }
      }

      maybeRecoverOrCorrectFinalSegment(session)

      const allWords = getAllCommittedWords(session)
      const text = formatTinyAsrWords(allWords).trim()
      const audioMs = Math.round((session.totalSamples / SAMPLE_RATE_HZ) * 1000)
      const inferenceMs = Math.max(0, Math.round(session.inferenceMs))

      postResponse({
        type: 'final',
        payload: {
          sessionId: session.sessionId,
          text,
          words: allWords,
          language: session.language,
          inferenceMs,
          audioMs
        }
      })
    } catch (err) {
      emitError('SESSION_FINISH_ERROR', toErrorMessage(err), session.sessionId)
    } finally {
      try {
        session.handle?.free()
      } catch {
        // Ignore session free failure in finally
      }
      session.handle = null
    }
  }

  const ingestChunkIntoSession = (session: ActiveSessionState, chunk: AudioPortChunkMessage): void => {
    try {
      const pcm =
        chunk.buffer instanceof ArrayBuffer
          ? new Float32Array(chunk.buffer)
          : new Float32Array(
              (chunk.buffer as ArrayBufferView).buffer,
              (chunk.buffer as ArrayBufferView).byteOffset,
              Math.floor((chunk.buffer as ArrayBufferView).byteLength / 4)
            )

      if (pcm.length === 0) return
      session.totalSamples += pcm.length
      const effectiveRms = chunk.rms > 0 ? chunk.rms : computePcmRms(pcm)

      // 1. Always push straight to the open TinyASR handle — ZERO buffering freeze!
      const events = pushPcmToOpenSession(session, pcm, true)

      if (!session.autoDetect) {
        return
      }

      // 2. Track adaptive noise floor + rolling buffers (lightweight references only)
      const isQuiet = updateAdaptiveNoiseFloor(session, effectiveRms)
      session.samplesSinceLastSwitch += pcm.length

      if (isQuiet) {
        session.consecutiveQuietSamples += pcm.length
      } else {
        session.consecutiveQuietSamples = 0
        session.activeSpeechSinceBoundary += pcm.length
        session.activeSpeechSinceLastProbe += pcm.length
      }

      session.sinceBoundarySamples = pushToCappedRing(
        session.sinceBoundaryChunks,
        session.sinceBoundarySamples,
        pcm,
        SINCE_BOUNDARY_MAX_SAMPLES
      )
      const hasOpenPartialInChunk = (events?.partialText?.trim().length ?? 0) > 0
      if (events !== null && (events.committedWords.length > 0 || events.replacedWords !== null)) {
        session.sinceLastCommitChunks = hasOpenPartialInChunk ? [pcm] : []
        session.sinceLastCommitSamples = hasOpenPartialInChunk ? pcm.length : 0
      } else {
        session.sinceLastCommitSamples = pushToCappedRing(
          session.sinceLastCommitChunks,
          session.sinceLastCommitSamples,
          pcm,
          SINCE_BOUNDARY_MAX_SAMPLES
        )
      }
      session.rollingWindowSamples = pushToCappedRing(
        session.rollingWindowChunks,
        session.rollingWindowSamples,
        pcm,
        ROLLING_WINDOW_MAX_SAMPLES
      )

      // Keep pure leading silence trimmed to 0.5s so waiting before speaking never pollutes LID
      if (
        !session.hadSpeechInCurrentSegment &&
        session.activeSpeechSinceBoundary === 0 &&
        session.sinceBoundarySamples > SILENCE_TAIL_KEEP_SAMPLES
      ) {
        session.sinceBoundarySamples = pushToCappedRing(
          session.sinceBoundaryChunks,
          session.sinceBoundarySamples,
          new Float32Array(0),
          SILENCE_TAIL_KEEP_SAMPLES
        )
      }

      // 3. Detect zero-cost turn checkpoints (neural EOU, sentence punctuation, or adaptive pause)
      const eouTriggered =
        events?.eou !== null && (events?.eou?.p ?? 0) >= BOUNDARY_EOU_THRESHOLD
      const sentenceCommitted =
        events !== null &&
        events.committedWords.length > 0 &&
        endsWithSentencePunctuation(events.committedWords)
      const pauseTriggered = session.consecutiveQuietSamples >= BOUNDARY_SILENCE_SAMPLES

      if (session.hadSpeechInCurrentSegment && (eouTriggered || sentenceCommitted || pauseTriggered)) {
        markTurnBoundaryCheckpoint(session, hasOpenPartialInChunk ? pcm : undefined)
      }

      // 4. Periodically probe TinyLID on active speech (never blocks silence or streaming)
      probeLiveAutoDetect(session)
    } catch (err) {
      emitError('AUDIO_PUSH_ERROR', toErrorMessage(err), session.sessionId)
    }
  }

  const bufferPreSessionChunk = (chunk: AudioPortChunkMessage): void => {
    preSessionChunks.push(chunk)
    if (preSessionChunks.length > PRE_SESSION_BUFFER_MAX_CHUNKS) {
      preSessionChunks.splice(0, preSessionChunks.length - PRE_SESSION_BUFFER_MAX_CHUNKS)
    }
  }

  const drainPreSessionChunks = (session: ActiveSessionState): void => {
    if (preSessionChunks.length === 0) return
    const buffered = preSessionChunks
    preSessionChunks = []
    for (const bufferedChunk of buffered) {
      // Drop stale chunks from an aborted/previous session — only the exact
      // session match (or untagged chunks) may attach to the new session.
      if (bufferedChunk.sessionId && bufferedChunk.sessionId !== session.sessionId) {
        continue
      }
      ingestChunkIntoSession(session, bufferedChunk)
    }
  }

  const handleAudioChunk = (chunk: AudioPortChunkMessage): void => {
    if (!activeSession) {
      // Capture starts before start_session arrives (and during worker init):
      // hold early PCM instead of dropping it so leading speech is never lost.
      bufferPreSessionChunk(chunk)
      return
    }
    if (chunk.sessionId && chunk.sessionId !== activeSession.sessionId) {
      return
    }
    ingestChunkIntoSession(activeSession, chunk)
  }

  const handleAudioEos = (eos: AudioPortEosMessage): void => {
    if (!activeSession) return
    if (eos.sessionId && eos.sessionId !== activeSession.sessionId) {
      return
    }

    const session = activeSession
    session.eosReceived = true
    if (session.finishRequested) {
      finalizeSession(session)
    }
  }

  const finishSession = (sessionId: string): void => {
    if (!activeSession || activeSession.sessionId !== sessionId) {
      return
    }

    const session = activeSession
    session.finishRequested = true

    // If EOS already arrived on audioPort (or no audioPort is attached, e.g. unit tests),
    // finalize immediately with zero added delay. Otherwise wait briefly for the flushed
    // worklet tail + in-band EOS sentinel on audioPort so trailing words are never clipped.
    if (session.eosReceived || audioPort === null) {
      finalizeSession(session)
      return
    }

    if (session.finishDrainTimer === null) {
      session.finishDrainTimer = setTimeout(() => {
        session.finishDrainTimer = null
        if (activeSession === session) {
          finalizeSession(session)
        }
      }, EOS_DRAIN_TIMEOUT_MS)
    }
  }

  const attachAudioPort = (port: MessagePortMain): void => {
    if (audioPort && audioPort !== port) {
      try {
        audioPort.removeAllListeners('message')
        audioPort.close()
      } catch {
        // Ignore cleanup errors on previous audio port
      }
    }

    audioPort = port
    port.on('message', (event: ElectronMessageEvent) => {
      if (isAudioPortChunkMessage(event.data)) {
        handleAudioChunk(event.data)
      } else if (isAudioPortEosMessage(event.data)) {
        handleAudioEos(event.data)
      }
    })
    port.on('close', () => {
      if (audioPort === port) {
        audioPort = null
        if (activeSession?.finishRequested) {
          finalizeSession(activeSession)
        }
      }
    })
    port.start()
  }

  const disposeRuntime = async (): Promise<void> => {
    releaseActiveSession()
    if (runtime) {
      const target = runtime
      runtime = null
      await target.dispose()
    }
    loadedPack = null
  }

  const dispose = async (): Promise<void> => {
    await disposeRuntime()
    if (audioPort) {
      try {
        audioPort.removeAllListeners('message')
        audioPort.close()
      } catch {
        // Ignore port close error
      }
      audioPort = null
    }
  }

  const handleControlMessage = async (message: WorkerControlRequest): Promise<void> => {
    try {
      switch (message.type) {
        case 'init': {
          const warmupStart = performance.now()
          // Preserve attached audioPort across init/re-init — only dispose runtime & active session.
          await disposeRuntime()

          const { payload } = message
          modelsDir = payload.modelsDir
          enableTinyPar = payload.enableTinyPar ?? true
          enableTinyLid = payload.enableTinyLid ?? true

          runtime = runtimeFactory({
            wasmDir: payload.wasmDir,
            threads: payload.threads,
            mtHelperPath: resolveMtHelperPath()
          })

          loadAuxModelsFromDisk()

          if (payload.defaultPackFile && hasVad) {
            const defaultPackPath = resolveModelFilePath(payload.defaultPackFile)
            if (existsSync(defaultPackPath)) {
              ensurePackLoaded(payload.defaultPackFile)
            }
          }

          const warmupMs = Math.max(0, Math.round(performance.now() - warmupStart))
          postResponse({
            type: 'ready',
            payload: {
              mtEnabled: runtime.isMtEnabled(),
              threads: runtime.getThreads(),
              loadedPack,
              hasVad,
              hasTinyPar,
              hasTinyLid,
              warmupMs
            }
          })
          return
        }

        case 'warmup': {
          if (!runtime) {
            emitError('RUNTIME_NOT_READY', 'TinyASR runtime is not initialized')
            return
          }
          if (!hasVad) {
            loadAuxModelsFromDisk()
          }
          ensurePackLoaded(message.payload.packFile)
          postResponse({
            type: 'status',
            payload: {
              loadedPack,
              mtEnabled: runtime.isMtEnabled(),
              threads: runtime.getThreads()
            }
          })
          return
        }

        case 'start_session': {
          startSession(message.payload)
          return
        }

        case 'finish_session': {
          finishSession(message.payload.sessionId)
          return
        }

        case 'cancel_session': {
          if (activeSession && activeSession.sessionId === message.payload.sessionId) {
            releaseActiveSession()
          }
          return
        }

        case 'reload_models': {
          releaseActiveSession()
          modelsDir = message.payload.modelsDir
          loadAuxModelsFromDisk()

          const targetPack = message.payload.packFile ?? loadedPack
          loadedPack = null
          if (runtime && targetPack && hasVad) {
            const packPath = resolveModelFilePath(targetPack)
            if (existsSync(packPath)) {
              ensurePackLoaded(targetPack)
            }
          }

          postResponse({
            type: 'status',
            payload: {
              loadedPack,
              mtEnabled: runtime?.isMtEnabled() ?? false,
              threads: runtime?.getThreads() ?? 1,
              hasVad,
              hasTinyPar,
              hasTinyLid
            }
          })
          return
        }

        case 'shutdown': {
          await dispose()
          onShutdownExit?.()
          return
        }
      }
    } catch (err) {
      const sessionId =
        message.type === 'start_session' ||
        message.type === 'finish_session' ||
        message.type === 'cancel_session'
          ? message.payload.sessionId
          : undefined
      emitError('WORKER_ERROR', toErrorMessage(err), sessionId)
    }
  }

  return {
    handleControlMessage,
    handleAudioChunk,
    handleAudioEos,
    attachAudioPort,
    dispose
  }
}

function attachToElectronParentPort(port: ParentPort): void {
  const controller = createTinyAsrWorkerController(
    (response) => {
      port.postMessage(response)
    },
    () => {
      process.exit(0)
    }
  )

  let messageChain: Promise<void> = Promise.resolve()

  port.on('message', (event: ElectronMessageEvent) => {
    try {
      if (Array.isArray(event.ports) && event.ports.length > 0) {
        controller.attachAudioPort(event.ports[0])
      }
      if (isWorkerControlRequest(event.data)) {
        const request = event.data
        messageChain = messageChain
          .then(() => controller.handleControlMessage(request))
          .catch((err: unknown) => {
            port.postMessage({
              type: 'error',
              payload: {
                code: 'UNHANDLED_CONTROL_ERROR',
                message: toErrorMessage(err)
              }
            } satisfies WorkerControlResponse)
          })
      }
    } catch (err) {
      port.postMessage({
        type: 'error',
        payload: {
          code: 'MESSAGE_DISPATCH_ERROR',
          message: toErrorMessage(err)
        }
      } satisfies WorkerControlResponse)
    }
  })

  process.on('uncaughtException', (err: Error) => {
    port.postMessage({
      type: 'error',
      payload: {
        code: 'UNCAUGHT_EXCEPTION',
        message: toErrorMessage(err)
      }
    } satisfies WorkerControlResponse)
  })

  process.on('unhandledRejection', (reason: unknown) => {
    port.postMessage({
      type: 'error',
      payload: {
        code: 'UNHANDLED_REJECTION',
        message: toErrorMessage(reason)
      }
    } satisfies WorkerControlResponse)
  })
}

const electronParentPort: ParentPort | undefined = process.parentPort
if (electronParentPort) {
  attachToElectronParentPort(electronParentPort)
}
