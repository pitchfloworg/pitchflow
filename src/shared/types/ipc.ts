import type {
  DictationRecord,
  DictationStats,
  HistoryListQuery,
  HistoryListResponse,
  PillStatePayload
} from './dictation'
import type { DictionaryEntry, UpsertDictionaryInput } from './dictionary'
import type { DownloadProgress, ModelCatalogEntry, ModelsStatusSnapshot } from './model'
import type { KeyHookEvent } from './native'
import type { AppSettings } from './settings'
import type { SnippetEntry, UpsertSnippetInput } from './snippet'

export type InvalidationKey =
  | 'history'
  | 'stats'
  | 'dictionary'
  | 'snippets'
  | 'settings'
  | 'models'
  | 'engine'

export interface InvalidationPayload {
  keys: InvalidationKey[]
}

export interface PermissionsSnapshot {
  microphone: 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown'
  accessibility: boolean
  inputMonitoring: boolean
}

export interface EngineStatusSnapshot {
  state: 'idle' | 'starting' | 'ready' | 'error'
  mtEnabled: boolean
  threads: number
  loadedPack: string | null
  hasVad: boolean
  hasTinyPar: boolean
  hasTinyLid: boolean
  warmupMs: number
  lastError: string | null
}

export interface PillAudioCommand {
  action: 'start' | 'stop'
  sessionId?: string
  whisperMode?: 'off' | 'auto' | 'always'
  preferredDeviceId?: string | null
  smartAirpodsFallback?: boolean
  soundChimes?: boolean
  cancelled?: boolean
}

export interface PitchFlowE2eApi {
  simulateDictation: (text: string, latencyMs?: number) => Promise<DictationRecord>
  setPillState: (payload: PillStatePayload) => Promise<void>
  completeOnboarding: () => Promise<AppSettings>
}

export interface PitchFlowApi {
  platform?: string
  history: {
    list: (query?: HistoryListQuery) => Promise<HistoryListResponse>
    stats: () => Promise<DictationStats>
    remove: (id: string) => Promise<boolean>
    clearAll: () => Promise<void>
    copy: (text: string) => Promise<void>
  }
  dictionary: {
    list: () => Promise<DictionaryEntry[]>
    upsert: (entry: UpsertDictionaryInput) => Promise<DictionaryEntry>
    remove: (id: string) => Promise<boolean>
  }
  snippets: {
    list: () => Promise<SnippetEntry[]>
    upsert: (snippet: UpsertSnippetInput) => Promise<SnippetEntry>
    remove: (id: string) => Promise<boolean>
  }
  settings: {
    get: () => Promise<AppSettings>
    update: (patch: Partial<AppSettings>) => Promise<AppSettings>
  }
  models: {
    catalog: () => Promise<ModelCatalogEntry[]>
    installed: () => Promise<ModelsStatusSnapshot>
    download: (packId: string) => Promise<ModelsStatusSnapshot>
    cancelDownload: (packId: string) => Promise<boolean>
    remove: (packId: string) => Promise<ModelsStatusSnapshot>
    onProgress: (cb: (progress: DownloadProgress) => void) => () => void
  }
  system: {
    getPermissions: () => Promise<PermissionsSnapshot>
    requestMicrophone: () => Promise<boolean>
    openAccessibilitySettings: () => Promise<void>
    getEngineStatus: () => Promise<EngineStatusSnapshot>
    startHotkeyTest: () => Promise<void>
    stopHotkeyTest: () => Promise<void>
    onHotkeyTestEvent: (cb: (event: KeyHookEvent) => void) => () => void
    onInvalidate: (cb: (payload: InvalidationPayload) => void) => () => void
  }
  e2e?: PitchFlowE2eApi
}

export interface PitchFlowPillApi {
  platform?: string
  signalReady: () => void
  setInteractive: (interactive: boolean) => void
  startHandsFree: () => void
  confirmHandsFree: () => void
  cancelHandsFree: () => void
  reportAudioStatus: (status: {
    ok: boolean
    error?: string
    deviceLabel?: string
    whisperActive?: boolean
    levels?: number[]
  }) => void
  onState: (cb: (payload: PillStatePayload) => void) => () => void
  onAudioCommand: (cb: (cmd: PillAudioCommand) => void) => () => void
}
