import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { Check, Copy, RotateCcw, Sparkles, Zap } from 'lucide-react'
import { KeycapBadge } from '@/components/brand/keycap-badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { copyHistoryText } from '@/fetchers/history'
import { useDictionary } from '@/hooks/use-dictionary'
import { useSettings } from '@/hooks/use-settings'
import { useStats } from '@/hooks/use-stats'
import { cn } from '@/libs/cn'
import { formatLatency, formatWpm, hotkeyDisplayLabel } from '@/libs/formatters'

function countWords(text: string): number {
  const trimmed = text.trim()
  if (trimmed.length === 0) {
    return 0
  }
  return trimmed.split(/\s+/).filter(Boolean).length
}

export function ScratchpadPage(): JSX.Element {
  const { stats } = useStats()
  const { settings } = useSettings()
  const { entries: dictionary } = useDictionary()

  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])

  const wordCount = useMemo(() => countWords(text), [text])
  const charCount = text.length
  const hotkeyLabel = hotkeyDisplayLabel(settings.hotkey)

  const handleCopyAll = useCallback(async () => {
    if (text.length === 0) return
    if (typeof window.pitchflow?.history?.copy === 'function') {
      await copyHistoryText(text)
    } else if (typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text)
    }
    setCopied(true)
  }, [text])

  const handleClear = useCallback(() => {
    setText('')
    setCopied(false)
    textareaRef.current?.focus()
  }, [])

  return (
    <div
      data-testid="scratchpad-page"
      className="mx-auto flex h-full min-h-0 w-full max-w-[760px] flex-col gap-3"
    >
      {/* Subtle Editorial Prompt Line */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="font-sans text-[21px] leading-none font-semibold tracking-wide text-foreground">
            Editorial Scratchpad
          </h2>
          <span className="hidden text-[12px] tracking-wide text-muted-foreground sm:inline">
            — distraction-free local dictation pad
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[11.5px] tracking-wide text-muted-foreground">
          <span>Hold or 2×</span>
          <KeycapBadge label={hotkeyLabel} size="sm" />
          <span>to dictate</span>
        </div>
      </div>

      {/* Warm-Paper Full-Height Editorial Textarea */}
      <div className="flex min-h-0 flex-1 flex-col">
        <Textarea
          ref={textareaRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          data-testid="scratchpad-textarea"
          placeholder={`Hold [${hotkeyLabel}] or double-tap [${hotkeyLabel}] for hands-free dictation right here…`}
          aria-label="Dictation scratchpad"
          className="h-full min-h-[260px] flex-1 resize-none rounded-xl border-border bg-card px-5 py-4 text-[14.5px] leading-[1.7] tracking-wide text-foreground shadow-none [field-sizing:fixed] placeholder:text-muted-foreground/65 focus-visible:border-[var(--brand)]/65 focus-visible:ring-[var(--brand)]/15"
        />
      </div>

      {/* Pinned Hairline Footer Telemetry Strip */}
      <footer
        data-testid="scratchpad-telemetry-footer"
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3.5 py-2 font-mono text-[11px] tabular-nums"
      >
        <div className="flex flex-wrap items-center gap-2.5 text-muted-foreground">
          <span data-testid="scratchpad-counts" className="text-foreground">
            {wordCount.toLocaleString()} {wordCount === 1 ? 'word' : 'words'} ·{' '}
            {charCount.toLocaleString()} {charCount === 1 ? 'char' : 'chars'}
          </span>

          <Separator orientation="vertical" className="h-3.5" />

          <span className="inline-flex items-center gap-1">
            <Zap aria-hidden="true" className="size-3 text-[var(--brand)]" />
            <span>Last Latency</span>
            <strong
              data-testid="scratchpad-last-latency"
              className="font-medium text-foreground"
            >
              {formatLatency(stats.lastInferenceMs)}
            </strong>
          </span>

          <Separator orientation="vertical" className="h-3.5" />

          <span className="inline-flex items-center gap-1">
            <span>Last WPM</span>
            <strong data-testid="scratchpad-last-wpm" className="font-medium text-foreground">
              {formatWpm(stats.lastWpm)}
            </strong>
          </span>

          <Separator orientation="vertical" className="h-3.5" />

          <span className="inline-flex items-center gap-1.5">
            <Sparkles aria-hidden="true" className="size-3 text-[var(--brand)]" />
            <span>Active BPE Terms</span>
            <strong data-testid="scratchpad-bpe-terms" className="font-medium text-foreground">
              {dictionary.length} custom
            </strong>
            {stats.lastBpeTermsCount > 0 && (
              <span
                data-testid="scratchpad-last-bpe-count"
                className="rounded bg-[var(--brand-soft)] px-1.5 py-px text-[10px] font-medium text-[var(--brand)]"
              >
                BPE +{stats.lastBpeTermsCount}
              </span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-1.5 font-sans">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-testid="scratchpad-copy-all"
            disabled={text.length === 0}
            onClick={() => {
              void handleCopyAll()
            }}
            className={cn(
              'h-6 px-2 text-[11.5px] font-medium',
              copied
                ? 'text-[var(--success)] hover:text-[var(--success)]'
                : 'text-foreground'
            )}
          >
            {copied ? (
              <>
                <Check aria-hidden="true" className="size-3" />
                Copied ✓
              </>
            ) : (
              <>
                <Copy aria-hidden="true" className="size-3" />
                Copy All
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-testid="scratchpad-clear"
            disabled={text.length === 0}
            onClick={handleClear}
            className="h-6 px-2 text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
          >
            <RotateCcw aria-hidden="true" className="size-3" />
            Clear
          </Button>
        </div>
      </footer>
    </div>
  )
}
