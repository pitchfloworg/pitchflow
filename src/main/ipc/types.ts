import type { PillStatePayload } from '@shared/types/dictation'
import type {
  EngineStatusSnapshot,
  InvalidationKey,
  PermissionsSnapshot
} from '@shared/types/ipc'
import type { ModelCatalogEntry, ModelsStatusSnapshot } from '@shared/types/model'
import type { AppSettings } from '@shared/types/settings'
import type { PitchFlowDatabase } from '../libs/db'

export type IpcInvokeHandler = (event: unknown, ...args: unknown[]) => unknown | Promise<unknown>

export type IpcEventListener = (event: unknown, ...args: unknown[]) => void

export interface IpcMainLike {
  handle: (channel: string, listener: IpcInvokeHandler) => void
  on: (channel: string, listener: IpcEventListener) => unknown
  removeHandler: (channel: string) => void
  removeAllListeners: (channel?: string) => unknown
}

export interface ClipboardLike {
  writeText: (text: string) => void
}

export interface PermissionsLike {
  getPermissionsSnapshot: () => Promise<PermissionsSnapshot>
  requestMicrophonePermission: () => Promise<boolean>
  openAccessibilitySettings: () => Promise<void>
}

export interface ModelManagerLike {
  getCatalog: () => readonly ModelCatalogEntry[]
  checkModelsReady: () => ModelsStatusSnapshot
  downloadPack: (packId: string) => Promise<ModelsStatusSnapshot>
  cancelDownload: (packId: string) => boolean
  removeModel: (id: string) => ModelsStatusSnapshot
}

export interface PillAudioStatusPayload {
  ok: boolean
  error?: string
  deviceLabel?: string
  whisperActive?: boolean
  levels?: number[]
}

export interface IpcRegistrarContext {
  ipcMain: IpcMainLike
  db: PitchFlowDatabase
  modelManager: ModelManagerLike
  permissions: PermissionsLike
  clipboard: ClipboardLike
  getEngineStatus: () => EngineStatusSnapshot
  invalidate: (keys: InvalidationKey[]) => void
  isE2e?: boolean
  onSettingsChanged?: (updated: AppSettings, patch: Partial<AppSettings>) => void | Promise<void>
  onModelsChanged?: () => void | Promise<void>
  onStartHotkeyTest?: () => void | Promise<void>
  onStopHotkeyTest?: () => void | Promise<void>
  onSetPillState?: (payload: PillStatePayload) => void | Promise<void>
  onPillSetInteractive?: (interactive: boolean) => void
  onPillHandsFreeStart?: () => void
  onPillHandsFreeConfirm?: () => void
  onPillHandsFreeCancel?: () => void
  onPillAudioStatus?: (status: PillAudioStatusPayload) => void
  onPillReady?: () => void
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
