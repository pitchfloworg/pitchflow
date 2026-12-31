import { useCallback, useState } from 'react'
import { ArrowLeft, ArrowRight, ExternalLink, Keyboard, Mic } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { usePermissions } from '@/hooks/use-permissions'
import { cn } from '@/libs/cn'

export interface StepPermissionsProps {
  onNext: () => void
  onBack: () => void
}

export function StepPermissions({ onNext, onBack }: StepPermissionsProps) {
  const { permissions, requestMicrophone, openAccessibilitySettings } = usePermissions({
    pollMs: 500
  })

  const [isRequestingMic, setIsRequestingMic] = useState(false)
  const [isOpeningAccessibility, setIsOpeningAccessibility] = useState(false)

  const micGranted = permissions.microphone === 'granted'
  const micDenied =
    permissions.microphone === 'denied' || permissions.microphone === 'restricted'
  const accessibilityGranted = permissions.accessibility
  const allGranted = micGranted && accessibilityGranted

  const handleRequestMicrophone = useCallback(async () => {
    setIsRequestingMic(true)
    try {
      await requestMicrophone()
    } finally {
      setIsRequestingMic(false)
    }
  }, [requestMicrophone])

  const handleOpenAccessibility = useCallback(async () => {
    setIsOpeningAccessibility(true)
    try {
      await openAccessibilitySettings()
    } finally {
      setIsOpeningAccessibility(false)
    }
  }, [openAccessibilitySettings])

  return (
    <section
      aria-label="macOS Permissions"
      className="flex h-full w-full flex-col justify-between px-6 py-5"
    >
      <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-center">
        <div className="mb-5">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-medium tracking-[0.14em] text-[var(--ink-tertiary)] uppercase">
              Step 02 · macOS Access
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {Number(micGranted) + Number(accessibilityGranted)}/2 granted
            </span>
          </div>

          <h2 className="font-sans text-[26px] leading-[1.15] font-semibold tracking-wide text-foreground">
            Grant local Mac permissions.
          </h2>
          <p className="mt-1.5 text-[13px] leading-[1.55] tracking-wide text-muted-foreground">
            Audio and keystrokes never leave this Mac. PitchFlow only listens while you hold or
            double-tap your hotkey.
          </p>
        </div>

        <Card className="gap-0 overflow-hidden rounded-xl border border-border bg-card py-0 shadow-none">
          {/* Row 1: Microphone */}
          <div className="flex items-center justify-between gap-4 px-4 py-4">
            <div className="flex min-w-0 items-start gap-3">
              <div
                className={cn(
                  'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border transition-colors',
                  micGranted
                    ? 'border-[var(--success)]/30 bg-[var(--success)]/10 text-[var(--success)]'
                    : 'border-border bg-muted text-foreground'
                )}
              >
                <Mic className="size-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-[13.5px] font-semibold tracking-wide text-foreground">
                    Microphone
                  </h3>
                  {micDenied && (
                    <span className="font-mono text-[10px] text-[var(--warning)]">
                      Blocked in System Settings
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[12px] leading-[1.45] text-muted-foreground">
                  On-demand local audio capture. Off whenever you aren&apos;t dictating.
                </p>
              </div>
            </div>

            <div className="shrink-0">
              {micGranted ? (
                <Badge
                  variant="outline"
                  className="h-7 gap-1.5 rounded-full border-[var(--success)]/35 bg-[var(--success)]/10 px-2.5 font-mono text-[11px] font-medium text-[var(--success)]"
                >
                  <span
                    className="size-1.5 rounded-full bg-[var(--success)]"
                    aria-hidden="true"
                  />
                  <span>Granted ✓</span>
                </Badge>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isRequestingMic}
                  onClick={() => void handleRequestMicrophone()}
                  className="h-8 rounded-md border-[var(--border-strong)] bg-card px-3 text-[12px] font-medium text-foreground hover:bg-secondary"
                >
                  {isRequestingMic ? 'Requesting…' : 'Allow Microphone'}
                </Button>
              )}
            </div>
          </div>

          <Separator className="bg-border" />

          {/* Row 2: Accessibility */}
          <div className="flex items-center justify-between gap-4 px-4 py-4">
            <div className="flex min-w-0 items-start gap-3">
              <div
                className={cn(
                  'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border transition-colors',
                  accessibilityGranted
                    ? 'border-[var(--success)]/30 bg-[var(--success)]/10 text-[var(--success)]'
                    : 'border-border bg-muted text-foreground'
                )}
              >
                <Keyboard className="size-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-[13.5px] font-semibold tracking-wide text-foreground">
                    Accessibility
                  </h3>
                  {!accessibilityGranted && (
                    <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[var(--ink-tertiary)]">
                      <span
                        className="size-1.5 animate-pulse rounded-full bg-[var(--brand)]"
                        aria-hidden="true"
                      />
                      Live check
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[12px] leading-[1.45] text-muted-foreground">
                  Enables global hotkeys and automatic hands-free pasting directly into any app&apos;s
                  text box (no manual ⌘V). Clicking Open Settings automatically refreshes stale
                  entries from earlier builds.
                </p>
              </div>
            </div>

            <div className="shrink-0">
              {accessibilityGranted ? (
                <Badge
                  variant="outline"
                  className="h-7 gap-1.5 rounded-full border-[var(--success)]/35 bg-[var(--success)]/10 px-2.5 font-mono text-[11px] font-medium text-[var(--success)]"
                >
                  <span
                    className="size-1.5 rounded-full bg-[var(--success)]"
                    aria-hidden="true"
                  />
                  <span>Granted ✓</span>
                </Badge>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isOpeningAccessibility}
                  onClick={() => void handleOpenAccessibility()}
                  className="h-8 gap-1.5 rounded-md border-[var(--border-strong)] bg-card px-3 text-[12px] font-medium text-foreground hover:bg-secondary"
                >
                  <span>Open Settings</span>
                  <ExternalLink className="size-3 text-muted-foreground" aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
        </Card>

        <p className="mt-3 text-center text-[11.5px] text-[var(--ink-tertiary)]">
          {allGranted
            ? 'Both macOS permissions are active. Ready to install the local speech engine.'
            : 'You can also grant permissions later in Tweaks.'}
        </p>
      </div>

      {/* Footer bar */}
      <footer className="mx-auto flex w-full max-w-[520px] items-center justify-between border-t border-border pt-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="h-8 gap-1.5 px-2.5 text-[12.5px] text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>Back</span>
        </Button>

        <Button
          type="button"
          size="sm"
          data-testid="onboarding-permissions-next"
          onClick={onNext}
          className="group h-8.5 gap-1.5 rounded-md bg-[var(--brand)] px-4 text-[12.5px] font-medium text-[var(--brand-foreground)] hover:bg-[var(--brand-hover)]"
        >
          <span>Continue</span>
          <ArrowRight
            className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Button>
      </footer>
    </section>
  )
}
