import { join } from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
import type { WebContents } from 'electron'
import { IPC_CHANNELS } from '@shared/constants/channels'
import type { PillStatePayload } from '@shared/types/dictation'
import type { InvalidationKey, PillAudioCommand } from '@shared/types/ipc'
import type { DownloadProgress } from '@shared/types/model'
import type { KeyHookEvent } from '@shared/types/native'
import { PILL_WINDOW_HEIGHT, PILL_WINDOW_WIDTH } from '../utils/pill-geometry'

export interface WindowManagerOptions {
  onPillReady?: (wc: WebContents) => void
  onDashboardClosed?: () => void
}

export interface WindowManager {
  ensurePillWindow: () => BrowserWindow
  getPillWindow: () => BrowserWindow | null
  positionPill: (coords: { x: number; y: number }) => void
  showPillInactive: () => void
  hidePill: () => void
  setPillInteractive: (interactive: boolean) => void
  sendPillState: (payload: PillStatePayload) => void
  sendPillAudioCommand: (cmd: PillAudioCommand) => void
  openDashboard: (route?: string) => BrowserWindow
  getDashboardWindow: () => BrowserWindow | null
  isDashboardOpen: () => boolean
  broadcastInvalidation: (keys: InvalidationKey[]) => void
  broadcastModelProgress: (progress: DownloadProgress) => void
  broadcastHotkeyTestEvent: (event: KeyHookEvent) => void
  destroyAll: () => void
}

const DASHBOARD_WIDTH = 1000
const DASHBOARD_HEIGHT = 700
const DASHBOARD_MIN_WIDTH = 840
const DASHBOARD_MIN_HEIGHT = 580
const DASHBOARD_BG = '#F5F2EB'

const getRendererBaseUrl = (): string | null => {
  const raw = process.env.ELECTRON_RENDERER_URL?.trim()
  if (!raw) return null
  return raw.replace(/\/$/, '')
}

const isSafeExternalUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

export const createWindowManager = (options: WindowManagerOptions = {}): WindowManager => {
  let pillWindow: BrowserWindow | null = null
  let dashboardWindow: BrowserWindow | null = null
  let pillReady = false
  let pendingPillState: PillStatePayload | null = null
  let pendingAudioCommand: PillAudioCommand | null = null

  const getAlivePill = (): BrowserWindow | null => {
    if (pillWindow && !pillWindow.isDestroyed()) {
      return pillWindow
    }
    pillWindow = null
    pillReady = false
    return null
  }

  const getAliveDashboard = (): BrowserWindow | null => {
    if (dashboardWindow && !dashboardWindow.isDestroyed()) {
      return dashboardWindow
    }
    dashboardWindow = null
    return null
  }

  const ensurePillWindow = (): BrowserWindow => {
    const existing = getAlivePill()
    if (existing) {
      return existing
    }

    pillReady = false
    const isMac = process.platform === 'darwin'
    const pill = new BrowserWindow({
      width: PILL_WINDOW_WIDTH,
      height: PILL_WINDOW_HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      acceptFirstMouse: true,
      ...(isMac ? { type: 'panel' as const } : { alwaysOnTop: true }),
      webPreferences: {
        preload: join(__dirname, '../preload/pill.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }
    })

    pill.setHasShadow(false)
    if (isMac) {
      pill.setAlwaysOnTop(true, 'screen-saver', 1)
      pill.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
      pill.setHiddenInMissionControl(true)
    } else {
      pill.setAlwaysOnTop(true, 'screen-saver')
      pill.setVisibleOnAllWorkspaces(true)
    }
    pill.setIgnoreMouseEvents(true, { forward: true })

    pill.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

    pill.webContents.on('did-finish-load', () => {
      if (pillWindow !== pill || pill.isDestroyed()) {
        return
      }
      pillReady = true
      options.onPillReady?.(pill.webContents)

      if (pendingPillState) {
        pill.webContents.send(IPC_CHANNELS.PILL_STATE_EVENT, pendingPillState)
      }
      if (pendingAudioCommand) {
        const queued = pendingAudioCommand
        pendingAudioCommand = null
        pill.webContents.send(IPC_CHANNELS.PILL_AUDIO_COMMAND_EVENT, queued)
      }
    })

    pill.on('closed', () => {
      if (pillWindow === pill) {
        pillWindow = null
        pillReady = false
      }
    })

    pillWindow = pill

    const devBaseUrl = getRendererBaseUrl()
    if (devBaseUrl) {
      void pill.loadURL(`${devBaseUrl}/pill.html`)
    } else {
      void pill.loadFile(join(__dirname, '../renderer/pill.html'))
    }

    return pill
  }

  const positionPill = (coords: { x: number; y: number }): void => {
    const pill = ensurePillWindow()
    if (pill.isDestroyed()) return
    pill.setBounds(
      {
        x: Math.round(coords.x),
        y: Math.round(coords.y),
        width: PILL_WINDOW_WIDTH,
        height: PILL_WINDOW_HEIGHT
      },
      false
    )
  }

  const showPillInactive = (): void => {
    const pill = ensurePillWindow()
    if (pill.isDestroyed()) return
    pill.setHasShadow(false)
    pill.showInactive()
  }

  const hidePill = (): void => {
    const pill = getAlivePill()
    if (!pill) return
    pill.hide()
  }

  const setPillInteractive = (interactive: boolean): void => {
    const pill = getAlivePill()
    if (!pill) return
    if (interactive) {
      pill.setIgnoreMouseEvents(false)
    } else {
      pill.setIgnoreMouseEvents(true, { forward: true })
    }
  }

  const sendPillState = (payload: PillStatePayload): void => {
    pendingPillState = payload
    const pill = getAlivePill()
    if (!pill || !pillReady) return
    pill.webContents.send(IPC_CHANNELS.PILL_STATE_EVENT, payload)
  }

  const sendPillAudioCommand = (cmd: PillAudioCommand): void => {
    const pill = getAlivePill()
    if (!pill || !pillReady) {
      pendingAudioCommand = cmd
      return
    }
    pill.webContents.send(IPC_CHANNELS.PILL_AUDIO_COMMAND_EVENT, cmd)
  }

  const openDashboard = (route?: string): BrowserWindow => {
    if (process.platform === 'darwin') {
      void app.dock?.show()
    }

    const existing = getAliveDashboard()
    if (existing) {
      if (existing.isMinimized()) {
        existing.restore()
      }
      existing.show()
      existing.focus()
      if (route) {
        const normalizedRoute = route.replace(/^#?\/?/, '')
        void existing.webContents.executeJavaScript(
          `window.location.hash = ${JSON.stringify(`#/${normalizedRoute}`)}`
        )
      }
      return existing
    }

    const isMac = process.platform === 'darwin'
    const win = new BrowserWindow({
      width: DASHBOARD_WIDTH,
      height: DASHBOARD_HEIGHT,
      minWidth: DASHBOARD_MIN_WIDTH,
      minHeight: DASHBOARD_MIN_HEIGHT,
      show: false,
      ...(isMac
        ? {
            titleBarStyle: 'hiddenInset' as const,
            trafficLightPosition: { x: 16, y: 12 }
          }
        : {
            autoHideMenuBar: true
          }),
      backgroundColor: DASHBOARD_BG,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    if (!isMac) {
      win.removeMenu()
    }

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isSafeExternalUrl(url)) {
        void shell.openExternal(url)
      }
      return { action: 'deny' }
    })

    win.once('ready-to-show', () => {
      if (!win.isDestroyed()) {
        win.show()
        win.focus()
      }
    })

    win.on('closed', () => {
      if (dashboardWindow === win) {
        dashboardWindow = null
      }
      if (process.platform === 'darwin') {
        app.dock?.hide()
      }
      options.onDashboardClosed?.()
    })

    dashboardWindow = win

    const normalizedRoute = route ? route.replace(/^#?\/?/, '') : ''
    const devBaseUrl = getRendererBaseUrl()
    if (devBaseUrl) {
      const targetUrl = normalizedRoute
        ? `${devBaseUrl}/index.html#/${normalizedRoute}`
        : `${devBaseUrl}/index.html`
      void win.loadURL(targetUrl)
    } else {
      const filePath = join(__dirname, '../renderer/index.html')
      if (normalizedRoute) {
        void win.loadFile(filePath, { hash: `/${normalizedRoute}` })
      } else {
        void win.loadFile(filePath)
      }
    }

    return win
  }

  const broadcastInvalidation = (keys: InvalidationKey[]): void => {
    if (keys.length === 0) return
    const dashboard = getAliveDashboard()
    if (!dashboard) return
    const uniqueKeys = Array.from(new Set(keys))
    dashboard.webContents.send(IPC_CHANNELS.SYSTEM_INVALIDATE_EVENT, { keys: uniqueKeys })
  }

  const broadcastModelProgress = (progress: DownloadProgress): void => {
    const dashboard = getAliveDashboard()
    if (!dashboard) return
    dashboard.webContents.send(IPC_CHANNELS.MODELS_PROGRESS_EVENT, progress)
  }

  const broadcastHotkeyTestEvent = (event: KeyHookEvent): void => {
    const dashboard = getAliveDashboard()
    if (!dashboard) return
    dashboard.webContents.send(IPC_CHANNELS.SYSTEM_HOTKEY_TEST_EVENT, event)
  }

  const destroyAll = (): void => {
    pendingPillState = null
    pendingAudioCommand = null
    pillReady = false

    const dashboard = getAliveDashboard()
    dashboardWindow = null
    if (dashboard) {
      dashboard.destroy()
    }

    const pill = getAlivePill()
    pillWindow = null
    if (pill) {
      pill.destroy()
    }
  }

  return {
    ensurePillWindow,
    getPillWindow: getAlivePill,
    positionPill,
    showPillInactive,
    hidePill,
    setPillInteractive,
    sendPillState,
    sendPillAudioCommand,
    openDashboard,
    getDashboardWindow: getAliveDashboard,
    isDashboardOpen: () => getAliveDashboard() !== null,
    broadcastInvalidation,
    broadcastModelProgress,
    broadcastHotkeyTestEvent,
    destroyAll
  }
}
