import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type JSX,
  type KeyboardEvent
} from 'react'
import { ArrowRight, FileText, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import type { SnippetEntry } from '@shared/types/snippet'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { useSnippets } from '@/hooks/use-snippets'
import { isWindowsPlatform } from '@/libs/platform'

export function SnippetsPage(): JSX.Element {
  const { snippets, isLoading, upsert, remove } = useSnippets()

  const [isFormOpen, setIsFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [triggerPhrase, setTriggerPhrase] = useState('')
  const [expansion, setExpansion] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')

  const triggerInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (isFormOpen) {
      triggerInputRef.current?.focus()
    }
  }, [isFormOpen, editingId])

  const filteredSnippets = useMemo<SnippetEntry[]>(() => {
    const query = searchQuery.trim().toLowerCase()
    if (query.length === 0) {
      return snippets
    }
    return snippets.filter(
      (snippet) =>
        snippet.trigger_phrase.toLowerCase().includes(query) ||
        snippet.expansion.toLowerCase().includes(query)
    )
  }, [searchQuery, snippets])

  const resetAndCloseForm = useCallback(() => {
    setIsFormOpen(false)
    setEditingId(null)
    setTriggerPhrase('')
    setExpansion('')
    setFormError(null)
  }, [])

  const handleOpenNew = useCallback(() => {
    setEditingId(null)
    setTriggerPhrase('')
    setExpansion('')
    setFormError(null)
    setIsFormOpen(true)
  }, [])

  const handleStartEdit = useCallback((snippet: SnippetEntry) => {
    setEditingId(snippet.id)
    setTriggerPhrase(snippet.trigger_phrase)
    setExpansion(snippet.expansion)
    setFormError(null)
    setIsFormOpen(true)
  }, [])

  const submitSnippet = useCallback(async () => {
    const trimmedTrigger = triggerPhrase.trim()
    const trimmedExpansion = expansion.trim()
    if (trimmedTrigger.length === 0 || trimmedExpansion.length === 0 || isSaving) {
      return
    }
    setFormError(null)
    setIsSaving(true)
    try {
      await upsert({
        id: editingId ?? undefined,
        triggerPhrase: trimmedTrigger,
        expansion: trimmedExpansion
      })
      resetAndCloseForm()
    } catch {
      setFormError('Could not save snippet. Please try again.')
    } finally {
      setIsSaving(false)
    }
  }, [editingId, expansion, isSaving, resetAndCloseForm, triggerPhrase, upsert])

  const handleFormSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      void submitSnippet()
    },
    [submitSnippet]
  )

  const handleTextareaKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault()
        void submitSnippet()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        resetAndCloseForm()
      }
    },
    [resetAndCloseForm, submitSnippet]
  )

  const handleDelete = useCallback(
    async (id: string) => {
      setDeletingId(id)
      try {
        await remove(id)
        if (editingId === id) {
          resetAndCloseForm()
        }
      } finally {
        setDeletingId((current) => (current === id ? null : current))
      }
    },
    [editingId, remove, resetAndCloseForm]
  )

  const canSave = triggerPhrase.trim().length > 0 && expansion.trim().length > 0 && !isSaving

  return (
    <div className="mx-auto flex w-full max-w-[840px] flex-col gap-5 pb-10">
      {/* Top Bar */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3">
            <h1 className="font-sans text-[26px] leading-[1.15] font-bold tracking-tight text-foreground">
              Snippets
            </h1>
            <span className="inline-flex items-center rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--badge-neutral-fg)] tabular-nums">
              {snippets.length} {snippets.length === 1 ? 'snippet' : 'snippets'}
            </span>
          </div>
          <p className="mt-1.5 text-[14px] leading-[1.5] font-medium text-muted-foreground">
            Say a short trigger phrase to instantly insert links, email signatures, or reusable
            text.
          </p>
        </div>

        <Button
          type="button"
          size="sm"
          onClick={handleOpenNew}
          data-testid="snippet-new-btn"
          className="h-10 gap-1.5 rounded-xl bg-gradient-to-b from-[var(--brand)] to-[var(--brand-hover)] px-4 text-[13.5px] font-semibold text-[var(--brand-foreground)] shadow-sm hover:opacity-95"
        >
          <Plus className="size-4" aria-hidden="true" />
          New Snippet
        </Button>
      </header>

      {/* Inline Expandable Create / Edit Form */}
      {isFormOpen && (
        <Card className="gap-0 rounded-2xl border-2 border-[var(--brand)] bg-card py-0 shadow-none">
          <CardContent className="p-5">
            <form onSubmit={handleFormSubmit} className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-bold tracking-wide text-[var(--brand)] uppercase">
                  {editingId !== null ? 'Edit Snippet' : 'New Snippet'}
                </span>
                <button
                  type="button"
                  onClick={resetAndCloseForm}
                  aria-label="Close snippet form"
                  className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="snippet-trigger-input"
                  className="text-[13.5px] font-semibold text-foreground"
                >
                  When I say…
                </label>
                <Input
                  id="snippet-trigger-input"
                  ref={triggerInputRef}
                  value={triggerPhrase}
                  onChange={(event) => setTriggerPhrase(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      resetAndCloseForm()
                    }
                  }}
                  placeholder="e.g. my calendar link, email sign-off, shipping address"
                  data-testid="snippet-trigger-input"
                  className="h-10 rounded-xl border-border bg-background text-[14px] font-medium shadow-none"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="snippet-expansion-input"
                    className="text-[13.5px] font-semibold text-foreground"
                  >
                    Insert…
                  </label>
                  <span className="text-[12px] font-medium text-muted-foreground">
                    {isWindowsPlatform() ? 'Ctrl+Enter to save' : '⌘↵ to save'}
                  </span>
                </div>
                <Textarea
                  id="snippet-expansion-input"
                  value={expansion}
                  onChange={(event) => setExpansion(event.target.value)}
                  onKeyDown={handleTextareaKeyDown}
                  rows={3}
                  placeholder="Text, link, signature, or multi-line message to paste…"
                  data-testid="snippet-expansion-input"
                  className="min-h-[92px] resize-y rounded-xl border-border bg-background px-3.5 py-2.5 text-[14px] leading-[1.55] font-medium shadow-none"
                />
              </div>

              {formError !== null && (
                <p className="text-[13px] font-medium text-[var(--danger)]" role="alert">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={resetAndCloseForm}
                  data-testid="snippet-cancel-btn"
                  className="h-9 rounded-xl px-4 text-[13.5px] font-medium"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!canSave}
                  data-testid="snippet-save-btn"
                  className="h-9 rounded-xl bg-gradient-to-b from-[var(--brand)] to-[var(--brand-hover)] px-4.5 text-[13.5px] font-semibold text-[var(--brand-foreground)] hover:opacity-95"
                >
                  Save Snippet
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Filter Bar when snippets exist */}
      {snippets.length > 0 && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Filter snippets…"
            aria-label="Filter snippets"
            data-testid="snippet-search-input"
            className="h-10 rounded-xl border-border bg-card pr-9 pl-10 text-[14px] font-medium shadow-none"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear snippet filter"
              className="absolute top-1/2 right-2.5 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* 2-Column Table */}
      <Card className="gap-0 overflow-hidden rounded-2xl border-border py-0 shadow-none">
        {snippets.length > 0 && (
          <>
            <div className="grid grid-cols-[minmax(150px,0.9fr)_24px_minmax(0,1.6fr)_auto] items-center gap-3 bg-muted/70 px-5 py-3 text-[12px] font-semibold tracking-wide text-muted-foreground uppercase">
              <span>When I say…</span>
              <span aria-hidden="true" />
              <span>Insert…</span>
              <span className="text-right">Uses</span>
            </div>
            <Separator />
          </>
        )}

        {isLoading && snippets.length === 0 ? (
          <div className="px-5 py-10 text-center text-[14px] font-medium text-muted-foreground">
            Loading snippets…
          </div>
        ) : snippets.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground">
              <FileText className="size-5" aria-hidden="true" />
            </div>
            <p className="text-[15px] font-semibold text-foreground">No voice snippets yet</p>
            <p className="max-w-[400px] text-[13.5px] leading-[1.55] font-medium text-muted-foreground">
              Turn short spoken triggers into booking links, email sign-offs, or addresses without
              typing them out.
            </p>
            {!isFormOpen && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleOpenNew}
                className="mt-1 h-9 gap-1.5 rounded-xl border-border px-4 text-[13.5px] font-semibold"
              >
                <Plus className="size-4" aria-hidden="true" />
                Create your first snippet
              </Button>
            )}
          </div>
        ) : filteredSnippets.length === 0 ? (
          <div className="px-5 py-10 text-center text-[14px] font-medium text-muted-foreground">
            No snippets match &ldquo;{searchQuery.trim()}&rdquo;.
          </div>
        ) : (
          <ul className="divide-y divide-border" role="list">
            {filteredSnippets.map((snippet) => {
              const isEditingRow = editingId === snippet.id && isFormOpen
              return (
                <li
                  key={snippet.id}
                  data-testid="snippet-row"
                  className={
                    isEditingRow
                      ? 'grid grid-cols-[minmax(150px,0.9fr)_24px_minmax(0,1.6fr)_auto] items-start gap-3 bg-[var(--brand-soft)]/50 px-5 py-4'
                      : 'grid grid-cols-[minmax(150px,0.9fr)_24px_minmax(0,1.6fr)_auto] items-start gap-3 px-5 py-4 transition-colors hover:bg-secondary/50'
                  }
                >
                  <div className="min-w-0 pt-0.5">
                    <p className="truncate text-[14.5px] font-semibold text-foreground">
                      {snippet.trigger_phrase}
                    </p>
                  </div>

                  <div className="flex items-center justify-center pt-1.5">
                    <ArrowRight
                      className="size-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </div>

                  <div className="min-w-0 pt-0.5">
                    <p className="line-clamp-3 break-words whitespace-pre-wrap text-[13.5px] leading-[1.55] font-medium text-muted-foreground">
                      {snippet.expansion}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      title={`Used ${snippet.use_count} times`}
                      data-testid="snippet-use-count"
                      className="inline-flex items-center rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--badge-neutral-fg)] tabular-nums"
                    >
                      {snippet.use_count}×
                    </span>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => handleStartEdit(snippet)}
                      aria-label={`Edit ${snippet.trigger_phrase}`}
                      data-testid="snippet-edit-btn"
                      className="size-7 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground"
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                    </Button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={deletingId === snippet.id}
                      onClick={() => void handleDelete(snippet.id)}
                      aria-label={`Delete ${snippet.trigger_phrase}`}
                      data-testid="snippet-delete-btn"
                      className="size-7 rounded-lg text-muted-foreground hover:bg-[var(--danger-solid)] hover:text-[var(--danger-foreground)]"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    </div>
  )
}
