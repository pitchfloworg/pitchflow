import { ArrowRight, Globe, Lock, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { platformDeviceName } from '@/libs/platform'

export interface StepWelcomeProps {
  onNext: () => void
}

const WELCOME_HIGHLIGHTS = [
  {
    id: 'offline',
    label: '100% Private & Offline',
    icon: ShieldCheck
  },
  {
    id: 'languages',
    label: 'Auto-Switches Languages',
    icon: Globe
  },
  {
    id: 'free',
    label: 'Free Forever',
    icon: Lock
  }
] as const

export function StepWelcome({ onNext }: StepWelcomeProps) {
  const deviceName = platformDeviceName()

  return (
    <section
      aria-label="Welcome to PitchFlow"
      className="flex h-full w-full flex-col items-center justify-center px-8 py-8 text-center"
    >
      <div className="flex w-full max-w-[520px] flex-col items-center">
        {/* Bright Primary PitchFlow App Icon */}
        <img
          src="./app-icon.png"
          alt="PitchFlow"
          className="mb-7 size-[88px] drop-shadow-[0_14px_24px_rgba(230,67,25,0.28)]"
        />

        <h1 className="font-sans text-[34px] leading-[1.15] font-semibold tracking-wide text-foreground">
          Speak once. Land everywhere.
        </h1>

        <p className="mt-3.5 max-w-[460px] text-[15px] leading-[1.6] font-medium text-muted-foreground">
          Turn your voice into clean, punctuated text in any app on your {deviceName} — fast,
          private, and completely offline.
        </p>

        {/* 3 crisp solid-surface feature pills */}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
          {WELCOME_HIGHLIGHTS.map((item) => {
            const Icon = item.icon
            return (
              <span
                key={item.id}
                className="inline-flex h-8 items-center gap-2 rounded-full bg-[var(--badge-neutral-bg)] px-3.5 text-[13px] font-medium text-[var(--badge-neutral-fg)]"
              >
                <Icon className="size-3.5 text-[var(--brand)]" aria-hidden="true" />
                <span>{item.label}</span>
              </span>
            )
          })}
        </div>

        <div className="mt-9 flex flex-col items-center gap-3">
          <Button
            type="button"
            size="lg"
            data-testid="onboarding-welcome-next"
            onClick={onNext}
            className="group h-11 rounded-xl bg-gradient-to-b from-[#F04E23] to-[#D93810] px-7 text-[15px] font-semibold text-white shadow-sm hover:from-[#FA592E] hover:to-[#E23E14]"
          >
            <span>Get Started</span>
            <ArrowRight
              className="size-4 transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Button>

          <p className="text-[13px] font-medium text-muted-foreground">
            No account required · Ready in under 30 seconds
          </p>
        </div>
      </div>
    </section>
  )
}
