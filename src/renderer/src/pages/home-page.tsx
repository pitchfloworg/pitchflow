import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import {
  ArrowRight,
  BookPlus,
  Check,
  Copy,
  Mic,
  Search,
  Trash2,
  Volume1,
  X
} from 'lucide-react'
import type { DictationRecord } from '@shared/types/dictation'
import type { DictionaryCategory } from '@shared/types/dictionary'
import { KeycapBadge } from '@/components/brand/keycap-badge'
import { PitchFlowMark } from '@/components/brand/pitchflow-mark'
import type { DashboardViewId } from '@/components/layout/sidebar-nav'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useDictionary } from '@/hooks/use-dictionary'
import { useHistory } from '@/hooks/use-history'
import { useSettings } from '@/hooks/use-settings'
import { useStats } from '@/hooks/use-stats'
import { cn } from '@/libs/cn'
import {
  formatDurationSeconds,
  formatLatency,
  formatRelativeTime,
  hotkeyDisplayLabel
} from '@/libs/formatters'
import { isWindowsPlatform, platformDeviceName } from '@/libs/platform'

const PAGE_SIZE = 50

const COMMON_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'have',
  'will',
  'your',
  'about',
  'into',
  'just',
  'they',
  'them',
  'what',
  'when',
  'where',
  'which',
  'there',
  'their',
  'would',
  'could',
  'should',
  'please',
  'thanks',
  'hello'
])

function stripEdgePunctuation(raw: string): string {
  return raw.replace(/^[^A-Za-z0-9_./-]+|[^A-Za-z0-9_./-]+$/g, '').trim()
}

function classifyDictionaryTerm(term: string): DictionaryCategory {
  if (/^[A-Z]{2,}$/.test(term)) {
    return 'acronym'
  }
  if (/[_/.]|^[a-z]+[A-Z][A-Za-z0-9]*$/.test(term)) {
    return 'code'
  }
  if (/^[A-Z][a-z]+[A-Z]/.test(term)) {
    return 'product'
  }
  return 'general'
}

function extractPreferredDictionaryTerm(text: string): string | null {
  const tokens = text
    .split(/\s+/)
    .map(stripEdgePunctuation)
    .filter((token) => token.length >= 2)

  if (tokens.length === 0) {
    return null
  }

  const technical = tokens.find(
    (token) =>
      /[A-Z].*[a-z].*[A-Z]|[a-z][A-Z]/.test(token) ||
      /^[A-Z]{2,}[0-9]*$/.test(token) ||
      /[_/.]/.test(token) ||
      (/[A-Za-z]/.test(token) && /[0-9]/.test(token))
  )
  if (technical) {
    return technical
  }

  const properNoun = tokens
    .slice(1)
    .find((token) => /^[A-Z][a-z]{1,}$/.test(token) && !COMMON_STOPWORDS.has(token.toLowerCase()))
  if (properNoun) {
    return properNoun
  }

  return (
    tokens.find((token) => !COMMON_STOPWORDS.has(token.toLowerCase()) && token.length >= 3) ??
    tokens[0]
  )
}

function getSelectedTermInsideElement(container: HTMLElement | null): string | null {
  if (!container) {
    return null
  }
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed) {
    return null
  }
  const anchorNode = selection.anchorNode
  const focusNode = selection.focusNode
  if (
    !anchorNode ||
    !focusNode ||
    !container.contains(anchorNode) ||
    !container.contains(focusNode)
  ) {
    return null
  }
  const cleaned = stripEdgePunctuation(selection.toString())
  return cleaned.length > 0 && cleaned.length <= 64 ? cleaned : null
}

interface HistoryCardProps {
  record: DictationRecord
  onCopy: (text: string) => Promise<void>
  onAddToDictionary: (term: string, category: DictionaryCategory) => Promise<void>
  onDelete: (id: string) => Promise<boolean>
}

function HistoryCard({
  record,
  onCopy,
  onAddToDictionary,
  onDelete
}: HistoryCardProps): JSX.Element {
  const cardRef = useRef<HTMLDivElement | null>(null)
  const pendingSelectionRef = useRef<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [addedTerm, setAddedTerm] = useState<string | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])

  useEffect(() => {
    if (!addedTerm) return
    const timer = window.setTimeout(() => setAddedTerm(null), 2000)
    return () => window.clearTimeout(timer)
  }, [addedTerm])

  const handleCopyClick = useCallback(async () => {
    await onCopy(record.text)
    setCopied(true)
  }, [onCopy, record.text])

  const handleDictionaryMouseDown = useCallback(() => {
    pendingSelectionRef.current = getSelectedTermInsideElement(cardRef.current)
  }, [])

  const handleAddDictionaryClick = useCallback(async () => {
    const selected =
      pendingSelectionRef.current ?? getSelectedTermInsideElement(cardRef.current)
    pendingSelectionRef.current = null
    const candidate = selected ?? extractPreferredDictionaryTerm(record.text)
    if (!candidate) {
      return
    }
    await onAddToDictionary(candidate, classifyDictionaryTerm(candidate))
    setAddedTerm(candidate)
  }, [onAddToDictionary, record.text])

  const handleDeleteClick = useCallback(async () => {
    if (isDeleting) return
    setIsDeleting(true)
    try {
      await onDelete(record.id)
    } finally {
      setIsDeleting(false)
    }
  }, [isDeleting, onDelete, record.id])

  const sourceApp = record.app_name?.trim() || 'PitchFlow'
  const showActionsPersistently = copied || addedTerm !== null

  return (
    <article
      ref={cardRef}
      data-testid="history-item"
      className="group rounded-2xl border border-border bg-card px-5 py-4 transition-colors hover:border-[var(--border-strong)]"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2.5">
        {/* Left Metadata Pills */}
        <div className="flex flex-wrap items-center gap-2">
          <time
            dateTime={new Date(record.created_at).toISOString()}
            className="text-[12.5px] font-medium text-muted-foreground tabular-nums"
          >
            {formatRelativeTime(record.created_at)}
          </time>

          <span className="inline-flex items-center rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--badge-neutral-fg)]">
            {sourceApp}
          </span>

          <span className="inline-flex items-center rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--badge-neutral-fg)] tabular-nums">
            {formatLatency(record.inference_ms)}
          </span>

          {record.whisper_used === 1 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--warning-solid)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--warning-foreground)]">
              <Volume1 aria-hidden="true" className="size-3" />
              Whisper
            </span>
          )}
        </div>

        {/* Right Hover Actions */}
        <div
          className={cn(
            'flex items-center gap-1 transition-opacity duration-150',
            showActionsPersistently
              ? 'opacity-100'
              : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
          )}
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="history-item-copy"
            onClick={() => {
              void handleCopyClick()
            }}
            className={cn(
              'h-7 gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium',
              copied
                ? 'text-[var(--success)] hover:text-[var(--success)]'
                : 'text-muted-foreground hover:text-foreground'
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
                Copy
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="history-item-add-dict"
            title="Highlight any word or click to save it to your Personal Dictionary"
            onMouseDown={handleDictionaryMouseDown}
            onClick={() => {
              void handleAddDictionaryClick()
            }}
            className={cn(
              'h-7 gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium',
              addedTerm
                ? 'text-[var(--brand)] hover:text-[var(--brand)]'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {addedTerm ? (
              <>
                <Check aria-hidden="true" className="size-3.5" />
                <span className="max-w-[110px] truncate">+ {addedTerm}</span>
              </>
            ) : (
              <>
                <BookPlus aria-hidden="true" className="size-3.5" />
                Save Word
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            data-testid="history-item-delete"
            aria-label="Delete dictation"
            disabled={isDeleting}
            onClick={() => {
              void handleDeleteClick()
            }}
            className="size-7 rounded-lg text-muted-foreground hover:bg-[var(--danger-solid)] hover:text-[var(--danger-foreground)]"
          >
            <Trash2 aria-hidden="true" className="size-3.5" />
          </Button>
        </div>
      </div>

      <p className="text-[15px] leading-[1.6] break-words whitespace-pre-wrap text-foreground select-text">
        {record.text}
      </p>
    </article>
  )
}

export function HomePage({
  onNavigate
}: {
  onNavigate?: (view: DashboardViewId) => void
}): JSX.Element {
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [confirmClearAll, setConfirmClearAll] = useState(false)
  const [isClearingAll, setIsClearingAll] = useState(false)

  const searchInputRef = useRef<HTMLInputElement | null>(null)

  const { stats } = useStats()
  const { items, total, hasMore, isLoading, remove, clearAll, copy } = useHistory({
    search: search.trim() || undefined,
    limit
  })
  const { upsert } = useDictionary()
  const { settings } = useSettings()

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  useEffect(() => {
    if (!confirmClearAll) return
    const timer = window.setTimeout(() => setConfirmClearAll(false), 4000)
    return () => window.clearTimeout(timer)
  }, [confirmClearAll])

  const handleSearchChange = useCallback((value: string) => {
    setSearch(value)
    setLimit(PAGE_SIZE)
  }, [])

  const handleAddToDictionary = useCallback(
    async (term: string, category: DictionaryCategory) => {
      await upsert({ term, category })
    },
    [upsert]
  )

  const handleClearAll = useCallback(async () => {
    if (isClearingAll) return
    setIsClearingAll(true)
    try {
      await clearAll()
      setConfirmClearAll(false)
      setSearch('')
      setLimit(PAGE_SIZE)
    } finally {
      setIsClearingAll(false)
    }
  }, [clearAll, isClearingAll])

  const hotkeyLabel = hotkeyDisplayLabel(settings.hotkey)
  const avgLatencyLabel =
    stats.totalDictations > 0 || stats.avgLatencyMs > 0
      ? formatLatency(stats.avgLatencyMs)
      : '--'
  const voiceSpeedLabel = stats.avgWpm > 0 ? `${stats.avgWpm} WPM` : '--'

  return (
    <div data-testid="home-page" className="mx-auto flex w-full max-w-[840px] flex-col gap-5 pb-10">
      {/* Top 4-Stat Strip */}
      <section aria-label="Dictation summary" className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        <Card className="gap-1.5 rounded-2xl border border-border bg-card px-4.5 py-4 shadow-none">
          <span className="text-[13px] font-medium text-muted-foreground">Words Today</span>
          <span
            data-testid="stat-words-today"
            className="text-[24px] leading-tight font-bold text-foreground tabular-nums"
          >
            {stats.wordsToday.toLocaleString()}
          </span>
          <span className="text-[12.5px] font-medium text-muted-foreground tabular-nums">
            {stats.totalWords.toLocaleString()} all time
          </span>
        </Card>

        <Card className="gap-1.5 rounded-2xl border border-border bg-card px-4.5 py-4 shadow-none">
          <span className="text-[13px] font-medium text-muted-foreground">Response Time</span>
          <span
            data-testid="stat-avg-latency"
            className="text-[24px] leading-tight font-bold text-foreground tabular-nums"
          >
            {avgLatencyLabel}
          </span>
          <span className="text-[12.5px] font-medium text-muted-foreground">on-device</span>
        </Card>

        <Card className="gap-1.5 rounded-2xl border border-border bg-card px-4.5 py-4 shadow-none">
          <span className="text-[13px] font-medium text-muted-foreground">Voice Speed</span>
          <span
            data-testid="stat-voice-speed"
            className="text-[24px] leading-tight font-bold text-foreground tabular-nums"
          >
            {voiceSpeedLabel}
          </span>
          <div className="flex items-center">
            {stats.speedMultiplier > 0 ? (
              <span className="inline-flex items-center rounded-full bg-[var(--brand)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--brand-foreground)] tabular-nums">
                {stats.speedMultiplier}× faster
              </span>
            ) : (
              <span className="text-[12.5px] font-medium text-muted-foreground">
                faster than typing
              </span>
            )}
          </div>
        </Card>

        <Card className="gap-1.5 rounded-2xl border border-border bg-card px-4.5 py-4 shadow-none">
          <span className="text-[13px] font-medium text-muted-foreground">Time Saved</span>
          <span
            data-testid="stat-time-saved"
            className="text-[24px] leading-tight font-bold text-foreground tabular-nums"
          >
            {formatDurationSeconds(stats.timeSavedSeconds)}
          </span>
          <span className="text-[12.5px] font-medium text-muted-foreground">vs typing</span>
        </Card>
      </section>

      {/* Search & Controls Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(event) => handleSearchChange(event.target.value)}
            data-testid="history-search-input"
            placeholder="Search your dictations or apps…"
            aria-label="Search dictation history"
            className="h-10 rounded-xl border-border bg-card pr-14 pl-10 text-[14px] font-medium shadow-none placeholder:text-muted-foreground/80 focus-visible:border-[var(--brand)] focus-visible:ring-[var(--brand)]/20"
          />
          {search.length > 0 ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                handleSearchChange('')
                searchInputRef.current?.focus()
              }}
              className="absolute top-1/2 right-2.5 inline-flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X aria-hidden="true" className="size-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 rounded-md border border-border bg-[var(--badge-neutral-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold leading-none text-[var(--badge-neutral-fg)]">
              {isWindowsPlatform() ? 'Ctrl+K' : '⌘K'}
            </kbd>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <span
            data-testid="history-total-count"
            className="text-[13px] font-medium text-muted-foreground tabular-nums"
          >
            {total.toLocaleString()} {total === 1 ? 'dictation' : 'dictations'}
          </span>

          {(total > 0 || items.length > 0) &&
            (confirmClearAll ? (
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  data-testid="history-clear-all-confirm"
                  disabled={isClearingAll}
                  onClick={() => {
                    void handleClearAll()
                  }}
                  className="h-8 rounded-lg bg-[var(--danger-solid)] px-3 text-[12.5px] font-semibold text-[var(--danger-foreground)] hover:opacity-90"
                >
                  {isClearingAll ? 'Clearing…' : 'Confirm Clear'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmClearAll(false)}
                  className="h-8 rounded-lg px-2.5 text-[12.5px] font-medium text-muted-foreground"
                >
                  Cancel
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="history-clear-all"
                onClick={() => setConfirmClearAll(true)}
                className="h-8 rounded-lg px-2.5 text-[13px] font-medium text-muted-foreground hover:text-[var(--danger)]"
              >
                Clear All
              </Button>
            ))}
        </div>
      </div>

      {/* Chronological Dictation Feed */}
      <section aria-label="Recent dictations" className="flex flex-col gap-3">
        {items.length === 0 && !isLoading ? (
          search.trim().length > 0 ? (
            <Card className="items-center gap-3 rounded-2xl border border-dashed border-border bg-card px-8 py-12 text-center shadow-none">
              <Search aria-hidden="true" className="size-6 text-muted-foreground" />
              <p className="text-[15px] font-semibold text-foreground">
                No dictations match &ldquo;{search.trim()}&rdquo;
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleSearchChange('')}
                className="mt-1 h-9 rounded-xl px-4 text-[13.5px] font-medium"
              >
                Clear search
              </Button>
            </Card>
          ) : (
            <Card
              data-testid="history-empty-state"
              className="items-center gap-4 rounded-2xl border border-border bg-card px-8 py-14 text-center shadow-none"
            >
              <div className="flex size-12 items-center justify-center rounded-2xl border border-border bg-background">
                <PitchFlowMark size={24} />
              </div>

              <div className="space-y-2">
                <h2 className="font-sans text-[24px] leading-[1.2] font-bold tracking-tight text-foreground">
                  Ready for your first sentence.
                </h2>
                <p className="flex flex-wrap items-center justify-center gap-2 text-[14.5px] font-medium text-muted-foreground">
                  <span>Hold</span>
                  <KeycapBadge label={hotkeyLabel} size="sm" />
                  <span>
                    anywhere on your {platformDeviceName()} to dictate, or test it in the
                    Scratchpad.
                  </span>
                </p>
              </div>

              {onNavigate && (
                <Button
                  type="button"
                  size="sm"
                  data-testid="empty-open-scratchpad"
                  onClick={() => onNavigate('scratchpad')}
                  className="mt-1 h-10 gap-2 rounded-xl bg-gradient-to-b from-[var(--brand)] to-[var(--brand-hover)] px-5 text-[14px] font-semibold text-[var(--brand-foreground)] shadow-sm hover:opacity-95"
                >
                  <Mic aria-hidden="true" className="size-4" />
                  Try Scratchpad
                  <ArrowRight aria-hidden="true" className="size-4" />
                </Button>
              )}
            </Card>
          )
        ) : (
          <>
            {items.map((record) => (
              <HistoryCard
                key={record.id}
                record={record}
                onCopy={copy}
                onAddToDictionary={handleAddToDictionary}
                onDelete={remove}
              />
            ))}

            {hasMore && (
              <div className="flex justify-center pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="history-load-more"
                  onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
                  className="h-9 rounded-xl border-border bg-card px-5 text-[13.5px] font-semibold text-foreground shadow-none hover:bg-[var(--bg-surface-hover)]"
                >
                  Load more ({Math.max(0, total - items.length)} remaining)
                </Button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
