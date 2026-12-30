import { IPC_CHANNELS } from '@shared/constants/channels'
import type { UpsertSnippetInput } from '@shared/types/snippet'
import { isRecord, type IpcRegistrarContext } from './types'

export const registerSnippetsIpc = (ctx: IpcRegistrarContext): (() => void) => {
  const { ipcMain, db, invalidate } = ctx

  ipcMain.handle(IPC_CHANNELS.SNIPPETS_LIST, () => db.snippets.list())

  ipcMain.handle(IPC_CHANNELS.SNIPPETS_UPSERT, (_event, snippet) => {
    if (
      !isRecord(snippet) ||
      typeof snippet.triggerPhrase !== 'string' ||
      typeof snippet.expansion !== 'string'
    ) {
      throw new Error('Snippet must include triggerPhrase and expansion strings')
    }
    const saved = db.snippets.upsert(snippet as unknown as UpsertSnippetInput)
    invalidate(['snippets'])
    return saved
  })

  ipcMain.handle(IPC_CHANNELS.SNIPPETS_REMOVE, (_event, id) => {
    const removed = typeof id === 'string' ? db.snippets.remove(id) : false
    invalidate(['snippets'])
    return removed
  })

  return () => {
    ipcMain.removeHandler(IPC_CHANNELS.SNIPPETS_LIST)
    ipcMain.removeHandler(IPC_CHANNELS.SNIPPETS_UPSERT)
    ipcMain.removeHandler(IPC_CHANNELS.SNIPPETS_REMOVE)
  }
}
