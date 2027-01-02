import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '/mock-app',
    getPath: () => '/mock-user-data'
  }
}))

import {
  isElectronApp,
  isIdeOrTerminalApp,
  isJetBrainsBundle,
  isTerminalTypeDenylisted
} from '../../src/shared/constants/ide-apps'
import {
  ASR_LANGUAGE_PACKS,
  DEFAULT_ASR_PACK_ID,
  findPackForLanguage
} from '../../src/shared/constants/models'
import { getDefaultHotkeyForPlatform } from '../../src/shared/types/settings'
import { getBinPath } from '../../src/main/utils/paths'

describe('cross-platform Windows & macOS helpers', () => {
  it('resolves default hotkey per platform without altering macOS default', () => {
    expect(getDefaultHotkeyForPlatform('darwin')).toBe('fn')
    expect(getDefaultHotkeyForPlatform('win32')).toBe('right_alt')
  })

  it('resolves native helper binary paths cleanly for darwin and win32', () => {
    const macHook = getBinPath('pitchflow-key-hook', 'darwin')
    const winHook = getBinPath('pitchflow-key-hook', 'win32')
    const winPaste = getBinPath('pitchflow-paste', 'win32')

    expect(macHook).toMatch(/[\\/]pitchflow-key-hook$/)
    expect(macHook.endsWith('.exe')).toBe(false)

    expect(winHook).toMatch(/[\\/]pitchflow-key-hook\.exe$/)
    expect(winPaste).toMatch(/[\\/]pitchflow-paste\.exe$/)
  })

  it('detects both macOS bundle IDs and Windows IDE/terminal/Electron process names', () => {
    // macOS bundle IDs unchanged
    expect(isIdeOrTerminalApp('com.microsoft.VSCode')).toBe(true)
    expect(isIdeOrTerminalApp('com.todesktop.230313mzl4w4u92')).toBe(true)
    expect(isIdeOrTerminalApp('com.apple.Safari')).toBe(false)
    expect(isJetBrainsBundle('com.jetbrains.intellij')).toBe(true)

    // Windows .exe process names
    expect(isIdeOrTerminalApp('code.exe')).toBe(true)
    expect(isIdeOrTerminalApp('Cursor.exe')).toBe(true)
    expect(isIdeOrTerminalApp('WindowsTerminal.exe')).toBe(true)
    expect(isIdeOrTerminalApp('pwsh.exe')).toBe(true)
    expect(isIdeOrTerminalApp('notepad.exe')).toBe(false)
    expect(isJetBrainsBundle('idea64.exe')).toBe(true)
    expect(isElectronApp('slack.exe')).toBe(true)
    expect(isTerminalTypeDenylisted('WindowsTerminal.exe')).toBe(true)
  })

  it('defaults new installs to the TinyASR v11 English pack (en.tzf.gz)', () => {
    expect(DEFAULT_ASR_PACK_ID).toBe('en')
    const enPack = ASR_LANGUAGE_PACKS.find((entry) => entry.id === 'en')
    expect(enPack).toBeDefined()
    expect(enPack?.rawFile).toBe('en.tzf')
    expect(enPack?.gzFile).toBe('en.tzf.gz')
    expect(enPack?.featured).toBe(true)
    expect(findPackForLanguage('en')?.id).toBe('en')
    expect(findPackForLanguage('en-US')?.id).toBe('en')
    expect(findPackForLanguage('en-GB')?.id).toBe('en')
    expect(findPackForLanguage('fr')?.id).not.toBe('en')
  })
})
