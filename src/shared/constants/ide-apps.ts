export const JETBRAINS_BUNDLE_PREFIX = 'com.jetbrains.'

const WINDOWS_JETBRAINS_EXES: ReadonlySet<string> = new Set([
  'idea64.exe',
  'webstorm64.exe',
  'pycharm64.exe',
  'goland64.exe',
  'clion64.exe',
  'rider64.exe',
  'phpstorm64.exe',
  'rubymine64.exe',
  'datagrip64.exe',
  'studio64.exe'
])

export const CODE_SPEAK_IDE_BUNDLE_IDS: ReadonlySet<string> = new Set([
  // macOS bundle IDs (unchanged)
  'com.microsoft.VSCode',
  'com.microsoft.VSCodeInsiders',
  'com.todesktop.230313mzl4w4u92', // Cursor
  'dev.zed.Zed',
  'com.apple.dt.Xcode',
  'com.apple.Terminal',
  'com.googlecode.iterm2',
  'net.kovidgoyal.kitty',
  'com.mitchellh.ghostty',
  'org.alacritty',
  'dev.warp.Warp-Stable',
  'com.github.wez.wezterm',
  'com.sublimetext.4',
  // Windows process basenames (lowercased)
  'code.exe',
  'code - insiders.exe',
  'cursor.exe',
  'windsurf.exe',
  'zed.exe',
  'devenv.exe',
  'windowsterminal.exe',
  'wt.exe',
  'powershell.exe',
  'pwsh.exe',
  'cmd.exe',
  'alacritty.exe',
  'wezterm-gui.exe',
  'mintty.exe',
  'sublime_text.exe'
])

export const TERMINAL_TYPE_DENYLIST_BUNDLES: ReadonlySet<string> = new Set([
  // macOS bundle IDs (unchanged)
  'com.apple.Terminal',
  'com.googlecode.iterm2',
  'net.kovidgoyal.kitty',
  'com.mitchellh.ghostty',
  'org.alacritty',
  'dev.warp.Warp-Stable',
  'com.github.wez.wezterm',
  'org.vim.MacVim',
  'com.qvacua.VimR',
  // Windows terminals
  'windowsterminal.exe',
  'wt.exe',
  'powershell.exe',
  'pwsh.exe',
  'cmd.exe',
  'alacritty.exe',
  'wezterm-gui.exe',
  'mintty.exe',
  'conemu64.exe'
])

export const ELECTRON_ACCESSIBILITY_BUNDLES: ReadonlySet<string> = new Set([
  // macOS bundle IDs (unchanged)
  'com.microsoft.VSCode',
  'com.microsoft.VSCodeInsiders',
  'com.todesktop.230313mzl4w4u92', // Cursor
  'com.tinyspeck.slackmacgap', // Slack
  'notion.id', // Notion
  'net.whatsapp.WhatsApp', // WhatsApp
  'desktop.WhatsApp', // WhatsApp Electron
  'com.hnc.Discord', // Discord
  'com.linear', // Linear
  'md.obsidian', // Obsidian
  'com.figma.Desktop', // Figma
  // Windows Electron apps
  'code.exe',
  'cursor.exe',
  'windsurf.exe',
  'slack.exe',
  'notion.exe',
  'discord.exe',
  'obsidian.exe',
  'figma.exe',
  'linear.exe'
])

export function isJetBrainsBundle(bundleId: string | null | undefined): boolean {
  if (!bundleId) return false
  return bundleId.startsWith(JETBRAINS_BUNDLE_PREFIX) || WINDOWS_JETBRAINS_EXES.has(bundleId.toLowerCase())
}

export function isIdeOrTerminalApp(bundleId: string | null | undefined): boolean {
  if (!bundleId) return false
  return (
    CODE_SPEAK_IDE_BUNDLE_IDS.has(bundleId) ||
    CODE_SPEAK_IDE_BUNDLE_IDS.has(bundleId.toLowerCase()) ||
    isJetBrainsBundle(bundleId)
  )
}

export function isElectronApp(bundleId: string | null | undefined): boolean {
  if (!bundleId) return false
  return (
    ELECTRON_ACCESSIBILITY_BUNDLES.has(bundleId) ||
    ELECTRON_ACCESSIBILITY_BUNDLES.has(bundleId.toLowerCase())
  )
}

export function isTerminalTypeDenylisted(bundleId: string | null | undefined): boolean {
  if (!bundleId) return false
  return (
    TERMINAL_TYPE_DENYLIST_BUNDLES.has(bundleId) ||
    TERMINAL_TYPE_DENYLIST_BUNDLES.has(bundleId.toLowerCase()) ||
    isJetBrainsBundle(bundleId)
  )
}
