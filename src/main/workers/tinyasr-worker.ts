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
  type TinyAsrSessionHandle
} from './tinyasr-runtime'

const SAMPLE_RATE_HZ = 16_000
const AUTO_DETECT_BUFFER_SAMPLES = 32_000 // 2.0s @ 16kHz
const AUTO_DETECT_MIN_PROBABILITY = 0.45
const EOS_DRAIN_TIMEOUT_MS = 350
const PRE_SESSION_BUFFER_MAX_CHUNKS = 80 // ~5s of 100ms PCM chunks (~512 KB max)

const SILERO_VAD_FILE = 'silero_vad.onnx'
const TINYPAR_FILE = 'tinypar.tpar'
const TINYLID_FILE = 'tinylid.bin'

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
  committedWords: WorkerWord[]
  lastPartialText: string
  bufferedChunks: Float32Array[]
  bufferedSamples: number
  totalSamples: number
  inferenceMs: number
  lidResolved: boolean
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
  onShutdownExit?: () => void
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
    if (loadedPack === packFile) {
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

  const applyParsedEvents = (session: ActiveSessionState, events: ParsedTinyAsrEvents): void => {
    if (events.replacedWords !== null) {
      session.committedWords = [...events.replacedWords]
    } else if (events.committedWords.length > 0) {
      session.committedWords.push(...events.committedWords)
    }

    if (events.partialText !== null || events.committedWords.length > 0) {
      const liveText = buildLivePartialText(session.committedWords, events.partialText).trim()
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

  const pushPcmToOpenSession = (session: ActiveSessionState, pcm: Float32Array): void => {
    if (!session.handle || pcm.length === 0) return
    const startedAt = performance.now()
    const events = session.handle.push(pcm)
    if (session.finishRequested) {
      session.inferenceMs += performance.now() - startedAt
    }
    applyParsedEvents(session, events)
  }

  const resolveAutoDetectAndOpenSession = (session: ActiveSessionState): void => {
    if (!runtime) {
      throw new Error('TinyASR runtime is not initialized')
    }

    const buffered =
      session.bufferedSamples > 0
        ? concatFloat32Chunks(session.bufferedChunks, session.bufferedSamples)
        : new Float32Array(0)
    session.bufferedChunks = []
    session.bufferedSamples = 0

    let chosenLanguage = session.language
    let chosenPackFile = session.packFile
    let detectedProbability = 0

    if (buffered.length > 0 && hasTinyLid && session.candidateLanguages.length >= 2) {
      const lidStart = performance.now()
      const lidResult = runtime.detectLanguage(buffered, session.candidateLanguages)
      if (session.finishRequested) {
        session.inferenceMs += performance.now() - lidStart
      }

      if (lidResult) {
        detectedProbability = lidResult.probability
        if (lidResult.probability >= AUTO_DETECT_MIN_PROBABILITY) {
          const rawLang = lidResult.language.trim()
          const lowerLang = rawLang.toLowerCase()
          const baseLang = lowerLang.split('-')[0] ?? lowerLang
          const mappedPack =
            session.installedPacksByLang[rawLang] ??
            session.installedPacksByLang[lowerLang] ??
            session.installedPacksByLang[baseLang]
          if (typeof mappedPack === 'string' && mappedPack.length > 0) {
            chosenLanguage = baseLang
            chosenPackFile = mappedPack
          }
        }
      }
    }

    session.language = chosenLanguage
    session.packFile = chosenPackFile
    session.lidResolved = true

    postResponse({
      type: 'language_detected',
      payload: {
        sessionId: session.sessionId,
        language: chosenLanguage,
        probability: detectedProbability
      }
    })

    if (buffered.length === 0) {
      return
    }

    ensurePackLoaded(chosenPackFile)
    session.handle = runtime.startSession({
      packKey: chosenPackFile,
      language: chosenLanguage,
      beam: session.beam,
      lowCpu: session.lowCpu,
      bpeTerms: session.bpeTerms,
      bpeStrength: session.bpeStrength
    })

    pushPcmToOpenSession(session, buffered)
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
      committedWords: [],
      lastPartialText: '',
      bufferedChunks: [],
      bufferedSamples: 0,
      totalSamples: 0,
      inferenceMs: 0,
      lidResolved: !shouldAutoDetect,
      eosReceived: false,
      finishRequested: false,
      finishDrainTimer: null
    }

    if (!shouldAutoDetect) {
      ensurePackLoaded(payload.packFile)
      session.handle = runtime.startSession({
        packKey: payload.packFile,
        language: payload.language,
        beam: payload.beam,
        lowCpu: payload.lowCpu ?? 0,
        bpeTerms: payload.bpeTerms,
        bpeStrength: payload.bpeStrength
      })
    }

    activeSession = session
    drainPreSessionChunks(session)
  }

  const finalizeSession = (session: ActiveSessionState): void => {
    clearSessionDrainTimer(session)
    if (activeSession === session) {
      activeSession = null
    }

    try {
      if (!session.lidResolved) {
        resolveAutoDetectAndOpenSession(session)
      }

      if (session.handle) {
        const finishStart = performance.now()
        const events = session.handle.finish()
        session.inferenceMs += performance.now() - finishStart

        if (events.replacedWords !== null) {
          session.committedWords = [...events.replacedWords]
        } else if (events.committedWords.length > 0) {
          session.committedWords.push(...events.committedWords)
        }
      }

      const text = formatTinyAsrWords(session.committedWords).trim()
      const audioMs = Math.round((session.totalSamples / SAMPLE_RATE_HZ) * 1000)
      const inferenceMs = Math.max(0, Math.round(session.inferenceMs))

      postResponse({
        type: 'final',
        payload: {
          sessionId: session.sessionId,
          text,
          words: session.committedWords,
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

      if (!session.lidResolved) {
        session.bufferedChunks.push(pcm)
        session.bufferedSamples += pcm.length
        if (session.bufferedSamples >= AUTO_DETECT_BUFFER_SAMPLES) {
          resolveAutoDetectAndOpenSession(session)
        }
        return
      }

      pushPcmToOpenSession(session, pcm)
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

          runtime = createTinyAsrRuntime({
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
