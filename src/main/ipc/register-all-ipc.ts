import { registerDictionaryIpc } from './register-dictionary-ipc'
import { registerHistoryIpc } from './register-history-ipc'
import { registerModelsIpc } from './register-models-ipc'
import { registerPillIpc } from './register-pill-ipc'
import { registerSettingsIpc } from './register-settings-ipc'
import { registerSnippetsIpc } from './register-snippets-ipc'
import { registerSystemIpc } from './register-system-ipc'
import type { IpcRegistrarContext } from './types'

export type {
  ClipboardLike,
  IpcEventListener,
  IpcInvokeHandler,
  IpcMainLike,
  IpcRegistrarContext,
  ModelManagerLike,
  PermissionsLike,
  PillAudioStatusPayload
} from './types'

export const registerAllIpc = (ctx: IpcRegistrarContext): (() => void) => {
  const disposers = [
    registerHistoryIpc(ctx),
    registerDictionaryIpc(ctx),
    registerSnippetsIpc(ctx),
    registerSettingsIpc(ctx),
    registerModelsIpc(ctx),
    registerSystemIpc(ctx),
    registerPillIpc(ctx)
  ]

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    for (const dispose of disposers) {
      dispose()
    }
  }
}
