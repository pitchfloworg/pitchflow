import { IPC_CHANNELS } from '@shared/constants/channels'
import { isRecord, type IpcRegistrarContext, type PillAudioStatusPayload } from './types'

const parseAudioStatus = (value: unknown): PillAudioStatusPayload | null => {
  if (!isRecord(value) || typeof value.ok !== 'boolean') {
    return null
  }

  const status: PillAudioStatusPayload = { ok: value.ok }
  if (typeof value.error === 'string') {
    status.error = value.error
  }
  if (typeof value.deviceLabel === 'string') {
    status.deviceLabel = value.deviceLabel
  }
  if (typeof value.whisperActive === 'boolean') {
    status.whisperActive = value.whisperActive
  }
  if (Array.isArray(value.levels)) {
    status.levels = value.levels.filter(
      (level): level is number => typeof level === 'number' && Number.isFinite(level)
    )
  }

  return status
}

export const registerPillIpc = (ctx: IpcRegistrarContext): (() => void) => {
  const {
    ipcMain,
    onPillSetInteractive,
    onPillHandsFreeStart,
    onPillHandsFreeConfirm,
    onPillHandsFreeCancel,
    onPillAudioStatus,
    onPillReady
  } = ctx

  ipcMain.on(IPC_CHANNELS.PILL_SET_INTERACTIVE, (_event, interactive) => {
    onPillSetInteractive?.(Boolean(interactive))
  })

  ipcMain.on(IPC_CHANNELS.PILL_HANDSFREE_START, () => {
    onPillHandsFreeStart?.()
  })

  ipcMain.on(IPC_CHANNELS.PILL_HANDSFREE_CONFIRM, () => {
    onPillHandsFreeConfirm?.()
  })

  ipcMain.on(IPC_CHANNELS.PILL_HANDSFREE_CANCEL, () => {
    onPillHandsFreeCancel?.()
  })

  ipcMain.on(IPC_CHANNELS.PILL_AUDIO_STATUS, (_event, rawStatus) => {
    const parsed = parseAudioStatus(rawStatus)
    if (parsed) {
      onPillAudioStatus?.(parsed)
    }
  })

  ipcMain.on(IPC_CHANNELS.PILL_READY, () => {
    onPillReady?.()
  })

  return () => {
    ipcMain.removeAllListeners(IPC_CHANNELS.PILL_SET_INTERACTIVE)
    ipcMain.removeAllListeners(IPC_CHANNELS.PILL_HANDSFREE_START)
    ipcMain.removeAllListeners(IPC_CHANNELS.PILL_HANDSFREE_CONFIRM)
    ipcMain.removeAllListeners(IPC_CHANNELS.PILL_HANDSFREE_CANCEL)
    ipcMain.removeAllListeners(IPC_CHANNELS.PILL_AUDIO_STATUS)
    ipcMain.removeAllListeners(IPC_CHANNELS.PILL_READY)
  }
}
