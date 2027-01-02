import { execFile, spawn } from 'node:child_process'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type {
  KeyHookCommand,
  KeyHookConfig,
  KeyHookEvent,
  KeyHookPermissionStatus
} from '@shared/types/native'
import { getBinPath } from '../utils/paths'

const MAX_RESTART_RETRIES = 5
const BASE_RESTART_DELAY_MS = 500
const HEALTHY_RUN_RESET_MS = 5000
const STOP_KILL_TIMEOUT_MS = 1000
const CHECK_PERMISSIONS_TIMEOUT_MS = 3000
const DEFAULT_PERMISSION_WATCH_MS = 2000

export interface KeyHookBridgeOptions {
  binPath?: string
  permissionWatchMs?: number
  onEvent?: (ev: KeyHookEvent) => void
  onError?: (err: Error) => void
}

export interface KeyHookRecordingStateOptions {
  handsFree?: boolean
  clearHandsFree?: boolean
}

export interface KeyHookBridge {
  start: () => void
  stop: () => Promise<void>
  restart: () => Promise<void>
  refreshTaps: () => void
  configure: (cfg: KeyHookConfig) => void
  setRecordingState: (isRecording: boolean, opts?: KeyHookRecordingStateOptions) => void
  checkPermissions: () => Promise<KeyHookPermissionStatus>
  onEvent: (listener: (ev: KeyHookEvent) => void) => () => void
  isRunning: () => boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseKeyHookEvent(line: string): KeyHookEvent | null {
  const trimmed = line.trim()
  if (trimmed.length === 0) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }

  if (!isRecord(parsed) || typeof parsed.event !== 'string') {
    return null
  }

  const ts = typeof parsed.ts === 'number' ? parsed.ts : Date.now()

  switch (parsed.event) {
    case 'ready':
      if (typeof parsed.hotkey === 'string') {
        return { event: 'ready', hotkey: parsed.hotkey, ts }
      }
      return null

    case 'permission_denied':
    case 'permission_granted':
    case 'permissions':
      return {
        event: parsed.event,
        accessibility: Boolean(parsed.accessibility),
        inputMonitoring: Boolean(parsed.inputMonitoring),
        ts
      }

    case 'hotkey_down':
      if (typeof parsed.hotkey === 'string') {
        return { event: 'hotkey_down', hotkey: parsed.hotkey, ts }
      }
      return null

    case 'hotkey_up':
      if (typeof parsed.hotkey === 'string' && typeof parsed.durationMs === 'number') {
        return { event: 'hotkey_up', hotkey: parsed.hotkey, durationMs: parsed.durationMs, ts }
      }
      return null

    case 'hotkey_cancel':
      if (parsed.reason === 'chord' || parsed.reason === 'escape') {
        return { event: 'hotkey_cancel', reason: parsed.reason, ts }
      }
      return null

    case 'handsfree_toggle':
      if (typeof parsed.active === 'boolean' && typeof parsed.hotkey === 'string') {
        return {
          event: 'handsfree_toggle',
          active: parsed.active,
          hotkey: parsed.hotkey,
          ts
        }
      }
      return null

    case 'cancel':
      if (parsed.reason === 'escape') {
        return { event: 'cancel', reason: 'escape', ts }
      }
      return null

    case 'tap_reenabled':
      if (
        parsed.tap === 'flags' ||
        parsed.tap === 'key' ||
        parsed.tap === 'watchdog' ||
        parsed.tap === 'wake_reinstall' ||
        parsed.tap === 'watchdog_reinstall'
      ) {
        return { event: 'tap_reenabled', tap: parsed.tap, ts }
      }
      return null

    default:
      return null
  }
}

export function createKeyHookBridge(options: KeyHookBridgeOptions = {}): KeyHookBridge {
  const listeners = new Set<(ev: KeyHookEvent) => void>()
  if (options.onEvent) {
    listeners.add(options.onEvent)
  }

  const permissionWatchMs = options.permissionWatchMs ?? DEFAULT_PERMISSION_WATCH_MS

  let child: ChildProcessWithoutNullStreams | null = null
  let stopping = false
  let restartAttempts = 0
  let restartTimer: ReturnType<typeof setTimeout> | null = null
  let healthyTimer: ReturnType<typeof setTimeout> | null = null
  let permissionWatchTimer: ReturnType<typeof setInterval> | null = null
  let awaitingPermission = false
  let permissionCheckInFlight = false
  let restartingForPermission = false
  let lastConfig: KeyHookConfig | null = null
  let lastRecordingState = false

  const resolveBinPath = (): string => options.binPath ?? getBinPath('pitchflow-key-hook')

  const emitError = (err: Error): void => {
    options.onError?.(err)
  }

  const stopPermissionWatch = (): void => {
    if (permissionWatchTimer !== null) {
      clearInterval(permissionWatchTimer)
      permissionWatchTimer = null
    }
  }

  const clearTimers = (): void => {
    if (restartTimer !== null) {
      clearTimeout(restartTimer)
      restartTimer = null
    }
    if (healthyTimer !== null) {
      clearTimeout(healthyTimer)
      healthyTimer = null
    }
    stopPermissionWatch()
  }

  const sendCommand = (command: KeyHookCommand): boolean => {
    if (!child || child.killed || child.exitCode !== null || !child.stdin.writable) {
      return false
    }
    try {
      child.stdin.write(`${JSON.stringify(command)}\n`)
      return true
    } catch (err) {
      emitError(err instanceof Error ? err : new Error(String(err)))
      return false
    }
  }

  const terminateChildProcess = (proc: ChildProcessWithoutNullStreams): Promise<void> => {
    if (proc.exitCode !== null) {
      if (child === proc) {
        child = null
      }
      return Promise.resolve()
    }

    return new Promise((resolve) => {
      let settled = false
      const finish = (): void => {
        if (settled) return
        settled = true
        clearTimeout(killTimer)
        if (child === proc) {
          child = null
        }
        resolve()
      }

      const killTimer = setTimeout(() => {
        try {
          proc.kill('SIGKILL')
        } catch {
          // Process already terminated.
        }
        finish()
      }, STOP_KILL_TIMEOUT_MS)

      proc.once('exit', finish)

      try {
        if (proc.stdin.writable) {
          proc.stdin.write(`${JSON.stringify({ cmd: 'quit' })}\n`)
          proc.stdin.end()
        } else {
          proc.kill('SIGTERM')
        }
      } catch {
        try {
          proc.kill('SIGTERM')
        } catch {
          finish()
        }
      }
    })
  }

  const startPermissionWatch = (): void => {
    if (stopping || permissionWatchTimer !== null || permissionWatchMs <= 0) {
      return
    }
    permissionWatchTimer = setInterval(() => {
      if (stopping || !awaitingPermission || permissionCheckInFlight || restartingForPermission) {
        return
      }
      void checkPermissions()
    }, permissionWatchMs)
  }

  const emitEvent = (ev: KeyHookEvent): void => {
    if (ev.event === 'ready') {
      restartAttempts = 0
      awaitingPermission = false
      stopPermissionWatch()
    } else if (ev.event === 'permission_granted') {
      awaitingPermission = false
      stopPermissionWatch()
    } else if (ev.event === 'permission_denied') {
      awaitingPermission = true
      startPermissionWatch()
    }
    for (const listener of listeners) {
      try {
        listener(ev)
      } catch (err) {
        emitError(err instanceof Error ? err : new Error(String(err)))
      }
    }
  }

  const scheduleRestart = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
    if (stopping) return
    if (restartAttempts >= MAX_RESTART_RETRIES) {
      emitError(
        new Error(
          `pitchflow-key-hook exited unexpectedly (code=${String(exitCode)}, signal=${String(signal)}); max restart attempts (${MAX_RESTART_RETRIES}) reached`
        )
      )
      return
    }

    restartAttempts += 1
    const delayMs = BASE_RESTART_DELAY_MS * Math.pow(2, restartAttempts - 1)
    restartTimer = setTimeout(() => {
      restartTimer = null
      if (!stopping) {
        spawnHelper()
      }
    }, delayMs)
  }

  const spawnHelper = (): void => {
    if (child !== null && child.exitCode === null && !child.killed) {
      return
    }

    const binPath = resolveBinPath()
    let proc: ChildProcessWithoutNullStreams
    try {
      proc = spawn(binPath, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    } catch (err) {
      emitError(err instanceof Error ? err : new Error(String(err)))
      scheduleRestart(null, null)
      return
    }

    child = proc
    let stdoutBuffer = ''
    let stderrBuffer = ''

    proc.stdin.on('error', (err) => {
      if (!stopping) {
        emitError(err)
      }
    })

    proc.stdout.setEncoding('utf8')
    proc.stdout.on('data', (chunk: string) => {
      if (child !== proc) return
      stdoutBuffer += chunk
      let newlineIdx = stdoutBuffer.indexOf('\n')
      while (newlineIdx !== -1) {
        const line = stdoutBuffer.slice(0, newlineIdx).replace(/\r$/, '')
        stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1)

        if (line.trim().length > 0) {
          const parsed = parseKeyHookEvent(line)
          if (parsed) {
            emitEvent(parsed)
          } else {
            emitError(new Error(`pitchflow-key-hook emitted unparseable JSON line: ${line}`))
          }
        }
        newlineIdx = stdoutBuffer.indexOf('\n')
      }
    })

    proc.stderr.setEncoding('utf8')
    proc.stderr.on('data', (chunk: string) => {
      stderrBuffer += chunk
    })

    proc.on('error', (err) => {
      const wasCurrentChild = child === proc
      if (wasCurrentChild) {
        child = null
        clearTimers()
      }
      emitError(err)
      if (!stopping && !restartingForPermission && wasCurrentChild) {
        scheduleRestart(null, null)
      }
    })

    proc.on('exit', (code, signal) => {
      const wasCurrentChild = child === proc
      if (wasCurrentChild) {
        child = null
        if (healthyTimer !== null) {
          clearTimeout(healthyTimer)
          healthyTimer = null
        }
      }

      if (wasCurrentChild && stdoutBuffer.trim().length > 0) {
        const trailing = parseKeyHookEvent(stdoutBuffer)
        if (trailing) {
          emitEvent(trailing)
        }
        stdoutBuffer = ''
      }

      if (!stopping && !restartingForPermission && wasCurrentChild && (code !== 0 || signal !== null)) {
        const detail = stderrBuffer.trim()
        if (detail.length > 0) {
          emitError(new Error(`pitchflow-key-hook stderr: ${detail}`))
        }
        scheduleRestart(code, signal)
      }
    })

    healthyTimer = setTimeout(() => {
      healthyTimer = null
      if (child === proc && proc.exitCode === null && !proc.killed) {
        restartAttempts = 0
      }
    }, HEALTHY_RUN_RESET_MS)

    if (lastConfig) {
      sendCommand({ cmd: 'configure', ...lastConfig })
    }
    if (lastRecordingState) {
      sendCommand({ cmd: 'set_recording_state', isRecording: true })
    }
  }

  const restart = async (): Promise<void> => {
    if (stopping || restartingForPermission) {
      return
    }
    restartingForPermission = true
    awaitingPermission = false
    clearTimers()

    const prevChild = child
    child = null
    try {
      if (prevChild) {
        await terminateChildProcess(prevChild)
      }
    } finally {
      restartingForPermission = false
    }

    if (!stopping) {
      restartAttempts = 0
      spawnHelper()
    }
  }

  const start = (): void => {
    stopping = false
    if (restartTimer !== null) {
      clearTimeout(restartTimer)
      restartTimer = null
    }
    spawnHelper()
  }

  const stop = (): Promise<void> => {
    stopping = true
    awaitingPermission = false
    clearTimers()

    const proc = child
    if (!proc || proc.exitCode !== null) {
      child = null
      return Promise.resolve()
    }

    return terminateChildProcess(proc)
  }

  const configure = (cfg: KeyHookConfig): void => {
    lastConfig = { ...cfg }
    sendCommand({ cmd: 'configure', ...cfg })
  }

  const setRecordingState = (
    isRecording: boolean,
    opts?: KeyHookRecordingStateOptions
  ): void => {
    lastRecordingState = isRecording
    sendCommand({
      cmd: 'set_recording_state',
      isRecording,
      ...(typeof opts?.handsFree === 'boolean' ? { handsFree: opts.handsFree } : {}),
      ...(typeof opts?.clearHandsFree === 'boolean'
        ? { clearHandsFree: opts.clearHandsFree }
        : {})
    })
  }

  const checkPermissions = (): Promise<KeyHookPermissionStatus> => {
    const binPath = resolveBinPath()
    permissionCheckInFlight = true

    return new Promise((resolve) => {
      execFile(
        binPath,
        ['--check-only'],
        { timeout: CHECK_PERMISSIONS_TIMEOUT_MS, encoding: 'utf8', windowsHide: true },
        (err, stdout) => {
          permissionCheckInFlight = false
          let status: KeyHookPermissionStatus = { accessibility: false, inputMonitoring: false }

          if (err) {
            emitError(err instanceof Error ? err : new Error(String(err)))
            resolve(status)
            return
          }

          const firstLine = stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .find((l) => l.length > 0)

          if (firstLine) {
            try {
              const parsed: unknown = JSON.parse(firstLine)
              if (isRecord(parsed)) {
                status = {
                  accessibility: Boolean(parsed.accessibility),
                  inputMonitoring: Boolean(parsed.inputMonitoring)
                }
              }
            } catch (parseErr) {
              emitError(parseErr instanceof Error ? parseErr : new Error(String(parseErr)))
            }
          }

          // macOS caches AXIsProcessTrusted() per-process; when a helper started before
          // Accessibility was granted, respawn it immediately once a fresh --check-only sees trust.
          if (status.accessibility && awaitingPermission && !stopping && !restartingForPermission) {
            void restart()
          }

          resolve(status)
        }
      )
    })
  }

  const onEvent = (listener: (ev: KeyHookEvent) => void): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const isRunning = (): boolean => child !== null && child.exitCode === null && !child.killed

  const refreshTaps = (): void => {
    if (stopping) return
    if (!isRunning()) {
      restartAttempts = 0
      spawnHelper()
      return
    }
    sendCommand({ cmd: 'refresh_taps' })
  }

  return {
    start,
    stop,
    restart,
    refreshTaps,
    configure,
    setRecordingState,
    checkPermissions,
    onEvent,
    isRunning
  }
}
