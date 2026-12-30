import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { ArrowLeft, ArrowRight, RotateCcw, ShieldCheck, Zap } from 'lucide-react'
import { KeycapBadge } from '@/components/brand/keycap-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useSettings } from '@/hooks/use-settings'
import { useStats } from '@/hooks/use-stats'
import { cn } from '@/libs/cn'
import { formatLatency, formatWpm, hotkeyKeycapTokens } from '@/libs/formatters'

export interface StepSandboxProps {
  onFinish: () => Promise<void>
  onBack: () => void
}

const SAMPLE_PROMPT = 'Ship PitchFlow at eighty milliseconds flat — zero cloud, zero lag.'

const countWords = (text: string): number => {
  const trimmed = text.trim()
  if (trimmed.length === 0) return 0
  return trimmed.split(/\s+/).filter(Boolean).length
}

export function StepSandbox({ onFinish, onBack }: StepSandboxProps): JSX.Element {
  const { settings } = useSettings()
  const { stats, data: statsData } = useStats()

  const [sandboxText, setSandboxText] = useState('')
  const [isFinishing, setIsFinishing] = useState(false)
  const baselineDictationsRef = useRef<number | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    if (statsData !== undefined && baselineDictationsRef.current === null) {
      baselineDictationsRef.current = statsData.totalDictations
    }
  }, [statsData])

  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  const wordCount = useMemo(() => countWords(sandboxText), [sandboxText])
  const hotkeyTokens = hotkeyKeycapTokens(settings.hotkey)

  const hasLiveTelemetry = stats.lastInferenceMs !== null
  const didDictateInSession =
    baselineDictationsRef.current !== null &&
    stats.totalDictations > baselineDictationsRef.current
  const displayWpm = stats.lastWpm ?? (stats.avgWpm > 0 ? stats.avgWpm : null)

  const handleFinishClick = useCallback(async () => {
    if (isFinishing) return
    setIsFinishing(true)
    try {
      await onFinish()
    } finally {
      setIsFinishing(false)
    }
  }, [isFinishing, onFinish])

  return (
    <section
      aria-label="Live Dictation Sandbox"
      className="flex h-full w-full flex-col justify-between px-6 py-5"
    >
      <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-center">
        <div className="mb-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-medium tracking-[0.14em] text-[var(--ink-tertiary)] uppercase">
              Step 05 · Live Sandbox
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              0 B cloud
            </span>
          </div>

          <h2 className="font-sans text-[26px] leading-[1.15] font-semibold tracking-wide text-foreground">
            Try a live sentence.
          </h2>
          <p className="mt-1.5 text-[13px] leading-[1.55] tracking-wide text-muted-foreground">
            Focus the box below, hold your trigger key — or double-tap it to stay open hands-free.
          </p>
        </div>

        <div className="flex flex-col gap-3.5">
          {/* Editorial Prompt Banner */}
          <div className="rounded-xl border border-border bg-card px-4 py-3.5">
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-[12px] tracking-wide text-muted-foreground">
              <span>Hold or double-tap</span>
              <span className="inline-flex items-center gap-1">
                {hotkeyTokens.map((token, idx) => (
                  <span
                    key={`${settings.hotkey}-${token}`}
                    className="inline-flex items-center gap-1"
                  >
                    {idx > 0 && (
                      <span className="font-mono text-[10px] text-muted-foreground">+</span>
                    )}
                    <KeycapBadge label={token} size="sm" />
                  </span>
                ))}
              </span>
              <span>and say:</span>
            </div>

            <p className="font-sans text-[17px] font-medium leading-[1.45] tracking-wide text-foreground">
              &ldquo;{SAMPLE_PROMPT}&rdquo;
            </p>
          </div>

          {/* Warm-Paper Dictation Sandbox Textarea */}
          <div className="flex flex-col gap-2">
            <Textarea
              ref={textareaRef}
              value={sandboxText}
              onChange={(event) => setSandboxText(event.target.value)}
              data-testid="onboarding-sandbox-textarea"
              placeholder="Click here, hold or double-tap your hotkey, and speak — or type a quick note to test..."
              className="min-h-[124px] resize-none rounded-xl border-border bg-card px-4 py-3 text-[14px] leading-relaxed tracking-wide text-foreground shadow-none placeholder:text-muted-foreground/70 focus-visible:border-[var(--brand)] focus-visible:ring-[var(--brand)]/20"
            />

            {/* Telemetry & Word Count Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-2">
                <span
                  data-testid="onboarding-sandbox-word-count"
                  className="font-mono text-[11px] text-muted-foreground tabular-nums"
                >
                  {wordCount} {wordCount === 1 ? 'word' : 'words'}
                </span>
                {sandboxText.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSandboxText('')
                      textareaRef.current?.focus()
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <RotateCcw className="size-3" aria-hidden="true" />
                    Clear
                  </button>
                )}
              </div>

              {hasLiveTelemetry ? (
                <Badge
                  variant="outline"
                  data-testid="onboarding-sandbox-telemetry"
                  className={cn(
                    'gap-1 border-[var(--brand)]/35 bg-[var(--brand-soft)] px-2.5 py-0.5 font-mono text-[11px] text-[var(--brand)] tabular-nums',
                    didDictateInSession && 'shadow-xs'
                  )}
                >
                  <Zap className="size-3 fill-current" aria-hidden="true" />
                  <span>
                    {formatLatency(stats.lastInferenceMs)} local
                    {displayWpm !== null ? ` · ${formatWpm(displayWpm)}` : ''}
                  </span>
                </Badge>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                  <ShieldCheck className="size-3 text-[var(--success)]" aria-hidden="true" />
                  0 B cloud · Local TinyASR ready
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      <footer className="mx-auto flex w-full max-w-[520px] items-center justify-between pt-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
          disabled={isFinishing}
          className="gap-1.5"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          Back
        </Button>

        <Button
          type="button"
          size="sm"
          onClick={() => {
            void handleFinishClick()
          }}
          disabled={isFinishing}
          data-testid="onboarding-finish"
          className="gap-1.5 bg-[var(--brand)] text-[var(--brand-foreground)] hover:bg-[var(--brand-hover)]"
        >
          {isFinishing ? 'Opening Studio…' : 'Open PitchFlow Studio'}
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Button>
      </footer>
    </section>
  )
}
