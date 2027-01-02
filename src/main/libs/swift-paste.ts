import { execFile, spawn } from 'node:child_process'
import type {
  CaretSource,
  PasteContext,
  PasteContextApp,
  PasteInjectMethod,
  PasteInjectMode,
  PasteInjectResult,
  PasteRollbackResult,
  Rect
} from '@shared/types/native'
import { getBinPath } from '../utils/paths'

const DEFAULT_TIMEOUT_MS = 4000
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024
const MAX_ROLLBACK_COUNT = 250

export interface PasteBridgeOptions {
  binPath?: string
  timeoutMs?: number
}

export interface PasteContextOptions {
  wakeElectron?: boolean
}

export interface PasteInjectOptions {
  mode?: PasteInjectMode
  restoreDelayMs?: number
  typeThreshold?: number
  keyDelayUs?: number
  targetPid?: number
}

export interface PasteBridge {
  getContext: (opts?: PasteContextOptions) => Promise<PasteContext>
  injectText: (text: string, opts?: PasteInjectOptions) => Promise<PasteInjectResult>
  rollback: (count: number) => Promise<PasteRollbackResult>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseRect(value: unknown): Rect | null {
  if (!isRecord(value)) return null
  if (
    typeof value.x === 'number' &&
    typeof value.y === 'number' &&
    typeof value.width === 'number' &&
    typeof value.height === 'number' &&
    Number.isFinite(value.x) &&
    Number.isFinite(value.y) &&
    Number.isFinite(value.width) &&
    Number.isFinite(value.height)
  ) {
    return {
      x: value.x,
      y: value.y,
      width: value.width,
      height: value.height
    }
  }
  return null
}

function parseApp(value: unknown): PasteContextApp | null {
  if (!isRecord(value)) return null
  if (
    typeof value.bundleId === 'string' &&
    typeof value.name === 'string' &&
    typeof value.pid === 'number'
  ) {
    return {
      bundleId: value.bundleId,
      name: value.name,
      pid: value.pid
    }
  }
  return null
}

function parseCaretSource(value: unknown): CaretSource {
  if (value === 'range' || value === 'marker' || value === 'element' || value === 'none') {
    return value
  }
  return 'none'
}

function parseInjectMethod(value: unknown): PasteInjectMethod {
  if (value === 'paste' || value === 'type' || value === 'clipboard_fallback' || value === 'none') {
    return value
  }
  return 'none'
}

function parseJsonLine(stdout: string): Record<string, unknown> | null {
  const line = stdout
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.length > 0)

  if (!line) return null

  try {
    const parsed: unknown = JSON.parse(line)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

function emptyContext(): PasteContext {
  return {
    ok: false,
    accessibility: false,
    app: null,
    windowTitle: null,
    windowFrame: null,
    caret: null,
    caretSource: 'none',
    isEditable: false,
    isSecureField: false,
    nearbyText: null
  }
}

function formatErrorReason(err: unknown): string {
  if (err instanceof Error) {
    return err.message
  }
  return String(err)
}

export function createPasteBridge(options: PasteBridgeOptions = {}): PasteBridge {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const resolveBinPath = (): string => options.binPath ?? getBinPath('pitchflow-paste')

  const getContext = (opts: PasteContextOptions = {}): Promise<PasteContext> => {
    const args = ['context']
    if (opts.wakeElectron) {
      args.push('--wake-electron')
    }

    return new Promise((resolve) => {
      execFile(
        resolveBinPath(),
        args,
        { timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8', windowsHide: true },
        (err, stdout) => {
          const parsed = parseJsonLine(stdout ?? '')
          if (!parsed) {
            resolve(emptyContext())
            return
          }

          if (err && parsed.ok !== true) {
            resolve({
              ok: false,
              accessibility: Boolean(parsed.accessibility),
              app: parseApp(parsed.app),
              windowTitle: typeof parsed.windowTitle === 'string' ? parsed.windowTitle : null,
              windowFrame: parseRect(parsed.windowFrame),
              caret: parseRect(parsed.caret),
              caretSource: parseCaretSource(parsed.caretSource),
              isEditable: Boolean(parsed.isEditable),
              isSecureField: Boolean(parsed.isSecureField),
              nearbyText: typeof parsed.nearbyText === 'string' ? parsed.nearbyText : null
            })
            return
          }

          resolve({
            ok: Boolean(parsed.ok),
            accessibility: Boolean(parsed.accessibility),
            app: parseApp(parsed.app),
            windowTitle: typeof parsed.windowTitle === 'string' ? parsed.windowTitle : null,
            windowFrame: parseRect(parsed.windowFrame),
            caret: parseRect(parsed.caret),
            caretSource: parseCaretSource(parsed.caretSource),
            isEditable: Boolean(parsed.isEditable),
            isSecureField: Boolean(parsed.isSecureField),
            nearbyText: typeof parsed.nearbyText === 'string' ? parsed.nearbyText : null
          })
        }
      )
    })
  }

  const injectText = (text: string, opts: PasteInjectOptions = {}): Promise<PasteInjectResult> => {
    if (text.length === 0) {
      return Promise.resolve({ ok: true, method: 'none', chars: 0 })
    }

    const args = ['inject', '--mode', opts.mode ?? 'auto']
    if (typeof opts.restoreDelayMs === 'number' && Number.isFinite(opts.restoreDelayMs)) {
      args.push('--restore-delay-ms', String(Math.max(0, Math.round(opts.restoreDelayMs))))
    }
    if (typeof opts.typeThreshold === 'number' && Number.isFinite(opts.typeThreshold)) {
      args.push('--type-threshold', String(Math.max(0, Math.round(opts.typeThreshold))))
    }
    if (typeof opts.keyDelayUs === 'number' && Number.isFinite(opts.keyDelayUs)) {
      args.push('--key-delay-us', String(Math.max(0, Math.round(opts.keyDelayUs))))
    }
    if (typeof opts.targetPid === 'number' && Number.isFinite(opts.targetPid) && opts.targetPid > 0) {
      args.push('--target-pid', String(Math.round(opts.targetPid)))
    }

    return new Promise((resolve) => {
      let settled = false
      let stdout = ''
      let stderr = ''

      const finish = (result: PasteInjectResult): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(result)
      }

      let child
      try {
        child = spawn(resolveBinPath(), args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
      } catch (err) {
        finish({ ok: false, method: 'none', chars: 0, reason: formatErrorReason(err) })
        return
      }

      const parseInjectOutput = (parsed: Record<string, unknown>): PasteInjectResult => {
        const result: PasteInjectResult = {
          ok: Boolean(parsed.ok),
          method: parseInjectMethod(parsed.method),
          chars: typeof parsed.chars === 'number' ? parsed.chars : 0
        }
        if (typeof parsed.restoredClipboard === 'boolean') {
          result.restoredClipboard = parsed.restoredClipboard
        }
        if (typeof parsed.elapsedMs === 'number') {
          result.elapsedMs = parsed.elapsedMs
        }
        if (typeof parsed.reason === 'string') {
          result.reason = parsed.reason
        }
        return result
      }

      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // Process already exited.
        }
        finish({ ok: false, method: 'none', chars: 0, reason: 'timeout' })
      }, timeoutMs)

      child.stdin.on('error', () => {
        // Ignore EPIPE if child exits before consuming stdin.
      })

      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        if (settled) return
        if (stdout.length < MAX_OUTPUT_BYTES) {
          stdout += chunk
        }
        // Resolve as soon as pitchflow-paste flushes its JSON line right after Cmd+V,
        // allowing the helper process to finish restoring the user's clipboard in background.
        if (stdout.includes('\n')) {
          const parsed = parseJsonLine(stdout)
          if (parsed) {
            child.unref()
            finish(parseInjectOutput(parsed))
          }
        }
      })

      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        if (settled) return
        if (stderr.length < MAX_OUTPUT_BYTES) {
          stderr += chunk
        }
      })

      child.on('error', (err) => {
        finish({ ok: false, method: 'none', chars: 0, reason: formatErrorReason(err) })
      })

      child.on('close', (code) => {
        if (settled) return
        const parsed = parseJsonLine(stdout)
        if (parsed) {
          finish(parseInjectOutput(parsed))
          return
        }

        const reason =
          stderr.trim().length > 0
            ? stderr.trim()
            : `pitchflow-paste inject exited with code ${String(code)}`
        finish({ ok: false, method: 'none', chars: 0, reason })
      })

      // Pass text exclusively via stdin — never CLI args (avoids ARG_MAX & ps leaks).
      child.stdin.end(text, 'utf8')
    })
  }

  const rollback = (count: number): Promise<PasteRollbackResult> => {
    const normalized = Math.floor(count)
    if (!Number.isFinite(count) || normalized < 1 || normalized > MAX_ROLLBACK_COUNT) {
      return Promise.resolve({ ok: false, deleted: 0, reason: 'invalid_count' })
    }

    return new Promise((resolve) => {
      execFile(
        resolveBinPath(),
        ['rollback', '--count', String(normalized)],
        { timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8', windowsHide: true },
        (err, stdout, stderr) => {
          const parsed = parseJsonLine(stdout ?? '')
          if (parsed) {
            const result: PasteRollbackResult = {
              ok: Boolean(parsed.ok),
              deleted: typeof parsed.deleted === 'number' ? parsed.deleted : 0
            }
            if (typeof parsed.reason === 'string') {
              result.reason = parsed.reason
            }
            resolve(result)
            return
          }

          const reason =
            stderr?.trim().length > 0
              ? stderr.trim()
              : err
                ? formatErrorReason(err)
                : 'invalid_response'
          resolve({ ok: false, deleted: 0, reason })
        }
      )
    })
  }

  return {
    getContext,
    injectText,
    rollback
  }
}
