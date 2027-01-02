export function isWindowsPlatform(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  const mainPlatform = (window as { pitchflow?: { platform?: string } }).pitchflow?.platform
  if (mainPlatform) {
    return mainPlatform === 'win32'
  }
  const pillPlatform = (window as { pitchflowPill?: { platform?: string } }).pitchflowPill?.platform
  if (pillPlatform) {
    return pillPlatform === 'win32'
  }
  return false
}

export function platformDeviceName(): 'PC' | 'Mac' {
  return isWindowsPlatform() ? 'PC' : 'Mac'
}

export function platformPasteHint(): 'Ctrl+V' | '⌘V' {
  return isWindowsPlatform() ? 'Ctrl+V' : '⌘V'
}
