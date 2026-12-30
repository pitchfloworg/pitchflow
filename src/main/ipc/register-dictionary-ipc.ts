import { IPC_CHANNELS } from '@shared/constants/channels'
import type { UpsertDictionaryInput } from '@shared/types/dictionary'
import { isRecord, type IpcRegistrarContext } from './types'

export const registerDictionaryIpc = (ctx: IpcRegistrarContext): (() => void) => {
  const { ipcMain, db, invalidate } = ctx

  ipcMain.handle(IPC_CHANNELS.DICTIONARY_LIST, () => db.dictionary.list())

  ipcMain.handle(IPC_CHANNELS.DICTIONARY_UPSERT, (_event, entry) => {
    if (!isRecord(entry) || typeof entry.term !== 'string') {
      throw new Error('Dictionary entry must include a term string')
    }
    const saved = db.dictionary.upsert(entry as unknown as UpsertDictionaryInput)
    invalidate(['dictionary'])
    return saved
  })

  ipcMain.handle(IPC_CHANNELS.DICTIONARY_REMOVE, (_event, id) => {
    const removed = typeof id === 'string' ? db.dictionary.remove(id) : false
    invalidate(['dictionary'])
    return removed
  })

  return () => {
    ipcMain.removeHandler(IPC_CHANNELS.DICTIONARY_LIST)
    ipcMain.removeHandler(IPC_CHANNELS.DICTIONARY_UPSERT)
    ipcMain.removeHandler(IPC_CHANNELS.DICTIONARY_REMOVE)
  }
}
