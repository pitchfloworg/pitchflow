export interface AudioInputDeviceLike {
  readonly kind: string
  readonly deviceId: string
  readonly label: string
}

export interface MediaDevicesLike<TStream = unknown> {
  getUserMedia: (constraints: {
    audio: boolean | Record<string, unknown>
    video: boolean
  }) => Promise<TStream>
  enumerateDevices?: () => Promise<ReadonlyArray<AudioInputDeviceLike>>
}

export interface AcquireAudioStreamOptions {
  resolvedDeviceId?: string
  windowsPlatform: boolean
  enumerateTimeoutMs?: number
  onDevicesEnumerated?: (devices: ReadonlyArray<AudioInputDeviceLike>) => void
}

const DEFAULT_FALLBACK_ENUM_TIMEOUT_MS = 1000

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function getErrorName(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'name' in err && typeof err.name === 'string') {
    return err.name
  }
  return ''
}

export function isRetryableAudioDeviceError(err: unknown): boolean {
  const name = getErrorName(err)
  if (
    name === 'NotFoundError' ||
    name === 'OverconstrainedError' ||
    name === 'NotReadableError' ||
    name === 'AbortError'
  ) {
    return true
  }
  return /requested device not found|device not found|could not start audio source|overconstrained/i.test(
    toErrorMessage(err)
  )
}

export function isNotFoundAudioError(err: unknown): boolean {
  if (getErrorName(err) === 'NotFoundError') return true
  return /requested device not found|device not found/i.test(toErrorMessage(err))
}

async function enumerateFreshAudioInputs<TStream>(
  mediaDevices: MediaDevicesLike<TStream>,
  timeoutMs: number,
  onDevicesEnumerated?: (devices: ReadonlyArray<AudioInputDeviceLike>) => void
): Promise<AudioInputDeviceLike[]> {
  if (typeof mediaDevices.enumerateDevices !== 'function') {
    return []
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<ReadonlyArray<AudioInputDeviceLike>>((resolve) => {
      timer = setTimeout(() => resolve([]), timeoutMs)
    })
    const devices = await Promise.race([mediaDevices.enumerateDevices(), timeout])
    if (devices.length > 0) {
      onDevicesEnumerated?.(devices)
    }
    return devices.filter((device) => device.kind === 'audioinput')
  } catch {
    return []
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function acquireAudioStream<TStream>(
  mediaDevices: MediaDevicesLike<TStream>,
  options: AcquireAudioStreamOptions
): Promise<TStream> {
  const {
    resolvedDeviceId,
    windowsPlatform,
    enumerateTimeoutMs = DEFAULT_FALLBACK_ENUM_TIMEOUT_MS,
    onDevicesEnumerated
  } = options

  // Tier 1: Primary capture constraints.
  // Keep macOS identical (channelCount: 1). On Windows WASAPI, omit channelCount: 1 because
  // stereo-only microphone arrays (Realtek / Intel SST / USB mics) can reject mono raw streams,
  // and our AudioWorkletNode + capture-worklet.js already downmixes all channels to 16kHz mono.
  const primaryAudioConstraints: Record<string, unknown> = {
    ...(windowsPlatform ? {} : { channelCount: 1 }),
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    ...(resolvedDeviceId ? { deviceId: { ideal: resolvedDeviceId } } : {})
  }

  try {
    return await mediaDevices.getUserMedia({
      audio: primaryAudioConstraints,
      video: false
    })
  } catch (err) {
    if (!isRetryableAudioDeviceError(err)) {
      throw err
    }
  }

  // Tier 2: Raw default device without deviceId or channelCount constraints.
  if (resolvedDeviceId || !windowsPlatform) {
    try {
      return await mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        },
        video: false
      })
    } catch (err) {
      if (!isRetryableAudioDeviceError(err)) {
        throw err
      }
    }
  }

  // Tier 3: Bare default audio — lets Chromium's Audio Processing Module negotiate
  // native Windows WASAPI sample rate & channel layout automatically.
  let lastError: unknown
  try {
    return await mediaDevices.getUserMedia({
      audio: true,
      video: false
    })
  } catch (err) {
    lastError = err
    if (!isRetryableAudioDeviceError(err)) {
      throw err
    }
  }

  // Tier 4: Fresh device scan — handles Windows systems where the OS "Default" recording
  // endpoint is disconnected/disabled/Bluetooth A2DP-only while another working mic exists.
  const audioInputs = await enumerateFreshAudioInputs(
    mediaDevices,
    enumerateTimeoutMs,
    onDevicesEnumerated
  )
  const concreteIds: string[] = []
  let hasCommunications = false
  const seen = new Set<string>()
  for (const device of audioInputs) {
    const id = device.deviceId
    if (!id || id === 'default' || seen.has(id)) continue
    seen.add(id)
    if (id === 'communications') {
      hasCommunications = true
    } else {
      concreteIds.push(id)
    }
  }
  if (hasCommunications) {
    concreteIds.push('communications')
  }

  for (const candidateId of concreteIds) {
    try {
      return await mediaDevices.getUserMedia({
        audio: { deviceId: { exact: candidateId } },
        video: false
      })
    } catch (err) {
      lastError = err
    }
  }

  if (windowsPlatform && isNotFoundAudioError(lastError)) {
    throw new Error(
      audioInputs.length === 0
        ? 'No mic detected — check Windows Privacy → Microphone & Sound'
        : 'Mic unavailable — check Windows Privacy → Microphone'
    )
  }

  throw lastError
}
