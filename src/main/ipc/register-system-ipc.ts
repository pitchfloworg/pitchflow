import { IPC_CHANNELS } from '@shared/constants/channels'
import type { PillStatePayload } from '@shared/types/dictation'
import { isRecord, type IpcRegistrarContext } from './types'

const DEFAULT_E2E_LATENCY_MS = 85

const countWords = (text: string): number => {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).filter(Boolean).length
}

export const registerSystemIpc = (ctx: IpcRegistrarContext): (() => void) => {
  const {
    ipcMain,
    db,
    permissions,
    getEngineStatus,
    invalidate,
    onSettingsChanged,
    onStartHotkeyTest,
    onStopHotkeyTest,
    onSetPillState
  } = ctx

  const isE2e = ctx.isE2e ?? process.env.PITCHFLOW_E2E === '1'

  ipcMain.handle(IPC_CHANNELS.SYSTEM_GET_PERMISSIONS, () => permissions.getPermissionsSnapshot())

  ipcMain.handle(IPC_CHANNELS.SYSTEM_REQUEST_MICROPHONE, () =>
    permissions.requestMicrophonePermission()
  )

  ipcMain.handle(IPC_CHANNELS.SYSTEM_OPEN_ACCESSIBILITY, () =>
    permissions.openAccessibilitySettings()
  )

  ipcMain.handle(IPC_CHANNELS.SYSTEM_GET_ENGINE_STATUS, () => getEngineStatus())

  ipcMain.handle(IPC_CHANNELS.SYSTEM_START_HOTKEY_TEST, async () => {
    await onStartHotkeyTest?.()
  })

  ipcMain.handle(IPC_CHANNELS.SYSTEM_STOP_HOTKEY_TEST, async () => {
    await onStopHotkeyTest?.()
  })

  if (isE2e) {
    ipcMain.handle(IPC_CHANNELS.E2E_SIMULATE_DICTATION, (_event, text, latencyMs) => {
      const cleanText = typeof text === 'string' ? text.trim() : ''
      const wordCount = countWords(cleanText)
      const inferenceMs =
        typeof latencyMs === 'number' && Number.isFinite(latencyMs)
          ? Math.max(0, Math.round(latencyMs))
          : DEFAULT_E2E_LATENCY_MS
      const audioMs = Math.max(500, wordCount * 350)
      const wpm = audioMs > 0 ? Math.round((wordCount / audioMs) * 60_000) : 0
      const settings = db.settings.get()

      const record = db.dictations.create({
        text: cleanText,
        rawText: cleanText,
        language: settings.primaryLanguage || 'en',
        wordCount,
        audioMs,
        inferenceMs,
        wpm,
        appBundleId: 'com.pitchflow.e2e',
        appName: 'PitchFlow E2E',
        injectMethod: 'paste'
      })

      invalidate(['history', 'stats'])
      return record
    })

    ipcMain.handle(IPC_CHANNELS.E2E_SET_PILL_STATE, async (_event, payload) => {
      if (isRecord(payload)) {
        await onSetPillState?.(payload as unknown as PillStatePayload)
      }
    })

    ipcMain.handle(IPC_CHANNELS.E2E_COMPLETE_ONBOARDING, async () => {
      const patch = { onboardingCompleted: true }
      const updated = db.settings.update(patch)
      await onSettingsChanged?.(updated, patch)
      invalidate(['settings'])
      return updated
    })
  }

  return () => {
    ipcMain.removeHandler(IPC_CHANNELS.SYSTEM_GET_PERMISSIONS)
    ipcMain.removeHandler(IPC_CHANNELS.SYSTEM_REQUEST_MICROPHONE)
    ipcMain.removeHandler(IPC_CHANNELS.SYSTEM_OPEN_ACCESSIBILITY)
    ipcMain.removeHandler(IPC_CHANNELS.SYSTEM_GET_ENGINE_STATUS)
    ipcMain.removeHandler(IPC_CHANNELS.SYSTEM_START_HOTKEY_TEST)
    ipcMain.removeHandler(IPC_CHANNELS.SYSTEM_STOP_HOTKEY_TEST)
    if (isE2e) {
      ipcMain.removeHandler(IPC_CHANNELS.E2E_SIMULATE_DICTATION)
      ipcMain.removeHandler(IPC_CHANNELS.E2E_SET_PILL_STATE)
      ipcMain.removeHandler(IPC_CHANNELS.E2E_COMPLETE_ONBOARDING)
    }
  }
}
