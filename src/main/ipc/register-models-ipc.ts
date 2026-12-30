import { IPC_CHANNELS } from '@shared/constants/channels'
import type { IpcRegistrarContext } from './types'

export const registerModelsIpc = (ctx: IpcRegistrarContext): (() => void) => {
  const { ipcMain, modelManager, invalidate, onModelsChanged } = ctx

  ipcMain.handle(IPC_CHANNELS.MODELS_CATALOG, () => [...modelManager.getCatalog()])

  ipcMain.handle(IPC_CHANNELS.MODELS_INSTALLED, () => modelManager.checkModelsReady())

  ipcMain.handle(IPC_CHANNELS.MODELS_DOWNLOAD, async (_event, packId) => {
    if (typeof packId !== 'string' || packId.trim().length === 0) {
      throw new Error('Model pack ID must be a non-empty string')
    }
    const snapshot = await modelManager.downloadPack(packId)
    invalidate(['models', 'engine'])
    await onModelsChanged?.()
    return snapshot
  })

  ipcMain.handle(IPC_CHANNELS.MODELS_CANCEL_DOWNLOAD, (_event, packId) =>
    typeof packId === 'string' ? modelManager.cancelDownload(packId) : false
  )

  ipcMain.handle(IPC_CHANNELS.MODELS_REMOVE, async (_event, packId) => {
    if (typeof packId !== 'string' || packId.trim().length === 0) {
      throw new Error('Model pack ID must be a non-empty string')
    }
    const snapshot = modelManager.removeModel(packId)
    invalidate(['models', 'engine'])
    await onModelsChanged?.()
    return snapshot
  })

  return () => {
    ipcMain.removeHandler(IPC_CHANNELS.MODELS_CATALOG)
    ipcMain.removeHandler(IPC_CHANNELS.MODELS_INSTALLED)
    ipcMain.removeHandler(IPC_CHANNELS.MODELS_DOWNLOAD)
    ipcMain.removeHandler(IPC_CHANNELS.MODELS_CANCEL_DOWNLOAD)
    ipcMain.removeHandler(IPC_CHANNELS.MODELS_REMOVE)
  }
}
