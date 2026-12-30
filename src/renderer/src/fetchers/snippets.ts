import type { SnippetEntry, UpsertSnippetInput } from '@shared/types/snippet'

export function fetchSnippetsList(): Promise<SnippetEntry[]> {
  return window.pitchflow.snippets.list()
}

export function upsertSnippetEntry(snippet: UpsertSnippetInput): Promise<SnippetEntry> {
  return window.pitchflow.snippets.upsert(snippet)
}

export function removeSnippetEntry(id: string): Promise<boolean> {
  return window.pitchflow.snippets.remove(id)
}
