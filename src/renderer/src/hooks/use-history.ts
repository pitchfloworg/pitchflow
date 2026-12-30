import { useCallback } from 'react'
import useSWR, { useSWRConfig } from 'swr'
import type {
  DictationRecord,
  HistoryListQuery,
  HistoryListResponse
} from '@shared/types/dictation'
import {
  clearAllHistory,
  copyHistoryText,
  fetchHistoryList,
  removeHistoryItem
} from '@/fetchers/history'

type HistorySwrKey = readonly ['history', string, number, number, string]

const isHistoryOrStatsKey = (key: unknown): boolean =>
  key === 'stats' || (Array.isArray(key) && key[0] === 'history')

function fetchHistoryByKey([, search, limit, offset, language]: HistorySwrKey): Promise<HistoryListResponse> {
  return fetchHistoryList({
    search: search || undefined,
    limit,
    offset,
    language: language || undefined
  })
}

export interface UseHistoryResult {
  items: DictationRecord[]
  total: number
  hasMore: boolean
  data: HistoryListResponse | undefined
  error: unknown
  isLoading: boolean
  isValidating: boolean
  mutate: () => Promise<HistoryListResponse | undefined>
  remove: (id: string) => Promise<boolean>
  clearAll: () => Promise<void>
  copy: (text: string) => Promise<void>
}

export function useHistory(query?: HistoryListQuery): UseHistoryResult {
  const { mutate: globalMutate } = useSWRConfig()
  const key: HistorySwrKey = [
    'history',
    query?.search ?? '',
    query?.limit ?? 50,
    query?.offset ?? 0,
    query?.language ?? ''
  ]

  const { data, error, isLoading, isValidating, mutate } = useSWR<
    HistoryListResponse,
    unknown,
    HistorySwrKey
  >(key, fetchHistoryByKey)

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      const removed = await removeHistoryItem(id)
      if (removed) {
        await mutate(
          (current) => {
            if (!current) {
              return current
            }
            const nextItems = current.items.filter((item) => item.id !== id)
            return {
              ...current,
              items: nextItems,
              total: Math.max(0, current.total - 1)
            }
          },
          { revalidate: true }
        )
        await globalMutate(isHistoryOrStatsKey)
      }
      return removed
    },
    [globalMutate, mutate]
  )

  const clearAll = useCallback(async (): Promise<void> => {
    await clearAllHistory()
    await mutate({ items: [], total: 0, hasMore: false }, { revalidate: true })
    await globalMutate(isHistoryOrStatsKey)
  }, [globalMutate, mutate])

  const copy = useCallback(async (text: string): Promise<void> => {
    await copyHistoryText(text)
  }, [])

  const revalidate = useCallback(() => mutate(), [mutate])

  return {
    items: data?.items ?? [],
    total: data?.total ?? 0,
    hasMore: data?.hasMore ?? false,
    data,
    error,
    isLoading,
    isValidating,
    mutate: revalidate,
    remove,
    clearAll,
    copy
  }
}
