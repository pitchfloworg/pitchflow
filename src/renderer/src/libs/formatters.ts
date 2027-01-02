import type { HotkeyId } from '@shared/types/settings'

const HOTKEY_LABELS: Record<HotkeyId, string> = {
  fn: 'fn',
  right_option: 'Right ⌥',
  right_command: 'Right ⌘',
  option_space: '⌥ Space',
  right_alt: 'Right Alt',
  right_ctrl: 'Right Ctrl',
  ctrl_win: 'Ctrl + Win',
  alt_space: 'Alt Space'
}

const HOTKEY_KEYCAP_TOKENS: Record<HotkeyId, readonly string[]> = {
  fn: ['fn'],
  right_option: ['Right ⌥'],
  right_command: ['Right ⌘'],
  option_space: ['⌥', 'Space'],
  right_alt: ['Right Alt'],
  right_ctrl: ['Right Ctrl'],
  ctrl_win: ['Ctrl', 'Win'],
  alt_space: ['Alt', 'Space']
}

export function formatLatency(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) {
    return '--'
  }
  return `${Math.round(ms)}ms`
}

export function formatWpm(wpm: number | null | undefined): string {
  if (wpm == null || !Number.isFinite(wpm) || wpm < 0) {
    return '--'
  }
  return `${Math.round(wpm)} WPM`
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }
  if (bytes < 1_000) {
    return `${Math.round(bytes)} B`
  }
  if (bytes < 1_000_000) {
    return `${Math.round(bytes / 1_000)} KB`
  }
  if (bytes < 1_000_000_000) {
    return `${(bytes / 1_000_000).toFixed(1)} MB`
  }
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`
}

export function formatDurationSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '0s'
  }
  const totalSeconds = Math.round(seconds)
  if (totalSeconds < 60) {
    return `${totalSeconds}s`
  }
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  if (hours === 0) {
    return `${minutes}m`
  }
  if (minutes === 0) {
    return `${hours}h`
  }
  return `${hours}h ${minutes}m`
}

export function formatRelativeTime(timestampMs: number, nowMs: number = Date.now()): string {
  if (!Number.isFinite(timestampMs)) {
    return '--'
  }
  const diffMs = nowMs - timestampMs
  if (diffMs < 60_000) {
    return 'Just now'
  }
  const diffMinutes = Math.floor(diffMs / 60_000)
  if (diffMinutes < 60) {
    return `${diffMinutes}m ago`
  }
  const diffHours = Math.floor(diffMs / 3_600_000)
  if (diffHours < 24) {
    return `${diffHours}h ago`
  }

  const nowDate = new Date(nowMs)
  const targetDate = new Date(timestampMs)
  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate()
  ).getTime()
  const startOfTarget = new Date(
    targetDate.getFullYear(),
    targetDate.getMonth(),
    targetDate.getDate()
  ).getTime()
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000)

  if (dayDiff === 1) {
    return 'Yesterday'
  }

  const sameYear = nowDate.getFullYear() === targetDate.getFullYear()
  return new Intl.DateTimeFormat(
    'en-US',
    sameYear
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' }
  ).format(targetDate)
}

export function formatTimerClock(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return '0:00'
  }
  const totalSeconds = Math.floor(elapsedMs / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

export function hotkeyDisplayLabel(hotkey: HotkeyId): string {
  return HOTKEY_LABELS[hotkey]
}

export function hotkeyKeycapTokens(hotkey: HotkeyId): string[] {
  return [...HOTKEY_KEYCAP_TOKENS[hotkey]]
}
