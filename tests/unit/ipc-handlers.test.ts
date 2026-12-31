import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Clipboard, IpcMain } from 'electron'
import { IPC_CHANNELS } from '@shared/constants/channels'
import type {
  DictationRecord,
  DictationStats,
  HistoryListResponse,
  PillStatePayload
} from '@shared/types/dictation'
import type { DictionaryEntry } from '@shared/types/dictionary'
import type {
  EngineStatusSnapshot,
  InvalidationKey,
  PermissionsSnapshot
} from '@shared/types/ipc'
import type { ModelCatalogEntry, ModelsStatusSnapshot } from '@shared/types/model'
import type { AppSettings } from '@shared/types/settings'
import type { SnippetEntry } from '@shared/types/snippet'
import type { AsrController } from '../../src/main/libs/asr-controller'
import { createDatabase, type PitchFlowDatabase } from '../../src/main/libs/db'
import type { ModelManager } from '../../src/main/libs/model-manager'
import {
  registerAllIpc,
  type ClipboardLike,
  type IpcEventListener,
  type IpcInvokeHandler,
  type IpcMainLike,
  type IpcRegistrarContext,
  type ModelManagerLike,
  type PermissionsLike,
  type PillAudioStatusPayload
} from '../../src/main/ipc/register-all-ipc'

const electronMock = vi.hoisted(() => ({
  getMediaAccessStatus: vi.fn<() => string>(() => 'granted'),
  isTrustedAccessibilityClient: vi.fn<(prompt: boolean) => boolean>(() => true),
  askForMediaAccess: vi.fn<() => Promise<boolean>>(async () => true),
  openExternal: vi.fn<(url: string) => Promise<void>>(async () => undefined)
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false
  },
  systemPreferences: {
    getMediaAccessStatus: electronMock.getMediaAccessStatus,
    isTrustedAccessibilityClient: electronMock.isTrustedAccessibilityClient,
    askForMediaAccess: electronMock.askForMediaAccess
  },
  shell: {
    openExternal: electronMock.openExternal
  }
}))

import {
  createPermissionsService,
  getPermissionsSnapshot,
  openAccessibilitySettings,
  requestMicrophonePermission
} from '../../src/main/libs/permissions'

// Compile-time structural compatibility assertions with real Electron & main-process modules
type AssertAssignable<Target, Source extends Target> = [Target, Source]
type _CheckIpcMain = AssertAssignable<IpcMainLike, IpcMain>
type _CheckClipboard = AssertAssignable<ClipboardLike, Clipboard>
type _CheckModelManager = AssertAssignable<ModelManagerLike, ModelManager>
type _CheckPermissions = AssertAssignable<PermissionsLike, ReturnType<typeof createPermissionsService>>
type _CheckEngineStatus = AssertAssignable<
  () => EngineStatusSnapshot,
  AsrController['getStatus']
>
void (null as unknown as [
  _CheckIpcMain,
  _CheckClipboard,
  _CheckModelManager,
  _CheckPermissions,
  _CheckEngineStatus
])

interface InMemoryIpcMain extends IpcMainLike {
  invoke: <T = unknown>(channel: string, ...args: unknown[]) => Promise<T>
  send: (channel: string, ...args: unknown[]) => void
  hasHandler: (channel: string) => boolean
  hasListeners: (channel: string) => boolean
  registeredHandlerChannels: () => string[]
  registeredListenerChannels: () => string[]
}

const createInMemoryIpcMain = (): InMemoryIpcMain => {
  const handlers = new Map<string, IpcInvokeHandler>()
  const listeners = new Map<string, IpcEventListener[]>()

  return {
    handle: (channel, listener) => {
      if (handlers.has(channel)) {
        throw new Error(`Attempted to register a second handler for '${channel}'`)
      }
      handlers.set(channel, listener)
    },
    on: (channel, listener) => {
      const existing = listeners.get(channel) ?? []
      existing.push(listener)
      listeners.set(channel, existing)
    },
    removeHandler: (channel) => {
      handlers.delete(channel)
    },
    removeAllListeners: (channel) => {
      if (channel === undefined) {
        listeners.clear()
      } else {
        listeners.delete(channel)
      }
    },
    invoke: async <T = unknown>(channel: string, ...args: unknown[]): Promise<T> => {
      const handler = handlers.get(channel)
      if (!handler) {
        throw new Error(`No handler registered for '${channel}'`)
      }
      return (await handler({}, ...args)) as T
    },
    send: (channel, ...args) => {
      const channelListeners = listeners.get(channel) ?? []
      for (const listener of channelListeners) {
        listener({}, ...args)
      }
    },
    hasHandler: (channel) => handlers.has(channel),
    hasListeners: (channel) => (listeners.get(channel)?.length ?? 0) > 0,
    registeredHandlerChannels: () => Array.from(handlers.keys()),
    registeredListenerChannels: () => Array.from(listeners.keys())
  }
}

const SAMPLE_CATALOG: readonly ModelCatalogEntry[] = [
  {
    id: 'silero-vad',
    kind: 'aux',
    gzFile: 'silero-vad.onnx.gz',
    rawFile: 'silero-vad.onnx',
    label: 'Silero VAD',
    description: 'Voice activity detector',
    languages: ['*'],
    gzipBytes: 1_000_000,
    sha256: 'abc123',
    required: true
  },
  {
    id: 'parakeet-en-int8',
    kind: 'asr',
    gzFile: 'parakeet-en-int8.tzf.gz',
    rawFile: 'parakeet-en-int8.tzf',
    label: 'English Pack',
    description: 'Fast English ASR',
    languages: ['en'],
    gzipBytes: 42_000_000,
    sha256: 'def456',
    isDefaultPack: true
  }
]

const SAMPLE_MODELS_SNAPSHOT: ModelsStatusSnapshot = {
  ready: true,
  coreReady: true,
  hasAnyAsrPack: true,
  hasTinyLid: false,
  installedIds: ['silero-vad', 'parakeet-en-int8'],
  installed: [
    {
      id: 'silero-vad',
      rawFile: 'silero-vad.onnx',
      rawBytes: 1_500_000,
      gzipSha256: 'abc123',
      installedAt: 1700000000000
    }
  ],
  totalDiskBytes: 1_500_000,
  activeDownloads: []
}

const SAMPLE_ENGINE_STATUS: EngineStatusSnapshot = {
  state: 'ready',
  mtEnabled: true,
  threads: 4,
  loadedPack: 'parakeet-en-int8.tzf',
  hasVad: true,
  hasTinyPar: true,
  hasTinyLid: false,
  warmupMs: 312,
  lastError: null
}

const SAMPLE_PERMISSIONS: PermissionsSnapshot = {
  microphone: 'granted',
  accessibility: true,
  inputMonitoring: false
}

const openDatabases: PitchFlowDatabase[] = []

afterEach(() => {
  while (openDatabases.length > 0) {
    openDatabases.pop()?.close()
  }
})

const createHarness = (overrides?: Partial<IpcRegistrarContext>) => {
  const db = createDatabase(':memory:')
  openDatabases.push(db)

  const ipcMain = createInMemoryIpcMain()
  const invalidations: InvalidationKey[][] = []
  const clipboardWrites: string[] = []

  const modelManager: ModelManagerLike = {
    getCatalog: vi.fn(() => SAMPLE_CATALOG),
    checkModelsReady: vi.fn(() => SAMPLE_MODELS_SNAPSHOT),
    downloadPack: vi.fn(async () => SAMPLE_MODELS_SNAPSHOT),
    cancelDownload: vi.fn(() => true),
    removeModel: vi.fn(() => ({
      ...SAMPLE_MODELS_SNAPSHOT,
      ready: false,
      hasAnyAsrPack: false,
      installedIds: ['silero-vad']
    }))
  }

  const permissions: PermissionsLike = {
    getPermissionsSnapshot: vi.fn(async () => SAMPLE_PERMISSIONS),
    requestMicrophonePermission: vi.fn(async () => true),
    openAccessibilitySettings: vi.fn(async () => undefined)
  }

  const onSettingsChanged = vi.fn()
  const onModelsChanged = vi.fn()
  const onStartHotkeyTest = vi.fn()
  const onStopHotkeyTest = vi.fn()
  const onSetPillState = vi.fn()
  const onPillSetInteractive = vi.fn()
  const onPillHandsFreeStart = vi.fn()
  const onPillHandsFreeConfirm = vi.fn()
  const onPillHandsFreeCancel = vi.fn()
  const onPillAudioStatus = vi.fn()
  const onPillReady = vi.fn()

  const ctx: IpcRegistrarContext = {
    ipcMain,
    db,
    modelManager,
    permissions,
    clipboard: {
      writeText: (text: string) => {
        clipboardWrites.push(text)
      }
    },
    getEngineStatus: vi.fn(() => SAMPLE_ENGINE_STATUS),
    invalidate: (keys) => {
      invalidations.push([...keys])
    },
    isE2e: false,
    onSettingsChanged,
    onModelsChanged,
    onStartHotkeyTest,
    onStopHotkeyTest,
    onSetPillState,
    onPillSetInteractive,
    onPillHandsFreeStart,
    onPillHandsFreeConfirm,
    onPillHandsFreeCancel,
    onPillAudioStatus,
    onPillReady,
    ...overrides
  }

  const dispose = registerAllIpc(ctx)

  return {
    db,
    ipcMain,
    invalidations,
    clipboardWrites,
    modelManager,
    permissions,
    onSettingsChanged,
    onModelsChanged,
    onStartHotkeyTest,
    onStopHotkeyTest,
    onSetPillState,
    onPillSetInteractive,
    onPillHandsFreeStart,
    onPillHandsFreeConfirm,
    onPillHandsFreeCancel,
    onPillAudioStatus,
    onPillReady,
    dispose
  }
}

describe('IPC Handlers (Chunk 4B)', () => {
  it('handles history list, stats, remove, clearAll, copy, and emits invalidations', async () => {
    const h = createHarness()

    const first = h.db.dictations.create({
      text: 'Hello PitchFlow world',
      rawText: 'hello pitchflow world',
      language: 'en',
      wordCount: 3,
      audioMs: 1200,
      inferenceMs: 90,
      wpm: 150,
      appName: 'VS Code'
    })
    h.db.dictations.create({
      text: 'Second note for testing',
      rawText: 'second note for testing',
      language: 'en',
      wordCount: 4,
      audioMs: 1600,
      inferenceMs: 110,
      wpm: 150,
      appName: 'Notes'
    })

    const listAll = await h.ipcMain.invoke<HistoryListResponse>(IPC_CHANNELS.HISTORY_LIST)
    expect(listAll.total).toBe(2)
    expect(listAll.items).toHaveLength(2)

    const filtered = await h.ipcMain.invoke<HistoryListResponse>(IPC_CHANNELS.HISTORY_LIST, {
      search: 'PitchFlow'
    })
    expect(filtered.total).toBe(1)
    expect(filtered.items[0].id).toBe(first.id)

    const stats = await h.ipcMain.invoke<DictationStats>(IPC_CHANNELS.HISTORY_STATS)
    expect(stats.totalDictations).toBe(2)
    expect(stats.totalWords).toBe(7)
    expect(stats.avgLatencyMs).toBe(100)

    await h.ipcMain.invoke(IPC_CHANNELS.HISTORY_COPY, 'Copied text')
    expect(h.clipboardWrites).toEqual(['Copied text'])

    const removed = await h.ipcMain.invoke<boolean>(IPC_CHANNELS.HISTORY_REMOVE, first.id)
    expect(removed).toBe(true)
    expect(h.invalidations).toEqual([['history', 'stats']])

    await h.ipcMain.invoke(IPC_CHANNELS.HISTORY_CLEAR_ALL)
    expect(h.invalidations).toEqual([
      ['history', 'stats'],
      ['history', 'stats']
    ])

    const afterClear = await h.ipcMain.invoke<HistoryListResponse>(IPC_CHANNELS.HISTORY_LIST)
    expect(afterClear.total).toBe(0)
  })

  it('handles dictionary list, upsert, remove, and emits invalidations', async () => {
    const h = createHarness()

    const empty = await h.ipcMain.invoke<DictionaryEntry[]>(IPC_CHANNELS.DICTIONARY_LIST)
    expect(empty).toEqual([])

    const created = await h.ipcMain.invoke<DictionaryEntry>(IPC_CHANNELS.DICTIONARY_UPSERT, {
      term: 'PitchFlow',
      replacement: 'PitchFlow',
      category: 'product'
    })
    expect(created.term).toBe('PitchFlow')
    expect(created.category).toBe('product')
    expect(h.invalidations).toEqual([['dictionary']])

    const listed = await h.ipcMain.invoke<DictionaryEntry[]>(IPC_CHANNELS.DICTIONARY_LIST)
    expect(listed).toHaveLength(1)

    const removed = await h.ipcMain.invoke<boolean>(IPC_CHANNELS.DICTIONARY_REMOVE, created.id)
    expect(removed).toBe(true)
    expect(h.invalidations).toEqual([['dictionary'], ['dictionary']])
  })

  it('handles snippets list, upsert, remove, and emits invalidations', async () => {
    const h = createHarness()

    const empty = await h.ipcMain.invoke<SnippetEntry[]>(IPC_CHANNELS.SNIPPETS_LIST)
    expect(empty).toEqual([])

    const created = await h.ipcMain.invoke<SnippetEntry>(IPC_CHANNELS.SNIPPETS_UPSERT, {
      triggerPhrase: 'my email',
      expansion: 'aditya@pitchflow.app'
    })
    expect(created.trigger_phrase).toBe('my email')
    expect(created.expansion).toBe('aditya@pitchflow.app')
    expect(h.invalidations).toEqual([['snippets']])

    const listed = await h.ipcMain.invoke<SnippetEntry[]>(IPC_CHANNELS.SNIPPETS_LIST)
    expect(listed).toHaveLength(1)

    const removed = await h.ipcMain.invoke<boolean>(IPC_CHANNELS.SNIPPETS_REMOVE, created.id)
    expect(removed).toBe(true)
    expect(h.invalidations).toEqual([['snippets'], ['snippets']])
  })

  it('handles settings get/update, invokes onSettingsChanged, and invalidates settings', async () => {
    const h = createHarness()

    const initial = await h.ipcMain.invoke<AppSettings>(IPC_CHANNELS.SETTINGS_GET)
    expect(initial.hotkey).toBe('fn')
    expect(initial.launchAtLogin).toBe(false)

    const patch: Partial<AppSettings> = {
      hotkey: 'right_option',
      launchAtLogin: true,
      pillIdleMode: 'hidden'
    }
    const updated = await h.ipcMain.invoke<AppSettings>(IPC_CHANNELS.SETTINGS_UPDATE, patch)

    expect(updated.hotkey).toBe('right_option')
    expect(updated.launchAtLogin).toBe(true)
    expect(updated.pillIdleMode).toBe('hidden')
    expect(h.onSettingsChanged).toHaveBeenCalledTimes(1)
    expect(h.onSettingsChanged).toHaveBeenCalledWith(updated, patch)
    expect(h.invalidations).toEqual([['settings']])
  })

  it('handles models catalog, installed, download, cancel, remove, hooks, and invalidations', async () => {
    const h = createHarness()

    const catalog = await h.ipcMain.invoke<ModelCatalogEntry[]>(IPC_CHANNELS.MODELS_CATALOG)
    expect(catalog).toEqual(SAMPLE_CATALOG)

    const installed = await h.ipcMain.invoke<ModelsStatusSnapshot>(IPC_CHANNELS.MODELS_INSTALLED)
    expect(installed).toEqual(SAMPLE_MODELS_SNAPSHOT)

    const downloaded = await h.ipcMain.invoke<ModelsStatusSnapshot>(
      IPC_CHANNELS.MODELS_DOWNLOAD,
      'parakeet-en-int8'
    )
    expect(h.modelManager.downloadPack).toHaveBeenCalledWith('parakeet-en-int8')
    expect(downloaded.ready).toBe(true)
    expect(h.onModelsChanged).toHaveBeenCalledTimes(1)
    expect(h.invalidations).toEqual([['models', 'engine']])

    const cancelled = await h.ipcMain.invoke<boolean>(
      IPC_CHANNELS.MODELS_CANCEL_DOWNLOAD,
      'parakeet-en-int8'
    )
    expect(cancelled).toBe(true)
    expect(h.modelManager.cancelDownload).toHaveBeenCalledWith('parakeet-en-int8')

    const removedSnapshot = await h.ipcMain.invoke<ModelsStatusSnapshot>(
      IPC_CHANNELS.MODELS_REMOVE,
      'parakeet-en-int8'
    )
    expect(h.modelManager.removeModel).toHaveBeenCalledWith('parakeet-en-int8')
    expect(removedSnapshot.ready).toBe(false)
    expect(h.invalidations).toEqual([
      ['models', 'engine'],
      ['models', 'engine']
    ])
  })

  it('handles system permissions, engine status, and hotkey test lifecycle', async () => {
    const h = createHarness()

    const perms = await h.ipcMain.invoke<PermissionsSnapshot>(IPC_CHANNELS.SYSTEM_GET_PERMISSIONS)
    expect(perms).toEqual(SAMPLE_PERMISSIONS)

    const granted = await h.ipcMain.invoke<boolean>(IPC_CHANNELS.SYSTEM_REQUEST_MICROPHONE)
    expect(granted).toBe(true)
    expect(h.permissions.requestMicrophonePermission).toHaveBeenCalledTimes(1)

    await h.ipcMain.invoke(IPC_CHANNELS.SYSTEM_OPEN_ACCESSIBILITY)
    expect(h.permissions.openAccessibilitySettings).toHaveBeenCalledTimes(1)

    const status = await h.ipcMain.invoke<EngineStatusSnapshot>(
      IPC_CHANNELS.SYSTEM_GET_ENGINE_STATUS
    )
    expect(status).toEqual(SAMPLE_ENGINE_STATUS)

    await h.ipcMain.invoke(IPC_CHANNELS.SYSTEM_START_HOTKEY_TEST)
    await h.ipcMain.invoke(IPC_CHANNELS.SYSTEM_STOP_HOTKEY_TEST)
    expect(h.onStartHotkeyTest).toHaveBeenCalledTimes(1)
    expect(h.onStopHotkeyTest).toHaveBeenCalledTimes(1)
  })

  it('does NOT register E2E handlers when isE2e is false', () => {
    const h = createHarness({ isE2e: false })

    expect(h.ipcMain.hasHandler(IPC_CHANNELS.E2E_SIMULATE_DICTATION)).toBe(false)
    expect(h.ipcMain.hasHandler(IPC_CHANNELS.E2E_SET_PILL_STATE)).toBe(false)
    expect(h.ipcMain.hasHandler(IPC_CHANNELS.E2E_COMPLETE_ONBOARDING)).toBe(false)
  })

  it('registers E2E handlers when isE2e is true and emits history/stats and settings invalidations', async () => {
    const h = createHarness({ isE2e: true })

    expect(h.ipcMain.hasHandler(IPC_CHANNELS.E2E_SIMULATE_DICTATION)).toBe(true)
    expect(h.ipcMain.hasHandler(IPC_CHANNELS.E2E_SET_PILL_STATE)).toBe(true)
    expect(h.ipcMain.hasHandler(IPC_CHANNELS.E2E_COMPLETE_ONBOARDING)).toBe(true)

    const record = await h.ipcMain.invoke<DictationRecord>(
      IPC_CHANNELS.E2E_SIMULATE_DICTATION,
      'Dictated from end to end test',
      64
    )
    expect(record.text).toBe('Dictated from end to end test')
    expect(record.word_count).toBe(6)
    expect(record.inference_ms).toBe(64)
    expect(h.invalidations).toEqual([['history', 'stats']])

    const pillPayload: PillStatePayload = {
      status: 'listening',
      language: 'en',
      codeSpeakActive: false,
      whisperActive: true,
      ghostText: 'Listening...'
    }
    await h.ipcMain.invoke(IPC_CHANNELS.E2E_SET_PILL_STATE, pillPayload)
    expect(h.onSetPillState).toHaveBeenCalledWith(pillPayload)

    const settings = await h.ipcMain.invoke<AppSettings>(IPC_CHANNELS.E2E_COMPLETE_ONBOARDING)
    expect(settings.onboardingCompleted).toBe(true)
    expect(h.onSettingsChanged).toHaveBeenCalledWith(settings, { onboardingCompleted: true })
    expect(h.invalidations).toEqual([['history', 'stats'], ['settings']])
  })

  it('forwards pill on-channel events cleanly', () => {
    const h = createHarness()

    h.ipcMain.send(IPC_CHANNELS.PILL_SET_INTERACTIVE, true)
    h.ipcMain.send(IPC_CHANNELS.PILL_SET_INTERACTIVE, false)
    expect(h.onPillSetInteractive).toHaveBeenNthCalledWith(1, true)
    expect(h.onPillSetInteractive).toHaveBeenNthCalledWith(2, false)

    h.ipcMain.send(IPC_CHANNELS.PILL_HANDSFREE_START)
    h.ipcMain.send(IPC_CHANNELS.PILL_HANDSFREE_CONFIRM)
    h.ipcMain.send(IPC_CHANNELS.PILL_HANDSFREE_CANCEL)
    expect(h.onPillHandsFreeStart).toHaveBeenCalledTimes(1)
    expect(h.onPillHandsFreeConfirm).toHaveBeenCalledTimes(1)
    expect(h.onPillHandsFreeCancel).toHaveBeenCalledTimes(1)

    const audioStatus: PillAudioStatusPayload = {
      ok: true,
      deviceLabel: 'MacBook Pro Microphone',
      whisperActive: false,
      levels: [0.12, 0.45, 0.3]
    }
    h.ipcMain.send(IPC_CHANNELS.PILL_AUDIO_STATUS, audioStatus)
    expect(h.onPillAudioStatus).toHaveBeenCalledWith(audioStatus)

    // Malformed payloads are ignored safely
    h.ipcMain.send(IPC_CHANNELS.PILL_AUDIO_STATUS, 'invalid')
    expect(h.onPillAudioStatus).toHaveBeenCalledTimes(1)

    h.ipcMain.send(IPC_CHANNELS.PILL_READY)
    expect(h.onPillReady).toHaveBeenCalledTimes(1)
  })

  it('removes all registered handlers and listeners on dispose()', () => {
    const h = createHarness({ isE2e: true })

    expect(h.ipcMain.registeredHandlerChannels().length).toBeGreaterThan(0)
    expect(h.ipcMain.registeredListenerChannels().length).toBe(6)
    expect(h.ipcMain.registeredListenerChannels()).toContain(IPC_CHANNELS.PILL_HANDSFREE_START)
    expect(h.ipcMain.registeredListenerChannels()).toContain(IPC_CHANNELS.PILL_READY)

    h.dispose()

    expect(h.ipcMain.registeredHandlerChannels()).toEqual([])
    expect(h.ipcMain.registeredListenerChannels()).toEqual([])

    // Idempotent second call
    expect(() => h.dispose()).not.toThrow()
  })
})

describe('permissions helpers', () => {
  beforeEach(() => {
    electronMock.getMediaAccessStatus.mockReset().mockReturnValue('granted')
    electronMock.isTrustedAccessibilityClient.mockReset().mockReturnValue(true)
    electronMock.askForMediaAccess.mockReset().mockResolvedValue(true)
    electronMock.openExternal.mockReset().mockResolvedValue(undefined)
  })

  it('combines Electron and native permissions snapshot and falls back when native check unavailable', async () => {
    electronMock.getMediaAccessStatus.mockReturnValue('not-determined')
    electronMock.isTrustedAccessibilityClient.mockReturnValue(false)

    const withNative = await getPermissionsSnapshot(async () => ({
      accessibility: true,
      inputMonitoring: false
    }))
    expect(withNative).toEqual({
      microphone: process.platform === 'darwin' ? 'not-determined' : 'granted',
      accessibility: true,
      inputMonitoring: false
    })

    electronMock.isTrustedAccessibilityClient.mockReturnValue(true)
    const withoutNative = await getPermissionsSnapshot()
    expect(withoutNative).toEqual({
      microphone: process.platform === 'darwin' ? 'not-determined' : 'granted',
      accessibility: true,
      inputMonitoring: true
    })

    const failingNative = await getPermissionsSnapshot(async () => {
      throw new Error('binary missing')
    })
    expect(failingNative).toEqual({
      microphone: process.platform === 'darwin' ? 'not-determined' : 'granted',
      accessibility: true,
      inputMonitoring: true
    })
  })

  it('requests microphone permission and opens accessibility settings', async () => {
    const granted = await requestMicrophonePermission()
    expect(granted).toBe(true)

    await openAccessibilitySettings()
    if (process.platform === 'darwin') {
      expect(electronMock.askForMediaAccess).toHaveBeenCalledWith('microphone')
      expect(electronMock.isTrustedAccessibilityClient).toHaveBeenCalledWith(true)
      expect(electronMock.openExternal).toHaveBeenCalledWith(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
      )
    }

    const svc = createPermissionsService(async () => ({
      accessibility: true,
      inputMonitoring: true
    }))
    const snap = await svc.getPermissionsSnapshot()
    expect(snap.accessibility).toBe(true)
    expect(snap.inputMonitoring).toBe(true)
  })
})

