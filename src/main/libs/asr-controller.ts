import { join } from 'node:path'
import { MessageChannelMain, utilityProcess } from 'electron'
import type { MessagePortMain, UtilityProcess, WebContents } from 'electron'
import type {
  WorkerControlRequest,
  WorkerControlResponse,
  WorkerInitPayload,
  WorkerStartSessionPayload,
  WorkerWord
} from '@shared/types/worker'
import { getModelsDir, getResourcesRoot } from '../utils/paths'

const AUDIO_PORT_CHANNEL = 'asr-audio-port'
const WORKER_SERVICE_NAME = 'PitchFlow TinyASR'
const DEFAULT_THREADS = 4
const DEFAULT_INIT_TIMEOUT_MS = 30_000
const STOP_KILL_TIMEOUT_MS = 1500
const MAX_RESPAWN_RETRIES = 3
const RESPAWN_BASE_DELAY_MS = 500

export interface AsrEngineStatus {
  state: 'idle' | 'starting' | 'ready' | 'error'
  mtEnabled: boolean
  threads: number
  loadedPack: string | null
  hasVad: boolean
  hasTinyPar: boolean
  hasTinyLid: boolean
  warmupMs: number
  lastError: string | null
}

export interface AsrControllerOptions {
  workerPath?: string
  wasmDir?: string
  modelsDir?: string
  threads?: number
  defaultPackFile?: string
  enableTinyPar?: boolean
  enableTinyLid?: boolean
}

export type AsrReadyPayload = Extract<WorkerControlResponse, { type: 'ready' }>['payload']
export type AsrPartialPayload = Extract<WorkerControlResponse, { type: 'partial' }>['payload']
export type AsrLanguageDetectedPayload = Extract<
  WorkerControlResponse,
  { type: 'language_detected' }
>['payload']
export type AsrFinalPayload = Extract<WorkerControlResponse, { type: 'final' }>['payload']
export type AsrErrorPayload = Extract<WorkerControlResponse, { type: 'error' }>['payload']

export interface AsrController {
  start: (initOverride?: Partial<WorkerInitPayload>) => Promise<AsrEngineStatus>
  attachAudioRenderer: (webContents: WebContents) => void
  warmup: (packFile: string) => void
  startSession: (payload: WorkerStartSessionPayload) => void
  finishSession: (sessionId: string) => void
  cancelSession: (sessionId: string) => void
  reloadModels: (modelsDir: string, packFile?: string) => void
  getStatus: () => AsrEngineStatus
  isRunning: () => boolean
  stop: () => Promise<void>
  onReady: (cb: (payload: AsrReadyPayload) => void) => () => void
  onPartial: (cb: (payload: AsrPartialPayload) => void) => () => void
  onLanguageDetected: (cb: (payload: AsrLanguageDetectedPayload) => void) => () => void
  onFinal: (cb: (payload: AsrFinalPayload) => void) => () => void
  onError: (cb: (payload: AsrErrorPayload) => void) => () => void
  onStatusChange: (cb: (status: AsrEngineStatus) => void) => () => void
}

interface PendingInit {
  promise: Promise<AsrEngineStatus>
  resolve: (status: AsrEngineStatus) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseWorkerWords(value: unknown): WorkerWord[] | null {
  if (!Array.isArray(value)) return null
  const words: WorkerWord[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.text !== 'string') {
      return null
    }
    const word: WorkerWord = { text: item.text }
    if (typeof item.start === 'number') word.start = item.start
    if (typeof item.end === 'number') word.end = item.end
    if (typeof item.join === 'boolean') word.join = item.join
    words.push(word)
  }
  return words
}

function parseWorkerResponse(message: unknown): WorkerControlResponse | null {
  if (!isRecord(message) || typeof message.type !== 'string' || !isRecord(message.payload)) {
    return null
  }

  const { type, payload } = message

  switch (type) {
    case 'ready': {
      if (
        typeof payload.mtEnabled !== 'boolean' ||
        typeof payload.threads !== 'number' ||
        (payload.loadedPack !== null && typeof payload.loadedPack !== 'string') ||
        typeof payload.hasVad !== 'boolean' ||
        typeof payload.hasTinyPar !== 'boolean' ||
        typeof payload.hasTinyLid !== 'boolean' ||
        typeof payload.warmupMs !== 'number'
      ) {
        return null
      }
      return {
        type: 'ready',
        payload: {
          mtEnabled: payload.mtEnabled,
          threads: payload.threads,
          loadedPack: payload.loadedPack,
          hasVad: payload.hasVad,
          hasTinyPar: payload.hasTinyPar,
          hasTinyLid: payload.hasTinyLid,
          warmupMs: payload.warmupMs
        }
      }
    }

    case 'partial': {
      if (
        typeof payload.sessionId !== 'string' ||
        typeof payload.text !== 'string' ||
        typeof payload.language !== 'string'
      ) {
        return null
      }
      return {
        type: 'partial',
        payload: {
          sessionId: payload.sessionId,
          text: payload.text,
          language: payload.language
        }
      }
    }

    case 'language_detected': {
      if (
        typeof payload.sessionId !== 'string' ||
        typeof payload.language !== 'string' ||
        typeof payload.probability !== 'number'
      ) {
        return null
      }
      return {
        type: 'language_detected',
        payload: {
          sessionId: payload.sessionId,
          language: payload.language,
          probability: payload.probability
        }
      }
    }

    case 'final': {
      const words = parseWorkerWords(payload.words)
      if (
        typeof payload.sessionId !== 'string' ||
        typeof payload.text !== 'string' ||
        words === null ||
        typeof payload.language !== 'string' ||
        typeof payload.inferenceMs !== 'number' ||
        typeof payload.audioMs !== 'number'
      ) {
        return null
      }
      return {
        type: 'final',
        payload: {
          sessionId: payload.sessionId,
          text: payload.text,
          words,
          language: payload.language,
          inferenceMs: payload.inferenceMs,
          audioMs: payload.audioMs
        }
      }
    }

    case 'error': {
      if (typeof payload.code !== 'string' || typeof payload.message !== 'string') {
        return null
      }
      const errorPayload: AsrErrorPayload = {
        code: payload.code,
        message: payload.message
      }
      if (typeof payload.sessionId === 'string') {
        errorPayload.sessionId = payload.sessionId
      }
      return { type: 'error', payload: errorPayload }
    }

    case 'status': {
      if (
        (payload.loadedPack !== null && typeof payload.loadedPack !== 'string') ||
        typeof payload.mtEnabled !== 'boolean' ||
        typeof payload.threads !== 'number'
      ) {
        return null
      }
      return {
        type: 'status',
        payload: {
          loadedPack: payload.loadedPack,
          mtEnabled: payload.mtEnabled,
          threads: payload.threads,
          ...(typeof payload.hasVad === 'boolean' ? { hasVad: payload.hasVad } : {}),
          ...(typeof payload.hasTinyPar === 'boolean' ? { hasTinyPar: payload.hasTinyPar } : {}),
          ...(typeof payload.hasTinyLid === 'boolean' ? { hasTinyLid: payload.hasTinyLid } : {})
        }
      }
    }

    default:
      return null
  }
}

function createListenerRegistry<T>(): {
  subscribe: (cb: (payload: T) => void) => () => void
  emit: (payload: T) => void
} {
  const listeners = new Set<(payload: T) => void>()

  return {
    subscribe(cb: (payload: T) => void): () => void {
      listeners.add(cb)
      return () => {
        listeners.delete(cb)
      }
    },
    emit(payload: T): void {
      for (const listener of listeners) {
        try {
          listener(payload)
        } catch (err) {
          console.error(
            '[asr-controller] Listener threw an unhandled error:',
            err instanceof Error ? err.message : String(err)
          )
        }
      }
    }
  }
}

function closePortSafely(port: MessagePortMain | null): void {
  if (!port) return
  try {
    port.close()
  } catch {
    // Port may already be closed or neutered after transfer.
  }
}

function killProcessSafely(proc: UtilityProcess): boolean {
  try {
    return proc.kill()
  } catch {
    return false
  }
}

export const createAsrController = (options: AsrControllerOptions = {}): AsrController => {
  const resolvedWorkerPath = options.workerPath ?? join(__dirname, 'workers', 'tinyasr-worker.js')

  const readyRegistry = createListenerRegistry<AsrReadyPayload>()
  const partialRegistry = createListenerRegistry<AsrPartialPayload>()
  const languageDetectedRegistry = createListenerRegistry<AsrLanguageDetectedPayload>()
  const finalRegistry = createListenerRegistry<AsrFinalPayload>()
  const errorRegistry = createListenerRegistry<AsrErrorPayload>()
  const statusChangeRegistry = createListenerRegistry<AsrEngineStatus>()

  let status: AsrEngineStatus = {
    state: 'idle',
    mtEnabled: false,
    threads: options.threads ?? DEFAULT_THREADS,
    loadedPack: null,
    hasVad: false,
    hasTinyPar: false,
    hasTinyLid: false,
    warmupMs: 0,
    lastError: null
  }

  let worker: UtilityProcess | null = null
  let stopping = false
  let stopPromise: Promise<void> | null = null
  let respawnAttempts = 0
  let respawnTimer: ReturnType<typeof setTimeout> | null = null
  let pendingInit: PendingInit | null = null
  let lastInitPayload: WorkerInitPayload | null = null
  let attachedRenderer: WebContents | null = null
  let heldAudioPort2: MessagePortMain | null = null
  let suppressNextExitRespawn = false

  const getStatus = (): AsrEngineStatus => ({ ...status })

  const updateStatus = (patch: Partial<AsrEngineStatus>): void => {
    const next: AsrEngineStatus = { ...status, ...patch }
    const changed =
      next.state !== status.state ||
      next.mtEnabled !== status.mtEnabled ||
      next.threads !== status.threads ||
      next.loadedPack !== status.loadedPack ||
      next.hasVad !== status.hasVad ||
      next.hasTinyPar !== status.hasTinyPar ||
      next.hasTinyLid !== status.hasTinyLid ||
      next.warmupMs !== status.warmupMs ||
      next.lastError !== status.lastError

    if (!changed) return
    status = next
    statusChangeRegistry.emit({ ...status })
  }

  const clearRespawnTimer = (): void => {
    if (respawnTimer !== null) {
      clearTimeout(respawnTimer)
      respawnTimer = null
    }
  }

  const settlePendingInitResolve = (resolvedStatus: AsrEngineStatus): void => {
    if (!pendingInit) return
    const current = pendingInit
    pendingInit = null
    clearTimeout(current.timer)
    current.resolve(resolvedStatus)
  }

  const settlePendingInitReject = (err: Error): void => {
    if (!pendingInit) return
    const current = pendingInit
    pendingInit = null
    clearTimeout(current.timer)
    current.reject(err)
  }

  const releaseHeldAudioPort = (): void => {
    if (heldAudioPort2) {
      closePortSafely(heldAudioPort2)
      heldAudioPort2 = null
    }
  }

  const wireAudioChannelToWorker = (proc: UtilityProcess): void => {
    releaseHeldAudioPort()
    const { port1, port2 } = new MessageChannelMain()
    try {
      proc.postMessage({ type: 'attach_audio_port' }, [port1])
    } catch (err) {
      closePortSafely(port1)
      closePortSafely(port2)
      throw err
    }

    if (attachedRenderer && !attachedRenderer.isDestroyed()) {
      try {
        attachedRenderer.postMessage(AUDIO_PORT_CHANNEL, null, [port2])
      } catch (err) {
        closePortSafely(port2)
        console.error(
          '[asr-controller] Failed to transfer audio port to renderer:',
          err instanceof Error ? err.message : String(err)
        )
      }
      return
    }

    if (attachedRenderer?.isDestroyed()) {
      attachedRenderer = null
    }
    heldAudioPort2 = port2
  }

  const postControlRequest = (request: WorkerControlRequest): boolean => {
    if (!worker || stopping) {
      console.warn(`[asr-controller] Ignoring "${request.type}" because worker is not running`)
      return false
    }

    try {
      worker.postMessage(request)
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[asr-controller] Failed to send "${request.type}" to worker:`, message)
      errorRegistry.emit({ code: 'IPC_SEND_FAILED', message })
      return false
    }
  }

  const buildInitPayload = (override?: Partial<WorkerInitPayload>): WorkerInitPayload => {
    const wasmDir =
      override?.wasmDir ??
      lastInitPayload?.wasmDir ??
      options.wasmDir ??
      join(getResourcesRoot(), 'wasm')
    const modelsDir =
      override?.modelsDir ?? lastInitPayload?.modelsDir ?? options.modelsDir ?? getModelsDir()
    const threads =
      override?.threads ?? lastInitPayload?.threads ?? options.threads ?? DEFAULT_THREADS
    const defaultPackFile =
      override?.defaultPackFile ?? lastInitPayload?.defaultPackFile ?? options.defaultPackFile
    const enableTinyPar =
      override?.enableTinyPar ?? lastInitPayload?.enableTinyPar ?? options.enableTinyPar
    const enableTinyLid =
      override?.enableTinyLid ?? lastInitPayload?.enableTinyLid ?? options.enableTinyLid

    const payload: WorkerInitPayload = {
      wasmDir,
      modelsDir,
      threads
    }

    if (defaultPackFile !== undefined) payload.defaultPackFile = defaultPackFile
    if (enableTinyPar !== undefined) payload.enableTinyPar = enableTinyPar
    if (enableTinyLid !== undefined) payload.enableTinyLid = enableTinyLid

    return payload
  }

  const scheduleRespawn = (): void => {
    if (stopping || respawnTimer !== null || !lastInitPayload) {
      return
    }

    if (respawnAttempts >= MAX_RESPAWN_RETRIES) {
      const message = `ASR worker crashed ${MAX_RESPAWN_RETRIES} times; auto-recovery stopped`
      console.error(`[asr-controller] ${message}`)
      errorRegistry.emit({ code: 'RESPAWN_EXHAUSTED', message })
      return
    }

    respawnAttempts += 1
    const attempt = respawnAttempts
    const delayMs = RESPAWN_BASE_DELAY_MS * Math.pow(2, attempt - 1)
    const initPayload = { ...lastInitPayload }

    console.warn(
      `[asr-controller] Scheduling ASR worker respawn (attempt ${attempt}/${MAX_RESPAWN_RETRIES}) in ${delayMs}ms`
    )

    respawnTimer = setTimeout(() => {
      respawnTimer = null
      if (stopping || worker !== null) return
      void spawnAndInit(initPayload).catch((err) => {
        console.error(
          `[asr-controller] Respawn attempt ${attempt}/${MAX_RESPAWN_RETRIES} failed:`,
          err instanceof Error ? err.message : String(err)
        )
      })
    }, delayMs)
  }

  const handleWorkerMessage = (proc: UtilityProcess, rawMessage: unknown): void => {
    if (worker !== proc) return

    const response = parseWorkerResponse(rawMessage)
    if (!response) {
      console.warn('[asr-controller] Received unrecognized message from worker')
      return
    }

    switch (response.type) {
      case 'ready': {
        respawnAttempts = 0
        updateStatus({
          state: 'ready',
          mtEnabled: response.payload.mtEnabled,
          threads: response.payload.threads,
          loadedPack: response.payload.loadedPack,
          hasVad: response.payload.hasVad,
          hasTinyPar: response.payload.hasTinyPar,
          hasTinyLid: response.payload.hasTinyLid,
          warmupMs: response.payload.warmupMs,
          lastError: null
        })
        readyRegistry.emit(response.payload)
        settlePendingInitResolve(getStatus())
        break
      }

      case 'partial': {
        partialRegistry.emit(response.payload)
        break
      }

      case 'language_detected': {
        languageDetectedRegistry.emit(response.payload)
        break
      }

      case 'final': {
        finalRegistry.emit(response.payload)
        break
      }

      case 'error': {
        const formatted = `${response.payload.code}: ${response.payload.message}`
        errorRegistry.emit(response.payload)

        if (!response.payload.sessionId) {
          if (pendingInit || status.state === 'starting') {
            updateStatus({ state: 'error', lastError: formatted })
            settlePendingInitReject(new Error(formatted))
          } else {
            updateStatus({ lastError: formatted })
          }
        }
        break
      }

      case 'status': {
        updateStatus({
          loadedPack: response.payload.loadedPack,
          mtEnabled: response.payload.mtEnabled,
          threads: response.payload.threads,
          ...(typeof response.payload.hasVad === 'boolean'
            ? { hasVad: response.payload.hasVad }
            : {}),
          ...(typeof response.payload.hasTinyPar === 'boolean'
            ? { hasTinyPar: response.payload.hasTinyPar }
            : {}),
          ...(typeof response.payload.hasTinyLid === 'boolean'
            ? { hasTinyLid: response.payload.hasTinyLid }
            : {})
        })
        break
      }
    }
  }

  const spawnAndInit = (initPayload: WorkerInitPayload): Promise<AsrEngineStatus> => {
    lastInitPayload = { ...initPayload }
    clearRespawnTimer()
    suppressNextExitRespawn = false

    updateStatus({
      state: 'starting',
      threads: initPayload.threads,
      lastError: null
    })

    let proc: UtilityProcess
    try {
      proc = utilityProcess.fork(resolvedWorkerPath, [], {
        serviceName: WORKER_SERVICE_NAME
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[asr-controller] Failed to fork ASR worker:', message)
      updateStatus({ state: 'error', lastError: message })
      errorRegistry.emit({ code: 'WORKER_SPAWN_FAILED', message })
      return Promise.reject(err instanceof Error ? err : new Error(message))
    }

    worker = proc
    let fatalErrorDetail: string | null = null

    proc.on('message', (message: unknown) => {
      handleWorkerMessage(proc, message)
    })

    proc.on('error', (type, location) => {
      if (worker !== proc) return
      fatalErrorDetail = `ASR worker fatal error (${type}) at ${location}`
      console.error(`[asr-controller] ${fatalErrorDetail}`)
      errorRegistry.emit({ code: 'WORKER_FATAL', message: fatalErrorDetail })
    })

    proc.on('exit', (code) => {
      if (worker !== proc) return

      worker = null
      releaseHeldAudioPort()

      if (stopping) {
        return
      }

      const skipRespawn = suppressNextExitRespawn
      suppressNextExitRespawn = false

      const message = fatalErrorDetail ?? `ASR worker exited unexpectedly with code ${code}`
      console.error(`[asr-controller] ${message}`)

      updateStatus({
        state: 'error',
        loadedPack: null,
        lastError: message
      })
      errorRegistry.emit({ code: 'WORKER_EXITED', message })
      settlePendingInitReject(new Error(message))

      if (!skipRespawn) {
        scheduleRespawn()
      }
    })

    let resolveInit!: (value: AsrEngineStatus) => void
    let rejectInit!: (reason: Error) => void

    const promise = new Promise<AsrEngineStatus>((resolve, reject) => {
      resolveInit = resolve
      rejectInit = reject
    })

    const timer = setTimeout(() => {
      if (!pendingInit || pendingInit.promise !== promise) return
      const message = `ASR worker init timed out after ${DEFAULT_INIT_TIMEOUT_MS}ms`
      console.error(`[asr-controller] ${message}`)
      updateStatus({ state: 'error', lastError: message })
      errorRegistry.emit({ code: 'INIT_TIMEOUT', message })
      settlePendingInitReject(new Error(message))

      if (worker === proc) {
        suppressNextExitRespawn = true
        killProcessSafely(proc)
      }
    }, DEFAULT_INIT_TIMEOUT_MS)

    pendingInit = {
      promise,
      resolve: resolveInit,
      reject: rejectInit,
      timer
    }

    try {
      wireAudioChannelToWorker(proc)
      const initRequest: WorkerControlRequest = { type: 'init', payload: initPayload }
      proc.postMessage(initRequest)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[asr-controller] Failed to initialize ASR worker:', message)
      updateStatus({ state: 'error', lastError: message })
      errorRegistry.emit({ code: 'INIT_SEND_FAILED', message })
      settlePendingInitReject(err instanceof Error ? err : new Error(message))

      if (worker === proc) {
        suppressNextExitRespawn = true
        killProcessSafely(proc)
      }
    }

    return promise
  }

  const stop = async (): Promise<void> => {
    if (stopPromise) {
      return stopPromise
    }

    stopping = true
    clearRespawnTimer()
    releaseHeldAudioPort()
    settlePendingInitReject(new Error('ASR controller stopped before worker became ready'))

    const proc = worker
    if (!proc) {
      updateStatus({
        state: 'idle',
        loadedPack: null,
        warmupMs: 0,
        lastError: null
      })
      return
    }

    stopPromise = new Promise<void>((resolve) => {
      let settled = false
      let killTimer: ReturnType<typeof setTimeout> | null = null

      const finish = (): void => {
        if (settled) return
        settled = true
        if (killTimer !== null) {
          clearTimeout(killTimer)
          killTimer = null
        }
        proc.off('exit', onExit)
        if (worker === proc) {
          worker = null
        }
        updateStatus({
          state: 'idle',
          loadedPack: null,
          warmupMs: 0,
          lastError: null
        })
        stopPromise = null
        resolve()
      }

      const onExit = (): void => {
        finish()
      }

      proc.once('exit', onExit)

      killTimer = setTimeout(() => {
        killTimer = null
        console.warn(
          `[asr-controller] Worker did not exit within ${STOP_KILL_TIMEOUT_MS}ms; killing process`
        )
        if (!killProcessSafely(proc)) {
          finish()
        }
      }, STOP_KILL_TIMEOUT_MS)

      try {
        const shutdownRequest: WorkerControlRequest = { type: 'shutdown' }
        proc.postMessage(shutdownRequest)
      } catch {
        if (!killProcessSafely(proc)) {
          finish()
        }
      }
    })

    return stopPromise
  }

  const start = async (initOverride?: Partial<WorkerInitPayload>): Promise<AsrEngineStatus> => {
    if (stopPromise) {
      await stopPromise
    }

    if (pendingInit) {
      return pendingInit.promise
    }

    if (worker !== null) {
      if (status.state === 'ready' && !initOverride) {
        return getStatus()
      }
      await stop()
    }

    stopping = false
    respawnAttempts = 0
    const initPayload = buildInitPayload(initOverride)
    return spawnAndInit(initPayload)
  }

  const attachAudioRenderer = (webContents: WebContents): void => {
    if (webContents.isDestroyed()) {
      console.warn('[asr-controller] Cannot attach audio port to destroyed WebContents')
      return
    }

    attachedRenderer = webContents
    releaseHeldAudioPort()

    if (!worker || stopping) {
      return
    }

    const { port1, port2 } = new MessageChannelMain()
    try {
      worker.postMessage({ type: 'attach_audio_port' }, [port1])
      webContents.postMessage(AUDIO_PORT_CHANNEL, null, [port2])
    } catch (err) {
      closePortSafely(port1)
      closePortSafely(port2)
      console.error(
        '[asr-controller] Failed to attach audio channel to renderer:',
        err instanceof Error ? err.message : String(err)
      )
    }
  }

  const warmup = (packFile: string): void => {
    postControlRequest({ type: 'warmup', payload: { packFile } })
  }

  const startSession = (payload: WorkerStartSessionPayload): void => {
    postControlRequest({ type: 'start_session', payload })
  }

  const finishSession = (sessionId: string): void => {
    postControlRequest({ type: 'finish_session', payload: { sessionId } })
  }

  const cancelSession = (sessionId: string): void => {
    postControlRequest({ type: 'cancel_session', payload: { sessionId } })
  }

  const reloadModels = (modelsDir: string, packFile?: string): void => {
    if (lastInitPayload) {
      lastInitPayload = {
        ...lastInitPayload,
        modelsDir,
        ...(packFile !== undefined ? { defaultPackFile: packFile } : {})
      }
    }

    const payload = packFile !== undefined ? { modelsDir, packFile } : { modelsDir }
    postControlRequest({ type: 'reload_models', payload })
  }

  const isRunning = (): boolean => worker !== null && !stopping

  return {
    start,
    attachAudioRenderer,
    warmup,
    startSession,
    finishSession,
    cancelSession,
    reloadModels,
    getStatus,
    isRunning,
    stop,
    onReady: readyRegistry.subscribe,
    onPartial: partialRegistry.subscribe,
    onLanguageDetected: languageDetectedRegistry.subscribe,
    onFinal: finalRegistry.subscribe,
    onError: errorRegistry.subscribe,
    onStatusChange: statusChangeRegistry.subscribe
  }
}
