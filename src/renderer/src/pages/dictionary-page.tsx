import { useCallback, useMemo, useRef, useState, type FormEvent, type JSX } from 'react'
import { ArrowRight, BookOpen, Plus, Search, Sparkles, Trash2, X } from 'lucide-react'
import type { DictionaryCategory, DictionaryEntry } from '@shared/types/dictionary'
import type { BiasStrength } from '@shared/types/settings'
import { Badge } from '@/components/ui/badge'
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
  { value: 'code', label: 'Code' },
  { value: 'person', label: 'Person' },
  { value: 'product', label: 'Product' },
  { value: 'acronym', label: 'Acronym' }
]

const CATEGORY_LABEL_MAP: Record<DictionaryCategory, string> = {
  general: 'General',
  code: 'Code',
  person: 'Person',
  product: 'Product',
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

      // Clear inputs immediately for crisp tactile rapid entry.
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
        setFormError('Could not save dictionary term. Please try again.')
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
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4 px-6 py-5">
      {/* Page Header */}
      <header className="flex items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-serif text-[26px] leading-[1.1] font-normal tracking-[-0.02em] text-foreground">
              Personal Dictionary
            </h1>
            <Badge
              variant="outline"
              className="border-border bg-card font-mono text-[10px] text-muted-foreground tabular-nums"
            >
              {entries.length} {entries.length === 1 ? 'term' : 'terms'}
            </Badge>
          </div>
          <p className="mt-1 text-[12.5px] leading-[1.45] text-muted-foreground">
            Boost names, acronyms, and repo symbols directly inside TinyASR&apos;s local BPE decoder.
          </p>
        </div>
      </header>

      {/* Native BPE Biasing Controls Card */}
      <Card className="gap-0 border-border py-0 shadow-none">
        <CardContent className="flex flex-col p-0">
          {/* Row 1: Bias Strength */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <Sparkles className="size-3.5 text-[var(--brand)]" aria-hidden="true" />
                <span className="text-[13px] font-medium text-foreground">
                  Native BPE Bias Strength
                </span>
              </div>
              <p className="mt-0.5 text-[11.5px] text-muted-foreground">
                Controls how strongly TinyASR favors your vocabulary during decoding.
              </p>
            </div>

            <div
              role="radiogroup"
              aria-label="Native BPE Bias Strength"
              className="inline-flex items-center rounded-lg border border-border bg-muted p-0.5"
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
                      'rounded-[6px] px-2.5 py-1 text-[11.5px] font-medium transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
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

          {/* Row 2: App-Aware Auto-Biasing */}
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <label htmlFor="app-aware-bpe-switch" className="min-w-0 flex-1 cursor-pointer">
              <span className="block text-[13px] font-medium text-foreground">
                App-Aware Auto-Biasing
              </span>
              <span className="mt-0.5 block text-[11.5px] text-muted-foreground">
                Automatically boosts identifiers, filenames, and names visible in your active window.
              </span>
            </label>

            <Switch
              id="app-aware-bpe-switch"
              data-testid="dictionary-app-aware-switch"
              checked={settings.appAwareBpeBiasing}
              onCheckedChange={handleAutoBiasingChange}
              aria-label="App-Aware Auto-Biasing"
            />
          </div>
        </CardContent>
      </Card>

      {/* Fast Inline Add Form */}
      <Card className="gap-0 border-border py-0 shadow-none">
        <CardContent className="p-3.5">
          <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_116px_auto]">
              <Input
                ref={termInputRef}
                value={term}
                onChange={(event) => setTerm(event.target.value)}
                placeholder="Term (e.g. TinyASR, PitchFlow)"
                aria-label="Dictionary term"
                data-testid="dictionary-term-input"
                className="h-8 border-border bg-background text-[12.5px] shadow-none"
              />

              <Input
                value={replacement}
                onChange={(event) => setReplacement(event.target.value)}
                placeholder="Replacement (optional, e.g. shadcn/ui)"
                aria-label="Optional replacement"
                data-testid="dictionary-replacement-input"
                className="h-8 border-border bg-background text-[12.5px] shadow-none"
              />

              <Select value={category} onValueChange={handleCategoryChange}>
                <SelectTrigger
                  size="sm"
                  aria-label="Term category"
                  data-testid="dictionary-category-select"
                  className="h-8 w-full border-border bg-background text-[12px] shadow-none"
                >
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent position="popper">
                  {CATEGORY_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value} className="text-[12.5px]">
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
                className="h-8 gap-1 px-3 text-[12px]"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                Add
              </Button>
            </div>

            {formError !== null && (
              <p className="text-[11.5px] text-destructive" role="alert">
                {formError}
              </p>
            )}
          </form>
        </CardContent>
      </Card>

      {/* Searchable Term List */}
      <section aria-label="Saved dictionary terms" className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Filter terms, replacements, or categories…"
              aria-label="Filter dictionary terms"
              data-testid="dictionary-search-input"
              className="h-8 border-border bg-card pr-7 pl-8 text-[12.5px] shadow-none"
            />
            {searchQuery.length > 0 && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear filter"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {searchQuery.trim().length > 0 && (
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
              {filteredEntries.length} of {entries.length}
            </span>
          )}
        </div>

        <Card className="gap-0 overflow-hidden border-border py-0 shadow-none">
          {isLoading && entries.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">
              Loading vocabulary…
            </div>
          ) : entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 px-6 py-10 text-center">
              <div className="mb-1 flex size-8 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground">
                <BookOpen className="size-4" aria-hidden="true" />
              </div>
              <p className="text-[13px] font-medium text-foreground">No custom terms yet</p>
              <p className="max-w-[360px] text-[12px] leading-[1.5] text-muted-foreground">
                Add product names, teammate names, or code identifiers above. TinyASR will bias them
                locally on every dictation.
              </p>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-muted-foreground">
              No terms match &ldquo;{searchQuery.trim()}&rdquo;.
            </div>
          ) : (
            <ul className="divide-y divide-border" role="list">
              {filteredEntries.map((entry) => (
                <li
                  key={entry.id}
                  data-testid="dictionary-row"
                  className="group flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-secondary/50"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {entry.term}
                    </span>
                    {entry.replacement !== null && entry.replacement.length > 0 && (
                      <>
                        <ArrowRight
                          className="size-3 shrink-0 text-[var(--ink-tertiary)]"
                          aria-hidden="true"
                        />
                        <span className="truncate font-mono text-[12px] text-[var(--brand)]">
                          {entry.replacement}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Badge
                      variant="outline"
                      className="border-border bg-background/70 px-2 py-0 font-mono text-[10px] font-normal text-muted-foreground"
                    >
                      {CATEGORY_LABEL_MAP[entry.category]}
                    </Badge>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={deletingId === entry.id}
                      onClick={() => void handleDelete(entry.id)}
                      aria-label={`Delete ${entry.term}`}
                      data-testid="dictionary-delete-btn"
                      className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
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
