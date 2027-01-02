export type HotkeyId =
  | 'fn'
  | 'right_option'
  | 'right_command'
  | 'option_space'
  | 'right_alt'
  | 'right_ctrl'
  | 'ctrl_win'
  | 'alt_space'
export type PillPositionMode = 'caret' | 'bottom-center'
export type PillIdleMode = 'slim-notch' | 'hidden'
export type BiasStrength = 'subtle' | 'balanced' | 'strict'
export type CodeSpeakMode = 'off' | 'auto-ide' | 'always'
export type InjectMode = 'auto' | 'paste' | 'type'
export type ThemeMode = 'light' | 'dark' | 'system'
export type WhisperMode = 'off' | 'auto' | 'always'
export type AsrBeamMode = 'accurate' | 'fast'

export interface AppSettings {
  onboardingCompleted: boolean
  hotkey: HotkeyId
  doubleTapHandsFree: boolean
  swallowTriggerKey: boolean
  primaryLanguage: string
  secondaryLanguage: string | null
  autoDetectLanguage: boolean
  asrThreads: number
  asrBeamMode: AsrBeamMode
  pillPosition: PillPositionMode
  pillIdleMode: PillIdleMode
  showGhostSubtitles: boolean
  showLatencyBadge: boolean
  whisperMode: WhisperMode
  stripFillerWords: boolean
  smartPunctuation: boolean
  voiceScratchThat: boolean
  codeSpeakMode: CodeSpeakMode
  appAwareBpeBiasing: boolean
  bpeBiasStrength: BiasStrength
  injectMode: InjectMode
  preferredMicDeviceId: string | null
  smartAirpodsMicFallback: boolean
  soundChimes: boolean
  theme: ThemeMode
  launchAtLogin: boolean
}

export const getDefaultHotkeyForPlatform = (platform?: string): HotkeyId =>
  platform === 'win32' ? 'right_alt' : 'fn'

export const DEFAULT_APP_SETTINGS: AppSettings = {
  onboardingCompleted: false,
  hotkey: 'fn',
  doubleTapHandsFree: true,
  swallowTriggerKey: true,
  primaryLanguage: 'en',
  secondaryLanguage: null,
  autoDetectLanguage: true,
  asrThreads: 4,
  asrBeamMode: 'accurate',
  pillPosition: 'caret',
  pillIdleMode: 'slim-notch',
  showGhostSubtitles: true,
  showLatencyBadge: true,
  whisperMode: 'auto',
  stripFillerWords: true,
  smartPunctuation: true,
  voiceScratchThat: true,
  codeSpeakMode: 'auto-ide',
  appAwareBpeBiasing: true,
  bpeBiasStrength: 'balanced',
  injectMode: 'auto',
  preferredMicDeviceId: null,
  smartAirpodsMicFallback: true,
  soundChimes: true,
  theme: 'light',
  launchAtLogin: false
}
