import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_ASR_PACK_ID,
  SILERO_VAD_ID,
  TINYASR_MODEL_CATALOG,
  TINYLID_ID,
  TINYPAR_ID
} from '@shared/constants/models'
import type { PillStatePayload } from '@shared/types/dictation'
import type { InvalidationKey, PillAudioCommand } from '@shared/types/ipc'
import type { ModelsStatusSnapshot } from '@shared/types/model'
import type { KeyHookEvent, PasteContext, PasteInjectResult, PasteRollbackResult } from '@shared/types/native'
import type { WorkerStartSessionPayload } from '@shared/types/worker'
import type {
  AsrController,
  AsrEngineStatus,
  AsrErrorPayload,
  AsrFinalPayload,
  AsrLanguageDetectedPayload,
  AsrPartialPayload,
  AsrReadyPayload
} from '../../src/main/libs/asr-controller'
import { createDatabase, type PitchFlowDatabase } from '../../src/main/libs/db'
import type { ModelManager } from '../../src/main/libs/model-manager'
import type { KeyHookBridge } from '../../src/main/libs/swift-key-hook'
import type { PasteBridge } from '../../src/main/libs/swift-paste'
import type { TrayController } from '../../src/main/libs/tray'
import type { WindowManager } from '../../src/main/libs/windows'

const { clipboardWriteText } = vi.hoisted(() => ({
  clipboardWriteText: vi.fn<(text: string) => void>()
}))

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => '/tmp/pitchflow-test-userdata'),
    isPackaged: false
  },
  clipboard: {
    writeText: clipboardWriteText
  },
  screen: {
    getCursorScreenPoint: vi.fn(() => ({ x: 500, y: 400 })),
    getDisplayNearestPoint: vi.fn(() => ({
      workArea: { x: 0, y: 25, width: 1440, height: 875 }
    })),
    getPrimaryDisplay: vi.fn(() => ({
      workArea: { x: 0, y: 25, width: 1440, height: 875 }
    }))
  }
}))

import { createDictationController, type DictationController } from '../../src/main/libs/dictation-controller'

const DEFAULT_CONTEXT: PasteContext = {
  ok: true,
  accessibility: true,
  app: {
    bundleId: 'com.apple.Notes',
    name: 'Notes',
    pid: 4242
  },
  windowTitle: 'Meeting Notes',
  windowFrame: { x: 100, y: 100, width: 900, height: 700 },
  caret: { x: 320, y: 260, width: 2, height: 18 },
  caretSource: 'range',
  isEditable: true,
  isSecureField: false,
  nearbyText: null
}

const DEFAULT_MODELS_SNAPSHOT: ModelsStatusSnapshot = {
  ready: true,
  coreReady: true,
  hasAnyAsrPack: true,
  hasTinyLid: false,
  installedIds: [SILERO_VAD_ID, TINYPAR_ID, DEFAULT_ASR_PACK_ID],
  installed: [],
  totalDiskBytes: 36_000_000,
  activeDownloads: []
}

interface TestHarness {
  db: PitchFlowDatabase
  controller: DictationController
  pillStates: PillStatePayload[]
  audioCommands: PillAudioCommand[]
  invalidations: InvalidationKey[][]
  startedSessions: WorkerStartSessionPayload[]
  emitKeyEvent: (ev: KeyHookEvent) => void
  emitPartial: (payload: AsrPartialPayload) => void
  emitLanguageDetected: (payload: AsrLanguageDetectedPayload) => void
  emitFinal: (payload: AsrFinalPayload) => void
  emitAsrError: (payload: AsrErrorPayload) => void
  setContext: (ctx: PasteContext) => void
  setModelsSnapshot: (snap: ModelsStatusSnapshot) => void
  mocks: {
    getContext: ReturnType<typeof vi.fn<PasteBridge['getContext']>>
    injectText: ReturnType<typeof vi.fn<PasteBridge['injectText']>>
    rollback: ReturnType<typeof vi.fn<PasteBridge['rollback']>>
    startSession: ReturnType<typeof vi.fn<AsrController['startSession']>>
    finishSession: ReturnType<typeof vi.fn<AsrController['finishSession']>>
    cancelSession: ReturnType<typeof vi.fn<AsrController['cancelSession']>>
    sendPillState: ReturnType<typeof vi.fn<WindowManager['sendPillState']>>
    sendPillAudioCommand: ReturnType<typeof vi.fn<WindowManager['sendPillAudioCommand']>>
    getDashboardWindow: ReturnType<typeof vi.fn<WindowManager['getDashboardWindow']>>
    setRecordingState: ReturnType<typeof vi.fn<KeyHookBridge['setRecordingState']>>
    setTrayRecording: ReturnType<typeof vi.fn<TrayController['setRecording']>>
    setTrayStatusLabel: ReturnType<typeof vi.fn<TrayController['setStatusLabel']>>
  }
}

const activeControllers: DictationController[] = []
const activeDatabases: PitchFlowDatabase[] = []

const createHarness = (): TestHarness => {
  const db = createDatabase(':memory:')
  activeDatabases.push(db)

  let currentContext: PasteContext = { ...DEFAULT_CONTEXT }
  let currentModels: ModelsStatusSnapshot = {
    ...DEFAULT_MODELS_SNAPSHOT,
    installedIds: [...DEFAULT_MODELS_SNAPSHOT.installedIds]
  }

  const keyListeners = new Set<(ev: KeyHookEvent) => void>()
  const partialListeners = new Set<(payload: AsrPartialPayload) => void>()
  const langListeners = new Set<(payload: AsrLanguageDetectedPayload) => void>()
  const finalListeners = new Set<(payload: AsrFinalPayload) => void>()
  const errorListeners = new Set<(payload: AsrErrorPayload) => void>()
  const readyListeners = new Set<(payload: AsrReadyPayload) => void>()
  const statusListeners = new Set<(status: AsrEngineStatus) => void>()

  const pillStates: PillStatePayload[] = []
  const audioCommands: PillAudioCommand[] = []
  const invalidations: InvalidationKey[][] = []
  const startedSessions: WorkerStartSessionPayload[] = []

  const getContext = vi.fn<PasteBridge['getContext']>(async () => currentContext)
  const injectText = vi.fn<PasteBridge['injectText']>(
    async (text): Promise<PasteInjectResult> => ({
      ok: true,
      method: 'paste',
      chars: text.length
    })
  )
  const rollback = vi.fn<PasteBridge['rollback']>(
    async (count): Promise<PasteRollbackResult> => ({
      ok: true,
      deleted: count
    })
  )

  const pasteBridge: PasteBridge = {
    getContext,
    injectText,
    rollback
  }

  const setRecordingState = vi.fn<KeyHookBridge['setRecordingState']>()
  const keyHook: KeyHookBridge = {
    start: vi.fn(),
    stop: vi.fn(async () => undefined),
    restart: vi.fn(async () => undefined),
    configure: vi.fn(),
    setRecordingState,
    checkPermissions: vi.fn(async () => ({ accessibility: true, inputMonitoring: false })),
    onEvent: (listener) => {
      keyListeners.add(listener)
      return () => {
        keyListeners.delete(listener)
      }
    },
    isRunning: vi.fn(() => true)
  }

  const engineStatus: AsrEngineStatus = {
    state: 'ready',
    mtEnabled: true,
    threads: 4,
    loadedPack: 'en-es-it-pt.tzf',
    hasVad: true,
    hasTinyPar: true,
    hasTinyLid: false,
    warmupMs: 42,
    lastError: null
  }

  const startSession = vi.fn<AsrController['startSession']>((payload) => {
    startedSessions.push(payload)
  })
  const finishSession = vi.fn<AsrController['finishSession']>()
  const cancelSession = vi.fn<AsrController['cancelSession']>()

  const asrController: AsrController = {
    start: vi.fn(async () => engineStatus),
    attachAudioRenderer: vi.fn(),
    warmup: vi.fn(),
    startSession,
    finishSession,
    cancelSession,
    reloadModels: vi.fn(),
    getStatus: vi.fn(() => engineStatus),
    isRunning: vi.fn(() => true),
    stop: vi.fn(async () => undefined),
    onReady: (cb) => {
      readyListeners.add(cb)
      return () => readyListeners.delete(cb)
    },
    onPartial: (cb) => {
      partialListeners.add(cb)
      return () => partialListeners.delete(cb)
    },
    onLanguageDetected: (cb) => {
      langListeners.add(cb)
      return () => langListeners.delete(cb)
    },
    onFinal: (cb) => {
      finalListeners.add(cb)
      return () => finalListeners.delete(cb)
    },
    onError: (cb) => {
      errorListeners.add(cb)
      return () => errorListeners.delete(cb)
    },
    onStatusChange: (cb) => {
      statusListeners.add(cb)
      return () => statusListeners.delete(cb)
    }
  }

  const sendPillState = vi.fn<WindowManager['sendPillState']>((payload) => {
    pillStates.push({ ...payload })
  })
  const sendPillAudioCommand = vi.fn<WindowManager['sendPillAudioCommand']>((cmd) => {
    audioCommands.push({ ...cmd })
  })

  const getDashboardWindow = vi.fn<WindowManager['getDashboardWindow']>(() => null)

  const windowManager: WindowManager = {
    ensurePillWindow: vi.fn() as unknown as WindowManager['ensurePillWindow'],
    getPillWindow: vi.fn(() => null),
    positionPill: vi.fn(),
    showPillInactive: vi.fn(),
    hidePill: vi.fn(),
    setPillInteractive: vi.fn(),
    sendPillState,
    sendPillAudioCommand,
    openDashboard: vi.fn() as unknown as WindowManager['openDashboard'],
    getDashboardWindow,
    isDashboardOpen: vi.fn(() => false),
    broadcastInvalidation: vi.fn(),
    broadcastModelProgress: vi.fn(),
    broadcastHotkeyTestEvent: vi.fn(),
    destroyAll: vi.fn()
  }

  const setTrayRecording = vi.fn<TrayController['setRecording']>()
  const setTrayStatusLabel = vi.fn<TrayController['setStatusLabel']>()
  const tray: TrayController = {
    setRecording: setTrayRecording,
    setStatusLabel: setTrayStatusLabel,
    destroy: vi.fn()
  }

  const modelManager: ModelManager = {
    getCatalog: vi.fn(() => TINYASR_MODEL_CATALOG),
    readManifest: vi.fn(() => ({ version: 1 as const, entries: {} })),
    checkModelsReady: vi.fn(() => currentModels),
    getModelPath: vi.fn(() => null),
    downloadModelFile: vi.fn() as unknown as ModelManager['downloadModelFile'],
    downloadPack: vi.fn() as unknown as ModelManager['downloadPack'],
    cancelDownload: vi.fn(() => false),
    removeModel: vi.fn(() => currentModels),
    onProgress: vi.fn(() => () => undefined)
  }

  const controller = createDictationController({
    db,
    modelManager,
    asrController,
    keyHook,
    pasteBridge,
    windowManager,
    tray,
    broadcastInvalidation: (keys) => {
      invalidations.push([...keys])
    }
  })
  activeControllers.push(controller)

  return {
    db,
    controller,
    pillStates,
    audioCommands,
    invalidations,
    startedSessions,
    emitKeyEvent: (ev) => {
      for (const listener of keyListeners) {
        listener(ev)
      }
    },
    emitPartial: (payload) => {
      for (const listener of partialListeners) {
        listener(payload)
      }
    },
    emitLanguageDetected: (payload) => {
      for (const listener of langListeners) {
        listener(payload)
      }
    },
    emitFinal: (payload) => {
      for (const listener of finalListeners) {
        listener(payload)
      }
    },
    emitAsrError: (payload) => {
      for (const listener of errorListeners) {
        listener(payload)
      }
    },
    setContext: (ctx) => {
      currentContext = ctx
    },
    setModelsSnapshot: (snap) => {
      currentModels = snap
    },
    mocks: {
      getContext,
      injectText,
      rollback,
      startSession,
      finishSession,
      cancelSession,
      sendPillState,
      sendPillAudioCommand,
      getDashboardWindow,
      setRecordingState,
      setTrayRecording,
      setTrayStatusLabel
    }
  }
}

const flushMicrotasks = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

const startListeningSession = async (h: TestHarness): Promise<string> => {
  const beforeCount = h.startedSessions.length
  h.emitKeyEvent({ event: 'hotkey_down', hotkey: 'fn', ts: Date.now() })
  await flushMicrotasks()
  expect(h.startedSessions.length).toBe(beforeCount + 1)
  return h.startedSessions[h.startedSessions.length - 1].sessionId
}

const finishWithFinal = async (
  h: TestHarness,
  sessionId: string,
  overrides: Partial<AsrFinalPayload>
): Promise<void> => {
  h.emitKeyEvent({ event: 'hotkey_up', hotkey: 'fn', durationMs: 650, ts: Date.now() })
  h.emitFinal({
    sessionId,
    text: 'Hello PitchFlow',
    words: [],
    language: 'en',
    inferenceMs: 78,
    audioMs: 1200,
    ...overrides
  })
  await vi.advanceTimersByTimeAsync(120)
  await flushMicrotasks()
}

describe('Dictation Controller — Phase 7 End-to-End Integration Audit (All 5 Differentiators)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-01T10:00:00.000Z'))
  })

  afterEach(() => {
    while (activeControllers.length > 0) {
      activeControllers.pop()?.dispose()
    }
    while (activeDatabases.length > 0) {
      activeDatabases.pop()?.close()
    }
    vi.useRealTimers()
  })

  it('7.1 Mind-Reader BPE Biasing: extracts window/nearby/dictionary context, passes bpeTerms + bpeStrength to ASR, and persists bpe_terms_count & lastBpeTermsCount', async () => {
    const h = createHarness()

    h.db.dictionary.upsert({ term: 'PitchFlow', category: 'product' })
    h.db.dictionary.upsert({ term: 'TinyASR', category: 'code' })
    h.db.settings.update({
      appAwareBpeBiasing: true,
      bpeBiasStrength: 'strict'
    })

    h.setContext({
      ...DEFAULT_CONTEXT,
      app: { bundleId: 'com.apple.Safari', name: 'Safari', pid: 5001 },
      windowTitle: 'dictation-controller.ts — PitchFlow',
      nearbyText: 'const result = extractBpeTerms({ ResonancePill, whisperActive })'
    })

    const sessionId = await startListeningSession(h)

    expect(h.mocks.getContext).toHaveBeenCalledWith({ wakeElectron: true })

    const session = h.startedSessions[0]
    expect(session.bpeStrength).toBe('strict')
    expect(session.bpeTerms).toEqual(
      expect.arrayContaining([
        'PitchFlow',
        'TinyASR',
        'dictation-controller.ts',
        'extractBpeTerms',
        'ResonancePill',
        'whisperActive'
      ])
    )
    const expectedBpeCount = session.bpeTerms?.length ?? 0
    expect(expectedBpeCount).toBeGreaterThanOrEqual(6)

    await finishWithFinal(h, sessionId, {
      text: 'Update ResonancePill and TinyASR settings',
      inferenceMs: 64,
      audioMs: 1800
    })

    const history = h.db.dictations.list()
    expect(history.total).toBe(1)
    expect(history.items[0].bpe_terms_count).toBe(expectedBpeCount)
    expect(history.items[0].app_name).toBe('Safari')

    const stats = h.db.dictations.getStats()
    expect(stats.lastBpeTermsCount).toBe(expectedBpeCount)
    expect(h.invalidations).toContainEqual(['history', 'stats'])

    // Verify disabling appAwareBpeBiasing restricts BPE biasing strictly to personal dictionary terms
    h.db.settings.update({ appAwareBpeBiasing: false, bpeBiasStrength: 'subtle' })
    const secondSessionId = await startListeningSession(h)
    const secondSession = h.startedSessions[1]
    expect(secondSession.bpeStrength).toBe('subtle')
    expect(secondSession.bpeTerms).toEqual(['TinyASR', 'PitchFlow'])

    await finishWithFinal(h, secondSessionId, {
      text: 'Dictionary only run',
      inferenceMs: 55,
      audioMs: 1000
    })

    expect(h.db.dictations.getStats().lastBpeTermsCount).toBe(2)
  })

  it('7.2 Live Ghost Subtitles + Latency Brag Badge: streams throttled ghostText, enforces 110ms processing floor, flashes real inferenceMs, and computes WPM speedMultiplier vs 45 WPM', async () => {
    const h = createHarness()

    const sessionId = await startListeningSession(h)

    // Emit initial partial -> sent immediately
    h.emitPartial({ sessionId, text: 'Ship PitchFlow', language: 'en' })
    const firstGhostState = h.pillStates[h.pillStates.length - 1]
    expect(firstGhostState.status).toBe('listening')
    expect(firstGhostState.ghostText).toBe('Ship PitchFlow')
    expect(firstGhostState.showGhostSubtitles).toBe(true)

    // Rapid second partial within 50ms throttle window -> deferred until throttle elapses
    const countAfterFirst = h.pillStates.length
    await vi.advanceTimersByTimeAsync(15)
    h.emitPartial({ sessionId, text: 'Ship PitchFlow at eighty', language: 'en' })
    expect(h.pillStates.length).toBe(countAfterFirst)

    await vi.advanceTimersByTimeAsync(40)
    const secondGhostState = h.pillStates[h.pillStates.length - 1]
    expect(secondGhostState.ghostText).toBe('Ship PitchFlow at eighty')

    // Release hotkey -> enters processing; emit final immediately (0ms after stop)
    h.emitKeyEvent({ event: 'hotkey_up', hotkey: 'fn', durationMs: 900, ts: Date.now() })
    expect(h.pillStates[h.pillStates.length - 1].status).toBe('processing')
    expect(h.mocks.finishSession).toHaveBeenCalledWith(sessionId)

    // 9 words in 3000ms audio -> 180 WPM -> 4.0× typing vs 45 WPM baseline
    h.emitFinal({
      sessionId,
      text: 'Ship PitchFlow at eighty milliseconds flat zero cloud lag',
      words: [],
      language: 'en',
      inferenceMs: 78,
      audioMs: 3000
    })

    // Before the 110ms processing floor elapses, injected state must NOT have flashed yet
    await vi.advanceTimersByTimeAsync(80)
    await flushMicrotasks()
    expect(h.pillStates.some((s) => s.status === 'injected')).toBe(false)

    // After crossing the 110ms processing floor, injected pill flashes with real inferenceMs
    await vi.advanceTimersByTimeAsync(35)
    await flushMicrotasks()

    const injectedState = h.pillStates[h.pillStates.length - 1]
    expect(injectedState.status).toBe('injected')
    expect(injectedState.inferenceMs).toBe(78)
    expect(injectedState.showLatencyBadge).toBe(true)
    expect(injectedState.undone).toBeUndefined()

    const stats = h.db.dictations.getStats()
    expect(stats.avgWpm).toBe(180)
    expect(stats.speedMultiplier).toBe(4)
    expect(stats.lastInferenceMs).toBe(78)
    expect(stats.avgLatencyMs).toBe(78)

    // After the 950ms injected flash duration, Pill returns cleanly to idle
    await vi.advanceTimersByTimeAsync(960)
    expect(h.pillStates[h.pillStates.length - 1].status).toBe('idle')
  })

  it('7.3 Library Whisper Mode: flips Pill LED amber on whisperActive, latches whisperUsed even after trailing pause, and persists whisper_used = 1', async () => {
    const h = createHarness()

    // Case 1: Auto mode — user whispers, then pauses briefly before releasing hotkey
    h.db.settings.update({ whisperMode: 'auto' })
    const autoSessionId = await startListeningSession(h)

    const initialListening = h.pillStates[h.pillStates.length - 1]
    expect(initialListening.status).toBe('listening')
    expect(initialListening.whisperActive).toBe(false)

    // AudioWorklet detects quiet whisper -> pill.tsx calls reportAudioStatus({ ok: true, whisperActive: true })
    h.controller.handlePillAudioStatus({ ok: true, whisperActive: true })
    const amberListening = h.pillStates[h.pillStates.length - 1]
    expect(amberListening.status).toBe('listening')
    expect(amberListening.whisperActive).toBe(true)

    // User pauses before releasing fn -> worklet relaxes gain back to 1.0 and reports whisperActive: false
    h.controller.handlePillAudioStatus({ ok: true, whisperActive: false })
    const postPauseListening = h.pillStates[h.pillStates.length - 1]
    expect(postPauseListening.whisperActive).toBe(false)

    await finishWithFinal(h, autoSessionId, {
      text: 'Quiet library note',
      inferenceMs: 72,
      audioMs: 1400
    })

    const autoHistory = h.db.dictations.list()
    expect(autoHistory.items[0].whisper_used).toBe(1)

    // Case 2: Always mode — starts amber immediately and persists whisper_used = 1
    h.db.settings.update({ whisperMode: 'always' })
    const alwaysSessionId = await startListeningSession(h)
    expect(h.pillStates[h.pillStates.length - 1].whisperActive).toBe(true)

    await finishWithFinal(h, alwaysSessionId, {
      text: 'Always whispered note',
      inferenceMs: 68,
      audioMs: 1200
    })
    expect(h.db.dictations.list().items[0].whisper_used).toBe(1)

    // Case 3: Off mode — whisper status never flips amber or persists whisper_used = 1
    h.db.settings.update({ whisperMode: 'off' })
    const offSessionId = await startListeningSession(h)
    h.controller.handlePillAudioStatus({ ok: true, whisperActive: true })
    expect(h.pillStates[h.pillStates.length - 1].whisperActive).toBe(false)

    await finishWithFinal(h, offSessionId, {
      text: 'Normal spoken note',
      inferenceMs: 65,
      audioMs: 1200
    })
    expect(h.db.dictations.list().items[0].whisper_used).toBe(0)
  })

  it('7.4 Voice "Scratch That" Rollback: rolls back previous span within 15s, injects optional replacement, flashes ↩ Undone, and respects expiry', async () => {
    const h = createHarness()

    // 1. Initial dictation in Notes (pid 4242)
    const firstSessionId = await startListeningSession(h)
    await finishWithFinal(h, firstSessionId, {
      text: 'Ship on Thursday',
      inferenceMs: 70,
      audioMs: 1100
    })

    expect(h.mocks.injectText).toHaveBeenCalledWith('Ship on Thursday', {
      mode: 'auto',
      targetPid: 4242
    })
    expect(h.db.dictations.list().total).toBe(1)

    // 2. Within 15s in the same app: "Scratch that, ship on Friday" -> rollback 16 chars + inject replacement + flash undone: true
    await vi.advanceTimersByTimeAsync(4_000)
    const replaceSessionId = await startListeningSession(h)
    await finishWithFinal(h, replaceSessionId, {
      text: 'Scratch that, ship on Friday',
      inferenceMs: 66,
      audioMs: 1200
    })

    expect(h.mocks.rollback).toHaveBeenCalledTimes(1)
    expect(h.mocks.rollback).toHaveBeenCalledWith('Ship on Thursday'.length)
    expect(h.mocks.injectText).toHaveBeenLastCalledWith('ship on Friday', {
      mode: 'auto',
      targetPid: 4242
    })

    const replacePill = h.pillStates[h.pillStates.length - 1]
    expect(replacePill.status).toBe('injected')
    expect(replacePill.undone).toBe(true)
    expect(h.db.dictations.list().total).toBe(2)

    // 3. Within 15s again: pure "Undo that" -> rolls back replacement span, does NOT inject or add DB row, flashes undone: true
    await vi.advanceTimersByTimeAsync(3_000)
    const injectCallsBeforePureUndo = h.mocks.injectText.mock.calls.length
    const pureUndoSessionId = await startListeningSession(h)
    await finishWithFinal(h, pureUndoSessionId, {
      text: 'Undo that',
      inferenceMs: 52,
      audioMs: 800
    })

    expect(h.mocks.rollback).toHaveBeenCalledTimes(2)
    expect(h.mocks.rollback).toHaveBeenLastCalledWith('ship on Friday'.length)
    expect(h.mocks.injectText).toHaveBeenCalledTimes(injectCallsBeforePureUndo)
    expect(h.db.dictations.list().total).toBe(2)

    const pureUndoPill = h.pillStates[h.pillStates.length - 1]
    expect(pureUndoPill.status).toBe('injected')
    expect(pureUndoPill.undone).toBe(true)

    // 4. After 15s window expires from a fresh injection, "Scratch that" is injected literally (no rollback)
    const freshSessionId = await startListeningSession(h)
    await finishWithFinal(h, freshSessionId, {
      text: 'Keep this line',
      inferenceMs: 60,
      audioMs: 1000
    })

    await vi.advanceTimersByTimeAsync(16_000)
    const expiredSessionId = await startListeningSession(h)
    await finishWithFinal(h, expiredSessionId, {
      text: 'Scratch that',
      inferenceMs: 58,
      audioMs: 900
    })

    expect(h.mocks.rollback).toHaveBeenCalledTimes(2)
    expect(h.mocks.injectText).toHaveBeenLastCalledWith('Scratch that', {
      mode: 'auto',
      targetPid: 4242
    })
    expect(h.pillStates[h.pillStates.length - 1].undone).toBeUndefined()
  })

  it('7.5 Code Speak + Bilingual TinyLID: activates </> in VS Code, persists code_speak_used = 1, passes autoDetect maps for >=2 packs, and updates Pill language live', async () => {
    const h = createHarness()

    // Part A: Code Speak in VS Code (auto-ide)
    h.setContext({
      ...DEFAULT_CONTEXT,
      app: {
        bundleId: 'com.microsoft.VSCode',
        name: 'Visual Studio Code',
        pid: 8888
      },
      windowTitle: 'user-profile.ts — pitchflow',
      nearbyText: 'export const load = () => {}'
    })

    const ideSessionId = await startListeningSession(h)
    const ideListeningState = h.pillStates[h.pillStates.length - 1]
    expect(ideListeningState.status).toBe('listening')
    expect(ideListeningState.codeSpeakActive).toBe(true)

    await finishWithFinal(h, ideSessionId, {
      text: 'camel user profile open paren close paren',
      inferenceMs: 74,
      audioMs: 1500
    })

    expect(h.mocks.injectText).toHaveBeenLastCalledWith('userProfile ()', {
      mode: 'auto',
      targetPid: 8888
    })
    const ideRecord = h.db.dictations.list().items[0]
    expect(ideRecord.code_speak_used).toBe(1)
    expect(ideRecord.app_bundle_id).toBe('com.microsoft.VSCode')

    // Part B: Bilingual TinyLID with autoDetectLanguage: true + hasTinyLid + 2 installed ASR packs
    h.db.settings.update({
      primaryLanguage: 'en',
      autoDetectLanguage: true
    })
    h.setModelsSnapshot({
      ...DEFAULT_MODELS_SNAPSHOT,
      hasTinyLid: true,
      installedIds: [SILERO_VAD_ID, TINYPAR_ID, TINYLID_ID, DEFAULT_ASR_PACK_ID, 'hi-mr-ur']
    })
    h.setContext({
      ...DEFAULT_CONTEXT,
      app: { bundleId: 'com.apple.Notes', name: 'Notes', pid: 4242 },
      windowTitle: 'Bilingual Note'
    })

    const lidSessionId = await startListeningSession(h)
    const lidSessionPayload = h.startedSessions[h.startedSessions.length - 1]

    expect(lidSessionPayload.autoDetect).toBe(true)
    expect(lidSessionPayload.candidateLanguages).toEqual(
      expect.arrayContaining(['en', 'es', 'it', 'pt', 'hi', 'mr', 'ur'])
    )
    expect(lidSessionPayload.installedPacksByLang).toMatchObject({
      en: 'en-es-it-pt.tzf',
      es: 'en-es-it-pt.tzf',
      hi: 'hi-mr-ur.tzf',
      ur: 'hi-mr-ur.tzf'
    })

    // Initial Pill listening state starts with primary language 'en' and codeSpeakActive: false
    const lidInitialPill = h.pillStates[h.pillStates.length - 1]
    expect(lidInitialPill.language).toBe('en')
    expect(lidInitialPill.codeSpeakActive).toBe(false)

    // TinyLID detects Hindi live mid-utterance -> Pill language tag flips EN -> HI immediately
    h.emitLanguageDetected({
      sessionId: lidSessionId,
      language: 'hi',
      probability: 0.93
    })

    const lidUpdatedPill = h.pillStates[h.pillStates.length - 1]
    expect(lidUpdatedPill.status).toBe('listening')
    expect(lidUpdatedPill.language).toBe('hi')

    await finishWithFinal(h, lidSessionId, {
      text: 'नमस्ते पिचफ्लो',
      language: 'hi',
      inferenceMs: 88,
      audioMs: 1600
    })

    const lidRecord = h.db.dictations.list().items[0]
    expect(lidRecord.language).toBe('hi')
    expect(lidRecord.code_speak_used).toBe(0)
    expect(h.pillStates[h.pillStates.length - 1].language).toBe('hi')
  })

  it('7.6 Seamless double-tap hands-free: holds session open across Tap 1 quick release and promotes to handsfree on Tap 2 without restarting mic or flashing No speech heard', async () => {
    const h = createHarness()
    h.db.settings.update({ doubleTapHandsFree: true, hotkey: 'right_option' })

    // Tap 1 down -> starts listening session
    const sessionId = await startListeningSession(h)
    const startsAfterTap1 = h.audioCommands.filter((c) => c.action === 'start').length
    const stopsAfterTap1 = h.audioCommands.filter((c) => c.action === 'stop').length
    expect(startsAfterTap1).toBe(1)
    expect(stopsAfterTap1).toBe(0)

    // Tap 1 quick up (90ms) -> stays listening inside grace window (zero mic stop / zero finish)
    h.emitKeyEvent({ event: 'hotkey_up', hotkey: 'right_option', durationMs: 90, ts: Date.now() })
    await vi.advanceTimersByTimeAsync(120)
    expect(h.controller.getPhase()).toBe('listening')
    expect(h.audioCommands.filter((c) => c.action === 'stop').length).toBe(0)
    expect(h.mocks.finishSession).not.toHaveBeenCalled()
    expect(h.pillStates.some((s) => s.status === 'error')).toBe(false)

    // Tap 2 down within 480ms -> key hook emits handsfree_toggle { active: true }
    h.emitKeyEvent({
      event: 'handsfree_toggle',
      active: true,
      hotkey: 'right_option',
      ts: Date.now()
    })

    // Promoted seamlessly to handsfree on the SAME session with zero mic restart
    expect(h.controller.getPhase()).toBe('handsfree')
    expect(h.audioCommands.filter((c) => c.action === 'start').length).toBe(1)
    expect(h.audioCommands.filter((c) => c.action === 'stop').length).toBe(0)
    expect(h.pillStates[h.pillStates.length - 1].status).toBe('handsfree')

    // Stays open well past the 480ms grace timer until user taps again or clicks confirm
    await vi.advanceTimersByTimeAsync(1200)
    expect(h.controller.getPhase()).toBe('handsfree')

    // Single tap closes hands-free and injects text cleanly
    h.emitKeyEvent({
      event: 'handsfree_toggle',
      active: false,
      hotkey: 'right_option',
      ts: Date.now()
    })
    expect(h.controller.getPhase()).toBe('processing')
    expect(h.mocks.finishSession).toHaveBeenCalledWith(sessionId)

    h.emitFinal({
      sessionId,
      text: 'Hands free stays open smoothly',
      words: [],
      language: 'en',
      inferenceMs: 95,
      audioMs: 1800
    })
    await flushMicrotasks()

    // Text is injected IMMEDIATELY before the 110ms pill processing floor finishes
    expect(h.mocks.injectText).toHaveBeenCalledWith('Hands free stays open smoothly', {
      mode: 'auto',
      targetPid: 4242
    })
    expect(h.pillStates.some((s) => s.status === 'injected')).toBe(false)

    await vi.advanceTimersByTimeAsync(120)
    await flushMicrotasks()
    expect(h.pillStates[h.pillStates.length - 1].status).toBe('injected')
  })

  it('7.7 Accidental single quick tap cancels silently after double-tap grace expires without flashing No speech heard', async () => {
    const h = createHarness()
    h.db.settings.update({ doubleTapHandsFree: true, hotkey: 'fn' })

    const sessionId = await startListeningSession(h)
    h.emitKeyEvent({ event: 'hotkey_up', hotkey: 'fn', durationMs: 85, ts: Date.now() })
    expect(h.controller.getPhase()).toBe('listening')

    // No second tap arrives within 480ms -> silently cancels without error flash
    await vi.advanceTimersByTimeAsync(500)
    await flushMicrotasks()

    expect(h.controller.getPhase()).toBe('idle')
    expect(h.mocks.cancelSession).toHaveBeenCalledWith(sessionId)
    expect(h.pillStates.some((s) => s.status === 'error')).toBe(false)
    expect(h.pillStates[h.pillStates.length - 1].status).toBe('idle')
  })

  it('7.8 Late AX context capture preserves targetPid for automatic injection when getContext exceeds 120ms budget', async () => {
    const h = createHarness()

    const deferred: { resolve: ((ctx: PasteContext) => void) | null } = { resolve: null }
    h.mocks.getContext.mockImplementationOnce(
      () =>
        new Promise<PasteContext>((resolve) => {
          deferred.resolve = resolve
        })
    )

    h.emitKeyEvent({ event: 'hotkey_down', hotkey: 'fn', ts: Date.now() })
    // Exceed 120ms pill-positioning budget so dictation starts promptly
    await vi.advanceTimersByTimeAsync(150)
    await flushMicrotasks()
    expect(h.startedSessions.length).toBe(1)
    const sessionId = h.startedSessions[0].sessionId

    // Slow Chrome AX wakeup resolves 80ms later while user is still speaking
    deferred.resolve?.({
      ...DEFAULT_CONTEXT,
      app: { bundleId: 'com.google.Chrome', name: 'Google Chrome', pid: 7777 }
    })
    await flushMicrotasks()

    await finishWithFinal(h, sessionId, {
      text: 'Inject straight into Chrome',
      inferenceMs: 82,
      audioMs: 1400
    })

    expect(h.mocks.injectText).toHaveBeenLastCalledWith('Inject straight into Chrome', {
      mode: 'auto',
      targetPid: 7777
    })
    expect(h.db.dictations.list().items[0].app_name).toBe('Google Chrome')
  })

  it('7.9 Primary + Secondary auto-switching works within a single multilingual pack and automatically includes newly downloaded packs', async () => {
    const h = createHarness()

    // Case A: Single pack (en-es-it-pt) with Primary = en, Secondary = es -> auto-switches en <-> es only
    h.db.settings.update({
      primaryLanguage: 'en',
      secondaryLanguage: 'es',
      autoDetectLanguage: true
    })
    h.setModelsSnapshot({
      ...DEFAULT_MODELS_SNAPSHOT,
      hasTinyLid: true,
      installedIds: [SILERO_VAD_ID, TINYPAR_ID, TINYLID_ID, DEFAULT_ASR_PACK_ID]
    })

    const bilingualSessionId = await startListeningSession(h)
    const bilingualPayload = h.startedSessions[h.startedSessions.length - 1]
    expect(bilingualPayload.autoDetect).toBe(true)
    expect(bilingualPayload.candidateLanguages).toEqual(['en', 'es'])
    expect(bilingualPayload.installedPacksByLang).toEqual({
      en: 'en-es-it-pt.tzf',
      es: 'en-es-it-pt.tzf'
    })

    await finishWithFinal(h, bilingualSessionId, {
      text: 'Hola mundo',
      language: 'es',
      inferenceMs: 70,
      audioMs: 1100
    })
    expect(h.db.dictations.list().items[0].language).toBe('es')

    // Case B: User later downloads Japanese ('ja') pack -> automatically added to candidates
    h.setModelsSnapshot({
      ...DEFAULT_MODELS_SNAPSHOT,
      hasTinyLid: true,
      installedIds: [SILERO_VAD_ID, TINYPAR_ID, TINYLID_ID, DEFAULT_ASR_PACK_ID, 'ja']
    })

    const trilingualSessionId = await startListeningSession(h)
    const trilingualPayload = h.startedSessions[h.startedSessions.length - 1]
    expect(trilingualPayload.autoDetect).toBe(true)
    expect(trilingualPayload.candidateLanguages).toEqual(['en', 'es', 'ja'])
    expect(trilingualPayload.installedPacksByLang).toEqual({
      en: 'en-es-it-pt.tzf',
      es: 'en-es-it-pt.tzf',
      ja: 'ja.tzf'
    })

    await finishWithFinal(h, trilingualSessionId, {
      text: 'こんにちは',
      language: 'ja',
      inferenceMs: 75,
      audioMs: 1200
    })
    expect(h.db.dictations.list().items[0].language).toBe('ja')
  })

  it('7.10 Explicit secondaryLanguage from a multilingual pack excludes unselected sibling languages (e.g. mr/ur when hi is selected) while still including additional packs', async () => {
    const h = createHarness()

    h.db.settings.update({
      primaryLanguage: 'en',
      secondaryLanguage: 'hi',
      autoDetectLanguage: true
    })
    h.setModelsSnapshot({
      ...DEFAULT_MODELS_SNAPSHOT,
      hasTinyLid: true,
      installedIds: [SILERO_VAD_ID, TINYPAR_ID, TINYLID_ID, DEFAULT_ASR_PACK_ID, 'hi-mr-ur']
    })

    const enHiSessionId = await startListeningSession(h)
    const enHiPayload = h.startedSessions[h.startedSessions.length - 1]
    expect(enHiPayload.autoDetect).toBe(true)
    expect(enHiPayload.candidateLanguages).toEqual(['en', 'hi'])
    expect(enHiPayload.installedPacksByLang).toEqual({
      en: 'en-es-it-pt.tzf',
      hi: 'hi-mr-ur.tzf'
    })

    await finishWithFinal(h, enHiSessionId, {
      text: 'नमस्ते भाई',
      language: 'hi',
      inferenceMs: 80,
      audioMs: 1300
    })
    expect(h.db.dictations.list().items[0].language).toBe('hi')

    // Adding a 3rd pack ('ja') appends 'ja' without re-introducing 'es'/'it'/'pt'/'mr'/'ur'
    h.setModelsSnapshot({
      ...DEFAULT_MODELS_SNAPSHOT,
      hasTinyLid: true,
      installedIds: [SILERO_VAD_ID, TINYPAR_ID, TINYLID_ID, DEFAULT_ASR_PACK_ID, 'hi-mr-ur', 'ja']
    })

    const threePackSessionId = await startListeningSession(h)
    const threePackPayload = h.startedSessions[h.startedSessions.length - 1]
    expect(threePackPayload.candidateLanguages).toEqual(['en', 'hi', 'ja'])
    expect(threePackPayload.installedPacksByLang).toEqual({
      en: 'en-es-it-pt.tzf',
      hi: 'hi-mr-ur.tzf',
      ja: 'ja.tzf'
    })

    await finishWithFinal(h, threePackSessionId, {
      text: 'Hello',
      language: 'en',
      inferenceMs: 65,
      audioMs: 900
    })
  })

  it('7.11 Auto-copies to clipboard and flashes copied-fallback when no editable target is focused (both hotkey release and hands-free confirm)', async () => {
    const h = createHarness()

    h.mocks.injectText.mockImplementation(
      async (text): Promise<PasteInjectResult> => ({
        ok: false,
        method: 'clipboard_fallback',
        chars: text.length,
        reason: 'no_editable_target'
      })
    )

    // Path A: Push-to-talk hotkey release
    const pttSessionId = await startListeningSession(h)
    await finishWithFinal(h, pttSessionId, {
      text: 'Copied when nothing is focused',
      language: 'en',
      inferenceMs: 55,
      audioMs: 1000
    })

    expect(h.pillStates[h.pillStates.length - 1]?.status).toBe('copied-fallback')
    expect(h.db.dictations.list().items[0].inject_method).toBe('clipboard_fallback')

    // Path B: Hands-free tick button confirm (confirmHandsFree)
    h.emitKeyEvent({ event: 'handsfree_toggle', active: true, hotkey: 'fn', ts: Date.now() })
    await flushMicrotasks()
    const hfSessionId = h.startedSessions[h.startedSessions.length - 1].sessionId

    h.controller.confirmHandsFree()
    h.emitFinal({
      sessionId: hfSessionId,
      text: 'Copied from hands free tick',
      words: [],
      language: 'en',
      inferenceMs: 62,
      audioMs: 1100
    })
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(200)
    await flushMicrotasks()

    expect(h.pillStates[h.pillStates.length - 1]?.status).toBe('copied-fallback')
    expect(h.db.dictations.list().items[0].text).toBe('Copied from hands free tick')
    expect(h.db.dictations.list().items[0].inject_method).toBe('clipboard_fallback')
  })

  it('7.12 Focused Dashboard copies to clipboard when no input is active, and inserts directly when an input is focused', async () => {
    clipboardWriteText.mockClear()
    const h = createHarness()

    let editableInDashboard = false
    const insertText = vi.fn(async () => undefined)
    const executeJavaScript = vi.fn(async () => editableInDashboard)
    const fakeDashboard = {
      isDestroyed: () => false,
      isFocused: () => true,
      webContents: {
        executeJavaScript,
        insertText
      }
    }
    h.mocks.getDashboardWindow.mockReturnValue(
      fakeDashboard as unknown as ReturnType<WindowManager['getDashboardWindow']>
    )

    // No editable input focused in Dashboard -> copy to clipboard
    const s1 = await startListeningSession(h)
    await finishWithFinal(h, s1, {
      text: 'Dashboard non-editable dictation',
      language: 'en',
      inferenceMs: 48,
      audioMs: 900
    })

    expect(clipboardWriteText).toHaveBeenCalledWith('Dashboard non-editable dictation')
    expect(insertText).not.toHaveBeenCalled()
    expect(h.mocks.injectText).not.toHaveBeenCalled()
    expect(h.pillStates[h.pillStates.length - 1]?.status).toBe('copied-fallback')
    expect(h.db.dictations.list().items[0].inject_method).toBe('clipboard_fallback')

    // Editable input focused in Dashboard -> insertText directly
    clipboardWriteText.mockClear()
    editableInDashboard = true
    const s2 = await startListeningSession(h)
    await finishWithFinal(h, s2, {
      text: 'Dashboard editable input text',
      language: 'en',
      inferenceMs: 45,
      audioMs: 850
    })

    expect(insertText).toHaveBeenCalledWith('Dashboard editable input text')
    expect(clipboardWriteText).not.toHaveBeenCalled()
    expect(h.pillStates[h.pillStates.length - 1]?.status).toBe('injected')
    expect(h.db.dictations.list().items[0].inject_method).toBe('paste')
  })
})
