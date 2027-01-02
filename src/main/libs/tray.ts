import { Menu, nativeImage, Tray } from 'electron'
import type { MenuItemConstructorOptions, NativeImage } from 'electron'
import { getTrayIconPath } from '../utils/paths'

export interface TrayControllerOptions {
  onOpenStudio: () => void
  onToggleDictation: () => void
  onOpenModels: () => void
  onQuit: () => void
}

export interface TrayController {
  setRecording: (active: boolean) => void
  setStatusLabel: (label: string) => void
  destroy: () => void
}

const loadTrayIcon = (fileName: string, isTemplate: boolean): NativeImage => {
  const image = nativeImage.createFromPath(getTrayIconPath(fileName))
  if (process.platform === 'darwin') {
    image.setTemplateImage(isTemplate)
  }
  return image
}

export const createTrayController = (options: TrayControllerOptions): TrayController => {
  const isMac = process.platform === 'darwin'
  const idleIcon = isMac
    ? loadTrayIcon('trayTemplate.png', true)
    : loadTrayIcon('trayWin.png', false)
  const activeIcon = loadTrayIcon('trayActive.png', false)

  const tray = new Tray(idleIcon)
  tray.setToolTip('PitchFlow')

  if (!isMac) {
    tray.on('click', () => {
      options.onOpenStudio()
    })
  }

  let statusLabel = 'Ready'
  let isRecording = false
  let destroyed = false

  const rebuildMenu = (): void => {
    if (destroyed || tray.isDestroyed()) return

    const template: MenuItemConstructorOptions[] = [
      {
        label: `PitchFlow — ${statusLabel}`,
        enabled: false
      },
      { type: 'separator' },
      {
        label: 'Open PitchFlow Studio',
        click: () => {
          options.onOpenStudio()
        }
      },
      {
        label: isRecording ? 'Stop Hands-Free Dictation' : 'Toggle Hands-Free Dictation',
        click: () => {
          options.onToggleDictation()
        }
      },
      {
        label: 'Models & Languages…',
        click: () => {
          options.onOpenModels()
        }
      },
      { type: 'separator' },
      {
        label: 'Quit PitchFlow',
        accelerator: isMac ? 'Command+Q' : undefined,
        click: () => {
          options.onQuit()
        }
      }
    ]

    tray.setContextMenu(Menu.buildFromTemplate(template))
  }

  rebuildMenu()

  const setRecording = (active: boolean): void => {
    if (destroyed || tray.isDestroyed()) return
    if (isRecording === active) return
    isRecording = active
    tray.setImage(active ? activeIcon : idleIcon)
    rebuildMenu()
  }

  const setStatusLabel = (label: string): void => {
    if (destroyed || tray.isDestroyed()) return
    const cleaned = label.trim() || 'Ready'
    if (statusLabel === cleaned) return
    statusLabel = cleaned
    rebuildMenu()
  }

  const destroy = (): void => {
    if (destroyed) return
    destroyed = true
    if (!tray.isDestroyed()) {
      tray.destroy()
    }
  }

  return {
    setRecording,
    setStatusLabel,
    destroy
  }
}
