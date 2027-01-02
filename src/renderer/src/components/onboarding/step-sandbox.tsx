import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { ArrowLeft, ArrowRight, RotateCcw, ShieldCheck, Zap } from 'lucide-react'
import { KeycapBadge } from '@/components/brand/keycap-badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useSettings } from '@/hooks/use-settings'
import { useStats } from '@/hooks/use-stats'
import { formatLatency, formatWpm, hotkeyKeycapTokens } from '@/libs/formatters'
import { platformDeviceName } from '@/libs/platform'

export interface StepSandboxProps {
  onFinish: () => Promise<void>
  onBack: () => void
}

const countWords = (text: string): number => {
  const trimmed = text.trim()
  if (trimmed.length === 0) return 0
  return trimmed.split(/\s+/).filter(Boolean).length
}

export function StepSandbox({ onFinish, onBack }: StepSandboxProps): JSX.Element {
  const deviceName = platformDeviceName()
  const samplePrompt = `Hey, just trying out voice typing on my ${deviceName} — fast, accurate, and completely private.`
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
      aria-label="Try Voice Typing"
      className="flex h-full w-full flex-col justify-between px-6 py-6"
    >
      <div className="mx-auto flex w-full max-w-[580px] flex-1 flex-col justify-center">
        <div className="mb-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold tracking-wide text-[var(--brand)] uppercase">
              Step 5 · Try It Out
            </span>
            <span className="rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--badge-neutral-fg)]">
              100% Offline
            </span>
          </div>

          <h2 className="font-sans text-[28px] leading-[1.15] font-semibold tracking-wide text-foreground">
            Try saying a sentence.
          </h2>
          <p className="mt-2 text-[14.5px] leading-[1.55] font-medium text-muted-foreground">
            Click the box below, hold your shortcut key — or double-tap it to dictate hands-free.
          </p>
        </div>

        <div className="flex flex-col gap-4">
          {/* Prompt Banner */}
          <div className="rounded-2xl border border-border bg-card px-5 py-4">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-[13.5px] font-medium text-muted-foreground">
              <span>Hold or double-tap</span>
              <span className="inline-flex items-center gap-1">
                {hotkeyTokens.map((token, idx) => (
                  <span
                    key={`${settings.hotkey}-${token}`}
                    className="inline-flex items-center gap-1"
                  >
                    {idx > 0 && (
                      <span className="font-mono text-[11px] text-muted-foreground">+</span>
                    )}
                    <KeycapBadge label={token} size="sm" />
                  </span>
                ))}
              </span>
              <span>and say:</span>
            </div>

            <p className="font-sans text-[18px] font-semibold leading-[1.45] tracking-wide text-foreground">
              &ldquo;{samplePrompt}&rdquo;
            </p>
          </div>

          {/* Dictation Sandbox Textarea */}
          <div className="flex flex-col gap-2.5">
            <Textarea
              ref={textareaRef}
              value={sandboxText}
              onChange={(event) => setSandboxText(event.target.value)}
              data-testid="onboarding-sandbox-textarea"
              placeholder="Click here, hold your shortcut key, and start speaking…"
              className="min-h-[136px] resize-none rounded-2xl border-border bg-card px-5 py-4 text-[15px] leading-relaxed font-medium text-foreground shadow-none placeholder:text-muted-foreground/75 focus-visible:border-[var(--brand)] focus-visible:ring-[var(--brand)]/20"
            />

            {/* Word Count & Speed Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-3">
                <span
                  data-testid="onboarding-sandbox-word-count"
                  className="text-[13px] font-semibold text-muted-foreground tabular-nums"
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
                    className="inline-flex cursor-pointer items-center gap-1 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    Clear
                  </button>
                )}
              </div>

              {hasLiveTelemetry ? (
                <span
                  data-testid="onboarding-sandbox-telemetry"
                  className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#E64319] to-[#F25A2B] px-3 py-1 text-[12.5px] font-semibold text-white tabular-nums"
                >
                  <Zap className="size-3.5 fill-current" aria-hidden="true" />
                  <span>
                    {formatLatency(stats.lastInferenceMs)}
                    {displayWpm !== null ? ` · ${formatWpm(displayWpm)}` : ''}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
                  <ShieldCheck className="size-4 text-[var(--success)]" aria-hidden="true" />
                  Ready on your {deviceName}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      <footer className="mx-auto flex w-full max-w-[580px] items-center justify-between border-t border-border pt-5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
          disabled={isFinishing}
          className="h-9 gap-1.5 px-3 text-[13.5px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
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
          className="h-10 gap-2 rounded-lg bg-gradient-to-b from-[#F04E23] to-[#D93810] px-5 text-[14px] font-semibold text-white hover:from-[#FA592E] hover:to-[#E23E14]"
        >
          {isFinishing ? 'Opening PitchFlow…' : 'Start Using PitchFlow'}
          <ArrowRight className="size-4" aria-hidden="true" />
        </Button>
      </footer>
    </section>
  )
}
