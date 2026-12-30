import { IPC_CHANNELS } from '@shared/constants/channels'
import type { HistoryListQuery } from '@shared/types/dictation'
import { isRecord, type IpcRegistrarContext } from './types'

export const registerHistoryIpc = (ctx: IpcRegistrarContext): (() => void) => {
  const { ipcMain, db, clipboard, invalidate } = ctx

  ipcMain.handle(IPC_CHANNELS.HISTORY_LIST, (_event, query) => {
    const safeQuery = isRecord(query) ? (query as HistoryListQuery) : undefined
    return db.dictations.list(safeQuery)
  })

  ipcMain.handle(IPC_CHANNELS.HISTORY_STATS, () => db.dictations.getStats())

  ipcMain.handle(IPC_CHANNELS.HISTORY_REMOVE, (_event, id) => {
    const removed = typeof id === 'string' ? db.dictations.remove(id) : false
    invalidate(['history', 'stats'])
    return removed
  })

  ipcMain.handle(IPC_CHANNELS.HISTORY_CLEAR_ALL, () => {
    db.dictations.clearAll()
    invalidate(['history', 'stats'])
  })

  ipcMain.handle(IPC_CHANNELS.HISTORY_COPY, (_event, text) => {
    if (typeof text === 'string') {
      clipboard.writeText(text)
    }
  })

  return () => {
    ipcMain.removeHandler(IPC_CHANNELS.HISTORY_LIST)
    ipcMain.removeHandler(IPC_CHANNELS.HISTORY_STATS)
    ipcMain.removeHandler(IPC_CHANNELS.HISTORY_REMOVE)
    ipcMain.removeHandler(IPC_CHANNELS.HISTORY_CLEAR_ALL)
    ipcMain.removeHandler(IPC_CHANNELS.HISTORY_COPY)
  }
}
