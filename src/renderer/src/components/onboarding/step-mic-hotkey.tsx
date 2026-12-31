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
import { Badge } from '@/components/ui/badge'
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

const HOTKEY_OPTIONS: ReadonlyArray<{ id: HotkeyId; hint: string }> = [
  { id: 'fn', hint: 'Default' },
  { id: 'right_option', hint: 'Right Opt' },
  { id: 'right_command', hint: 'Right Cmd' },
  { id: 'option_space', hint: 'Chord' }
]

const matchesDomHotkeyDown = (event: KeyboardEvent, hotkey: HotkeyId): boolean => {
  switch (hotkey) {
    case 'fn':
      return event.key === 'Fn' || event.code === 'Fn'
    case 'right_option':
      return event.code === 'AltRight'
    case 'right_command':
      return event.code === 'MetaRight'
    case 'option_space':
      return event.altKey && event.code === 'Space'
  }
}

const matchesDomHotkeyUp = (event: KeyboardEvent, hotkey: HotkeyId): boolean => {
  switch (hotkey) {
    case 'fn':
      return event.key === 'Fn' || event.code === 'Fn'
    case 'right_option':
      return event.code === 'AltRight'
    case 'right_command':
      return event.code === 'MetaRight'
    case 'option_space':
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
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false
            }
          })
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
        setMicError('Unable to access microphone. Confirm mic permission in System Settings.')
      }
    },
    [refreshDevices, stopMicMonitor]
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
        if (settings.hotkey === 'option_space') {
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
      className="flex h-full w-full flex-col justify-between px-6 py-3.5"
    >
      <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-center">
        <div className="mb-2.5">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-medium tracking-[0.14em] text-[var(--ink-tertiary)] uppercase">
              Step 04 · Mic &amp; Hotkey
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {hotkeyVerified ? 'Hotkey verified' : hotkeyDisplayLabel(settings.hotkey)}
            </span>
          </div>

          <h2 className="font-sans text-[24px] leading-[1.15] font-semibold tracking-wide text-foreground">
            Check your mic &amp; trigger key.
          </h2>
          <p className="mt-1 text-[12.5px] leading-[1.5] tracking-wide text-muted-foreground">
            Pick your mic and trigger key — hold to dictate, or double-tap to lock hands-free.
          </p>
        </div>

        <div className="flex flex-col gap-2.5">
          {/* Card 1: Microphone Check & 24-Bar Signal Vermilion VU Meter */}
          <Card className="gap-0 border-border py-0 shadow-none">
            <CardContent className="flex flex-col gap-2.5 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <div className="flex size-7 items-center justify-center rounded-md border border-border bg-muted text-foreground">
                    <Mic className="size-3.5" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-[13px] font-medium leading-tight text-foreground">
                      Microphone Input
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      24-band live input monitor
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant={isTestingMic ? 'secondary' : 'outline'}
                  size="xs"
                  onClick={handleToggleMicTest}
                  data-testid="onboarding-mic-test-toggle"
                  className={cn(
                    'h-7 gap-1.5 px-2.5 text-[11px]',
                    isTestingMic &&
                      'border-[var(--brand)]/35 bg-[var(--brand-soft)] text-[var(--brand)]'
                  )}
                >
                  {isTestingMic ? (
                    <>
                      <MicOff className="size-3" aria-hidden="true" />
                      Stop Test
                    </>
                  ) : (
                    <>
                      <Volume2 className="size-3" aria-hidden="true" />
                      Test Mic
                    </>
                  )}
                </Button>
              </div>

              <div className="flex flex-col gap-2">
                <Select value={selectedMicValue} onValueChange={handleMicChange}>
                  <SelectTrigger
                    size="sm"
                    aria-label="Select microphone input"
                    data-testid="onboarding-mic-select"
                    className="w-full border-border bg-background text-[12px]"
                  >
                    <SelectValue placeholder="System Default Microphone" />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value={DEFAULT_MIC_VALUE}>System Default Microphone</SelectItem>
                    {audioInputs.map((device) => (
                      <SelectItem key={device.deviceId} value={device.deviceId}>
                        {device.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {/* 24-Bar Horizontal Signal Vermilion VU Meter */}
                <div
                  aria-label="Microphone level meter"
                  data-testid="onboarding-vu-meter"
                  className="flex flex-col gap-1 rounded-lg border border-border/80 bg-muted/60 px-3 py-1.5"
                >
                  <div className="flex h-4 items-center gap-[3px]">
                    {vuBars.map((intensity, idx) => {
                      const isLit = isTestingMic && intensity > 0.04
                      const isHotZone = idx >= VU_BAR_COUNT - 4
                      const heightPct = isLit ? Math.round(28 + intensity * 72) : 22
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
                                : 'bg-border/90 opacity-65'
                            )}
                          />
                        </div>
                      )
                    })}
                  </div>

                  <div className="flex items-center justify-between font-mono text-[10px] text-muted-foreground tabular-nums">
                    <span className="flex items-center gap-1.5">
                      <span
                        className={cn(
                          'size-1.5 rounded-full transition-colors',
                          signalActive
                            ? 'bg-[var(--brand)]'
                            : isTestingMic
                              ? 'bg-[var(--success)]'
                              : 'bg-border'
                        )}
                      />
                      {isTestingMic
                        ? signalActive
                          ? 'Signal live · Ready'
                          : 'Listening — speak softly to test'
                        : 'Idle — click Test Mic to preview input'}
                    </span>
                    <span>24-CH VU</span>
                  </div>
                </div>

                {micError !== null && (
                  <p className="text-[11px] text-[var(--warning)]">{micError}</p>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Card 2: Interactive Mac Keycap Hotkey Tester */}
          <Card className="gap-0 border-border py-0 shadow-none">
            <CardContent className="flex flex-col gap-2.5 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex size-7 items-center justify-center rounded-md border border-border bg-muted text-foreground">
                    <Keyboard className="size-3.5" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-[13px] font-medium leading-tight text-foreground">
                      Push-to-Talk Hotkey
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Hold to speak, release to inject anywhere
                    </p>
                  </div>
                </div>

                {hotkeyVerified ? (
                  <Badge
                    variant="outline"
                    data-testid="onboarding-hotkey-verified"
                    className="border-[var(--success)]/35 bg-[var(--success)]/12 font-mono text-[10px] text-[var(--success)]"
                  >
                    <Check className="size-3" aria-hidden="true" />
                    Verified ✓
                  </Badge>
                ) : accessibilityMissing ? (
                  <Badge
                    variant="outline"
                    className="border-amber-500/35 bg-amber-500/12 font-mono text-[10px] text-amber-500"
                  >
                    Accessibility off
                  </Badge>
                ) : (
                  <Badge
                    variant="outline"
                    className="border-border bg-muted/60 font-mono text-[10px] text-muted-foreground"
                  >
                    Press key to test
                  </Badge>
                )}
              </div>

              {accessibilityMissing && (
                <div
                  role="alert"
                  data-testid="onboarding-hotkey-accessibility-warning"
                  className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5"
                >
                  <div className="flex min-w-0 items-center gap-1.5 text-[11px] leading-tight text-foreground">
                    <AlertTriangle className="size-3.5 shrink-0 text-amber-500" aria-hidden="true" />
                    <span className="truncate">
                      Accessibility isn&apos;t active yet — global hotkeys are paused.
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => void openAccessibilitySettings()}
                    className="h-6 shrink-0 gap-1 border-amber-500/40 bg-background/80 px-2 text-[10.5px] font-medium text-foreground hover:bg-background"
                  >
                    <ExternalLink className="size-2.5" aria-hidden="true" />
                    Grant Access
                  </Button>
                </div>
              )}

              {/* Tactile Keycap Stage */}
              <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-border/80 bg-muted/50 px-4 py-2">
                <div className="flex items-center gap-2" data-testid="onboarding-hotkey-stage">
                  {activeTokens.map((token, idx) => (
                    <div key={`${settings.hotkey}-${token}`} className="flex items-center gap-2">
                      {idx > 0 && (
                        <span className="font-mono text-[11px] text-muted-foreground">+</span>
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
                <p className="text-[11px] text-muted-foreground">
                  {accessibilityMissing
                    ? 'Grant Accessibility above, then press your trigger key to verify globally'
                    : keyPressed
                      ? 'Key detected — release when ready'
                      : `Press ${hotkeyDisplayLabel(settings.hotkey)} now to verify`}
                </p>
              </div>

              {/* Hotkey Selector Pills */}
              <div
                role="radiogroup"
                aria-label="Choose dictation hotkey"
                className="grid grid-cols-4 gap-1.5"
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
                        'flex items-center justify-center rounded-md border px-2 py-1.5 font-mono text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                        isSelected
                          ? 'border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand)]'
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

      <footer className="mx-auto flex w-full max-w-[520px] items-center justify-between pt-2.5">
        <Button type="button" variant="ghost" size="sm" onClick={onBack} className="gap-1.5">
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          Back
        </Button>

        <Button
          type="button"
          size="sm"
          onClick={onNext}
          data-testid="onboarding-hotkey-next"
          className="gap-1.5"
        >
          Continue
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Button>
      </footer>
    </section>
  )
}
