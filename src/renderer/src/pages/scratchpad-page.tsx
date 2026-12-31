import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { Check, Copy, RotateCcw } from 'lucide-react'
import { KeycapBadge } from '@/components/brand/keycap-badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { copyHistoryText } from '@/fetchers/history'
import { useSettings } from '@/hooks/use-settings'
import { cn } from '@/libs/cn'
import { hotkeyDisplayLabel } from '@/libs/formatters'

function countWords(text: string): number {
  const trimmed = text.trim()
  if (trimmed.length === 0) {
    return 0
  }
  return trimmed.split(/\s+/).filter(Boolean).length
}

export function ScratchpadPage(): JSX.Element {
  const { settings } = useSettings()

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
      className="mx-auto flex h-full min-h-0 w-full max-w-[840px] flex-col gap-4 pb-12"
    >
      {/* Header */}
      <header className="flex shrink-0 flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-sans text-[26px] leading-[1.15] font-bold tracking-tight text-foreground">
            Scratchpad
          </h1>
          <p className="mt-1 text-[14px] font-medium text-muted-foreground">
            A quiet space to test your voice or draft notes locally.
          </p>
        </div>

        <div className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
          <span>Hold or 2×</span>
          <KeycapBadge label={hotkeyLabel} size="sm" />
          <span>to dictate</span>
        </div>
      </header>

      {/* Full-Height Textarea */}
      <div className="flex min-h-0 flex-1 flex-col">
        <Textarea
          ref={textareaRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          data-testid="scratchpad-textarea"
          placeholder={`Click here and hold ${hotkeyLabel} (or double-tap for hands-free) to start dictating…`}
          aria-label="Dictation scratchpad"
          className="h-full min-h-[280px] flex-1 resize-none rounded-2xl border-border bg-card px-6 py-5 text-[15.5px] leading-[1.7] text-foreground shadow-none [field-sizing:fixed] placeholder:text-muted-foreground/75 focus-visible:border-[var(--brand)] focus-visible:ring-[var(--brand)]/20"
        />
      </div>

      {/* Clean Footer Bar */}
      <footer
        data-testid="scratchpad-telemetry-footer"
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-3"
      >
        <span
          data-testid="scratchpad-counts"
          className="text-[13.5px] font-medium text-muted-foreground tabular-nums"
        >
          <strong className="font-semibold text-foreground">{wordCount.toLocaleString()}</strong>{' '}
          {wordCount === 1 ? 'word' : 'words'} ·{' '}
          <strong className="font-semibold text-foreground">{charCount.toLocaleString()}</strong>{' '}
          {charCount === 1 ? 'character' : 'characters'}
        </span>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="scratchpad-copy-all"
            disabled={text.length === 0}
            onClick={() => {
              void handleCopyAll()
            }}
            className={cn(
              'h-8 gap-1.5 rounded-lg px-3 text-[13px] font-semibold',
              copied
                ? 'text-[var(--success)] hover:text-[var(--success)]'
                : 'text-foreground'
            )}
          >
            {copied ? (
              <>
                <Check aria-hidden="true" className="size-3.5" />
                Copied
              </>
            ) : (
              <>
                <Copy aria-hidden="true" className="size-3.5" />
                Copy All
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="scratchpad-clear"
            disabled={text.length === 0}
            onClick={handleClear}
            className="h-8 gap-1.5 rounded-lg px-3 text-[13px] font-medium text-muted-foreground hover:text-foreground"
          >
            <RotateCcw aria-hidden="true" className="size-3.5" />
            Clear
          </Button>
        </div>
      </footer>
    </div>
  )
}
