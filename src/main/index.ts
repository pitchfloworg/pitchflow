import { resolve } from 'node:path'
import { app, clipboard, ipcMain, powerMonitor, session } from 'electron'
import { findPackForLanguage } from '@shared/constants/models'
import type { AppSettings } from '@shared/types/settings'
import { registerAllIpc } from './ipc/register-all-ipc'
import { createAsrController, type AsrController } from './libs/asr-controller'
import { createDatabase, type PitchFlowDatabase } from './libs/db'
import { createDictationController, type DictationController } from './libs/dictation-controller'
import { createModelManager, type ModelManager } from './libs/model-manager'
import { createPermissionsService } from './libs/permissions'
import { createKeyHookBridge, type KeyHookBridge } from './libs/swift-key-hook'
import { createPasteBridge } from './libs/swift-paste'
import { createTrayController, type TrayController } from './libs/tray'
import { createWindowManager, type WindowManager } from './libs/windows'
import { getDatabasePath, getModelsDir } from './utils/paths'

const SHUTDOWN_TIMEOUT_MS = 2000

const configureUserDataPath = (): void => {
  const override = process.env.PITCHFLOW_USER_DATA?.trim()
  if (override && override.length > 0) {
    app.setPath('userData', resolve(override))
  }
}

const resolvePrimaryPackFile = (
  modelManager: ModelManager,
  primaryLanguage: string
): string | undefined => {
  const snap = modelManager.checkModelsReady()
  const installedSet = new Set(snap.installedIds)
  const preferred = findPackForLanguage(primaryLanguage, snap.installedIds)
  if (preferred && installedSet.has(preferred.id)) {
    return preferred.rawFile
  }
  const fallback = modelManager
    .getCatalog()
    .find((entry) => entry.kind === 'asr' && installedSet.has(entry.id))
  return fallback?.rawFile
}

const resolveSecondaryPackFile = (
  modelManager: ModelManager,
  primaryPackFile: string | undefined,
  secondaryLanguage: string | null | undefined,
  autoDetectLanguage: boolean
): string | undefined => {
  if (!autoDetectLanguage || !secondaryLanguage) return undefined
  const snap = modelManager.checkModelsReady()
  const installedSet = new Set(snap.installedIds)
  const secondaryPack = findPackForLanguage(secondaryLanguage, snap.installedIds)
  if (!secondaryPack || !installedSet.has(secondaryPack.id)) return undefined
  if (secondaryPack.rawFile === primaryPackFile) return undefined
  return secondaryPack.rawFile
}

const bootstrap = (): void => {
  // 1. Apply custom userData path BEFORE app.whenReady() (used by E2E & isolated profiles)
  configureUserDataPath()

  const isE2e = process.env.PITCHFLOW_E2E === '1'

  // 2. Immediate single-instance lock (skipped under PITCHFLOW_E2E=1 for parallel test runs)
  if (!isE2e) {
    const gotLock = app.requestSingleInstanceLock()
    if (!gotLock) {
      app.quit()
      return
    }
  }

  let db: PitchFlowDatabase | null = null
  let asrController: AsrController | null = null
  let keyHook: KeyHookBridge | null = null
  let windowManager: WindowManager | null = null
  let tray: TrayController | null = null
  let dictation: DictationController | null = null
  let disposeIpc: (() => void) | null = null
  let unsubAsrStatus: (() => void) | null = null
  let isShuttingDown = false
  let quitReady = false

  app.on('second-instance', () => {
    windowManager?.openDashboard()
  })

  app.on('window-all-closed', () => {
    // Menu-bar accessory stays resident on macOS when the Dashboard closes.
  })

  app.on('activate', () => {
    windowManager?.openDashboard()
  })

  app.on('before-quit', (event) => {
    if (quitReady) {
      return
    }
    event.preventDefault()

    if (isShuttingDown) {
      return
    }
    isShuttingDown = true

    const cleanup = async (): Promise<void> => {
      unsubAsrStatus?.()
      unsubAsrStatus = null

      disposeIpc?.()
      disposeIpc = null

      dictation?.dispose()
      dictation = null

      tray?.destroy()
      tray = null

      windowManager?.destroyAll()
      windowManager = null

      const stopTasks: Array<Promise<unknown>> = []
      if (keyHook) {
        stopTasks.push(keyHook.stop())
      }
      if (asrController) {
        stopTasks.push(asrController.stop())
      }

      if (stopTasks.length > 0) {
        await Promise.race([
          Promise.allSettled(stopTasks),
          new Promise<void>((resolveTimer) => {
            setTimeout(resolveTimer, SHUTDOWN_TIMEOUT_MS)
          })
        ])
      }

      keyHook = null
      asrController = null

      db?.close()
      db = null

      quitReady = true
      app.quit()
    }

    void cleanup()
  })

  const isTrustedLocalUrl = (rawUrl: string | undefined): boolean => {
    if (!rawUrl) return false
    return (
      rawUrl.startsWith('file://') ||
      rawUrl.startsWith('http://localhost:') ||
      rawUrl.startsWith('http://127.0.0.1:')
    )
  }

  const configureSessionMediaPermissions = (): void => {
    const allowedMediaPermissions = new Set(['media', 'audioCapture', 'mediaKeySystem'])
    const defaultSess = session.defaultSession

    defaultSess.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
      if (!allowedMediaPermissions.has(permission)) {
        return false
      }
      const frameUrl = webContents?.getURL()
      return (
        isTrustedLocalUrl(frameUrl) ||
        isTrustedLocalUrl(requestingOrigin) ||
        requestingOrigin === '' ||
        requestingOrigin === 'null'
      )
    })

    defaultSess.setPermissionRequestHandler((webContents, permission, callback) => {
      if (!allowedMediaPermissions.has(permission)) {
        callback(false)
        return
      }
      callback(isTrustedLocalUrl(webContents.getURL()))
    })
  }

  void app.whenReady().then(() => {
    configureSessionMediaPermissions()
    const modelsDir = getModelsDir()
    const database = createDatabase(getDatabasePath())
    db = database

    const initialSettings = database.settings.get()
    const pasteBridge = createPasteBridge()

    const keyHookBridge = createKeyHookBridge({
      onError: (err) => {
        console.error('[main:key-hook]', err.message)
      }
    })
    keyHook = keyHookBridge

    const permissions = createPermissionsService(() => keyHookBridge.checkPermissions())

    const modelManager = createModelManager({
      modelsDir,
      onProgress: (progress) => {
        windowManager?.broadcastModelProgress(progress)
      }
    })

    const initialPackFile = resolvePrimaryPackFile(modelManager, initialSettings.primaryLanguage)

    const asr = createAsrController({
      modelsDir,
      threads: initialSettings.asrThreads,
      defaultPackFile: initialPackFile,
      enableTinyPar: true,
      enableTinyLid: true
    })
    asrController = asr

    const windows = createWindowManager({
      onPillReady: (wc) => {
        asr.attachAudioRenderer(wc)
        dictation?.syncIdleMode()
      }
    })
    windowManager = windows

    const trayCtrl = createTrayController({
      onOpenStudio: () => {
        windows.openDashboard()
      },
      onToggleDictation: () => {
        dictation?.toggleHandsFreeFromTray()
      },
      onOpenModels: () => {
        windows.openDashboard('models')
      },
      onQuit: () => {
        app.quit()
      }
    })
    tray = trayCtrl

    const dictationCtrl = createDictationController({
      db: database,
      modelManager,
      asrController: asr,
      keyHook: keyHookBridge,
      pasteBridge,
      windowManager: windows,
      tray: trayCtrl,
      broadcastInvalidation: (keys) => {
        windows.broadcastInvalidation(keys)
      },
      onHotkeyTestEvent: (ev) => {
        windows.broadcastHotkeyTestEvent(ev)
      }
    })
    dictation = dictationCtrl

    unsubAsrStatus = asr.onStatusChange((status) => {
      windows.broadcastInvalidation(['engine'])
      if (dictationCtrl.getPhase() !== 'idle') return

      if (status.state === 'ready') {
        trayCtrl.setStatusLabel('Ready')
      } else if (status.state === 'starting') {
        trayCtrl.setStatusLabel('Warming up…')
      } else if (status.state === 'error') {
        trayCtrl.setStatusLabel('Engine error')
      }
    })

    keyHookBridge.onEvent((ev) => {
      if (ev.event === 'permission_denied' && dictationCtrl.getPhase() === 'idle') {
        trayCtrl.setStatusLabel('Grant Accessibility…')
      } else if (
        (ev.event === 'permission_granted' || ev.event === 'ready') &&
        dictationCtrl.getPhase() === 'idle'
      ) {
        trayCtrl.setStatusLabel('Ready')
      }
    })

    const handleSettingsChanged = (updated: AppSettings, patch: Partial<AppSettings>): void => {
      if (
        'hotkey' in patch ||
        'doubleTapHandsFree' in patch ||
        'swallowTriggerKey' in patch
      ) {
        keyHookBridge.configure({
          hotkey: updated.hotkey,
          doubleTapHandsFree: updated.doubleTapHandsFree,
          swallowTrigger: updated.swallowTriggerKey
        })
      }

      if ('launchAtLogin' in patch && !isE2e) {
        try {
          app.setLoginItemSettings({ openAtLogin: updated.launchAtLogin })
        } catch (err) {
          console.error(
            '[main] Failed to update login item settings:',
            err instanceof Error ? err.message : String(err)
          )
        }
      }

      if (
        'pillIdleMode' in patch ||
        'pillPosition' in patch ||
        'primaryLanguage' in patch ||
        'showGhostSubtitles' in patch ||
        'showLatencyBadge' in patch
      ) {
        dictationCtrl.syncIdleMode()
      }

      if (
        ('primaryLanguage' in patch ||
          'secondaryLanguage' in patch ||
          'autoDetectLanguage' in patch) &&
        asr.isRunning()
      ) {
        const nextPrimaryPack = resolvePrimaryPackFile(modelManager, updated.primaryLanguage)
        if (nextPrimaryPack && nextPrimaryPack !== asr.getStatus().loadedPack) {
          asr.warmup(nextPrimaryPack)
        }
        const nextSecondaryPack = resolveSecondaryPackFile(
          modelManager,
          nextPrimaryPack,
          updated.secondaryLanguage,
          updated.autoDetectLanguage
        )
        if (nextSecondaryPack) {
          asr.warmup(nextSecondaryPack)
        }
      }

      if ('asrThreads' in patch && asr.isRunning() && !isE2e) {
        const currentPack = resolvePrimaryPackFile(modelManager, updated.primaryLanguage)
        const secondaryPack = resolveSecondaryPackFile(
          modelManager,
          currentPack,
          updated.secondaryLanguage,
          updated.autoDetectLanguage
        )
        void asr
          .start({
            modelsDir,
            threads: updated.asrThreads,
            defaultPackFile: currentPack,
            enableTinyPar: true,
            enableTinyLid: true
          })
          .then(() => {
            if (!isShuttingDown && secondaryPack && asr.isRunning()) {
              asr.warmup(secondaryPack)
            }
          })
          .catch((err) => {
            console.error(
              '[main] Failed to restart ASR worker after thread change:',
              err instanceof Error ? err.message : String(err)
            )
          })
      }
    }

    const handleModelsChanged = (): void => {
      const snap = modelManager.checkModelsReady()
      const currentSettings = database.settings.get()
      const packFile = resolvePrimaryPackFile(modelManager, currentSettings.primaryLanguage)
      const secondaryPack = resolveSecondaryPackFile(
        modelManager,
        packFile,
        currentSettings.secondaryLanguage,
        currentSettings.autoDetectLanguage
      )

      if (snap.ready) {
        if (asr.isRunning()) {
          asr.reloadModels(modelsDir, packFile)
          if (secondaryPack) {
            asr.warmup(secondaryPack)
          }
        } else if (!isE2e) {
          void asr
            .start({
              modelsDir,
              threads: currentSettings.asrThreads,
              defaultPackFile: packFile,
              enableTinyPar: true,
              enableTinyLid: true
            })
            .then(() => {
              if (!isShuttingDown && secondaryPack && asr.isRunning()) {
                asr.warmup(secondaryPack)
              }
            })
            .catch((err) => {
              console.error(
                '[main] Failed to start ASR worker after model download:',
                err instanceof Error ? err.message : String(err)
              )
            })
        }
      } else if (dictationCtrl.getPhase() === 'idle') {
        trayCtrl.setStatusLabel('Setup required')
      }
    }

    disposeIpc = registerAllIpc({
      ipcMain,
      db: database,
      modelManager,
      permissions,
      clipboard,
      getEngineStatus: () => asr.getStatus(),
      invalidate: (keys) => {
        windows.broadcastInvalidation(keys)
      },
      isE2e,
      onSettingsChanged: handleSettingsChanged,
      onModelsChanged: handleModelsChanged,
      onStartHotkeyTest: () => {
        dictationCtrl.setHotkeyTestMode(true)
      },
      onStopHotkeyTest: () => {
        dictationCtrl.setHotkeyTestMode(false)
      },
      onSetPillState: (payload) => {
        dictationCtrl.setPillStateForE2e(payload)
      },
      onPillSetInteractive: (interactive) => {
        windows.setPillInteractive(interactive)
      },
      onPillHandsFreeStart: () => {
        dictationCtrl.toggleHandsFreeFromTray()
      },
      onPillHandsFreeConfirm: () => {
        dictationCtrl.confirmHandsFree()
      },
      onPillHandsFreeCancel: () => {
        dictationCtrl.cancelHandsFree()
      },
      onPillAudioStatus: (status) => {
        dictationCtrl.handlePillAudioStatus(status)
      },
      onPillReady: () => {
        const pillWin = windows.getPillWindow()
        if (pillWin && !pillWin.isDestroyed()) {
          asr.attachAudioRenderer(pillWin.webContents)
        }
        dictationCtrl.syncIdleMode()
      }
    })

    // Configure keyHook with persisted user settings before spawning
    keyHookBridge.configure({
      hotkey: initialSettings.hotkey,
      doubleTapHandsFree: initialSettings.doubleTapHandsFree,
      swallowTrigger: initialSettings.swallowTriggerKey
    })

    // Pre-warm hidden Resonance Pill window immediately
    windows.ensurePillWindow()

    // Lazy Dashboard: open on boot ONLY during onboarding or E2E
    if (!initialSettings.onboardingCompleted || isE2e) {
      windows.openDashboard()
    } else if (process.platform === 'darwin') {
      app.dock?.hide()
    }

    // Start global hotkey hook (skipped in E2E so headless tests never prompt macOS TCC)
    if (!isE2e) {
      keyHookBridge.start()

      const handleWakeOrUnlock = (): void => {
        if (isShuttingDown) return
        setTimeout(() => {
          if (!isShuttingDown) {
            keyHookBridge.refreshTaps()
          }
        }, 750)
      }

      powerMonitor.on('resume', handleWakeOrUnlock)
      powerMonitor.on('unlock-screen', handleWakeOrUnlock)
    }

    // Defer TinyASR WASM worker boot & model warmup so UI & Tray are instant (< 350ms)
    setImmediate(() => {
      if (isShuttingDown) return
      const snap = modelManager.checkModelsReady()
      if (!snap.ready) {
        trayCtrl.setStatusLabel('Setup required')
        return
      }
      if (isE2e) {
        trayCtrl.setStatusLabel('Ready')
        return
      }

      const packFile = resolvePrimaryPackFile(modelManager, initialSettings.primaryLanguage)
      const secondaryPack = resolveSecondaryPackFile(
        modelManager,
        packFile,
        initialSettings.secondaryLanguage,
        initialSettings.autoDetectLanguage
      )
      trayCtrl.setStatusLabel('Warming up…')
      void asr
        .start({
          modelsDir,
          threads: initialSettings.asrThreads,
          defaultPackFile: packFile,
          enableTinyPar: true,
          enableTinyLid: true
        })
        .then(() => {
          if (!isShuttingDown && secondaryPack && asr.isRunning()) {
            asr.warmup(secondaryPack)
          }
        })
        .catch((err) => {
          console.error(
            '[main] Background TinyASR warmup failed:',
            err instanceof Error ? err.message : String(err)
          )
        })

      // Silently ensure TinyLID is installed for existing users so automatic language switching
      // works without any manual download step.
      if (!snap.hasTinyLid) {
        void modelManager
          .downloadModelFile('tinylid')
          .then(() => {
            if (isShuttingDown) return
            if (asr.isRunning()) {
              asr.reloadModels(modelsDir, packFile)
              if (secondaryPack) {
                asr.warmup(secondaryPack)
              }
            }
            windows.broadcastInvalidation(['models', 'engine'])
          })
          .catch((err) => {
            console.warn(
              '[main] Background TinyLID sync skipped:',
              err instanceof Error ? err.message : String(err)
            )
          })
      }
    })
  })
}

bootstrap()
