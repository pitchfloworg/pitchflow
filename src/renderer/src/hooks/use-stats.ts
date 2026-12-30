import { useCallback } from 'react'
import useSWR from 'swr'
import type { DictationStats } from '@shared/types/dictation'
import { fetchHistoryStats } from '@/fetchers/history'

export const DEFAULT_DICTATION_STATS: DictationStats = {
  totalWords: 0,
  wordsToday: 0,
  totalDictations: 0,
  avgLatencyMs: 0,
  avgWpm: 0,
  speedMultiplier: 0,
  timeSavedSeconds: 0,
  lastInferenceMs: null,
  lastWpm: null,
  lastBpeTermsCount: 0
}

export interface UseStatsResult {
  stats: DictationStats
  data: DictationStats | undefined
  error: unknown
  isLoading: boolean
  isValidating: boolean
  mutate: () => Promise<DictationStats | undefined>
}

export function useStats(): UseStatsResult {
  const { data, error, isLoading, isValidating, mutate } = useSWR<DictationStats>(
    'stats',
    fetchHistoryStats
  )

  const revalidate = useCallback(() => mutate(), [mutate])

  return {
    stats: data ?? DEFAULT_DICTATION_STATS,
    data,
    error,
    isLoading,
    isValidating,
    mutate: revalidate
  }
}
