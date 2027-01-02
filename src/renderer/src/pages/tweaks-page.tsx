import { useCallback, useEffect, useMemo, useState, type JSX, type ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  AudioLines,
  CheckCircle2,
  ExternalLink,
  Keyboard,
  Monitor,
  Moon,
  RotateCcw,
  SlidersHorizontal,
  Sun
} from 'lucide-react'
import type { KeyHookEvent } from '@shared/types/native'
import type {
  HotkeyId,
  PillIdleMode,
  PillPositionMode,
  ThemeMode,
  WhisperMode
} from '@shared/types/settings'
import { KeycapBadge } from '@/components/brand/keycap-badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { startHotkeyTest, stopHotkeyTest } from '@/fetchers/system'
import { usePermissions } from '@/hooks/use-permissions'
import { useSettings } from '@/hooks/use-settings'
import { cn } from '@/libs/cn'
import { hotkeyDisplayLabel, hotkeyKeycapTokens } from '@/libs/formatters'
import { isWindowsPlatform, platformDeviceName } from '@/libs/platform'

export interface TweaksPageProps {
  onRerunOnboarding?: () => void
}

interface AudioInputOption {
  deviceId: string
  label: string
}

interface SegmentOption<T extends string | number> {
  value: T
  label: string
  testId?: string
  icon?: ReactNode
}

const DEFAULT_MIC_VALUE = '__system_default__'

const MAC_HOTKEY_OPTIONS: ReadonlyArray<{ id: HotkeyId; subtitle: string }> = [
  { id: 'fn', subtitle: 'Default' },
  { id: 'right_option', subtitle: 'Right Option' },
  { id: 'right_command', subtitle: 'Right Command' },
  { id: 'option_space', subtitle: 'Option + Space' }
]

const WIN_HOTKEY_OPTIONS: ReadonlyArray<{ id: HotkeyId; subtitle: string }> = [
  { id: 'right_alt', subtitle: 'Default' },
  { id: 'right_ctrl', subtitle: 'Right Ctrl' },
  { id: 'ctrl_win', subtitle: 'Ctrl + Win' },
  { id: 'alt_space', subtitle: 'Alt + Space' }
]

const HOTKEY_OPTIONS: ReadonlyArray<{ id: HotkeyId; subtitle: string }> = isWindowsPlatform()
  ? WIN_HOTKEY_OPTIONS
  : MAC_HOTKEY_OPTIONS

const PILL_POSITION_OPTIONS: ReadonlyArray<SegmentOption<PillPositionMode>> = [
  { value: 'caret', label: 'Near Cursor' },
  { value: 'bottom-center', label: 'Bottom Center' }
]

const PILL_IDLE_OPTIONS: ReadonlyArray<SegmentOption<PillIdleMode>> = [
  { value: 'slim-notch', label: 'Compact Bar' },
  { value: 'hidden', label: 'Hidden' }
]

const WHISPER_MODE_OPTIONS: ReadonlyArray<SegmentOption<WhisperMode>> = [
  { value: 'off', label: 'Off' },
  { value: 'auto', label: 'Auto' },
  { value: 'always', label: 'Always' }
]

const THEME_OPTIONS: ReadonlyArray<SegmentOption<ThemeMode>> = [
  {
    value: 'light',
    label: 'Light',
    testId: 'theme-light',
    icon: <Sun className="size-3.5" aria-hidden="true" />
  },
  {
    value: 'dark',
    label: 'Dark',
    testId: 'theme-dark',
    icon: <Moon className="size-3.5" aria-hidden="true" />
  },
  {
    value: 'system',
    label: 'System',
    testId: 'theme-system',
    icon: <Monitor className="size-3.5" aria-hidden="true" />
  }
]

interface TweakSectionProps {
  icon: ReactNode
  title: string
  subtitle: string
  children: ReactNode
}

function TweakSection({ icon, title, subtitle, children }: TweakSectionProps): JSX.Element {
  return (
    <Card className="gap-0 overflow-hidden rounded-2xl border-border py-0 shadow-none">
      <div className="flex items-center gap-3 bg-muted/70 px-5 py-3.5">
        <div className="flex size-8 items-center justify-center rounded-lg border border-border bg-card text-foreground">
          {icon}
        </div>
        <div className="min-w-0">
          <h2 className="text-[15px] leading-tight font-semibold text-foreground">{title}</h2>
          <p className="mt-0.5 text-[13px] leading-tight font-medium text-muted-foreground">
            {subtitle}
          </p>
        </div>
      </div>
      <Separator />
      <CardContent className="flex flex-col divide-y divide-border p-0">{children}</CardContent>
    </Card>
  )
}

interface TweakRowProps {
  label: string
  description?: string
  htmlFor?: string
  control: ReactNode
}

function TweakRow({ label, description, htmlFor, control }: TweakRowProps): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
      {htmlFor !== undefined ? (
        <label htmlFor={htmlFor} className="min-w-[200px] flex-1 cursor-pointer">
          <span className="block text-[14px] font-semibold text-foreground">{label}</span>
          {description !== undefined && (
            <span className="mt-1 block text-[13px] leading-[1.5] font-medium text-muted-foreground">
              {description}
            </span>
          )}
        </label>
      ) : (
        <div className="min-w-[200px] flex-1">
          <span className="block text-[14px] font-semibold text-foreground">{label}</span>
          {description !== undefined && (
            <span className="mt-1 block text-[13px] leading-[1.5] font-medium text-muted-foreground">
              {description}
            </span>
          )}
        </div>
      )}
      <div className="shrink-0">{control}</div>
    </div>
  )
}

interface SegmentedControlProps<T extends string | number> {
  label: string
  value: T
  options: ReadonlyArray<SegmentOption<T>>
  onChange: (nextValue: T) => void
}

function SegmentedControl<T extends string | number>({
  label,
  value,
  options,
  onChange
}: SegmentedControlProps<T>): JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex items-center rounded-xl border border-border bg-muted p-1"
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            data-testid={option.testId}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold whitespace-nowrap transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              selected
                ? 'bg-card text-foreground shadow-xs ring-1 ring-border'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {option.icon}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

export function TweaksPage({ onRerunOnboarding }: TweaksPageProps): JSX.Element {
  const { settings, updateSetting } = useSettings()
  const {
    permissions,
    isLoading: isPermissionsLoading,
    openAccessibilitySettings
  } = usePermissions({ pollMs: 1500 })
  const [audioInputs, setAudioInputs] = useState<AudioInputOption[]>([])
  const [isResettingOnboarding, setIsResettingOnboarding] = useState(false)
  const [isTestingHotkey, setIsTestingHotkey] = useState(false)
  const [hotkeyTestStatus, setHotkeyTestStatus] = useState<string | null>(null)

  useEffect(() => {
    if (!isTestingHotkey) {
      return undefined
    }
    const label = hotkeyDisplayLabel(settings.hotkey)
    setHotkeyTestStatus(`Press or double-tap ${label} to test…`)
    void startHotkeyTest()

    const unsubscribe = window.pitchflow.system.onHotkeyTestEvent((ev: KeyHookEvent) => {
      if (ev.event === 'hotkey_down') {
        setHotkeyTestStatus(`Pressed: ${hotkeyDisplayLabel(ev.hotkey as HotkeyId)}`)
      } else if (ev.event === 'hotkey_up') {
        setHotkeyTestStatus(
          `Released: ${hotkeyDisplayLabel(ev.hotkey as HotkeyId)} (${Math.round(ev.durationMs)}ms)`
        )
      } else if (ev.event === 'handsfree_toggle') {
        setHotkeyTestStatus(
          ev.active ? 'Hands-Free active (double-tap detected)' : 'Hands-Free stopped'
        )
      } else if (ev.event === 'hotkey_cancel' || ev.event === 'cancel') {
        setHotkeyTestStatus(`Cancelled (${ev.reason})`)
      }
    })

    return () => {
      unsubscribe()
      void stopHotkeyTest()
    }
  }, [isTestingHotkey, settings.hotkey])

  const refreshDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      setAudioInputs([])
      return
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const seen = new Set<string>()
      const inputs: AudioInputOption[] = []
      let unnamedIndex = 1

      for (const device of devices) {
        if (device.kind !== 'audioinput') continue
        const id = device.deviceId
        if (!id || id === 'default' || id === 'communications' || seen.has(id)) continue
        seen.add(id)
        const trimmedLabel = device.label.trim()
        inputs.push({
          deviceId: id,
          label: trimmedLabel.length > 0 ? trimmedLabel : `Microphone ${unnamedIndex++}`
        })
      }
      setAudioInputs(inputs)
    } catch {
      setAudioInputs([])
    }
  }, [])

  useEffect(() => {
    void refreshDevices()
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    if (!mediaDevices?.addEventListener) {
      return undefined
    }
    const handleDeviceChange = (): void => {
      void refreshDevices()
    }
    mediaDevices.addEventListener('devicechange', handleDeviceChange)
    return () => {
      mediaDevices.removeEventListener('devicechange', handleDeviceChange)
    }
  }, [refreshDevices])

  const selectedMicValue = useMemo(() => {
    if (!settings.preferredMicDeviceId) {
      return DEFAULT_MIC_VALUE
    }
    const exists = audioInputs.some((device) => device.deviceId === settings.preferredMicDeviceId)
    return exists ? settings.preferredMicDeviceId : DEFAULT_MIC_VALUE
  }, [audioInputs, settings.preferredMicDeviceId])

  const handleMicChange = useCallback(
    (nextValue: string) => {
      const nextDeviceId = nextValue === DEFAULT_MIC_VALUE ? null : nextValue
      void updateSetting('preferredMicDeviceId', nextDeviceId)
    },
    [updateSetting]
  )

  const handleRerunOnboarding = useCallback(async () => {
    if (isResettingOnboarding) return
    setIsResettingOnboarding(true)
    try {
      await updateSetting('onboardingCompleted', false)
      onRerunOnboarding?.()
    } finally {
      setIsResettingOnboarding(false)
    }
  }, [isResettingOnboarding, onRerunOnboarding, updateSetting])

  return (
    <div className="mx-auto flex w-full max-w-[840px] flex-col gap-5 pb-10">
      <header>
        <h1 className="font-sans text-[26px] leading-[1.15] font-bold tracking-tight text-foreground">
          Settings
        </h1>
        <p className="mt-1.5 text-[14px] leading-[1.5] font-medium text-muted-foreground">
          Customize your shortcut key, floating bar, voice cleanup, and appearance.
        </p>
      </header>

      {/* Card 1: Shortcut & Trigger */}
      <TweakSection
        icon={<Keyboard className="size-4" aria-hidden="true" />}
        title="Shortcut & Trigger"
        subtitle={`Choose how you start and stop dictating anywhere on your ${platformDeviceName()}`}
      >
        <div className="flex flex-col gap-4 px-5 py-4.5">
          {!isWindowsPlatform() && !isPermissionsLoading && !permissions.accessibility && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-[var(--warning-solid)] bg-background px-4 py-3.5"
            >
              <div className="flex min-w-[240px] flex-1 items-start gap-3">
                <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--warning-solid)] text-[var(--warning-foreground)]">
                  <AlertTriangle className="size-4" aria-hidden="true" />
                </div>
                <div className="text-[13px] leading-[1.5]">
                  <span className="block font-semibold text-foreground">
                    Accessibility access is needed for shortcuts &amp; auto-paste
                  </span>
                  <span className="mt-0.5 block font-medium text-muted-foreground">
                    Turn on PitchFlow in macOS Accessibility settings so your shortcut works and
                    text pastes right where you&apos;re typing.
                  </span>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() => void openAccessibilitySettings()}
                className="h-9 gap-1.5 rounded-xl bg-[var(--warning-solid)] px-3.5 text-[13px] font-semibold text-[var(--warning-foreground)] hover:opacity-90"
              >
                <ExternalLink className="size-3.5" aria-hidden="true" />
                Open Accessibility
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="block text-[14px] font-semibold text-foreground">
                Push-to-Talk Shortcut
              </span>
              <span className="mt-1 block text-[13px] font-medium text-muted-foreground">
                Hold anywhere on your {platformDeviceName()} to dictate, then release to paste
                cleanly.
              </span>
            </div>

            {!isPermissionsLoading && permissions.accessibility && (
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--success-solid)] px-3 py-1 text-[12px] font-semibold text-[var(--success-foreground)]">
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                  Active
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant={isTestingHotkey ? 'default' : 'outline'}
                  onClick={() => {
                    setIsTestingHotkey((prev) => {
                      if (prev) setHotkeyTestStatus(null)
                      return !prev
                    })
                  }}
                  className="h-8 rounded-lg px-3 text-[13px] font-semibold"
                >
                  {isTestingHotkey ? 'Stop Test' : 'Test Shortcut'}
                </Button>
              </div>
            )}
          </div>

          {isTestingHotkey && hotkeyTestStatus && (
            <div className="rounded-xl border border-[var(--brand)] bg-[var(--brand-soft)] px-4 py-2.5 text-[13.5px] font-semibold text-[var(--brand)]">
              {hotkeyTestStatus}
            </div>
          )}

          <div
            role="radiogroup"
            aria-label="Push-to-Talk Shortcut"
            className="grid grid-cols-2 gap-3 sm:grid-cols-4"
          >
            {HOTKEY_OPTIONS.map((option) => {
              const selected = settings.hotkey === option.id
              const tokens = hotkeyKeycapTokens(option.id)
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`tweak-hotkey-${option.id}`}
                  onClick={() => void updateSetting('hotkey', option.id)}
                  className={cn(
                    'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 px-3 py-3.5 transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                    selected
                      ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                      : 'border-border bg-background text-muted-foreground hover:border-[var(--border-strong)] hover:bg-secondary/60 hover:text-foreground'
                  )}
                >
                  <div className="flex items-center gap-1.5">
                    {tokens.map((token, idx) => (
                      <span
                        key={`${option.id}-${token}`}
                        className="inline-flex items-center gap-1"
                      >
                        {idx > 0 && (
                          <span className="text-[12px] font-semibold text-muted-foreground">+</span>
                        )}
                        <KeycapBadge label={token} size="sm" active={selected} />
                      </span>
                    ))}
                  </div>
                  <span className="text-[13px] font-semibold">{option.subtitle}</span>
                </button>
              )
            })}
          </div>
        </div>

        <TweakRow
          htmlFor="tweak-double-tap-switch"
          label="Double-Tap Hands-Free"
          description="Double-tap your shortcut key to keep listening without holding it down, then tap again to finish."
          control={
            <Switch
              id="tweak-double-tap-switch"
              checked={settings.doubleTapHandsFree}
              onCheckedChange={(checked) => void updateSetting('doubleTapHandsFree', checked)}
              aria-label="Double-Tap Hands-Free"
            />
          }
        />
      </TweakSection>

      {/* Card 2: Floating Bar */}
      <TweakSection
        icon={<Activity className="size-4" aria-hidden="true" />}
        title="Floating Bar"
        subtitle="Control where the recording bar appears and what it shows"
      >
        <TweakRow
          label="Position"
          description="Keep the recording bar right beside your typing cursor or anchored at the bottom center."
          control={
            <SegmentedControl
              label="Floating Bar Position"
              value={settings.pillPosition}
              options={PILL_POSITION_OPTIONS}
              onChange={(next) => void updateSetting('pillPosition', next)}
            />
          }
        />

        <TweakRow
          label="Idle Appearance"
          description="Show a small bar you can click anytime, or hide it completely until you press your shortcut."
          control={
            <SegmentedControl
              label="Idle Appearance"
              value={settings.pillIdleMode}
              options={PILL_IDLE_OPTIONS}
              onChange={(next) => void updateSetting('pillIdleMode', next)}
            />
          }
        />

        <TweakRow
          htmlFor="tweak-ghost-subtitles-switch"
          label="Live Preview"
          description="Shows your words live above the recording bar while you speak."
          control={
            <Switch
              id="tweak-ghost-subtitles-switch"
              checked={settings.showGhostSubtitles}
              onCheckedChange={(checked) => void updateSetting('showGhostSubtitles', checked)}
              aria-label="Live Preview"
            />
          }
        />
      </TweakSection>

      {/* Card 3: Voice & Cleanup */}
      <TweakSection
        icon={<AudioLines className="size-4" aria-hidden="true" />}
        title="Voice & Cleanup"
        subtitle="Microphone selection and automatic text polish"
      >
        <TweakRow
          label="Input Microphone"
          description="Only activates while you are dictating so your Bluetooth headphones stay clear."
          control={
            <Select value={selectedMicValue} onValueChange={handleMicChange}>
              <SelectTrigger
                size="sm"
                aria-label="Input Microphone"
                data-testid="tweaks-mic-select"
                className="h-9 w-[240px] rounded-xl border-border bg-background text-[13.5px] font-medium shadow-none"
              >
                <SelectValue placeholder="System Default Microphone" />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={DEFAULT_MIC_VALUE} className="text-[13.5px] font-medium">
                  System Default Microphone
                </SelectItem>
                {audioInputs.map((device) => (
                  <SelectItem
                    key={device.deviceId}
                    value={device.deviceId}
                    className="text-[13.5px] font-medium"
                  >
                    {device.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />

        <TweakRow
          label="Whisper Mode"
          description="Boosts quiet voices automatically so you can speak softly in shared rooms."
          control={
            <SegmentedControl
              label="Whisper Mode"
              value={settings.whisperMode}
              options={WHISPER_MODE_OPTIONS}
              onChange={(next) => void updateSetting('whisperMode', next)}
            />
          }
        />

        <TweakRow
          htmlFor="tweak-strip-fillers-switch"
          label="Remove Filler Words"
          description='Cleans up spoken hesitations like "um", "uh", and "hmm" automatically.'
          control={
            <Switch
              id="tweak-strip-fillers-switch"
              checked={settings.stripFillerWords}
              onCheckedChange={(checked) => void updateSetting('stripFillerWords', checked)}
              aria-label="Remove Filler Words"
            />
          }
        />

        <TweakRow
          htmlFor="tweak-smart-punctuation-switch"
          label="Auto Punctuation"
          description="Adds capitalization, periods, and paragraph breaks automatically."
          control={
            <Switch
              id="tweak-smart-punctuation-switch"
              checked={settings.smartPunctuation}
              onCheckedChange={(checked) => void updateSetting('smartPunctuation', checked)}
              aria-label="Auto Punctuation"
            />
          }
        />

        <TweakRow
          htmlFor="tweak-scratch-that-switch"
          label='Say "Scratch That" to Undo'
          description='Say "scratch that" within 15 seconds to delete your last dictation.'
          control={
            <Switch
              id="tweak-scratch-that-switch"
              checked={settings.voiceScratchThat}
              onCheckedChange={(checked) => void updateSetting('voiceScratchThat', checked)}
              aria-label='Say "Scratch That" to Undo'
            />
          }
        />

        <TweakRow
          htmlFor="tweak-sound-chimes-switch"
          label="Sound Effects"
          description="Play gentle chimes when recording starts and finishes."
          control={
            <Switch
              id="tweak-sound-chimes-switch"
              checked={settings.soundChimes}
              onCheckedChange={(checked) => void updateSetting('soundChimes', checked)}
              aria-label="Sound Effects"
            />
          }
        />
      </TweakSection>

      {/* Card 4: Appearance & General */}
      <TweakSection
        icon={<SlidersHorizontal className="size-4" aria-hidden="true" />}
        title="Appearance & General"
        subtitle="App theme, startup behavior, and guided setup"
      >
        <TweakRow
          label="Theme"
          description={`Choose Light, Dark, or follow your ${platformDeviceName()}'s system appearance.`}
          control={
            <SegmentedControl
              label="Theme"
              value={settings.theme}
              options={THEME_OPTIONS}
              onChange={(next) => void updateSetting('theme', next)}
            />
          }
        />

        <TweakRow
          htmlFor="tweak-launch-login-switch"
          label="Launch at Login"
          description={
            isWindowsPlatform()
              ? 'Start PitchFlow quietly in the system tray whenever you sign in to your PC.'
              : 'Start PitchFlow quietly in the menu bar whenever you sign in to your Mac.'
          }
          control={
            <Switch
              id="tweak-launch-login-switch"
              checked={settings.launchAtLogin}
              onCheckedChange={(checked) => void updateSetting('launchAtLogin', checked)}
              aria-label="Launch at Login"
            />
          }
        />

        <TweakRow
          label="Setup Guide"
          description="Run through permissions, languages, microphone check, and practice again."
          control={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isResettingOnboarding}
              onClick={() => void handleRerunOnboarding()}
              data-testid="tweaks-rerun-onboarding-btn"
              className="h-9 gap-2 rounded-xl px-4 text-[13.5px] font-semibold"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              Re-run Setup
            </Button>
          }
        />
      </TweakSection>
    </div>
  )
}
