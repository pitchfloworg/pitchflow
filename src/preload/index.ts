import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { IPC_CHANNELS } from '@shared/constants/channels'
import type { InvalidationPayload, PitchFlowApi } from '@shared/types/ipc'
import type { DownloadProgress } from '@shared/types/model'
import type { KeyHookEvent } from '@shared/types/native'

const subscribe = <T>(channel: string, cb: (payload: T) => void): (() => void) => {
  const handler = (_event: IpcRendererEvent, payload: T): void => {
    cb(payload)
  }
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

const api: PitchFlowApi = {
  platform: process.platform,
  history: {
    list: (query) => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_LIST, query),
    stats: () => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_STATS),
    remove: (id) => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_REMOVE, id),
    clearAll: () => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_CLEAR_ALL),
    copy: (text) => ipcRenderer.invoke(IPC_CHANNELS.HISTORY_COPY, text)
  },
  dictionary: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.DICTIONARY_LIST),
    upsert: (entry) => ipcRenderer.invoke(IPC_CHANNELS.DICTIONARY_UPSERT, entry),
    remove: (id) => ipcRenderer.invoke(IPC_CHANNELS.DICTIONARY_REMOVE, id)
  },
  snippets: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.SNIPPETS_LIST),
    upsert: (snippet) => ipcRenderer.invoke(IPC_CHANNELS.SNIPPETS_UPSERT, snippet),
    remove: (id) => ipcRenderer.invoke(IPC_CHANNELS.SNIPPETS_REMOVE, id)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
    update: (patch) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch)
  },
  models: {
    catalog: () => ipcRenderer.invoke(IPC_CHANNELS.MODELS_CATALOG),
    installed: () => ipcRenderer.invoke(IPC_CHANNELS.MODELS_INSTALLED),
    download: (packId) => ipcRenderer.invoke(IPC_CHANNELS.MODELS_DOWNLOAD, packId),
    cancelDownload: (packId) => ipcRenderer.invoke(IPC_CHANNELS.MODELS_CANCEL_DOWNLOAD, packId),
    remove: (packId) => ipcRenderer.invoke(IPC_CHANNELS.MODELS_REMOVE, packId),
    onProgress: (cb) => subscribe<DownloadProgress>(IPC_CHANNELS.MODELS_PROGRESS_EVENT, cb)
  },
  system: {
    getPermissions: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_GET_PERMISSIONS),
    requestMicrophone: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_REQUEST_MICROPHONE),
    openAccessibilitySettings: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_OPEN_ACCESSIBILITY),
    getEngineStatus: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_GET_ENGINE_STATUS),
    startHotkeyTest: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_START_HOTKEY_TEST),
    stopHotkeyTest: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_STOP_HOTKEY_TEST),
    onHotkeyTestEvent: (cb) => subscribe<KeyHookEvent>(IPC_CHANNELS.SYSTEM_HOTKEY_TEST_EVENT, cb),
    onInvalidate: (cb) => subscribe<InvalidationPayload>(IPC_CHANNELS.SYSTEM_INVALIDATE_EVENT, cb)
  }
}

if (process.env.PITCHFLOW_E2E === '1') {
  api.e2e = {
    simulateDictation: (text, latencyMs) =>
      ipcRenderer.invoke(IPC_CHANNELS.E2E_SIMULATE_DICTATION, text, latencyMs),
    setPillState: (payload) => ipcRenderer.invoke(IPC_CHANNELS.E2E_SET_PILL_STATE, payload),
    completeOnboarding: () => ipcRenderer.invoke(IPC_CHANNELS.E2E_COMPLETE_ONBOARDING)
  }
}

contextBridge.exposeInMainWorld('pitchflow', api)
