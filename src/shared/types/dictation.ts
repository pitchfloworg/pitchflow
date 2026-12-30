export type PillStatus =
  | 'idle'
  | 'listening'
  | 'handsfree'
  | 'processing'
  | 'injected'
  | 'copied-fallback'
  | 'error'

export interface PillStatePayload {
  status: PillStatus
  language: string
  codeSpeakActive: boolean
  whisperActive: boolean
  ghostText: string
  inferenceMs?: number
  undone?: boolean
  errorMessage?: string
  startedAt?: number
  levels?: number[]
  idleMode?: 'slim-notch' | 'hidden'
  showGhostSubtitles?: boolean
  showLatencyBadge?: boolean
}

export interface DictationRecord {
  id: string
  text: string
  raw_text: string
  language: string
  word_count: number
  audio_ms: number
  inference_ms: number
  wpm: number
  app_bundle_id: string | null
  app_name: string | null
  bpe_terms_count: number
  code_speak_used: number
  whisper_used: number
  inject_method: string
  created_at: number
}

export interface CreateDictationInput {
  id?: string
  text: string
  rawText: string
  language: string
  wordCount: number
  audioMs: number
  inferenceMs: number
  wpm: number
  appBundleId?: string | null
  appName?: string | null
  bpeTermsCount?: number
  codeSpeakUsed?: boolean
  whisperUsed?: boolean
  injectMethod?: string
  createdAt?: number
}

export interface HistoryListQuery {
  search?: string
  limit?: number
  offset?: number
  language?: string
}

export interface HistoryListResponse {
  items: DictationRecord[]
  total: number
  hasMore: boolean
}

export interface DictationStats {
  totalWords: number
  wordsToday: number
  totalDictations: number
  avgLatencyMs: number
  avgWpm: number
  speedMultiplier: number
  timeSavedSeconds: number
  lastInferenceMs: number | null
  lastWpm: number | null
  lastBpeTermsCount: number
}
