import { useCallback, useMemo, useRef, useState, type FormEvent, type JSX } from 'react'
import { ArrowRight, BookOpen, Plus, Search, Sparkles, Trash2, X } from 'lucide-react'
import type { DictionaryCategory, DictionaryEntry } from '@shared/types/dictionary'
import type { BiasStrength } from '@shared/types/settings'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { useDictionary } from '@/hooks/use-dictionary'
import { useSettings } from '@/hooks/use-settings'
import { cn } from '@/libs/cn'

const BIAS_STRENGTH_OPTIONS: ReadonlyArray<{
  value: BiasStrength
  label: string
  hint: string
}> = [
  { value: 'subtle', label: 'Subtle', hint: 'Gentle nudge' },
  { value: 'balanced', label: 'Balanced', hint: 'Recommended' },
  { value: 'strict', label: 'Strict', hint: 'Strong lock' }
]

const CATEGORY_OPTIONS: ReadonlyArray<{
  value: DictionaryCategory
  label: string
}> = [
  { value: 'general', label: 'General' },
  { value: 'person', label: 'Name' },
  { value: 'product', label: 'Brand' },
  { value: 'acronym', label: 'Acronym' },
  { value: 'code', label: 'Technical' }
]

const CATEGORY_LABEL_MAP: Record<DictionaryCategory, string> = {
  general: 'General',
  code: 'Technical',
  person: 'Name',
  product: 'Brand',
  acronym: 'Acronym'
}

const isDictionaryCategory = (value: string): value is DictionaryCategory =>
  value === 'general' ||
  value === 'code' ||
  value === 'person' ||
  value === 'product' ||
  value === 'acronym'

export function DictionaryPage(): JSX.Element {
  const { entries, isLoading, upsert, remove } = useDictionary()
  const { settings, updateSetting } = useSettings()

  const [term, setTerm] = useState('')
  const [replacement, setReplacement] = useState('')
  const [category, setCategory] = useState<DictionaryCategory>('general')
  const [searchQuery, setSearchQuery] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const termInputRef = useRef<HTMLInputElement | null>(null)

  const filteredEntries = useMemo<DictionaryEntry[]>(() => {
    const query = searchQuery.trim().toLowerCase()
    if (query.length === 0) {
      return entries
    }
    return entries.filter((entry) => {
      const termMatch = entry.term.toLowerCase().includes(query)
      const replacementMatch = entry.replacement?.toLowerCase().includes(query) ?? false
      const categoryMatch = entry.category.toLowerCase().includes(query)
      return termMatch || replacementMatch || categoryMatch
    })
  }, [entries, searchQuery])

  const handleCategoryChange = useCallback((next: string) => {
    if (isDictionaryCategory(next)) {
      setCategory(next)
    }
  }, [])

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      const trimmedTerm = term.trim()
      if (trimmedTerm.length === 0 || isSubmitting) {
        return
      }
      const trimmedReplacement = replacement.trim()
      setFormError(null)
      setIsSubmitting(true)

      setTerm('')
      setReplacement('')

      try {
        await upsert({
          term: trimmedTerm,
          replacement: trimmedReplacement.length > 0 ? trimmedReplacement : null,
          category
        })
        termInputRef.current?.focus()
      } catch {
        setTerm(trimmedTerm)
        setReplacement(trimmedReplacement)
        setFormError('Could not save word. Please try again.')
      } finally {
        setIsSubmitting(false)
      }
    },
    [category, isSubmitting, replacement, term, upsert]
  )

  const handleDelete = useCallback(
    async (id: string) => {
      setDeletingId(id)
      try {
        await remove(id)
      } finally {
        setDeletingId((current) => (current === id ? null : current))
      }
    },
    [remove]
  )

  const handleBiasStrengthChange = useCallback(
    (strength: BiasStrength) => {
      if (strength === settings.bpeBiasStrength) return
      void updateSetting('bpeBiasStrength', strength)
    },
    [settings.bpeBiasStrength, updateSetting]
  )

  const handleAutoBiasingChange = useCallback(
    (checked: boolean) => {
      void updateSetting('appAwareBpeBiasing', checked)
    },
    [updateSetting]
  )

  const trimmedTermReady = term.trim().length > 0

  return (
    <div className="mx-auto flex w-full max-w-[840px] flex-col gap-5 pb-10">
      {/* Page Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-sans text-[26px] leading-[1.15] font-bold tracking-tight text-foreground">
              Personal Dictionary
            </h1>
            <span className="inline-flex items-center rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--badge-neutral-fg)] tabular-nums">
              {entries.length} {entries.length === 1 ? 'word' : 'words'}
            </span>
          </div>
          <p className="mt-1.5 text-[14px] leading-[1.5] font-medium text-muted-foreground">
            Add names, brands, and words you want PitchFlow to always spell right.
          </p>
        </div>
      </header>

      {/* Recognition Settings Card */}
      <Card className="gap-0 rounded-2xl border-border py-0 shadow-none">
        <CardContent className="flex flex-col p-0">
          {/* Row 1: Recognition Priority */}
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div className="min-w-[200px] flex-1">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-[var(--brand)]" aria-hidden="true" />
                <span className="text-[14px] font-semibold text-foreground">
                  Recognition Priority
                </span>
              </div>
              <p className="mt-1 text-[13px] font-medium text-muted-foreground">
                Choose how strongly PitchFlow favors your saved words when listening.
              </p>
            </div>

            <div
              role="radiogroup"
              aria-label="Recognition Priority"
              className="inline-flex items-center rounded-xl border border-border bg-muted p-1"
            >
              {BIAS_STRENGTH_OPTIONS.map((option) => {
                const selected = settings.bpeBiasStrength === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    title={option.hint}
                    data-testid={`bpe-bias-${option.value}`}
                    onClick={() => handleBiasStrengthChange(option.value)}
                    className={cn(
                      'cursor-pointer rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                      selected
                        ? 'bg-card text-foreground shadow-xs ring-1 ring-border'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {option.label}
                  </button>
                )
              })}
            </div>
          </div>

          <Separator />

          {/* Row 2: Smart Window Context */}
          <div className="flex items-center justify-between gap-4 px-5 py-4">
            <label htmlFor="app-aware-bpe-switch" className="min-w-0 flex-1 cursor-pointer">
              <span className="block text-[14px] font-semibold text-foreground">
                Smart Window Context
              </span>
              <span className="mt-1 block text-[13px] font-medium text-muted-foreground">
                Automatically notices names and terms in your active window to improve spelling.
              </span>
            </label>

            <Switch
              id="app-aware-bpe-switch"
              data-testid="dictionary-app-aware-switch"
              checked={settings.appAwareBpeBiasing}
              onCheckedChange={handleAutoBiasingChange}
              aria-label="Smart Window Context"
            />
          </div>
        </CardContent>
      </Card>

      {/* Fast Inline Add Form */}
      <Card className="gap-0 rounded-2xl border-border py-0 shadow-none">
        <CardContent className="p-4.5">
          <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-2.5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_130px_auto]">
              <Input
                ref={termInputRef}
                value={term}
                onChange={(event) => setTerm(event.target.value)}
                placeholder="Word or name (e.g. PitchFlow)"
                aria-label="Dictionary term"
                data-testid="dictionary-term-input"
                className="h-10 rounded-xl border-border bg-background text-[14px] font-medium shadow-none"
              />

              <Input
                value={replacement}
                onChange={(event) => setReplacement(event.target.value)}
                placeholder="Spell it as… (optional)"
                aria-label="Optional replacement"
                data-testid="dictionary-replacement-input"
                className="h-10 rounded-xl border-border bg-background text-[14px] font-medium shadow-none"
              />

              <Select value={category} onValueChange={handleCategoryChange}>
                <SelectTrigger
                  size="sm"
                  aria-label="Term category"
                  data-testid="dictionary-category-select"
                  className="h-10 w-full rounded-xl border-border bg-background text-[13.5px] font-medium shadow-none"
                >
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent position="popper">
                  {CATEGORY_OPTIONS.map((option) => (
                    <SelectItem
                      key={option.value}
                      value={option.value}
                      className="text-[13.5px] font-medium"
                    >
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Button
                type="submit"
                size="sm"
                disabled={!trimmedTermReady || isSubmitting}
                data-testid="dictionary-add-btn"
                className="h-10 gap-1.5 rounded-xl bg-gradient-to-b from-[var(--brand)] to-[var(--brand-hover)] px-4 text-[13.5px] font-semibold text-[var(--brand-foreground)] hover:opacity-95"
              >
                <Plus className="size-4" aria-hidden="true" />
                Add
              </Button>
            </div>

            {formError !== null && (
              <p className="text-[13px] font-medium text-[var(--danger)]" role="alert">
                {formError}
              </p>
            )}
          </form>
        </CardContent>
      </Card>

      {/* Searchable Term List */}
      <section aria-label="Saved dictionary words" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Filter saved words…"
              aria-label="Filter dictionary terms"
              data-testid="dictionary-search-input"
              className="h-10 rounded-xl border-border bg-card pr-9 pl-10 text-[14px] font-medium shadow-none"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear filter"
                className="absolute top-1/2 right-2.5 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {searchQuery.trim().length > 0 && (
            <span className="shrink-0 text-[13px] font-medium text-muted-foreground tabular-nums">
              {filteredEntries.length} of {entries.length}
            </span>
          )}
        </div>

        <Card className="gap-0 overflow-hidden rounded-2xl border-border py-0 shadow-none">
          {isLoading && entries.length === 0 ? (
            <div className="px-5 py-10 text-center text-[14px] font-medium text-muted-foreground">
              Loading your dictionary…
            </div>
          ) : entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
              <div className="mb-1 flex size-10 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground">
                <BookOpen className="size-5" aria-hidden="true" />
              </div>
              <p className="text-[15px] font-semibold text-foreground">No saved words yet</p>
              <p className="max-w-[400px] text-[13.5px] leading-[1.55] font-medium text-muted-foreground">
                Add teammate names, product brands, or custom spellings above so PitchFlow gets them
                right every time.
              </p>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="px-5 py-10 text-center text-[14px] font-medium text-muted-foreground">
              No words match &ldquo;{searchQuery.trim()}&rdquo;.
            </div>
          ) : (
            <ul className="divide-y divide-border" role="list">
              {filteredEntries.map((entry) => (
                <li
                  key={entry.id}
                  data-testid="dictionary-row"
                  className="group flex items-center justify-between gap-4 px-5 py-3.5 transition-colors hover:bg-secondary/50"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="truncate text-[14.5px] font-semibold text-foreground">
                      {entry.term}
                    </span>
                    {entry.replacement !== null && entry.replacement.length > 0 && (
                      <>
                        <ArrowRight
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                        <span className="truncate text-[14px] font-semibold text-[var(--brand)]">
                          {entry.replacement}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="inline-flex items-center rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--badge-neutral-fg)]">
                      {CATEGORY_LABEL_MAP[entry.category]}
                    </span>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={deletingId === entry.id}
                      onClick={() => void handleDelete(entry.id)}
                      aria-label={`Delete ${entry.term}`}
                      data-testid="dictionary-delete-btn"
                      className="size-7 rounded-lg text-muted-foreground hover:bg-[var(--danger-solid)] hover:text-[var(--danger-foreground)]"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </section>
    </div>
  )
}
