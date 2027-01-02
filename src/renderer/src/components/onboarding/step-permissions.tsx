import { useCallback, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, ExternalLink, Keyboard, Mic } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { usePermissions } from '@/hooks/use-permissions'
import { cn } from '@/libs/cn'
import { isWindowsPlatform } from '@/libs/platform'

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

  const isWindows = isWindowsPlatform()
  const micGranted = permissions.microphone === 'granted'
  const micDenied =
    permissions.microphone === 'denied' || permissions.microphone === 'restricted'
  const accessibilityGranted = isWindows ? true : permissions.accessibility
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
      aria-label={isWindows ? 'Windows Permissions' : 'Mac Permissions'}
      className="flex h-full w-full flex-col justify-between px-6 py-6"
    >
      <div className="mx-auto flex w-full max-w-[580px] flex-1 flex-col justify-center">
        <div className="mb-6">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold tracking-wide text-[var(--brand)] uppercase">
              Step 2 · Permissions
            </span>
            <span className="rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--badge-neutral-fg)] tabular-nums">
              {isWindows
                ? `${Number(micGranted)} of 1 granted`
                : `${Number(micGranted) + Number(accessibilityGranted)} of 2 granted`}
            </span>
          </div>

          <h2 className="font-sans text-[28px] leading-[1.15] font-semibold tracking-wide text-foreground">
            {isWindows ? 'Allow microphone access.' : 'Allow Mac permissions.'}
          </h2>
          <p className="mt-2 text-[14.5px] leading-[1.55] font-medium text-muted-foreground">
            {isWindows
              ? 'Everything stays on your PC. PitchFlow only listens when you press your dictation key.'
              : 'Everything stays on your Mac. PitchFlow only listens when you press your dictation key.'}
          </p>
        </div>

        <Card className="gap-0 overflow-hidden rounded-2xl border border-border bg-card py-0 shadow-none">
          {/* Row 1: Microphone */}
          <div className="flex items-center justify-between gap-5 px-5 py-5">
            <div className="flex min-w-0 items-start gap-3.5">
              <div
                className={cn(
                  'mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors',
                  micGranted
                    ? 'bg-[var(--success-solid)] text-white'
                    : 'bg-[var(--badge-neutral-bg)] text-[var(--badge-neutral-fg)]'
                )}
              >
                <Mic className="size-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-[15px] font-semibold text-foreground">Microphone</h3>
                  {micDenied && (
                    <span className="rounded-full bg-[var(--warning-solid)] px-2 py-0.5 text-[11.5px] font-semibold text-white">
                      Blocked
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[13.5px] leading-[1.5] font-medium text-muted-foreground">
                  Lets PitchFlow hear your voice while you dictate. Always off when idle.
                </p>
              </div>
            </div>

            <div className="shrink-0">
              {micGranted ? (
                <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--success-solid)] px-3.5 text-[13px] font-semibold text-white">
                  <Check className="size-3.5 stroke-[2.5]" aria-hidden="true" />
                  Granted
                </span>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isRequestingMic}
                  onClick={() => void handleRequestMicrophone()}
                  className="h-9 rounded-lg border-[var(--border-strong)] bg-background px-4 text-[13.5px] font-semibold text-foreground hover:bg-secondary"
                >
                  {isRequestingMic ? 'Requesting…' : 'Allow Mic'}
                </Button>
              )}
            </div>
          </div>

          <Separator className="bg-border" />

          {/* Row 2: Accessibility (macOS) / Global Shortcuts & Auto-Paste (Windows) */}
          <div className="flex items-center justify-between gap-5 px-5 py-5">
            <div className="flex min-w-0 items-start gap-3.5">
              <div
                className={cn(
                  'mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors',
                  accessibilityGranted
                    ? 'bg-[var(--success-solid)] text-white'
                    : 'bg-[var(--badge-neutral-bg)] text-[var(--badge-neutral-fg)]'
                )}
              >
                <Keyboard className="size-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-foreground">
                  {isWindows ? 'Global Shortcut & Auto-Paste' : 'Accessibility'}
                </h3>
                <p className="mt-1 text-[13.5px] leading-[1.5] font-medium text-muted-foreground">
                  {isWindows
                    ? 'Ready automatically on Windows — no extra system permissions required.'
                    : "Enables your shortcut key and types text straight into whichever app you're using."}
                </p>
              </div>
            </div>

            <div className="shrink-0">
              {accessibilityGranted ? (
                <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--success-solid)] px-3.5 text-[13px] font-semibold text-white">
                  <Check className="size-3.5 stroke-[2.5]" aria-hidden="true" />
                  {isWindows ? 'Ready' : 'Granted'}
                </span>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isOpeningAccessibility}
                  onClick={() => void handleOpenAccessibility()}
                  className="h-9 gap-1.5 rounded-lg border-[var(--border-strong)] bg-background px-4 text-[13.5px] font-semibold text-foreground hover:bg-secondary"
                >
                  <span>Open Settings</span>
                  <ExternalLink className="size-3.5 text-muted-foreground" aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
        </Card>

        <p className="mt-4 text-center text-[13px] font-medium text-muted-foreground">
          {allGranted
            ? isWindows
              ? 'All set! You are ready to dictate on Windows.'
              : 'All set! Both permissions are active.'
            : 'You can also update permissions anytime in Settings.'}
        </p>
      </div>

      {/* Footer bar */}
      <footer className="mx-auto flex w-full max-w-[580px] items-center justify-between border-t border-border pt-5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="h-9 gap-1.5 px-3 text-[13.5px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Back</span>
        </Button>

        <Button
          type="button"
          size="sm"
          data-testid="onboarding-permissions-next"
          onClick={onNext}
          className="group h-10 gap-2 rounded-lg bg-gradient-to-b from-[#F04E23] to-[#D93810] px-5 text-[14px] font-semibold text-white hover:from-[#FA592E] hover:to-[#E23E14]"
        >
          <span>Continue</span>
          <ArrowRight
            className="size-4 transition-transform duration-150 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Button>
      </footer>
    </section>
  )
}
