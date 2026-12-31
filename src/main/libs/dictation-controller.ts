import { randomUUID } from 'node:crypto'
import { clipboard, screen } from 'electron'
import { isIdeOrTerminalApp } from '@shared/constants/ide-apps'
import { findPackForLanguage } from '@shared/constants/models'
import type { DictationRecord, PillStatePayload } from '@shared/types/dictation'
import type { InvalidationKey } from '@shared/types/ipc'
import type { ModelCatalogEntry, ModelsStatusSnapshot } from '@shared/types/model'
import type { KeyHookEvent, PasteContext, PasteInjectResult, Rect } from '@shared/types/native'
import type { AppSettings } from '@shared/types/settings'
import type { WorkerStartSessionPayload } from '@shared/types/worker'
import type { PillAudioStatusPayload } from '../ipc/types'
import { extractBpeTerms } from '../utils/bpe-context'
import { getModelsDir } from '../utils/paths'
import { computePillPosition } from '../utils/pill-geometry'
import { postProcessTranscript, type LastInjectionContext } from '../utils/text-postprocessor'
import type {
  AsrController,
  AsrErrorPayload,
  AsrFinalPayload,
  AsrLanguageDetectedPayload,
  AsrPartialPayload
} from './asr-controller'
import type { PitchFlowDatabase } from './db'
import type { ModelManager } from './model-manager'
import type { KeyHookBridge } from './swift-key-hook'
import type { PasteBridge } from './swift-paste'
import type { TrayController } from './tray'
import type { WindowManager } from './windows'

const CONTEXT_TIMEOUT_MS = 120
const PROCESSING_FLOOR_MS = 110
const PARTIAL_THROTTLE_MS = 50
const FINISH_TIMEOUT_MS = 12_000
const INJECTED_FLASH_MS = 950
const NO_SPEECH_FLASH_MS = 2200
const ERROR_FLASH_MS = 2800
const COPIED_FALLBACK_FLASH_MS = 2800
const QUICK_TAP_MAX_MS = 220
const DOUBLE_TAP_GRACE_MS = 480

const FALLBACK_WORK_AREA: Rect = { x: 0, y: 0, width: 1440, height: 900 }

export type DictationPhase = 'idle' | 'listening' | 'handsfree' | 'processing'

export interface DictationControllerDeps {
  db: PitchFlowDatabase
  modelManager: ModelManager
  asrController: AsrController
  keyHook: KeyHookBridge
  pasteBridge: PasteBridge
  windowManager: WindowManager
  tray: TrayController
  broadcastInvalidation: (keys: InvalidationKey[]) => void
  onHotkeyTestEvent?: (ev: KeyHookEvent) => void
}

export interface DictationController {
  handlePillAudioStatus: (status: PillAudioStatusPayload) => void
  confirmHandsFree: () => void
  cancelHandsFree: () => void
  toggleHandsFreeFromTray: () => void
  setHotkeyTestMode: (enabled: boolean) => void
  syncIdleMode: () => void
  simulateDictation: (text: string, latencyMs?: number) => DictationRecord
  setPillStateForE2e: (payload: PillStatePayload) => void
  getPhase: () => DictationPhase
  dispose: () => void
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const countWords = (text: string): number => {
  const trimmed = text.trim()
  if (!trimmed) return 0
  return trimmed.split(/\s+/).filter(Boolean).length
}

const formatConciseError = (message: string): string => {
  const trimmed = message.trim()
  if (!trimmed) return 'Dictation failed'
  const firstLine = trimmed.split(/\r?\n/)[0] ?? trimmed
  return firstLine.length > 42 ? `${firstLine.slice(0, 39)}...` : firstLine
}

const getDisplayWorkArea = (anchorPoint?: { x: number; y: number } | null): Rect => {
  try {
    const point = anchorPoint ?? screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint({
      x: Math.round(point.x),
      y: Math.round(point.y)
    })
    return display.workArea
  } catch {
    try {
      return screen.getPrimaryDisplay().workArea
    } catch {
      return FALLBACK_WORK_AREA
    }
  }
}

const resolveLanguageInPack = (preferredLanguage: string, pack: ModelCatalogEntry): string => {
  const cleaned = preferredLanguage.trim().replace(/_/g, '-').toLowerCase()
  const base = cleaned.split('-')[0] ?? cleaned

  const exactMatch = pack.languages.find((lang) => lang.toLowerCase() === cleaned)
  if (exactMatch) return exactMatch

  const baseMatch = pack.languages.find((lang) => lang.toLowerCase() === base)
  if (baseMatch) return baseMatch

  return pack.languages[0] ?? 'en'
}

const resolveInstalledAsrPacks = (
  catalog: readonly ModelCatalogEntry[],
  modelsStatus: ModelsStatusSnapshot
): ModelCatalogEntry[] => {
  const installedSet = new Set(modelsStatus.installedIds)
  return catalog.filter((entry) => entry.kind === 'asr' && installedSet.has(entry.id))
}

const resolvePrimaryInstalledPack = (
  primaryLanguage: string,
  catalog: readonly ModelCatalogEntry[],
  modelsStatus: ModelsStatusSnapshot
): ModelCatalogEntry | null => {
  const installedSet = new Set(modelsStatus.installedIds)
  const preferred = findPackForLanguage(primaryLanguage, modelsStatus.installedIds)
  if (preferred && installedSet.has(preferred.id)) {
    return preferred
  }
  const installedAsr = resolveInstalledAsrPacks(catalog, modelsStatus)
  return installedAsr[0] ?? null
}

const normalizeBaseLang = (lang: string): string => {
  const trimmed = lang.trim().replace(/_/g, '-').toLowerCase()
  return trimmed.split('-')[0] ?? trimmed
}

const buildAutoDetectMaps = (
  primaryLanguage: string,
  secondaryLanguage: string | null,
  primaryPack: ModelCatalogEntry,
  installedAsrPacks: readonly ModelCatalogEntry[]
): { candidateLanguages: string[]; installedPacksByLang: Record<string, string> } => {
  const installedPacksByLang: Record<string, string> = {}
  const candidateLanguages: string[] = []
  const seen = new Set<string>()

  const addCandidate = (lang: string, packRawFile: string): void => {
    const base = normalizeBaseLang(lang)
    if (!base || seen.has(base)) return
    seen.add(base)
    candidateLanguages.push(base)
    installedPacksByLang[base] = packRawFile
  }

  // 1. Always register the user's primary language on its pack
  addCandidate(primaryLanguage, primaryPack.rawFile)

  // 2. If user selected a secondary language and we have an installed pack for it, add it next
  let secondaryPackId: string | null = null
  if (secondaryLanguage) {
    const secBase = normalizeBaseLang(secondaryLanguage)
    const secPack = installedAsrPacks.find((pack) =>
      pack.languages.some((l) => normalizeBaseLang(l) === secBase)
    )
    if (secPack) {
      secondaryPackId = secPack.id
      addCandidate(secBase, secPack.rawFile)
    }
  }

  // 3. Automatically include languages from any additional installed ASR packs so any
  //    language the user downloads later works with auto-switching automatically.
  //    Do not leak unselected sibling languages from the primary or secondary pack
  //    (for example, mr/ur when the user explicitly picked hi as secondary), since
  //    extra sibling candidates dilute TinyLID probability and can misroute closely
  //    related languages. When >=2 packs are installed with no secondary language set,
  //    include all languages across all installed packs.
  const includePrimaryPackSiblings = !secondaryLanguage && installedAsrPacks.length >= 2
  for (const pack of installedAsrPacks) {
    if (pack.id === primaryPack.id && !includePrimaryPackSiblings) continue
    if (secondaryPackId !== null && pack.id === secondaryPackId) continue
    for (const lang of pack.languages) {
      addCandidate(lang, pack.rawFile)
    }
  }

  return { candidateLanguages, installedPacksByLang }
}

const fetchContextWithBudget = (
  pasteBridge: PasteBridge,
  budgetMs: number,
  onLateContext?: (ctx: PasteContext) => void
): Promise<PasteContext | null> =>
  new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(null)
    }, budgetMs)

    pasteBridge
      .getContext({ wakeElectron: true })
      .then((ctx) => {
        if (settled) {
          onLateContext?.(ctx)
          return
        }
        settled = true
        clearTimeout(timer)
        resolve(ctx)
      })
      .catch(() => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(null)
      })
  })

export const createDictationController = (deps: DictationControllerDeps): DictationController => {
  const {
    db,
    modelManager,
    asrController,
    keyHook,
    pasteBridge,
    windowManager,
    tray,
    broadcastInvalidation
  } = deps

  const emitHotkeyTestEvent = deps.onHotkeyTestEvent ?? windowManager.broadcastHotkeyTestEvent

  let phase: DictationPhase = 'idle'
  let activeSessionId: string | null = null
  let activeContext: PasteContext | null = null
  let activeLanguage = 'en'
  let activeCodeSpeak = false
  let activeBpeCount = 0
  let whisperLive = false
  let whisperUsedInSession = false
  let activeGhostText = ''
  let activeStartedAt = 0
  let processingStartedAt = 0
  let lastInjection: LastInjectionContext | null = null
  let hotkeyTestMode = false

  let isStartingSession = false
  let startSequence = 0
  let pillPositioned = false

  let transientTimer: ReturnType<typeof setTimeout> | null = null
  let finishTimeoutTimer: ReturnType<typeof setTimeout> | null = null
  let pendingPartialTimer: ReturnType<typeof setTimeout> | null = null
  let doubleTapGraceTimer: ReturnType<typeof setTimeout> | null = null
  let lastPartialSentAt = 0

  let disposed = false

  const clearTransientTimer = (): void => {
    if (transientTimer !== null) {
      clearTimeout(transientTimer)
      transientTimer = null
    }
  }

  const clearFinishTimeout = (): void => {
    if (finishTimeoutTimer !== null) {
      clearTimeout(finishTimeoutTimer)
      finishTimeoutTimer = null
    }
  }

  const clearPartialTimer = (): void => {
    if (pendingPartialTimer !== null) {
      clearTimeout(pendingPartialTimer)
      pendingPartialTimer = null
    }
  }

  const clearDoubleTapGraceTimer = (): void => {
    if (doubleTapGraceTimer !== null) {
      clearTimeout(doubleTapGraceTimer)
      doubleTapGraceTimer = null
    }
  }

  const injectTextSmart = async (
    text: string,
    mode: AppSettings['injectMode'],
    targetPid?: number | null
  ): Promise<PasteInjectResult> => {
    const dashboard = windowManager.getDashboardWindow()
    if (dashboard && !dashboard.isDestroyed() && dashboard.isFocused()) {
      try {
        const hasEditableFocus = Boolean(
          await dashboard.webContents.executeJavaScript(`(() => {
            const el = document.activeElement;
            if (!el) return false;
            if (el.isContentEditable) return true;
            const tag = el.tagName;
            if (tag === 'TEXTAREA') return !el.disabled && !el.readOnly;
            if (tag === 'INPUT') {
              const type = (el.type || 'text').toLowerCase();
              const nonTextTypes = new Set([
                'button', 'checkbox', 'color', 'file', 'hidden',
                'image', 'radio', 'range', 'reset', 'submit'
              ]);
              return !el.disabled && !el.readOnly && !nonTextTypes.has(type);
            }
            return false;
          })()`)
        )
        if (hasEditableFocus) {
          await dashboard.webContents.insertText(text)
          return {
            ok: true,
            method: 'paste',
            chars: text.length,
            restoredClipboard: true
          }
        }
        clipboard.writeText(text)
        return {
          ok: false,
          method: 'clipboard_fallback',
          chars: text.length,
          reason: 'no_editable_target'
        }
      } catch {
        // Fall back to native paste helper if Electron webContents inspection fails
      }
    }
    const safeTargetPid =
      typeof targetPid === 'number' && targetPid > 0 && targetPid !== process.pid
        ? targetPid
        : undefined
    return pasteBridge.injectText(
      text,
      safeTargetPid !== undefined ? { mode, targetPid: safeTargetPid } : { mode }
    )
  }

  const positionPillAtBottomCenter = (): void => {
    const workArea = getDisplayWorkArea(null)
    const pos = computePillPosition({
      mode: 'bottom-center',
      caret: null,
      workArea
    })
    windowManager.positionPill({ x: pos.x, y: pos.y })
    pillPositioned = true
  }

  const buildIdlePayload = (settings: AppSettings): PillStatePayload => ({
    status: 'idle',
    language: settings.primaryLanguage || 'en',
    codeSpeakActive: false,
    whisperActive: false,
    ghostText: '',
    idleMode: settings.pillIdleMode,
    showGhostSubtitles: settings.showGhostSubtitles,
    showLatencyBadge: settings.showLatencyBadge
  })

  const buildActivePayload = (
    status: 'listening' | 'handsfree' | 'processing',
    settings: AppSettings
  ): PillStatePayload => ({
    status,
    language: activeLanguage,
    codeSpeakActive: activeCodeSpeak,
    whisperActive: whisperLive,
    ghostText: activeGhostText,
    startedAt: activeStartedAt,
    idleMode: settings.pillIdleMode,
    showGhostSubtitles: settings.showGhostSubtitles,
    showLatencyBadge: settings.showLatencyBadge
  })

  const syncIdleMode = (): void => {
    if (disposed || phase !== 'idle' || transientTimer !== null) {
      return
    }
    const settings = db.settings.get()
    windowManager.setPillInteractive(false)
    windowManager.sendPillState(buildIdlePayload(settings))

    if (settings.pillIdleMode === 'hidden') {
      windowManager.hidePill()
      return
    }

    positionPillAtBottomCenter()
    windowManager.showPillInactive()
  }

  const flashPillState = (payload: PillStatePayload, durationMs: number): void => {
    if (disposed) return
    clearTransientTimer()
    windowManager.setPillInteractive(false)
    if (!pillPositioned) {
      positionPillAtBottomCenter()
    }
    windowManager.sendPillState(payload)
    windowManager.showPillInactive()

    transientTimer = setTimeout(() => {
      transientTimer = null
      if (!disposed && phase === 'idle') {
        syncIdleMode()
      }
    }, durationMs)
  }

  const flashError = (errorMessage: string, durationMs = ERROR_FLASH_MS): void => {
    const settings = db.settings.get()
    flashPillState(
      {
        status: 'error',
        language: activeLanguage || settings.primaryLanguage || 'en',
        codeSpeakActive: false,
        whisperActive: false,
        ghostText: '',
        errorMessage,
        idleMode: settings.pillIdleMode,
        showGhostSubtitles: settings.showGhostSubtitles,
        showLatencyBadge: settings.showLatencyBadge
      },
      durationMs
    )
  }

  const sendActivePillState = (settings?: AppSettings): void => {
    if (phase !== 'listening' && phase !== 'handsfree' && phase !== 'processing') {
      return
    }
    const currentSettings = settings ?? db.settings.get()
    windowManager.sendPillState(buildActivePayload(phase, currentSettings))
  }

  const abortStartingSessionSilently = (clearHandsFree = false): void => {
    const sessionId = activeSessionId
    startSequence += 1
    isStartingSession = false
    clearDoubleTapGraceTimer()
    clearPartialTimer()
    clearFinishTimeout()
    activeSessionId = null
    activeContext = null
    activeGhostText = ''
    activeCodeSpeak = false
    activeBpeCount = 0
    whisperLive = false
    whisperUsedInSession = false
    phase = 'idle'
    if (sessionId) {
      windowManager.sendPillAudioCommand({
        action: 'stop',
        sessionId,
        soundChimes: false,
        cancelled: true
      })
    }
    keyHook.setRecordingState(false, clearHandsFree ? { clearHandsFree: true } : undefined)
    tray.setRecording(false)
    tray.setStatusLabel('Ready')
    windowManager.setPillInteractive(false)
    syncIdleMode()
  }

  const cancelActiveSession = (): void => {
    startSequence += 1
    isStartingSession = false
    clearDoubleTapGraceTimer()
    clearPartialTimer()
    clearFinishTimeout()
    clearTransientTimer()

    const sessionId = activeSessionId
    activeSessionId = null
    activeContext = null
    activeGhostText = ''
    activeCodeSpeak = false
    activeBpeCount = 0
    whisperLive = false
    whisperUsedInSession = false
    phase = 'idle'

    windowManager.sendPillAudioCommand({
      action: 'stop',
      ...(sessionId ? { sessionId } : {}),
      soundChimes: false,
      cancelled: true
    })
    if (sessionId) {
      asrController.cancelSession(sessionId)
    }

    keyHook.setRecordingState(false, { clearHandsFree: true })
    tray.setRecording(false)
    tray.setStatusLabel('Ready')
    windowManager.setPillInteractive(false)
    syncIdleMode()
  }

  const beginDictation = async (mode: 'listening' | 'handsfree'): Promise<void> => {
    if (disposed) return

    clearDoubleTapGraceTimer()
    clearTransientTimer()
    clearPartialTimer()
    clearFinishTimeout()

    const settings = db.settings.get()
    const modelsStatus = modelManager.checkModelsReady()
    if (!modelsStatus.ready) {
      if (mode === 'handsfree') {
        keyHook.setRecordingState(false, { clearHandsFree: true })
      }
      flashError('Model not ready', ERROR_FLASH_MS)
      return
    }

    const catalog = modelManager.getCatalog()
    const primaryPack = resolvePrimaryInstalledPack(settings.primaryLanguage, catalog, modelsStatus)
    if (!primaryPack) {
      if (mode === 'handsfree') {
        keyHook.setRecordingState(false, { clearHandsFree: true })
      }
      flashError('Model not ready', ERROR_FLASH_MS)
      return
    }

    const sessionId = randomUUID()
    const mySeq = ++startSequence
    isStartingSession = true
    phase = mode
    activeSessionId = sessionId
    activeContext = null
    activeLanguage = resolveLanguageInPack(settings.primaryLanguage, primaryPack)
    activeCodeSpeak = false
    activeBpeCount = 0
    activeGhostText = ''
    lastPartialSentAt = 0
    activeStartedAt = Date.now()
    const alwaysWhisper = settings.whisperMode === 'always'
    whisperLive = alwaysWhisper
    whisperUsedInSession = alwaysWhisper

    keyHook.setRecordingState(true, mode === 'handsfree' ? { handsFree: true } : undefined)
    tray.setRecording(true)
    tray.setStatusLabel(mode === 'handsfree' ? 'Hands-Free Listening…' : 'Listening…')

    // Start pill capture IMMEDIATELY (in parallel with context fetch + ASR session
    // setup) so mic/worklet startup overlaps prep work. The worker buffers
    // pre-session PCM and attaches it once start_session arrives — no early
    // speech is lost even if the session opens after the first chunks.
    windowManager.sendPillAudioCommand({
      action: 'start',
      sessionId,
      whisperMode: settings.whisperMode,
      preferredDeviceId: settings.preferredMicDeviceId,
      smartAirpodsFallback: settings.smartAirpodsMicFallback,
      soundChimes: settings.soundChimes
    })

    const ctx = await fetchContextWithBudget(pasteBridge, CONTEXT_TIMEOUT_MS, (lateCtx) => {
      if (!disposed && activeSessionId === sessionId && activeContext === null) {
        activeContext = lateCtx
      }
    })

    if (disposed || mySeq !== startSequence || activeSessionId !== sessionId) {
      windowManager.sendPillAudioCommand({
        action: 'stop',
        sessionId,
        soundChimes: false,
        cancelled: true
      })
      return
    }
    if (phase !== 'listening' && phase !== 'handsfree') {
      isStartingSession = false
      windowManager.sendPillAudioCommand({
        action: 'stop',
        sessionId,
        soundChimes: false,
        cancelled: true
      })
      return
    }

    isStartingSession = false
    activeContext = ctx

    const anchorPoint =
      ctx?.caret && ctx.caretSource !== 'none'
        ? { x: ctx.caret.x, y: ctx.caret.y }
        : null
    const workArea = getDisplayWorkArea(anchorPoint)
    const position = computePillPosition({
      mode: settings.pillPosition,
      caret: ctx?.caret ?? null,
      caretSource: ctx?.caretSource,
      workArea
    })
    windowManager.positionPill({ x: position.x, y: position.y })
    pillPositioned = true
    windowManager.setPillInteractive(false)
    windowManager.showPillInactive()

    const codeSpeakActive =
      settings.codeSpeakMode === 'always' ||
      (settings.codeSpeakMode === 'auto-ide' && isIdeOrTerminalApp(ctx?.app?.bundleId))
    activeCodeSpeak = codeSpeakActive

    const dictionaryEntries = db.dictionary.list()
    const dictionaryTerms = dictionaryEntries
      .map((entry) => entry.term.trim())
      .filter((term) => term.length > 0)

    const bpeTerms = settings.appAwareBpeBiasing
      ? extractBpeTerms({
          windowTitle: ctx?.windowTitle,
          nearbyText: ctx?.nearbyText,
          dictionaryTerms
        })
      : extractBpeTerms({ dictionaryTerms })
    activeBpeCount = bpeTerms.length

    const installedAsrPacks = resolveInstalledAsrPacks(catalog, modelsStatus)
    const { candidateLanguages, installedPacksByLang } = buildAutoDetectMaps(
      activeLanguage,
      settings.secondaryLanguage,
      primaryPack,
      installedAsrPacks
    )
    const useAutoDetect =
      settings.autoDetectLanguage && modelsStatus.hasTinyLid && candidateLanguages.length >= 2

    if (!asrController.isRunning()) {
      void asrController
        .start({
          modelsDir: getModelsDir(),
          threads: settings.asrThreads,
          defaultPackFile: primaryPack.rawFile,
          enableTinyPar: true,
          enableTinyLid: true
        })
        .catch((err) => {
          console.error(
            '[dictation-controller] Failed to start ASR worker on demand:',
            err instanceof Error ? err.message : String(err)
          )
        })
    }

    const sessionPayload: WorkerStartSessionPayload = {
      sessionId,
      packFile: primaryPack.rawFile,
      language: activeLanguage,
      beam: settings.asrBeamMode === 'fast' ? 1 : 0,
      lowCpu: 0,
      bpeTerms,
      bpeStrength: settings.bpeBiasStrength,
      autoDetect: useAutoDetect
    }

    if (useAutoDetect) {
      sessionPayload.candidateLanguages = candidateLanguages
      sessionPayload.installedPacksByLang = installedPacksByLang
    }

    asrController.startSession(sessionPayload)

    sendActivePillState(settings)
  }

  const stopAndFinish = (): void => {
    if (disposed) return
    if ((phase !== 'listening' && phase !== 'handsfree') || !activeSessionId) {
      return
    }

    const wasHandsFree = phase === 'handsfree'
    const sessionId = activeSessionId
    const settings = db.settings.get()

    clearDoubleTapGraceTimer()
    clearPartialTimer()
    phase = 'processing'
    processingStartedAt = Date.now()

    windowManager.sendPillAudioCommand({
      action: 'stop',
      sessionId,
      soundChimes: settings.soundChimes
    })
    keyHook.setRecordingState(false, wasHandsFree ? { clearHandsFree: true } : undefined)
    tray.setRecording(false)
    tray.setStatusLabel('Transcribing…')
    windowManager.setPillInteractive(false)

    sendActivePillState(settings)
    asrController.finishSession(sessionId)

    clearFinishTimeout()
    finishTimeoutTimer = setTimeout(() => {
      finishTimeoutTimer = null
      if (disposed || phase !== 'processing' || activeSessionId !== sessionId) {
        return
      }
      asrController.cancelSession(sessionId)
      activeSessionId = null
      activeContext = null
      phase = 'idle'
      keyHook.setRecordingState(false, { clearHandsFree: true })
      tray.setStatusLabel('Ready')
      flashError('Transcription timed out', ERROR_FLASH_MS)
    }, FINISH_TIMEOUT_MS)
  }

  const handlePartial = (payload: AsrPartialPayload): void => {
    if (disposed) return
    if (payload.sessionId !== activeSessionId) return
    if (phase !== 'listening' && phase !== 'handsfree') return

    if (payload.language) {
      activeLanguage = payload.language
    }
    activeGhostText = payload.text

    const now = Date.now()
    const elapsed = now - lastPartialSentAt
    if (elapsed >= PARTIAL_THROTTLE_MS) {
      clearPartialTimer()
      lastPartialSentAt = now
      sendActivePillState()
      return
    }

    if (pendingPartialTimer === null) {
      pendingPartialTimer = setTimeout(() => {
        pendingPartialTimer = null
        if (disposed || payload.sessionId !== activeSessionId) return
        if (phase !== 'listening' && phase !== 'handsfree') return
        lastPartialSentAt = Date.now()
        sendActivePillState()
      }, PARTIAL_THROTTLE_MS - elapsed)
    }
  }

  const handleLanguageDetected = (payload: AsrLanguageDetectedPayload): void => {
    if (disposed) return
    if (payload.sessionId !== activeSessionId) return
    if (payload.language) {
      activeLanguage = payload.language
    }
    if (phase === 'listening' || phase === 'handsfree') {
      sendActivePillState()
    }
  }

  const awaitRemainingProcessingFloor = async (procStartedAt: number): Promise<void> => {
    const remainingFloor = PROCESSING_FLOOR_MS - (Date.now() - procStartedAt)
    if (remainingFloor > 0) {
      await delay(remainingFloor)
    }
  }

  const processFinalResult = async (
    payload: AsrFinalPayload,
    ctx: PasteContext | null,
    codeSpeakActive: boolean,
    bpeCount: number,
    whisperUsed: boolean,
    procStartedAt: number
  ): Promise<void> => {
    if (disposed) return
    if (activeSessionId !== null && activeSessionId !== payload.sessionId) {
      return
    }

    const settings = db.settings.get()
    const dictionary = db.dictionary.list()
    const snippets = db.snippets.list()
    const currentPid = ctx?.app?.pid ?? null
    const language = payload.language || activeLanguage || settings.primaryLanguage || 'en'
    const inferenceMs = Math.max(0, Math.round(payload.inferenceMs))
    const audioMs = Math.max(0, Math.round(payload.audioMs))

    const out = postProcessTranscript({
      rawText: payload.text,
      settings,
      codeSpeakActive,
      dictionary,
      snippets,
      lastInjection,
      currentPid
    })

    if (out.action === 'noop') {
      await awaitRemainingProcessingFloor(procStartedAt)
      if (disposed || (activeSessionId !== null && activeSessionId !== payload.sessionId)) {
        return
      }
      phase = 'idle'
      tray.setStatusLabel('Ready')
      flashError('No speech heard', NO_SPEECH_FLASH_MS)
      return
    }

    if (out.action === 'rollback') {
      await pasteBridge.rollback(out.rollbackCount)

      if (out.text.length > 0) {
        if (out.matchedSnippetId) {
          db.snippets.incrementUseCount(out.matchedSnippetId)
        }
        const injectResult = await injectTextSmart(out.text, settings.injectMode, currentPid)
        const wordCount = countWords(out.text)
        const wpm = audioMs > 0 ? Math.round((wordCount / audioMs) * 60_000) : 0

        db.dictations.create({
          text: out.text,
          rawText: payload.text,
          language,
          wordCount,
          audioMs,
          inferenceMs,
          wpm,
          appBundleId: ctx?.app?.bundleId ?? null,
          appName: ctx?.app?.name ?? null,
          bpeTermsCount: bpeCount,
          codeSpeakUsed: out.codeSpeakUsed,
          whisperUsed,
          injectMethod: injectResult.method
        })

        const invalidationKeys: InvalidationKey[] = out.matchedSnippetId
          ? ['history', 'stats', 'snippets']
          : ['history', 'stats']
        broadcastInvalidation(invalidationKeys)

        if (injectResult.ok && injectResult.method !== 'clipboard_fallback') {
          lastInjection = {
            text: out.text,
            chars: out.text.length,
            pid: currentPid,
            injectedAt: Date.now()
          }
        } else {
          lastInjection = null
        }
      } else {
        lastInjection = null
      }

      await awaitRemainingProcessingFloor(procStartedAt)
      if (disposed || (activeSessionId !== null && activeSessionId !== payload.sessionId)) {
        return
      }

      phase = 'idle'
      tray.setStatusLabel('Ready')
      flashPillState(
        {
          status: 'injected',
          language,
          codeSpeakActive: out.codeSpeakUsed,
          whisperActive: whisperUsed,
          ghostText: '',
          inferenceMs,
          undone: true,
          idleMode: settings.pillIdleMode,
          showGhostSubtitles: settings.showGhostSubtitles,
          showLatencyBadge: settings.showLatencyBadge
        },
        INJECTED_FLASH_MS
      )
      return
    }

    // Normal injection flow — inject immediately without waiting on pill floor animation
    if (out.matchedSnippetId) {
      db.snippets.incrementUseCount(out.matchedSnippetId)
    }

    const injectResult = await injectTextSmart(out.text, settings.injectMode, currentPid)

    const wordCount = countWords(out.text)
    const wpm = audioMs > 0 ? Math.round((wordCount / audioMs) * 60_000) : 0

    db.dictations.create({
      text: out.text,
      rawText: payload.text,
      language,
      wordCount,
      audioMs,
      inferenceMs,
      wpm,
      appBundleId: ctx?.app?.bundleId ?? null,
      appName: ctx?.app?.name ?? null,
      bpeTermsCount: bpeCount,
      codeSpeakUsed: out.codeSpeakUsed,
      whisperUsed,
      injectMethod: injectResult.method
    })

    const invalidationKeys: InvalidationKey[] = out.matchedSnippetId
      ? ['history', 'stats', 'snippets']
      : ['history', 'stats']
    broadcastInvalidation(invalidationKeys)

    if (injectResult.ok && injectResult.method !== 'clipboard_fallback') {
      lastInjection = {
        text: out.text,
        chars: out.text.length,
        pid: currentPid,
        injectedAt: Date.now()
      }
    } else {
      lastInjection = null
    }

    await awaitRemainingProcessingFloor(procStartedAt)
    if (disposed || (activeSessionId !== null && activeSessionId !== payload.sessionId)) {
      return
    }

    phase = 'idle'
    tray.setStatusLabel('Ready')

    if (injectResult.method === 'clipboard_fallback') {
      flashPillState(
        {
          status: 'copied-fallback',
          language,
          codeSpeakActive: out.codeSpeakUsed,
          whisperActive: whisperUsed,
          ghostText: '',
          inferenceMs,
          idleMode: settings.pillIdleMode,
          showGhostSubtitles: settings.showGhostSubtitles,
          showLatencyBadge: settings.showLatencyBadge
        },
        COPIED_FALLBACK_FLASH_MS
      )
      return
    }

    if (!injectResult.ok) {
      flashError(formatConciseError(injectResult.reason ?? 'Paste failed'), ERROR_FLASH_MS)
      return
    }

    flashPillState(
      {
        status: 'injected',
        language,
        codeSpeakActive: out.codeSpeakUsed,
        whisperActive: whisperUsed,
        ghostText: '',
        inferenceMs,
        idleMode: settings.pillIdleMode,
        showGhostSubtitles: settings.showGhostSubtitles,
        showLatencyBadge: settings.showLatencyBadge
      },
      INJECTED_FLASH_MS
    )
  }

  const handleFinal = (payload: AsrFinalPayload): void => {
    if (disposed) return
    if (payload.sessionId !== activeSessionId || phase !== 'processing') {
      return
    }

    clearFinishTimeout()
    clearPartialTimer()

    const ctx = activeContext
    const codeSpeakActive = activeCodeSpeak
    const bpeCount = activeBpeCount
    const whisperUsed = whisperUsedInSession
    const procStartedAt = processingStartedAt

    activeSessionId = null
    activeContext = null
    activeGhostText = ''
    whisperLive = false
    whisperUsedInSession = false

    void processFinalResult(
      payload,
      ctx,
      codeSpeakActive,
      bpeCount,
      whisperUsed,
      procStartedAt
    ).catch((err) => {
      console.error(
        '[dictation-controller] Unhandled error finalizing dictation:',
        err instanceof Error ? err.message : String(err)
      )
      if (!disposed && activeSessionId === null) {
        phase = 'idle'
        tray.setStatusLabel('Ready')
        flashError('Dictation failed', ERROR_FLASH_MS)
      }
    })
  }

  const handleAsrError = (payload: AsrErrorPayload): void => {
    if (disposed) return
    if (!payload.sessionId || payload.sessionId !== activeSessionId) {
      return
    }

    clearDoubleTapGraceTimer()
    clearFinishTimeout()
    clearPartialTimer()

    const sessionId = activeSessionId
    activeSessionId = null
    activeContext = null
    activeGhostText = ''
    whisperLive = false
    whisperUsedInSession = false
    isStartingSession = false
    phase = 'idle'

    windowManager.sendPillAudioCommand({
      action: 'stop',
      sessionId,
      soundChimes: false,
      cancelled: true
    })
    keyHook.setRecordingState(false, { clearHandsFree: true })
    tray.setRecording(false)
    tray.setStatusLabel('Ready')
    windowManager.setPillInteractive(false)

    flashError(formatConciseError(payload.message), ERROR_FLASH_MS)
  }

  const handleKeyHookEvent = (ev: KeyHookEvent): void => {
    if (disposed) return

    if (hotkeyTestMode) {
      emitHotkeyTestEvent(ev)
      return
    }

    switch (ev.event) {
      case 'hotkey_down': {
        if (phase === 'handsfree') {
          return
        }
        if (phase === 'listening') {
          clearDoubleTapGraceTimer()
          return
        }
        if (phase === 'processing' && activeSessionId) {
          asrController.cancelSession(activeSessionId)
          clearFinishTimeout()
          activeSessionId = null
        }
        void beginDictation('listening')
        break
      }

      case 'hotkey_up': {
        if (phase === 'listening') {
          const settings = db.settings.get()
          const isQuickTapForDoubleTap =
            settings.doubleTapHandsFree &&
            ev.durationMs < QUICK_TAP_MAX_MS &&
            activeGhostText.trim().length === 0

          if (isQuickTapForDoubleTap) {
            // Keep mic & ASR session alive across the double-tap gap so Tap 2 latches
            // hands-free seamlessly without restarting CoreAudio or flashing "No speech heard".
            const graceSessionId = activeSessionId
            clearDoubleTapGraceTimer()
            doubleTapGraceTimer = setTimeout(() => {
              doubleTapGraceTimer = null
              if (disposed || phase !== 'listening' || activeSessionId !== graceSessionId) {
                return
              }
              if (activeGhostText.trim().length > 0 && !isStartingSession) {
                stopAndFinish()
              } else {
                cancelActiveSession()
              }
            }, DOUBLE_TAP_GRACE_MS)
            return
          }

          if (isStartingSession) {
            abortStartingSessionSilently(false)
            return
          }
          stopAndFinish()
        }
        break
      }

      case 'handsfree_toggle': {
        clearDoubleTapGraceTimer()
        if (ev.active) {
          if (phase === 'listening') {
            phase = 'handsfree'
            keyHook.setRecordingState(true, { handsFree: true })
            tray.setStatusLabel('Hands-Free Listening…')
            if (!isStartingSession) {
              sendActivePillState()
            }
          } else if (phase === 'idle' || phase === 'processing') {
            if (phase === 'processing' && activeSessionId) {
              asrController.cancelSession(activeSessionId)
              clearFinishTimeout()
              activeSessionId = null
            }
            void beginDictation('handsfree')
          }
        } else if (phase === 'handsfree') {
          if (isStartingSession) {
            abortStartingSessionSilently(true)
            return
          }
          stopAndFinish()
        }
        break
      }

      case 'hotkey_cancel':
      case 'cancel': {
        if (phase !== 'idle') {
          cancelActiveSession()
        }
        break
      }

      default:
        break
    }
  }

  const handlePillAudioStatus = (status: PillAudioStatusPayload): void => {
    if (disposed) return

    if (!status.ok) {
      if (phase === 'listening' || phase === 'handsfree') {
        const sessionId = activeSessionId
        startSequence += 1
        isStartingSession = false
        clearDoubleTapGraceTimer()
        clearPartialTimer()
        clearFinishTimeout()
        activeSessionId = null
        activeContext = null
        activeGhostText = ''
        whisperLive = false
        whisperUsedInSession = false
        phase = 'idle'

        if (sessionId) {
          asrController.cancelSession(sessionId)
        }
        keyHook.setRecordingState(false, { clearHandsFree: true })
        tray.setRecording(false)
        tray.setStatusLabel('Ready')
        windowManager.setPillInteractive(false)

        flashError(formatConciseError(status.error ?? 'Mic blocked'), ERROR_FLASH_MS)
      }
      return
    }

    if (
      typeof status.whisperActive === 'boolean' &&
      (phase === 'listening' || phase === 'handsfree')
    ) {
      const settings = db.settings.get()
      const nextWhisperLive =
        settings.whisperMode === 'always' ||
        (settings.whisperMode === 'auto' && status.whisperActive)
      if (nextWhisperLive) {
        whisperUsedInSession = true
      }
      if (nextWhisperLive !== whisperLive) {
        whisperLive = nextWhisperLive
        sendActivePillState(settings)
      }
    }
  }

  const confirmHandsFree = (): void => {
    if (phase === 'handsfree') {
      if (isStartingSession) {
        abortStartingSessionSilently(true)
        return
      }
      stopAndFinish()
    }
  }

  const cancelHandsFree = (): void => {
    if (phase === 'handsfree' || phase === 'listening') {
      cancelActiveSession()
    }
  }

  const toggleHandsFreeFromTray = (): void => {
    clearDoubleTapGraceTimer()
    if (phase === 'handsfree') {
      if (isStartingSession) {
        abortStartingSessionSilently(true)
        return
      }
      stopAndFinish()
      return
    }
    if (phase === 'listening') {
      phase = 'handsfree'
      keyHook.setRecordingState(true, { handsFree: true })
      tray.setStatusLabel('Hands-Free Listening…')
      if (!isStartingSession) {
        sendActivePillState()
      }
      return
    }
    if (phase === 'idle') {
      void beginDictation('handsfree')
    }
  }

  const setHotkeyTestMode = (enabled: boolean): void => {
    hotkeyTestMode = enabled
    if (enabled && phase !== 'idle') {
      cancelActiveSession()
    }
  }

  const simulateDictation = (text: string, latencyMs = 78): DictationRecord => {
    const cleanText = text.trim()
    const wordCount = countWords(cleanText)
    const inferenceMs = Number.isFinite(latencyMs) ? Math.max(0, Math.round(latencyMs)) : 78
    const audioMs = Math.max(500, wordCount * 350)
    const wpm = audioMs > 0 ? Math.round((wordCount / audioMs) * 60_000) : 0
    const settings = db.settings.get()
    const language = settings.primaryLanguage || 'en'

    const record = db.dictations.create({
      text: cleanText,
      rawText: cleanText,
      language,
      wordCount,
      audioMs,
      inferenceMs,
      wpm,
      appBundleId: 'com.pitchflow.e2e',
      appName: 'PitchFlow E2E',
      injectMethod: 'paste'
    })

    broadcastInvalidation(['history', 'stats'])

    flashPillState(
      {
        status: 'injected',
        language,
        codeSpeakActive: false,
        whisperActive: false,
        ghostText: '',
        inferenceMs,
        idleMode: settings.pillIdleMode,
        showGhostSubtitles: settings.showGhostSubtitles,
        showLatencyBadge: settings.showLatencyBadge
      },
      INJECTED_FLASH_MS
    )

    return record
  }

  const setPillStateForE2e = (payload: PillStatePayload): void => {
    clearTransientTimer()
    if (!pillPositioned) {
      positionPillAtBottomCenter()
    }
    windowManager.sendPillState(payload)
    if (payload.status === 'idle' && payload.idleMode === 'hidden') {
      windowManager.hidePill()
    } else {
      windowManager.showPillInactive()
    }
  }

  const unsubKeyHook = keyHook.onEvent(handleKeyHookEvent)
  const unsubPartial = asrController.onPartial(handlePartial)
  const unsubLanguage = asrController.onLanguageDetected(handleLanguageDetected)
  const unsubFinal = asrController.onFinal(handleFinal)
  const unsubError = asrController.onError(handleAsrError)

  const dispose = (): void => {
    if (disposed) return
    disposed = true

    startSequence += 1
    clearDoubleTapGraceTimer()
    clearTransientTimer()
    clearPartialTimer()
    clearFinishTimeout()

    unsubKeyHook()
    unsubPartial()
    unsubLanguage()
    unsubFinal()
    unsubError()

    if (activeSessionId) {
      const sessionId = activeSessionId
      activeSessionId = null
      asrController.cancelSession(sessionId)
      windowManager.sendPillAudioCommand({ action: 'stop', sessionId, soundChimes: false })
    }

    phase = 'idle'
    keyHook.setRecordingState(false)
    tray.setRecording(false)
  }

  return {
    handlePillAudioStatus,
    confirmHandsFree,
    cancelHandsFree,
    toggleHandsFreeFromTray,
    setHotkeyTestMode,
    syncIdleMode,
    simulateDictation,
    setPillStateForE2e,
    getPhase: () => phase,
    dispose
  }
}
