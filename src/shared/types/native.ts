export type KeyHookEvent =
  | { event: 'ready'; hotkey: string; ts: number }
  | { event: 'permission_denied'; accessibility: boolean; inputMonitoring: boolean; ts: number }
  | { event: 'permission_granted'; accessibility: boolean; inputMonitoring: boolean; ts: number }
  | { event: 'permissions'; accessibility: boolean; inputMonitoring: boolean; ts: number }
  | { event: 'hotkey_down'; hotkey: string; ts: number }
  | { event: 'hotkey_up'; hotkey: string; durationMs: number; ts: number }
  | { event: 'hotkey_cancel'; reason: 'chord' | 'escape'; ts: number }
  | { event: 'handsfree_toggle'; active: boolean; hotkey: string; ts: number }
  | { event: 'cancel'; reason: 'escape'; ts: number }
  | {
      event: 'tap_reenabled'
      tap: 'flags' | 'key' | 'watchdog' | 'wake_reinstall' | 'watchdog_reinstall'
      ts: number
    }

export interface KeyHookConfig {
  hotkey: string
  doubleTapHandsFree: boolean
  swallowTrigger: boolean
  tapMaxMs?: number
  doubleTapGapMs?: number
}

export interface KeyHookPermissionStatus {
  accessibility: boolean
  inputMonitoring: boolean
}

export type KeyHookCommand =
  | ({ cmd: 'configure' } & KeyHookConfig)
  | {
      cmd: 'set_recording_state'
      isRecording: boolean
      handsFree?: boolean
      clearHandsFree?: boolean
    }
  | { cmd: 'check_permissions' }
  | { cmd: 'refresh_taps' }
  | { cmd: 'quit' }

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface PasteContextApp {
  bundleId: string
  name: string
  pid: number
}

export type CaretSource = 'range' | 'marker' | 'element' | 'none'

export interface PasteContext {
  ok: boolean
  accessibility: boolean
  app: PasteContextApp | null
  windowTitle: string | null
  windowFrame: Rect | null
  caret: Rect | null
  caretSource: CaretSource
  isEditable: boolean
  isSecureField: boolean
  nearbyText: string | null
}

export type PasteInjectMode = 'auto' | 'paste' | 'type'

export type PasteInjectMethod = 'paste' | 'type' | 'clipboard_fallback' | 'none'

export interface PasteInjectResult {
  ok: boolean
  method: PasteInjectMethod
  chars: number
  restoredClipboard?: boolean
  elapsedMs?: number
  reason?: string
}

export interface PasteRollbackResult {
  ok: boolean
  deleted: number
  reason?: string
}
