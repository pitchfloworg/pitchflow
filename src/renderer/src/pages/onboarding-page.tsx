import { useCallback, useState, type CSSProperties, type JSX } from 'react'
import { PitchFlowMark } from '@/components/brand/pitchflow-mark'
import { StepMicHotkey } from '@/components/onboarding/step-mic-hotkey'
import { StepModelDownload } from '@/components/onboarding/step-model-download'
import { StepPermissions } from '@/components/onboarding/step-permissions'
import { StepSandbox } from '@/components/onboarding/step-sandbox'
import { StepWelcome } from '@/components/onboarding/step-welcome'
import { useSettings } from '@/hooks/use-settings'
import { cn } from '@/libs/cn'
import { isWindowsPlatform } from '@/libs/platform'

export interface OnboardingPageProps {
  onComplete?: () => void
}

type OnboardingStepId = 'welcome' | 'permissions' | 'models' | 'mic-hotkey' | 'sandbox'

interface OnboardingStepMeta {
  id: OnboardingStepId
  label: string
}

const ONBOARDING_STEPS: readonly OnboardingStepMeta[] = [
  { id: 'welcome', label: 'Welcome' },
  { id: 'permissions', label: 'Permissions' },
  { id: 'models', label: 'Languages' },
  { id: 'mic-hotkey', label: 'Mic & Hotkey' },
  { id: 'sandbox', label: 'Try It' }
]

const DRAG_BAR_STYLE = {
  WebkitAppRegion: 'drag'
} as CSSProperties

const NO_DRAG_STYLE = {
  WebkitAppRegion: 'no-drag'
} as CSSProperties

export function OnboardingPage({ onComplete }: OnboardingPageProps): JSX.Element {
  const { updateSetting } = useSettings()
  const [stepIndex, setStepIndex] = useState(0)
  const [maxVisitedIndex, setMaxVisitedIndex] = useState(0)

  const currentStep = ONBOARDING_STEPS[stepIndex] ?? ONBOARDING_STEPS[0]

  const goToStep = useCallback((nextIndex: number) => {
    const clamped = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, nextIndex))
    setStepIndex(clamped)
    setMaxVisitedIndex((prev) => Math.max(prev, clamped))
  }, [])

  const handleFinish = useCallback(async () => {
    await updateSetting('onboardingCompleted', true)
    onComplete?.()
  }, [onComplete, updateSetting])

  return (
    <div
      data-testid="onboarding-page"
      data-onboarding-step={currentStep.id}
      className="flex min-h-screen w-full flex-col bg-background text-foreground select-none"
    >
      {/* Top Draggable Title Bar (indented for macOS traffic lights on darwin) */}
      <div
        style={DRAG_BAR_STYLE}
        className={`flex h-[44px] shrink-0 items-center justify-between border-b border-border px-6 ${
          isWindowsPlatform() ? '' : 'pl-[82px]'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <PitchFlowMark size={17} />
          <span className="text-[15px] tracking-wide text-foreground">
            <span className="font-semibold">Pitch</span>
            <span className="font-semibold text-[var(--brand)]">Flow</span>
          </span>
        </div>

        <span
          data-testid="onboarding-step-counter"
          className="text-[13px] font-medium tabular-nums text-muted-foreground"
        >
          Step {stepIndex + 1} of {ONBOARDING_STEPS.length}
        </span>
      </div>

      {/* Top Segmented Progress Bar */}
      <div className="mx-auto w-full max-w-[660px] px-6 pt-5">
        <nav
          aria-label="Onboarding progress"
          style={NO_DRAG_STYLE}
          className="grid grid-cols-5 gap-2"
        >
          {ONBOARDING_STEPS.map((step, idx) => {
            const isCompletedOrCurrent = idx <= stepIndex
            const isReachable = idx <= maxVisitedIndex
            return (
              <button
                key={step.id}
                type="button"
                disabled={!isReachable}
                onClick={() => {
                  if (isReachable) {
                    goToStep(idx)
                  }
                }}
                aria-label={`Step ${idx + 1}: ${step.label}`}
                aria-current={idx === stepIndex ? 'step' : undefined}
                data-testid={`onboarding-progress-${step.id}`}
                className={cn(
                  'group py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                  isReachable ? 'cursor-pointer' : 'cursor-default'
                )}
              >
                <span
                  className={cn(
                    'block h-[3px] w-full rounded-full transition-colors duration-200',
                    isCompletedOrCurrent
                      ? 'bg-[var(--brand)]'
                      : isReachable
                        ? 'bg-[var(--border-strong)] group-hover:bg-[var(--brand)]'
                        : 'bg-border'
                  )}
                />
              </button>
            )
          })}
        </nav>
      </div>

      {/* Centered Spacious Onboarding Shell */}
      <main className="mx-auto flex w-full max-w-[660px] flex-1 flex-col overflow-y-auto">
        <div key={currentStep.id} className="flex flex-1 flex-col transition-opacity duration-200">
          {currentStep.id === 'welcome' && <StepWelcome onNext={() => goToStep(1)} />}
          {currentStep.id === 'permissions' && (
            <StepPermissions onNext={() => goToStep(2)} onBack={() => goToStep(0)} />
          )}
          {currentStep.id === 'models' && (
            <StepModelDownload onNext={() => goToStep(3)} onBack={() => goToStep(1)} />
          )}
          {currentStep.id === 'mic-hotkey' && (
            <StepMicHotkey onNext={() => goToStep(4)} onBack={() => goToStep(2)} />
          )}
          {currentStep.id === 'sandbox' && (
            <StepSandbox onFinish={handleFinish} onBack={() => goToStep(3)} />
          )}
        </div>
      </main>
    </div>
  )
}
