import type {
  DictationStats,
  HistoryListQuery,
  HistoryListResponse
} from '@shared/types/dictation'

export function fetchHistoryList(query?: HistoryListQuery): Promise<HistoryListResponse> {
  return window.pitchflow.history.list(query)
}

export function fetchHistoryStats(): Promise<DictationStats> {
  return window.pitchflow.history.stats()
}

export function removeHistoryItem(id: string): Promise<boolean> {
  return window.pitchflow.history.remove(id)
}

export function clearAllHistory(): Promise<void> {
  return window.pitchflow.history.clearAll()
}

export function copyHistoryText(text: string): Promise<void> {
  return window.pitchflow.history.copy(text)
}
