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
  AsrBeamMode,
  CodeSpeakMode,
  HotkeyId,
  InjectMode,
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

const HOTKEY_OPTIONS: ReadonlyArray<{ id: HotkeyId; subtitle: string }> = [
  { id: 'fn', subtitle: 'Default' },
  { id: 'right_option', subtitle: 'Right Opt' },
  { id: 'right_command', subtitle: 'Right Cmd' },
  { id: 'option_space', subtitle: 'Chord' }
]

const PILL_POSITION_OPTIONS: ReadonlyArray<SegmentOption<PillPositionMode>> = [
  { value: 'caret', label: 'Smart Caret' },
  { value: 'bottom-center', label: 'Bottom-Center' }
]

const PILL_IDLE_OPTIONS: ReadonlyArray<SegmentOption<PillIdleMode>> = [
  { value: 'slim-notch', label: 'Slim Notch' },
  { value: 'hidden', label: 'Hidden' }
]

const WHISPER_MODE_OPTIONS: ReadonlyArray<SegmentOption<WhisperMode>> = [
  { value: 'off', label: 'Off' },
  { value: 'auto', label: 'Auto' },
  { value: 'always', label: 'Always' }
]

const CODE_SPEAK_OPTIONS: ReadonlyArray<SegmentOption<CodeSpeakMode>> = [
  { value: 'off', label: 'Off' },
  { value: 'auto-ide', label: 'Auto in IDEs' },
  { value: 'always', label: 'Always' }
]

const INJECT_MODE_OPTIONS: ReadonlyArray<SegmentOption<InjectMode>> = [
  { value: 'auto', label: 'Auto' },
  { value: 'paste', label: 'Clipboard Paste' },
  { value: 'type', label: 'Unicode Type' }
]

const BEAM_MODE_OPTIONS: ReadonlyArray<SegmentOption<AsrBeamMode>> = [
  { value: 'accurate', label: 'Accurate (Beam 4)' },
  { value: 'fast', label: 'Fast (Greedy)' }
]

const CPU_THREAD_OPTIONS: ReadonlyArray<SegmentOption<number>> = [
  { value: 1, label: '1' },
  { value: 2, label: '2' },
  { value: 3, label: '3' },
  { value: 4, label: '4' }
]

const THEME_OPTIONS: ReadonlyArray<SegmentOption<ThemeMode>> = [
  {
    value: 'light',
    label: 'Studio Paper',
    testId: 'theme-light',
    icon: <Sun className="size-3" aria-hidden="true" />
  },
  {
    value: 'dark',
    label: 'Anodized',
    testId: 'theme-dark',
    icon: <Moon className="size-3" aria-hidden="true" />
  },
  {
    value: 'system',
    label: 'System',
    testId: 'theme-system',
    icon: <Monitor className="size-3" aria-hidden="true" />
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
    <Card className="gap-0 overflow-hidden border-border py-0 shadow-none">
      <div className="flex items-center gap-2.5 bg-muted/55 px-4 py-2.5">
        <div className="flex size-6 items-center justify-center rounded-md border border-border bg-card text-foreground">
          {icon}
        </div>
        <div className="min-w-0">
          <h2 className="text-[13px] font-semibold leading-tight text-foreground">{title}</h2>
          <p className="text-[11px] leading-tight text-muted-foreground">{subtitle}</p>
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
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
      {htmlFor !== undefined ? (
        <label htmlFor={htmlFor} className="min-w-[180px] flex-1 cursor-pointer">
          <span className="block text-[12.5px] font-medium text-foreground">{label}</span>
          {description !== undefined && (
            <span className="mt-0.5 block text-[11px] leading-[1.4] text-muted-foreground">
              {description}
            </span>
          )}
        </label>
      ) : (
        <div className="min-w-[180px] flex-1">
          <span className="block text-[12.5px] font-medium text-foreground">{label}</span>
          {description !== undefined && (
            <span className="mt-0.5 block text-[11px] leading-[1.4] text-muted-foreground">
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
  mono?: boolean
}

function SegmentedControl<T extends string | number>({
  label,
  value,
  options,
  onChange,
  mono = false
}: SegmentedControlProps<T>): JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex items-center rounded-lg border border-border bg-muted p-0.5"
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
              'inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[11.5px] font-medium whitespace-nowrap transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              mono && 'min-w-7 justify-center px-2 font-mono tabular-nums',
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
    setHotkeyTestStatus(`Press or double-tap ${label}…`)
    void startHotkeyTest()

    const unsubscribe = window.pitchflow.system.onHotkeyTestEvent((ev: KeyHookEvent) => {
      if (ev.event === 'hotkey_down') {
        setHotkeyTestStatus(`Held: ${hotkeyDisplayLabel(ev.hotkey as HotkeyId)}`)
      } else if (ev.event === 'hotkey_up') {
        setHotkeyTestStatus(
          `Released: ${hotkeyDisplayLabel(ev.hotkey as HotkeyId)} (${Math.round(ev.durationMs)}ms)`
        )
      } else if (ev.event === 'handsfree_toggle') {
        setHotkeyTestStatus(
          ev.active ? 'Hands-Free latched (double-tap detected)' : 'Hands-Free stopped'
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
        if (!id || id === 'default' || seen.has(id)) continue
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
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4 px-6 py-5">
      <header>
        <h1 className="font-sans text-[24px] leading-[1.15] font-semibold tracking-wide text-foreground">
          Tweaks
        </h1>
        <p className="mt-1 text-[12.5px] leading-[1.45] text-muted-foreground">
          Configure hotkeys, Resonance Pill behavior, TinyASR decoding, and studio appearance.
        </p>
      </header>

      {/* Card 1: Trigger & Hotkeys */}
      <TweakSection
        icon={<Keyboard className="size-3.5" aria-hidden="true" />}
        title="Trigger & Hotkeys"
        subtitle="Global push-to-talk and hands-free capture triggers"
      >
        <div className="flex flex-col gap-2.5 px-4 py-3">
          {!isPermissionsLoading && !permissions.accessibility && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2.5"
            >
              <div className="flex min-w-[220px] flex-1 items-start gap-2">
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0 text-amber-500"
                  aria-hidden="true"
                />
                <div className="text-[11.5px] leading-[1.45]">
                  <span className="block font-semibold text-foreground">
                    Accessibility permission required for hotkeys &amp; auto-paste
                  </span>
                  <span className="mt-0.5 block text-muted-foreground">
                    Global hotkeys and instant pasting are paused until macOS trusts this PitchFlow
                    build. Click Open Accessibility to automatically clear any stale permission from
                    an earlier build and toggle PitchFlow on.
                  </span>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void openAccessibilitySettings()}
                className="h-7 gap-1.5 border-amber-500/40 bg-background/80 px-2.5 text-[11px] font-medium text-foreground hover:bg-background"
              >
                <ExternalLink className="size-3" aria-hidden="true" />
                Open Accessibility
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="block text-[12.5px] font-medium text-foreground">
                Push-to-Talk Hotkey
              </span>
              <span className="mt-0.5 block text-[11px] text-muted-foreground">
                Hold anywhere in macOS to dictate; release to inject cleanly at the cursor.
              </span>
            </div>

            {!isPermissionsLoading && permissions.accessibility && (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-500">
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  Hook Active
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
                  className="h-7 px-2.5 text-[11px]"
                >
                  {isTestingHotkey ? 'Stop Test' : 'Test Hotkey'}
                </Button>
              </div>
            )}
          </div>

          {isTestingHotkey && hotkeyTestStatus && (
            <div className="rounded-md border border-[var(--brand)]/35 bg-[var(--brand-soft)] px-3 py-1.5 font-mono text-[11px] tracking-wide text-[var(--brand)]">
              {hotkeyTestStatus}
            </div>
          )}

          <div
            role="radiogroup"
            aria-label="Push-to-Talk Hotkey"
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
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
                    'flex flex-col items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2.5 transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                    selected
                      ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
                      : 'border-border bg-background text-muted-foreground hover:bg-secondary/70 hover:text-foreground'
                  )}
                >
                  <div className="flex items-center gap-1">
                    {tokens.map((token, idx) => (
                      <span key={`${option.id}-${token}`} className="inline-flex items-center gap-1">
                        {idx > 0 && (
                          <span className="font-mono text-[10px] text-muted-foreground">+</span>
                        )}
                        <KeycapBadge label={token} size="sm" active={selected} />
                      </span>
                    ))}
                  </div>
                  <span className="font-mono text-[10px] tracking-wide">{option.subtitle}</span>
                </button>
              )
            })}
          </div>
        </div>

        <TweakRow
          htmlFor="tweak-double-tap-switch"
          label="Double-Tap Hands-Free"
          description="Double-tap your trigger key to lock recording open until tapped again."
          control={
            <Switch
              id="tweak-double-tap-switch"
              checked={settings.doubleTapHandsFree}
              onCheckedChange={(checked) => void updateSetting('doubleTapHandsFree', checked)}
              aria-label="Double-Tap Hands-Free"
            />
          }
        />

        <TweakRow
          htmlFor="tweak-swallow-key-switch"
          label="Swallow Globe / Trigger Key"
          description="Suppresses the macOS Emoji & Globe picker when pressing your hotkey."
          control={
            <Switch
              id="tweak-swallow-key-switch"
              checked={settings.swallowTriggerKey}
              onCheckedChange={(checked) => void updateSetting('swallowTriggerKey', checked)}
              aria-label="Swallow Globe / Trigger Key"
            />
          }
        />
      </TweakSection>

      {/* Card 2: Resonance Pill */}
      <TweakSection
        icon={<Activity className="size-3.5" aria-hidden="true" />}
        title="Resonance Pill"
        subtitle="Anodized floating overlay, streaming ghost chip, and latency indicator"
      >
        <TweakRow
          label="Position"
          description="Anchors beside your active text caret or docks at the bottom-center."
          control={
            <SegmentedControl
              label="Resonance Pill Position"
              value={settings.pillPosition}
              options={PILL_POSITION_OPTIONS}
              onChange={(next) => void updateSetting('pillPosition', next)}
            />
          }
        />

        <TweakRow
          label="Idle Appearance"
          description="Keep a subtle dormant notch visible or hide completely between dictations."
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
          label="Live Ghost Subtitles"
          description="Shows streaming partial words in a dark chip above the pill while speaking."
          control={
            <Switch
              id="tweak-ghost-subtitles-switch"
              checked={settings.showGhostSubtitles}
              onCheckedChange={(checked) => void updateSetting('showGhostSubtitles', checked)}
              aria-label="Live Ghost Subtitles"
            />
          }
        />

        <TweakRow
          htmlFor="tweak-latency-badge-switch"
          label="Latency Brag Badge"
          description="Flashes local inference speed (e.g. 74ms) on the pill after injection."
          control={
            <Switch
              id="tweak-latency-badge-switch"
              checked={settings.showLatencyBadge}
              onCheckedChange={(checked) => void updateSetting('showLatencyBadge', checked)}
              aria-label="Latency Brag Badge"
            />
          }
        />
      </TweakSection>

      {/* Card 3: Speech & Formatting */}
      <TweakSection
        icon={<AudioLines className="size-3.5" aria-hidden="true" />}
        title="Speech & Formatting"
        subtitle="Local DSP gain, post-processing, code transforms, and TinyASR WASM tuning"
      >
        <TweakRow
          label="Whisper Mode"
          description="Adaptive auto-gain + noise gate for quiet rooms; pill LED shifts amber."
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
          label="Strip Filler Words"
          description="Removes spoken hesitations (um, uh, er, hmm) before injecting text."
          control={
            <Switch
              id="tweak-strip-fillers-switch"
              checked={settings.stripFillerWords}
              onCheckedChange={(checked) => void updateSetting('stripFillerWords', checked)}
              aria-label="Strip Filler Words"
            />
          }
        />

        <TweakRow
          htmlFor="tweak-smart-punctuation-switch"
          label="Smart Punctuation"
          description="Applies local TinyPar punctuation, capitalization, and paragraph breaks."
          control={
            <Switch
              id="tweak-smart-punctuation-switch"
              checked={settings.smartPunctuation}
              onCheckedChange={(checked) => void updateSetting('smartPunctuation', checked)}
              aria-label="Smart Punctuation"
            />
          }
        />

        <TweakRow
          htmlFor="tweak-scratch-that-switch"
          label='Voice "Scratch That" Rollback'
          description="Say 'scratch that' within 15 seconds to delete your last dictation."
          control={
            <Switch
              id="tweak-scratch-that-switch"
              checked={settings.voiceScratchThat}
              onCheckedChange={(checked) => void updateSetting('voiceScratchThat', checked)}
              aria-label='Voice "Scratch That" Rollback'
            />
          }
        />

        <TweakRow
          label="Code Speak"
          description="Converts spoken camel/snake/kebab casing, dot extensions, and CLI flags."
          control={
            <SegmentedControl
              label="Code Speak"
              value={settings.codeSpeakMode}
              options={CODE_SPEAK_OPTIONS}
              onChange={(next) => void updateSetting('codeSpeakMode', next)}
            />
          }
        />

        <TweakRow
          label="Text Injection Mode"
          description="Auto picks transient clipboard paste or direct Unicode keystrokes per app."
          control={
            <SegmentedControl
              label="Text Injection Mode"
              value={settings.injectMode}
              options={INJECT_MODE_OPTIONS}
              onChange={(next) => void updateSetting('injectMode', next)}
            />
          }
        />

        <TweakRow
          label="TinyASR Beam Mode"
          description="Beam 4 maximizes accuracy; Greedy minimizes latency on long streams."
          control={
            <SegmentedControl
              label="TinyASR Beam Mode"
              value={settings.asrBeamMode}
              options={BEAM_MODE_OPTIONS}
              onChange={(next) => void updateSetting('asrBeamMode', next)}
            />
          }
        />

        <TweakRow
          label="CPU Threads"
          description="Parallel WASM worker threads used by TinyASR on Apple Silicon."
          control={
            <SegmentedControl
              label="CPU Threads"
              value={settings.asrThreads}
              options={CPU_THREAD_OPTIONS}
              onChange={(next) => void updateSetting('asrThreads', next)}
              mono
            />
          }
        />
      </TweakSection>

      {/* Card 4: Audio & Appearance */}
      <TweakSection
        icon={<SlidersHorizontal className="size-3.5" aria-hidden="true" />}
        title="Audio & Appearance"
        subtitle="Microphone routing, studio theme, login behavior, and setup wizard"
      >
        <TweakRow
          label="Input Microphone"
          description="Opened strictly on demand while recording so Bluetooth audio stays crisp."
          control={
            <Select value={selectedMicValue} onValueChange={handleMicChange}>
              <SelectTrigger
                size="sm"
                aria-label="Input Microphone"
                data-testid="tweaks-mic-select"
                className="h-8 w-[220px] border-border bg-background text-[12px] shadow-none"
              >
                <SelectValue placeholder="System Default Microphone" />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={DEFAULT_MIC_VALUE} className="text-[12.5px]">
                  System Default Microphone
                </SelectItem>
                {audioInputs.map((device) => (
                  <SelectItem
                    key={device.deviceId}
                    value={device.deviceId}
                    className="text-[12.5px]"
                  >
                    {device.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />

        <TweakRow
          htmlFor="tweak-airpods-fallback-switch"
          label="Smart AirPods Mic Fallback"
          description="Prefer Mac built-in microphone when AirPods would drop to low-bandwidth HFP."
          control={
            <Switch
              id="tweak-airpods-fallback-switch"
              checked={settings.smartAirpodsMicFallback}
              onCheckedChange={(checked) => void updateSetting('smartAirpodsMicFallback', checked)}
              aria-label="Smart AirPods Mic Fallback"
            />
          }
        />

        <TweakRow
          htmlFor="tweak-sound-chimes-switch"
          label="Subtle Sound Chimes"
          description="Play quiet synthesized start and stop clicks when recording begins and ends."
          control={
            <Switch
              id="tweak-sound-chimes-switch"
              checked={settings.soundChimes}
              onCheckedChange={(checked) => void updateSetting('soundChimes', checked)}
              aria-label="Subtle Sound Chimes"
            />
          }
        />

        <TweakRow
          label="Theme"
          description="Switch between warm Studio Paper, matte Anodized Carbon, or macOS System."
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
          description="Start PitchFlow quietly in the menu bar whenever you log into your Mac."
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
          label="Setup Wizard"
          description="Walk through macOS permissions, model download, mic check, and sandbox again."
          control={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isResettingOnboarding}
              onClick={() => void handleRerunOnboarding()}
              data-testid="tweaks-rerun-onboarding-btn"
              className="h-8 gap-1.5 px-3 text-[12px]"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              Re-run Onboarding
            </Button>
          }
        />
      </TweakSection>
    </div>
  )
}
