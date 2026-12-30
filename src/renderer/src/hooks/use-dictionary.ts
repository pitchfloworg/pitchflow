import { useCallback } from 'react'
import useSWR from 'swr'
import type { DictionaryEntry, UpsertDictionaryInput } from '@shared/types/dictionary'
import {
  fetchDictionaryList,
  removeDictionaryEntry,
  upsertDictionaryEntry
} from '@/fetchers/dictionary'

export interface UseDictionaryResult {
  entries: DictionaryEntry[]
  data: DictionaryEntry[] | undefined
  error: unknown
  isLoading: boolean
  isValidating: boolean
  mutate: () => Promise<DictionaryEntry[] | undefined>
  upsert: (entry: UpsertDictionaryInput) => Promise<DictionaryEntry>
  remove: (id: string) => Promise<boolean>
}

export function useDictionary(): UseDictionaryResult {
  const { data, error, isLoading, isValidating, mutate } = useSWR<DictionaryEntry[]>(
    'dictionary',
    fetchDictionaryList
  )

  const upsert = useCallback(
    async (entry: UpsertDictionaryInput): Promise<DictionaryEntry> => {
      const saved = await upsertDictionaryEntry(entry)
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
      const removed = await removeDictionaryEntry(id)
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
    entries: data ?? [],
    data,
    error,
    isLoading,
    isValidating,
    mutate: revalidate,
    upsert,
    remove
  }
}
