import { IPC_CHANNELS } from '@shared/constants/channels'
import type { PillAudioCommand } from '@shared/types/ipc'
import type { AudioPortChunkMessage, AudioPortEosMessage } from '@shared/types/worker'
import { acquireAudioStream } from '@shared/utils/audio-stream'
import { playStartChime, playStopChime } from './sound-chimes'

const WORKLET_PROCESSOR_NAME = 'pitchflow-capture-processor'
const WORKLET_RELATIVE_PATH = 'worklets/capture-worklet.js'
const MAX_PENDING_CHUNKS = 30
const WORKLET_FLUSH_TIMEOUT_MS = 65
const DEVICE_ENUM_TIMEOUT_MS = 250
const DEVICE_CACHE_TTL_MS = 10_000

const BLUETOOTH_MIC_PATTERN = /airpods|bluetooth|hands-free|buds|wf-|wh-/i
const BUILTIN_MIC_PATTERN =
  /macbook|built-in|internal|microphone array|realtek|intel.*smart sound|conexant|synaptics|amd audio/i
const FALLBACK_ENUM_TIMEOUT_MS = 1000

const isWindowsRuntime = (): boolean =>
  typeof window !== 'undefined' && window.pitchflowPill?.platform === 'win32'

let cachedAudioDevices: { devices: MediaDeviceInfo[]; expiresAt: number } | null = null
let deviceChangeListenerAttached = false

function ensureDeviceChangeInvalidation(): void {
  if (deviceChangeListenerAttached) return
  if (
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.addEventListener === 'function'
  ) {
    deviceChangeListenerAttached = true
    navigator.mediaDevices.addEventListener('devicechange', () => {
      cachedAudioDevices = null
    })
  }
}

export interface AudioCaptureBridgeOptions {
  onLevels?: (levels: number[], rms: number, whisperActive: boolean) => void
  onError?: (err: string) => void
}

export interface AudioCaptureStartResult {
  ok: boolean
  deviceLabel?: string
  error?: string
}

export interface AudioCaptureStopOptions {
  sessionId?: string
  soundChimes?: boolean
  cancelled?: boolean
}

export interface AudioCaptureBridge {
  start: (cmd: PillAudioCommand) => Promise<AudioCaptureStartResult>
  stop: (opts?: AudioCaptureStopOptions) => Promise<void>
  dispose: () => void
}

interface ActiveCaptureResources {
  sessionId?: string
  stream: MediaStream
  audioCtx: AudioContext
  sourceNode: MediaStreamAudioSourceNode
  workletNode: AudioWorkletNode
  silentGain: GainNode
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// Module-level singleton MessagePort receiver so the transferred port from preload/pill.ts
// is captured immediately on load (even before React mounts) and survives StrictMode remounts.
let sharedAsrPort: MessagePort | null = null
const portSubscribers = new Set<(port: MessagePort) => void>()

function handleGlobalPortMessage(event: MessageEvent): void {
  const data = event.data
  if (!isRecord(data) || data.type !== IPC_CHANNELS.PILL_ASR_AUDIO_PORT) return
  const incomingPort = event.ports?.[0]
  if (!incomingPort) return

  if (sharedAsrPort && sharedAsrPort !== incomingPort) {
    try {
      sharedAsrPort.close()
    } catch {
      // Ignore close errors on replaced port
    }
  }

  sharedAsrPort = incomingPort
  if (typeof sharedAsrPort.start === 'function') {
    sharedAsrPort.start()
  }

  for (const subscriber of portSubscribers) {
    try {
      subscriber(incomingPort)
    } catch {
      // Ignore subscriber errors
    }
  }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('message', handleGlobalPortMessage)
}

function resolveWorkletUrl(): string {
  if (typeof window !== 'undefined' && window.location?.href) {
    try {
      return new URL(WORKLET_RELATIVE_PATH, window.location.href).href
    } catch {
      return WORKLET_RELATIVE_PATH
    }
  }
  return WORKLET_RELATIVE_PATH
}

async function enumerateAudioInputsFast(): Promise<MediaDeviceInfo[] | null> {
  ensureDeviceChangeInvalidation()
  const now = Date.now()
  if (cachedAudioDevices && now < cachedAudioDevices.expiresAt) {
    return cachedAudioDevices.devices
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // enumerateDevices can stall for seconds when Bluetooth audio devices are
    // around — never let the AirPods heuristic delay capture startup.
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), DEVICE_ENUM_TIMEOUT_MS)
    })
    const devices = await Promise.race([navigator.mediaDevices.enumerateDevices(), timeout])
    if (devices) {
      cachedAudioDevices = { devices, expiresAt: Date.now() + DEVICE_CACHE_TTL_MS }
    }
    return devices
  } catch {
    return null
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function resolveInputDeviceId(
  cmd: PillAudioCommand,
  windowsPlatform: boolean
): Promise<string | undefined> {
  if (cmd.preferredDeviceId && cmd.preferredDeviceId.trim().length > 0) {
    const preferred = cmd.preferredDeviceId.trim()
    if (!windowsPlatform) {
      return preferred
    }
    // Packaged Electron loads index.html and pill.html via file:// opaque origins, so a
    // deviceId saved in Dashboard may not exist in Pill's enumerateDevices() salt.
    const devices = await enumerateAudioInputsFast()
    if (!devices) return preferred
    const matchesPillDevice = devices.some(
      (device) => device.kind === 'audioinput' && device.deviceId === preferred
    )
    return matchesPillDevice ? preferred : undefined
  }

  if (cmd.smartAirpodsFallback === false) {
    return undefined
  }

  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.enumerateDevices !== 'function'
  ) {
    return undefined
  }

  try {
    const devices = await enumerateAudioInputsFast()
    if (!devices) return undefined
    const audioInputs = devices.filter((device) => device.kind === 'audioinput')
    if (audioInputs.length === 0) return undefined

    const defaultDevice =
      audioInputs.find((device) => device.deviceId === 'default') ?? audioInputs[0]
    if (!defaultDevice || !BLUETOOTH_MIC_PATTERN.test(defaultDevice.label)) {
      return undefined
    }

    const builtInMic = audioInputs.find(
      (device) =>
        device.deviceId !== 'default' &&
        device.deviceId !== 'communications' &&
        BUILTIN_MIC_PATTERN.test(device.label) &&
        !BLUETOOTH_MIC_PATTERN.test(device.label)
    )

    return builtInMic?.deviceId || undefined
  } catch {
    return undefined
  }
}

async function flushWorkletNode(workletNode: AudioWorkletNode): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const done = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }

    const timer = setTimeout(done, WORKLET_FLUSH_TIMEOUT_MS)
    const previousHandler = workletNode.port.onmessage

    workletNode.port.onmessage = (event: MessageEvent) => {
      const msg = event.data
      if (isRecord(msg) && msg.type === 'flushed') {
        done()
        return
      }
      if (typeof previousHandler === 'function') {
        previousHandler.call(workletNode.port, event)
      }
    }

    try {
      workletNode.port.postMessage({ type: 'flush' })
    } catch {
      done()
    }
  })
}

async function releaseResources(resources: Partial<ActiveCaptureResources>): Promise<void> {
  if (resources.workletNode) {
    try {
      resources.workletNode.port.onmessage = null
      resources.workletNode.disconnect()
    } catch {
      // Ignore disconnect errors during teardown
    }
  }

  if (resources.sourceNode) {
    try {
      resources.sourceNode.disconnect()
    } catch {
      // Ignore disconnect errors during teardown
    }
  }

  if (resources.silentGain) {
    try {
      resources.silentGain.disconnect()
    } catch {
      // Ignore disconnect errors during teardown
    }
  }

  if (resources.stream) {
    for (const track of resources.stream.getTracks()) {
      try {
        track.stop()
      } catch {
        // Ignore track stop errors during teardown
      }
    }
  }

  if (resources.audioCtx && resources.audioCtx.state !== 'closed') {
    try {
      await resources.audioCtx.close()
    } catch {
      // Ignore AudioContext close errors during teardown
    }
  }
}

export function createAudioCaptureBridge(options?: AudioCaptureBridgeOptions): AudioCaptureBridge {
  let asrPort: MessagePort | null = sharedAsrPort
  let activeResources: ActiveCaptureResources | null = null
  let activeSessionId: string | undefined
  let activeToken = 0
  let disposed = false
  let seq = 0
  const pendingChunks: AudioPortChunkMessage[] = []

  // NOTE: chunks are posted WITHOUT a transfer list (structured clone, ~6.4 KB per
  // 100 ms chunk). Transferring the ArrayBuffer from a sandboxed renderer to the
  // utilityProcess MessagePort silently drops the entire message on Electron 45
  // (verified: plain posts arrive, transfer posts vanish with no error).
  const flushPendingChunks = (): void => {
    const port = asrPort ?? sharedAsrPort
    if (!port || pendingChunks.length === 0) return
    asrPort = port
    while (pendingChunks.length > 0) {
      const next = pendingChunks.shift()
      if (!next) break
      try {
        port.postMessage(next)
      } catch {
        break
      }
    }
  }

  const sendPcmChunk = (chunk: AudioPortChunkMessage): void => {
    const port = asrPort ?? sharedAsrPort
    if (port) {
      asrPort = port
      try {
        port.postMessage(chunk)
        return
      } catch {
        // Fall through to queue if port post temporarily fails
      }
    }

    if (pendingChunks.length >= MAX_PENDING_CHUNKS) {
      pendingChunks.shift()
    }
    pendingChunks.push(chunk)
  }

  const sendEosMarker = (sessionId?: string): void => {
    flushPendingChunks()
    const port = asrPort ?? sharedAsrPort
    if (!port) return
    asrPort = port
    const eos: AudioPortEosMessage = {
      type: 'eos',
      ...(sessionId !== undefined ? { sessionId } : {})
    }
    try {
      port.postMessage(eos)
    } catch {
      // Ignore EOS post error if port is already closed
    }
  }

  const onPortReady = (port: MessagePort): void => {
    if (disposed) return
    asrPort = port
    flushPendingChunks()
  }

  portSubscribers.add(onPortReady)

  const stop = async (opts?: AudioCaptureStopOptions): Promise<void> => {
    // Ignore stale stop commands from a previous session (e.g., Tap 1 release arriving
    // after Tap 2 already started a new hands-free session).
    if (
      opts?.sessionId &&
      activeSessionId &&
      opts.sessionId !== activeSessionId
    ) {
      return
    }

    const stoppedSessionId = opts?.sessionId ?? activeSessionId
    activeSessionId = undefined
    activeToken++
    const current = activeResources
    activeResources = null

    if (current) {
      if (!opts?.cancelled) {
        await flushWorkletNode(current.workletNode)
        sendEosMarker(stoppedSessionId)
      }
      await releaseResources(current)
    } else if (!opts?.cancelled && stoppedSessionId) {
      sendEosMarker(stoppedSessionId)
    }

    if (opts?.soundChimes && !opts.cancelled) {
      playStopChime()
    }
  }

  const start = async (cmd: PillAudioCommand): Promise<AudioCaptureStartResult> => {
    if (disposed) {
      return { ok: false, error: 'Audio capture bridge has been disposed' }
    }

    if (activeResources) {
      await stop({ cancelled: true })
    }

    const token = ++activeToken
    activeSessionId = cmd.sessionId
    seq = 0
    pendingChunks.length = 0

    let stream: MediaStream | undefined
    let audioCtx: AudioContext | undefined
    let sourceNode: MediaStreamAudioSourceNode | undefined
    let workletNode: AudioWorkletNode | undefined
    let silentGain: GainNode | undefined

    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        throw new Error('Microphone capture API (getUserMedia) is unavailable')
      }

      const windowsPlatform = isWindowsRuntime()
      const resolvedDeviceId = await resolveInputDeviceId(cmd, windowsPlatform)
      if (token !== activeToken || disposed) {
        return { ok: false, error: 'Capture cancelled before microphone opened' }
      }

      stream = await acquireAudioStream(navigator.mediaDevices, {
        resolvedDeviceId,
        windowsPlatform,
        enumerateTimeoutMs: FALLBACK_ENUM_TIMEOUT_MS,
        onDevicesEnumerated: (devices) => {
          cachedAudioDevices = {
            devices: devices as MediaDeviceInfo[],
            expiresAt: Date.now() + DEVICE_CACHE_TTL_MS
          }
        }
      })

      if (token !== activeToken || disposed) {
        await releaseResources({ stream })
        return { ok: false, error: 'Capture cancelled during microphone startup' }
      }

      const AudioCtx = window.AudioContext
      if (typeof AudioCtx !== 'function') {
        throw new Error('Web Audio API (AudioContext) is unavailable')
      }

      audioCtx = new AudioCtx()
      if (!audioCtx.audioWorklet || typeof audioCtx.audioWorklet.addModule !== 'function') {
        throw new Error('AudioWorklet API is unavailable in this environment')
      }

      await audioCtx.audioWorklet.addModule(resolveWorkletUrl())
      if (token !== activeToken || disposed) {
        await releaseResources({ stream, audioCtx })
        return { ok: false, error: 'Capture cancelled while loading audio worklet' }
      }

      sourceNode = audioCtx.createMediaStreamSource(stream)
      workletNode = new AudioWorkletNode(audioCtx, WORKLET_PROCESSOR_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        channelCountMode: 'explicit'
      })
      silentGain = audioCtx.createGain()
      silentGain.gain.value = 0

      workletNode.port.onmessage = (event: MessageEvent) => {
        if (disposed) return
        const msg = event.data
        if (!isRecord(msg) || typeof msg.type !== 'string') return

        if (msg.type === 'meter') {
          if (token !== activeToken) return
          if (
            Array.isArray(msg.levels) &&
            typeof msg.rms === 'number' &&
            typeof msg.whisperActive === 'boolean'
          ) {
            options?.onLevels?.(msg.levels as number[], msg.rms, msg.whisperActive)
          }
          return
        }

        if (
          msg.type === 'pcm' &&
          msg.buffer instanceof ArrayBuffer &&
          typeof msg.rms === 'number'
        ) {
          // Allow flushed tail PCM chunk during stop() to still reach TinyASR!
          const chunk: AudioPortChunkMessage = {
            type: 'pcm',
            ...(cmd.sessionId !== undefined ? { sessionId: cmd.sessionId } : {}),
            seq: seq++,
            rms: msg.rms,
            whisperActive: Boolean(msg.whisperActive),
            buffer: msg.buffer
          }
          sendPcmChunk(chunk)
        }
      }

      workletNode.port.postMessage({
        type: 'config',
        whisperMode: cmd.whisperMode ?? 'auto'
      })

      sourceNode.connect(workletNode)
      workletNode.connect(silentGain)
      silentGain.connect(audioCtx.destination)

      if (audioCtx.state === 'suspended') {
        await audioCtx.resume()
      }

      if (token !== activeToken || disposed) {
        await releaseResources({ stream, audioCtx, sourceNode, workletNode, silentGain })
        return { ok: false, error: 'Capture cancelled while starting audio context' }
      }

      activeResources = {
        sessionId: cmd.sessionId,
        stream,
        audioCtx,
        sourceNode,
        workletNode,
        silentGain
      }

      if (cmd.soundChimes) {
        playStartChime()
      }

      const trackLabel = stream.getAudioTracks()[0]?.label
      return {
        ok: true,
        ...(trackLabel ? { deviceLabel: trackLabel } : {})
      }
    } catch (err) {
      await releaseResources({ stream, audioCtx, sourceNode, workletNode, silentGain })
      const message = toErrorMessage(err)
      options?.onError?.(message)
      return { ok: false, error: message }
    }
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true

    portSubscribers.delete(onPortReady)
    pendingChunks.length = 0
    void stop({ cancelled: true })
    // Never close sharedAsrPort on React StrictMode cleanup — it belongs to the window
    // lifetime and is replaced automatically whenever main transfers a new port.
    asrPort = null
  }

  return {
    start,
    stop,
    dispose
  }
}
