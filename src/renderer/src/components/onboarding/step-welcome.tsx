import { ArrowRight, Cpu, Lock, ShieldCheck } from 'lucide-react'
import { PitchFlowMark } from '@/components/brand/pitchflow-mark'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

export interface StepWelcomeProps {
  onNext: () => void
}

const WELCOME_BADGES = [
  {
    id: 'offline',
    label: '100% Offline · 0 B Cloud',
    icon: ShieldCheck
  },
  {
    id: 'engine',
    label: '~35 MB TinyASR Engine',
    icon: Cpu
  },
  {
    id: 'open-source',
    label: 'Free Forever · Open Source',
    icon: Lock
  }
] as const

export function StepWelcome({ onNext }: StepWelcomeProps) {
  return (
    <section
      aria-label="Welcome to PitchFlow"
      className="flex h-full w-full flex-col items-center justify-center px-6 py-6 text-center"
    >
      <div className="flex w-full max-w-[480px] flex-col items-center">
        {/* Hardware emblem badge housing the 44x44 Vermilion Caret Chord mark */}
        <div
          className="relative mb-6 flex size-[76px] items-center justify-center rounded-[20px] border border-[var(--border-strong)] bg-[#141413] text-[#F4F1EA] shadow-[0_12px_28px_-12px_rgba(22,21,19,0.45),inset_0_1px_0_rgba(255,255,255,0.12)] dark:border-white/12 dark:bg-[#191917]"
          aria-hidden="true"
        >
          <div className="pointer-events-none absolute inset-[4px] rounded-[16px] border border-white/[0.06]" />
          <PitchFlowMark size={44} />
        </div>

        <p className="mb-2 font-mono text-[10px] font-medium tracking-[0.16em] text-[var(--ink-tertiary)] uppercase">
          PitchFlow Studio · macOS Apple Silicon
        </p>

        <h1 className="font-sans text-[32px] leading-[1.15] font-semibold tracking-wide text-foreground">
          Speak once. Land everywhere.
        </h1>

        <p className="mt-3 max-w-[430px] text-[13.5px] leading-[1.6] tracking-wide text-muted-foreground">
          Sub-100ms local speech-to-text powered by TinyASR — engineered for Apple Silicon.
        </p>

        {/* 3 crisp hairline telemetry/ethos badges */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          {WELCOME_BADGES.map((item) => {
            const Icon = item.icon
            return (
              <Badge
                key={item.id}
                variant="outline"
                className="h-7 gap-1.5 rounded-full border-border bg-card px-3 font-mono text-[11px] font-normal tracking-wide text-muted-foreground tabular-nums"
              >
                <Icon className="size-3 text-[var(--brand)]" aria-hidden="true" />
                <span>{item.label}</span>
              </Badge>
            )
          })}
        </div>

        <div className="mt-8 flex flex-col items-center gap-2.5">
          <Button
            type="button"
            size="lg"
            data-testid="onboarding-welcome-next"
            onClick={onNext}
            className="group h-10 rounded-lg bg-[var(--brand)] px-6 text-[13.5px] font-medium text-[var(--brand-foreground)] shadow-[0_1px_2px_rgba(22,21,19,0.16)] hover:bg-[var(--brand-hover)]"
          >
            <span>Set Up PitchFlow</span>
            <ArrowRight
              className="size-4 transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Button>

          <p className="font-mono text-[10.5px] text-[var(--ink-tertiary)] tabular-nums">
            Zero account · Zero telemetry · Ready in under 30 seconds
          </p>
        </div>
      </div>
    </section>
  )
}
