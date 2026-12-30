export const JETBRAINS_BUNDLE_PREFIX = 'com.jetbrains.'

export const CODE_SPEAK_IDE_BUNDLE_IDS: ReadonlySet<string> = new Set([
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
  'com.sublimetext.4'
])

export const TERMINAL_TYPE_DENYLIST_BUNDLES: ReadonlySet<string> = new Set([
  'com.apple.Terminal',
  'com.googlecode.iterm2',
  'net.kovidgoyal.kitty',
  'com.mitchellh.ghostty',
  'org.alacritty',
  'dev.warp.Warp-Stable',
  'com.github.wez.wezterm',
  'org.vim.MacVim',
  'com.qvacua.VimR'
])

export const ELECTRON_ACCESSIBILITY_BUNDLES: ReadonlySet<string> = new Set([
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
  'com.figma.Desktop' // Figma
])

export function isJetBrainsBundle(bundleId: string | null | undefined): boolean {
  if (!bundleId) return false
  return bundleId.startsWith(JETBRAINS_BUNDLE_PREFIX)
}

export function isIdeOrTerminalApp(bundleId: string | null | undefined): boolean {
  if (!bundleId) return false
  return CODE_SPEAK_IDE_BUNDLE_IDS.has(bundleId) || isJetBrainsBundle(bundleId)
}

export function isElectronApp(bundleId: string | null | undefined): boolean {
  if (!bundleId) return false
  return ELECTRON_ACCESSIBILITY_BUNDLES.has(bundleId)
}

export function isTerminalTypeDenylisted(bundleId: string | null | undefined): boolean {
  if (!bundleId) return false
  return TERMINAL_TYPE_DENYLIST_BUNDLES.has(bundleId) || isJetBrainsBundle(bundleId)
}
