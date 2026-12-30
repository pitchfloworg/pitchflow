import { IPC_CHANNELS } from '@shared/constants/channels'
import type { PillAudioCommand } from '@shared/types/ipc'
import type { AudioPortChunkMessage } from '@shared/types/worker'
import { playStartChime, playStopChime } from './sound-chimes'

const WORKLET_PROCESSOR_NAME = 'pitchflow-capture-processor'
const WORKLET_RELATIVE_PATH = 'worklets/capture-worklet.js'
const MAX_PENDING_CHUNKS = 20

const BLUETOOTH_MIC_PATTERN = /airpods|bluetooth|hands-free|buds|wf-|wh-/i
const BUILTIN_MIC_PATTERN = /macbook|built-in|internal/i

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
  soundChimes?: boolean
  cancelled?: boolean
}

export interface AudioCaptureBridge {
  start: (cmd: PillAudioCommand) => Promise<AudioCaptureStartResult>
  stop: (opts?: AudioCaptureStopOptions) => Promise<void>
  dispose: () => void
}

interface ActiveCaptureResources {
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

async function resolveInputDeviceId(cmd: PillAudioCommand): Promise<string | undefined> {
  if (cmd.preferredDeviceId && cmd.preferredDeviceId.trim().length > 0) {
    return cmd.preferredDeviceId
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
    const devices = await navigator.mediaDevices.enumerateDevices()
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
        BUILTIN_MIC_PATTERN.test(device.label) &&
        !BLUETOOTH_MIC_PATTERN.test(device.label)
    )

    return builtInMic?.deviceId || undefined
  } catch {
    return undefined
  }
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
  let asrPort: MessagePort | null = null
  let activeResources: ActiveCaptureResources | null = null
  let activeToken = 0
  let disposed = false
  let seq = 0
  const pendingChunks: AudioPortChunkMessage[] = []

  const flushPendingChunks = (): void => {
    if (!asrPort || pendingChunks.length === 0) return
    while (pendingChunks.length > 0) {
      const next = pendingChunks.shift()
      if (!next) break
      try {
        asrPort.postMessage(next, [next.buffer])
      } catch {
        break
      }
    }
  }

  const sendPcmChunk = (chunk: AudioPortChunkMessage): void => {
    if (asrPort) {
      try {
        asrPort.postMessage(chunk, [chunk.buffer])
        return
      } catch {
        // Fall through to queue if port transfer temporarily fails
      }
    }

    if (pendingChunks.length >= MAX_PENDING_CHUNKS) {
      pendingChunks.shift()
    }
    pendingChunks.push(chunk)
  }

  const handleWindowMessage = (event: MessageEvent): void => {
    if (disposed) return
    const data = event.data
    if (!isRecord(data) || data.type !== IPC_CHANNELS.PILL_ASR_AUDIO_PORT) return
    const incomingPort = event.ports?.[0]
    if (!incomingPort) return

    if (asrPort && asrPort !== incomingPort) {
      try {
        asrPort.close()
      } catch {
        // Ignore close errors on replaced port
      }
    }

    asrPort = incomingPort
    if (typeof asrPort.start === 'function') {
      asrPort.start()
    }
    flushPendingChunks()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('message', handleWindowMessage)
  }

  const stop = async (opts?: AudioCaptureStopOptions): Promise<void> => {
    activeToken++
    const current = activeResources
    activeResources = null

    if (current) {
      await releaseResources(current)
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
      await stop()
    }

    const token = ++activeToken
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

      const resolvedDeviceId = await resolveInputDeviceId(cmd)
      if (token !== activeToken || disposed) {
        return { ok: false, error: 'Capture cancelled before microphone opened' }
      }

      const audioConstraints: MediaTrackConstraints = {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        ...(resolvedDeviceId ? { deviceId: { ideal: resolvedDeviceId } } : {})
      }

      stream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: false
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
        if (token !== activeToken || disposed) return
        const msg = event.data
        if (!isRecord(msg) || typeof msg.type !== 'string') return

        if (msg.type === 'meter') {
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

    if (typeof window !== 'undefined') {
      window.removeEventListener('message', handleWindowMessage)
    }

    pendingChunks.length = 0
    void stop()

    if (asrPort) {
      try {
        asrPort.close()
      } catch {
        // Ignore close errors during disposal
      }
      asrPort = null
    }
  }

  return {
    start,
    stop,
    dispose
  }
}
