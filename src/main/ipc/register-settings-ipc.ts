import { IPC_CHANNELS } from '@shared/constants/channels'
import type { AppSettings } from '@shared/types/settings'
import { isRecord, type IpcRegistrarContext } from './types'

export const registerSettingsIpc = (ctx: IpcRegistrarContext): (() => void) => {
  const { ipcMain, db, invalidate, onSettingsChanged } = ctx

  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => db.settings.get())

  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, async (_event, patch) => {
    const safePatch: Partial<AppSettings> = isRecord(patch) ? (patch as Partial<AppSettings>) : {}
    const updated = db.settings.update(safePatch)
    await onSettingsChanged?.(updated, safePatch)
    invalidate(['settings'])
    return updated
  })

  return () => {
    ipcMain.removeHandler(IPC_CHANNELS.SETTINGS_GET)
    ipcMain.removeHandler(IPC_CHANNELS.SETTINGS_UPDATE)
  }
}
