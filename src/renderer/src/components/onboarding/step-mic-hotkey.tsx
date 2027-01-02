import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ExternalLink,
  Keyboard,
  Mic,
  MicOff,
  Volume2
} from 'lucide-react'
import type { KeyHookEvent } from '@shared/types/native'
import type { HotkeyId } from '@shared/types/settings'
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
import { startHotkeyTest, stopHotkeyTest } from '@/fetchers/system'
import { usePermissions } from '@/hooks/use-permissions'
import { useSettings } from '@/hooks/use-settings'
import { cn } from '@/libs/cn'
import { hotkeyDisplayLabel, hotkeyKeycapTokens } from '@/libs/formatters'
import { isWindowsPlatform } from '@/libs/platform'

export interface StepMicHotkeyProps {
  onNext: () => void
  onBack: () => void
}

interface AudioInputOption {
  deviceId: string
  label: string
}

const DEFAULT_MIC_VALUE = '__system_default__'
const VU_BAR_COUNT = 24
const IDLE_BARS: readonly number[] = Array.from({ length: VU_BAR_COUNT }, () => 0)

const MAC_HOTKEY_OPTIONS: ReadonlyArray<{ id: HotkeyId; hint: string }> = [
  { id: 'fn', hint: 'Default' },
  { id: 'right_option', hint: 'Right Opt' },
  { id: 'right_command', hint: 'Right Cmd' },
  { id: 'option_space', hint: 'Chord' }
]

const WIN_HOTKEY_OPTIONS: ReadonlyArray<{ id: HotkeyId; hint: string }> = [
  { id: 'right_alt', hint: 'Default' },
  { id: 'right_ctrl', hint: 'Right Ctrl' },
  { id: 'ctrl_win', hint: 'Chord' },
  { id: 'alt_space', hint: 'Chord' }
]

const HOTKEY_OPTIONS: ReadonlyArray<{ id: HotkeyId; hint: string }> = isWindowsPlatform()
  ? WIN_HOTKEY_OPTIONS
  : MAC_HOTKEY_OPTIONS

const matchesDomHotkeyDown = (event: KeyboardEvent, hotkey: HotkeyId): boolean => {
  switch (hotkey) {
    case 'fn':
      return event.key === 'Fn' || event.code === 'Fn'
    case 'right_option':
    case 'right_alt':
      return event.code === 'AltRight'
    case 'right_command':
      return event.code === 'MetaRight'
    case 'right_ctrl':
      return event.code === 'ControlRight'
    case 'ctrl_win':
      return (
        (event.ctrlKey && (event.code === 'MetaLeft' || event.code === 'MetaRight')) ||
        (event.metaKey && (event.code === 'ControlLeft' || event.code === 'ControlRight'))
      )
    case 'option_space':
    case 'alt_space':
      return event.altKey && event.code === 'Space'
  }
}

const matchesDomHotkeyUp = (event: KeyboardEvent, hotkey: HotkeyId): boolean => {
  switch (hotkey) {
    case 'fn':
      return event.key === 'Fn' || event.code === 'Fn'
    case 'right_option':
    case 'right_alt':
      return event.code === 'AltRight'
    case 'right_command':
      return event.code === 'MetaRight'
    case 'right_ctrl':
      return event.code === 'ControlRight'
    case 'ctrl_win':
      return (
        event.code === 'MetaLeft' ||
        event.code === 'MetaRight' ||
        event.code === 'ControlLeft' ||
        event.code === 'ControlRight'
      )
    case 'option_space':
    case 'alt_space':
      return event.code === 'Space' || event.code === 'AltLeft' || event.code === 'AltRight'
  }
}

const buildMeterBars = (rms: number): number[] => {
  const scaled = Math.min(1, Math.max(0, rms * 3.4))
  return Array.from({ length: VU_BAR_COUNT }, (_, idx) => {
    const threshold = (idx + 0.5) / VU_BAR_COUNT
    if (scaled < threshold * 0.65) {
      return 0
    }
    const localIntensity = Math.min(1, Math.max(0, (scaled - threshold * 0.55) / 0.45))
    return localIntensity
  })
}

export function StepMicHotkey({ onNext, onBack }: StepMicHotkeyProps): JSX.Element {
  const isWindows = isWindowsPlatform()
  const { settings, updateSetting } = useSettings()
  const {
    permissions,
    isLoading: isPermissionsLoading,
    openAccessibilitySettings
  } = usePermissions({ pollMs: 1500 })

  const [audioInputs, setAudioInputs] = useState<AudioInputOption[]>([])
  const [isTestingMic, setIsTestingMic] = useState(false)
  const [micError, setMicError] = useState<string | null>(null)
  const [vuBars, setVuBars] = useState<readonly number[]>(IDLE_BARS)
  const [peakLevel, setPeakLevel] = useState(0)

  const [keyPressed, setKeyPressed] = useState(false)
  const [hotkeyVerified, setHotkeyVerified] = useState(false)

  const streamRef = useRef<MediaStream | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const rafRef = useRef<number | null>(null)

  const stopMicMonitor = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (streamRef.current !== null) {
      for (const track of streamRef.current.getTracks()) {
        track.stop()
      }
      streamRef.current = null
    }
    if (audioContextRef.current !== null) {
      const ctx = audioContextRef.current
      audioContextRef.current = null
      void ctx.close().catch(() => undefined)
    }
    setIsTestingMic(false)
    setVuBars(IDLE_BARS)
    setPeakLevel(0)
  }, [])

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

  const startMicMonitor = useCallback(
    async (deviceId: string | null) => {
      stopMicMonitor()
      setMicError(null)

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setMicError('Microphone preview is unavailable in this environment.')
        return
      }

      try {
        let stream: MediaStream
        if (deviceId) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: {
                deviceId: { exact: deviceId },
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false
              }
            })
          } catch {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          }
        } else {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false
              }
            })
          } catch {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          }
        }

        const audioContext = new AudioContext()
        const source = audioContext.createMediaStreamSource(stream)
        const analyser = audioContext.createAnalyser()
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.72
        source.connect(analyser)

        streamRef.current = stream
        audioContextRef.current = audioContext
        setIsTestingMic(true)

        // Refresh device labels now that permission/stream is active.
        void refreshDevices()

        const timeData = new Float32Array(analyser.fftSize)
        const tick = (): void => {
          analyser.getFloatTimeDomainData(timeData)
          let sumSquares = 0
          for (let i = 0; i < timeData.length; i += 1) {
            const sample = timeData[i] ?? 0
            sumSquares += sample * sample
          }
          const rms = Math.sqrt(sumSquares / timeData.length)
          setVuBars(buildMeterBars(rms))
          setPeakLevel((prev) => Math.max(rms, prev * 0.96))
          rafRef.current = requestAnimationFrame(tick)
        }
        rafRef.current = requestAnimationFrame(tick)
      } catch {
        stopMicMonitor()
        setMicError(
          isWindows
            ? 'Unable to access microphone. Check Windows Privacy → Microphone (allow desktop apps) and Sound Input.'
            : 'Unable to access microphone. Confirm mic permission in System Settings.'
        )
      }
    },
    [isWindows, refreshDevices, stopMicMonitor]
  )

  useEffect(() => {
    return () => {
      stopMicMonitor()
    }
  }, [stopMicMonitor])

  // Native hotkey tester lifecycle + IPC subscription.
  useEffect(() => {
    let active = true
    void startHotkeyTest().catch(() => undefined)

    const unsubscribe = window.pitchflow?.system?.onHotkeyTestEvent((ev: KeyHookEvent) => {
      if (!active) return
      if (ev.event === 'hotkey_down') {
        setKeyPressed(true)
        setHotkeyVerified(true)
      } else if (ev.event === 'hotkey_up' || ev.event === 'hotkey_cancel') {
        setKeyPressed(false)
      } else if (ev.event === 'handsfree_toggle') {
        setHotkeyVerified(true)
        setKeyPressed(ev.active)
      }
    })

    return () => {
      active = false
      unsubscribe?.()
      void stopHotkeyTest().catch(() => undefined)
    }
  }, [])

  const accessibilityMissing = !isPermissionsLoading && !permissions.accessibility

  // DOM keyboard fallback tester: only marks verified when macOS Accessibility is actually
  // granted (or in browser-only preview without native bridge), so Step 4 never shows a false
  // green "Verified ✓" while the native global CGEventTap is blocked by macOS TCC.
  useEffect(() => {
    const canVerifyViaDom =
      typeof window.pitchflow === 'undefined' || (!isPermissionsLoading && permissions.accessibility)

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (matchesDomHotkeyDown(event, settings.hotkey)) {
        if (settings.hotkey === 'option_space' || settings.hotkey === 'alt_space') {
          event.preventDefault()
        }
        setKeyPressed(true)
        if (canVerifyViaDom) {
          setHotkeyVerified(true)
        }
      }
    }

    const handleKeyUp = (event: KeyboardEvent): void => {
      if (matchesDomHotkeyUp(event, settings.hotkey)) {
        setKeyPressed(false)
      }
    }

    const handleBlur = (): void => {
      setKeyPressed(false)
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', handleBlur)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('blur', handleBlur)
    }
  }, [isPermissionsLoading, permissions.accessibility, settings.hotkey])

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
      if (isTestingMic) {
        void startMicMonitor(nextDeviceId)
      }
    },
    [isTestingMic, startMicMonitor, updateSetting]
  )

  const handleToggleMicTest = useCallback(() => {
    if (isTestingMic) {
      stopMicMonitor()
    } else {
      void startMicMonitor(settings.preferredMicDeviceId)
    }
  }, [isTestingMic, settings.preferredMicDeviceId, startMicMonitor, stopMicMonitor])

  const handleSelectHotkey = useCallback(
    (hotkey: HotkeyId) => {
      if (hotkey === settings.hotkey) return
      setKeyPressed(false)
      setHotkeyVerified(false)
      void updateSetting('hotkey', hotkey)
    },
    [settings.hotkey, updateSetting]
  )

  const activeTokens = hotkeyKeycapTokens(settings.hotkey)
  const signalActive = isTestingMic && peakLevel > 0.015

  return (
    <section
      aria-label="Microphone and Hotkey Check"
      className="flex h-full w-full flex-col justify-between px-6 py-5"
    >
      <div className="mx-auto flex w-full max-w-[580px] flex-1 flex-col justify-center">
        <div className="mb-5">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold tracking-wide text-[var(--brand)] uppercase">
              Step 4 · Mic &amp; Shortcut
            </span>
            <span className="rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--badge-neutral-fg)]">
              {hotkeyVerified ? 'Shortcut verified' : hotkeyDisplayLabel(settings.hotkey)}
            </span>
          </div>

          <h2 className="font-sans text-[28px] leading-[1.15] font-semibold tracking-wide text-foreground">
            Check your mic &amp; shortcut key.
          </h2>
          <p className="mt-1.5 text-[14px] leading-[1.55] font-medium text-muted-foreground">
            Pick your microphone and shortcut — hold it to talk, or double-tap to speak hands-free.
          </p>
        </div>

        <div className="flex flex-col gap-4">
          {/* Card 1: Microphone Check */}
          <Card className="gap-0 rounded-2xl border-border py-0 shadow-none">
            <CardContent className="flex flex-col gap-3.5 p-4.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex size-9 items-center justify-center rounded-xl bg-[var(--badge-neutral-bg)] text-[var(--badge-neutral-fg)]">
                    <Mic className="size-4.5" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-[14.5px] font-semibold leading-tight text-foreground">
                      Microphone
                    </p>
                    <p className="mt-0.5 text-[13px] font-medium text-muted-foreground">
                      Choose which mic PitchFlow uses
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant={isTestingMic ? 'default' : 'outline'}
                  size="sm"
                  onClick={handleToggleMicTest}
                  data-testid="onboarding-mic-test-toggle"
                  className={cn(
                    'h-8.5 gap-1.5 rounded-lg px-3.5 text-[13px] font-semibold',
                    isTestingMic && 'bg-[var(--brand)] text-white hover:bg-[var(--brand-hover)]'
                  )}
                >
                  {isTestingMic ? (
                    <>
                      <MicOff className="size-3.5" aria-hidden="true" />
                      Stop Test
                    </>
                  ) : (
                    <>
                      <Volume2 className="size-3.5" aria-hidden="true" />
                      Test Mic
                    </>
                  )}
                </Button>
              </div>

              <div className="flex flex-col gap-2.5">
                <Select value={selectedMicValue} onValueChange={handleMicChange}>
                  <SelectTrigger
                    aria-label="Select microphone input"
                    data-testid="onboarding-mic-select"
                    className="h-10 w-full rounded-lg border-[var(--border-strong)] bg-background px-3.5 text-[13.5px] font-medium"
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

                {/* Live Input Level Bar */}
                <div
                  aria-label="Microphone level meter"
                  data-testid="onboarding-vu-meter"
                  className="flex flex-col gap-1.5 rounded-xl border border-border bg-muted/60 px-3.5 py-2.5"
                >
                  <div className="flex h-4 items-center gap-[3px]">
                    {vuBars.map((intensity, idx) => {
                      const isLit = isTestingMic && intensity > 0.04
                      const isHotZone = idx >= VU_BAR_COUNT - 4
                      const heightPct = isLit ? Math.round(28 + intensity * 72) : 24
                      return (
                        <div key={idx} className="flex h-full flex-1 items-center justify-center">
                          <span
                            style={{ height: `${heightPct}%` }}
                            className={cn(
                              'w-full rounded-full transition-[height,background-color,opacity] duration-75',
                              isLit
                                ? isHotZone
                                  ? 'bg-[var(--brand-hover)] opacity-100'
                                  : 'bg-[var(--brand)] opacity-95'
                                : 'bg-border'
                            )}
                          />
                        </div>
                      )
                    })}
                  </div>

                  <div className="flex items-center justify-between text-[12.5px] font-medium text-muted-foreground">
                    <span className="flex items-center gap-2">
                      <span
                        className={cn(
                          'size-2 rounded-full transition-colors',
                          signalActive
                            ? 'bg-[var(--brand)]'
                            : isTestingMic
                              ? 'bg-[var(--success-solid)]'
                              : 'bg-border'
                        )}
                      />
                      {isTestingMic
                        ? signalActive
                          ? 'Hearing you clearly'
                          : 'Listening — speak to check your mic'
                        : 'Click Test Mic to check your voice level'}
                    </span>
                  </div>
                </div>

                {micError !== null && (
                  <p className="text-[13px] font-medium text-[var(--warning)]">{micError}</p>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Card 2: Interactive Mac Keycap Hotkey Tester */}
          <Card className="gap-0 rounded-2xl border-border py-0 shadow-none">
            <CardContent className="flex flex-col gap-3.5 p-4.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div className="flex size-9 items-center justify-center rounded-xl bg-[var(--badge-neutral-bg)] text-[var(--badge-neutral-fg)]">
                    <Keyboard className="size-4.5" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-[14.5px] font-semibold leading-tight text-foreground">
                      Dictation Shortcut
                    </p>
                    <p className="mt-0.5 text-[13px] font-medium text-muted-foreground">
                      Hold to talk, release to insert text
                    </p>
                  </div>
                </div>

                {hotkeyVerified ? (
                  <span
                    data-testid="onboarding-hotkey-verified"
                    className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--success-solid)] px-3 text-[12px] font-semibold text-white"
                  >
                    <Check className="size-3.5 stroke-[2.5]" aria-hidden="true" />
                    Verified
                  </span>
                ) : accessibilityMissing ? (
                  <span className="inline-flex h-7 items-center rounded-full bg-[var(--warning-solid)] px-3 text-[12px] font-semibold text-white">
                    Accessibility off
                  </span>
                ) : (
                  <span className="inline-flex h-7 items-center rounded-full bg-[var(--badge-neutral-bg)] px-3 text-[12px] font-semibold text-[var(--badge-neutral-fg)]">
                    Press key to test
                  </span>
                )}
              </div>

              {accessibilityMissing && (
                <div
                  role="alert"
                  data-testid="onboarding-hotkey-accessibility-warning"
                  className="flex items-center justify-between gap-3 rounded-xl border border-[var(--warning-solid)] bg-[#FEF7EC] px-3.5 py-2.5 dark:bg-[#241D14]"
                >
                  <div className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-foreground">
                    <AlertTriangle
                      className="size-4 shrink-0 text-[var(--warning)]"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      Accessibility access is needed for your shortcut key.
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    onClick={() => void openAccessibilitySettings()}
                    className="h-8 shrink-0 gap-1.5 rounded-lg bg-[var(--warning-solid)] px-3 text-[12.5px] font-semibold text-white hover:bg-[#B45309]"
                  >
                    <ExternalLink className="size-3" aria-hidden="true" />
                    Grant Access
                  </Button>
                </div>
              )}

              {/* Tactile Keycap Stage */}
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border bg-muted/50 px-4 py-3">
                <div className="flex items-center gap-2" data-testid="onboarding-hotkey-stage">
                  {activeTokens.map((token, idx) => (
                    <div key={`${settings.hotkey}-${token}`} className="flex items-center gap-2">
                      {idx > 0 && (
                        <span className="font-mono text-[12px] text-muted-foreground">+</span>
                      )}
                      <KeycapBadge
                        label={token}
                        size="lg"
                        active={keyPressed}
                        className="min-w-12 px-4 text-[14px]"
                      />
                    </div>
                  ))}
                </div>
                <p className="text-[13px] font-medium text-muted-foreground">
                  {accessibilityMissing
                    ? 'Grant Accessibility above, then press your shortcut key'
                    : keyPressed
                      ? 'Key detected — release when ready'
                      : `Press ${hotkeyDisplayLabel(settings.hotkey)} now to test`}
                </p>
              </div>

              {/* Hotkey Selector Pills */}
              <div
                role="radiogroup"
                aria-label="Choose dictation hotkey"
                className="grid grid-cols-4 gap-2"
              >
                {HOTKEY_OPTIONS.map((option) => {
                  const isSelected = settings.hotkey === option.id
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      data-testid={`onboarding-hotkey-option-${option.id}`}
                      onClick={() => handleSelectHotkey(option.id)}
                      className={cn(
                        'flex h-9 items-center justify-center rounded-lg border px-2.5 text-[13px] font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                        isSelected
                          ? 'border-[var(--brand)] bg-[var(--brand)] text-white'
                          : 'border-border bg-background text-muted-foreground hover:bg-secondary hover:text-foreground'
                      )}
                    >
                      {hotkeyDisplayLabel(option.id)}
                    </button>
                  )
                })}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <footer className="mx-auto flex w-full max-w-[580px] items-center justify-between border-t border-border pt-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="h-9 gap-1.5 px-3 text-[13.5px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back
        </Button>

        <Button
          type="button"
          size="sm"
          onClick={onNext}
          data-testid="onboarding-hotkey-next"
          className="h-10 gap-2 rounded-lg bg-gradient-to-b from-[#F04E23] to-[#D93810] px-5 text-[14px] font-semibold text-white hover:from-[#FA592E] hover:to-[#E23E14]"
        >
          Continue
          <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
      </footer>
    </section>
  )
}
