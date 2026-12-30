import { useCallback } from 'react'
import useSWR from 'swr'
import type { SnippetEntry, UpsertSnippetInput } from '@shared/types/snippet'
import {
  fetchSnippetsList,
  removeSnippetEntry,
  upsertSnippetEntry
} from '@/fetchers/snippets'

export interface UseSnippetsResult {
  snippets: SnippetEntry[]
  data: SnippetEntry[] | undefined
  error: unknown
  isLoading: boolean
  isValidating: boolean
  mutate: () => Promise<SnippetEntry[] | undefined>
  upsert: (snippet: UpsertSnippetInput) => Promise<SnippetEntry>
  remove: (id: string) => Promise<boolean>
}

export function useSnippets(): UseSnippetsResult {
  const { data, error, isLoading, isValidating, mutate } = useSWR<SnippetEntry[]>(
    'snippets',
    fetchSnippetsList
  )

  const upsert = useCallback(
    async (snippet: UpsertSnippetInput): Promise<SnippetEntry> => {
      const saved = await upsertSnippetEntry(snippet)
      await mutate(
        (current) => {
          const list = current ?? []
          const existingIndex = list.findIndex((item) => item.id === saved.id)
          if (existingIndex >= 0) {
            const next = [...list]
            next[existingIndex] = saved
            return next
          }
          return [saved, ...list]
        },
        { revalidate: true }
      )
      return saved
    },
    [mutate]
  )

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      const removed = await removeSnippetEntry(id)
      if (removed) {
        await mutate((current) => (current ?? []).filter((item) => item.id !== id), {
          revalidate: true
        })
      }
      return removed
    },
    [mutate]
  )

  const revalidate = useCallback(() => mutate(), [mutate])

  return {
    snippets: data ?? [],
    data,
    error,
    isLoading,
    isValidating,
    mutate: revalidate,
    upsert,
    remove
  }
}
