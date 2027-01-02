import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import type {
  CreateDictationInput,
  DictationRecord,
  DictationStats,
  HistoryListQuery,
  HistoryListResponse
} from '../../shared/types/dictation'
import type {
  DictionaryCategory,
  DictionaryEntry,
  UpsertDictionaryInput
} from '../../shared/types/dictionary'
import {
  DEFAULT_APP_SETTINGS,
  getDefaultHotkeyForPlatform,
  type AppSettings,
  type AsrBeamMode,
  type BiasStrength,
  type CodeSpeakMode,
  type HotkeyId,
  type InjectMode,
  type PillIdleMode,
  type PillPositionMode,
  type ThemeMode,
  type WhisperMode
} from '../../shared/types/settings'
import type { SnippetEntry, UpsertSnippetInput } from '../../shared/types/snippet'

export interface PitchFlowDatabase {
  dictations: {
    create: (input: CreateDictationInput) => DictationRecord
    list: (query?: HistoryListQuery) => HistoryListResponse
    getStats: (nowMs?: number) => DictationStats
    remove: (id: string) => boolean
    clearAll: () => void
  }
  dictionary: {
    list: () => DictionaryEntry[]
    upsert: (input: UpsertDictionaryInput) => DictionaryEntry
    remove: (id: string) => boolean
  }
  snippets: {
    list: () => SnippetEntry[]
    upsert: (input: UpsertSnippetInput) => SnippetEntry
    incrementUseCount: (id: string) => void
    remove: (id: string) => boolean
  }
  settings: {
    get: () => AppSettings
    update: (patch: Partial<AppSettings>) => AppSettings
  }
  close: () => void
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS dictations (
  id              TEXT PRIMARY KEY,
  text            TEXT NOT NULL,
  raw_text        TEXT NOT NULL,
  language        TEXT NOT NULL DEFAULT 'en',
  word_count      INTEGER NOT NULL DEFAULT 0,
  audio_ms        INTEGER NOT NULL DEFAULT 0,
  inference_ms    INTEGER NOT NULL DEFAULT 0,
  wpm             INTEGER NOT NULL DEFAULT 0,
  app_bundle_id   TEXT,
  app_name        TEXT,
  bpe_terms_count INTEGER NOT NULL DEFAULT 0,
  code_speak_used INTEGER NOT NULL DEFAULT 0,
  whisper_used    INTEGER NOT NULL DEFAULT 0,
  inject_method   TEXT NOT NULL DEFAULT 'auto',
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dictations_created_at ON dictations(created_at DESC);

CREATE TABLE IF NOT EXISTS dictionary_entries (
  id              TEXT PRIMARY KEY,
  term            TEXT NOT NULL UNIQUE,
  replacement     TEXT,
  category        TEXT NOT NULL DEFAULT 'general',
  created_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS snippets (
  id              TEXT PRIMARY KEY,
  trigger_phrase  TEXT NOT NULL UNIQUE,
  expansion       TEXT NOT NULL,
  use_count       INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key             TEXT PRIMARY KEY,
  value_json      TEXT NOT NULL
);
`

const VALID_DICTIONARY_CATEGORIES: ReadonlySet<DictionaryCategory> = new Set([
  'general',
  'person',
  'code',
  'product',
  'acronym'
])

const VALID_HOTKEYS: ReadonlySet<HotkeyId> = new Set([
  'fn',
  'right_option',
  'right_command',
  'option_space',
  'right_alt',
  'right_ctrl',
  'ctrl_win',
  'alt_space'
])

const VALID_PILL_POSITIONS: ReadonlySet<PillPositionMode> = new Set(['caret', 'bottom-center'])
const VALID_PILL_IDLE_MODES: ReadonlySet<PillIdleMode> = new Set(['slim-notch', 'hidden'])
const VALID_BIAS_STRENGTHS: ReadonlySet<BiasStrength> = new Set(['subtle', 'balanced', 'strict'])
const VALID_CODE_SPEAK_MODES: ReadonlySet<CodeSpeakMode> = new Set(['off', 'auto-ide', 'always'])
const VALID_INJECT_MODES: ReadonlySet<InjectMode> = new Set(['auto', 'paste', 'type'])
const VALID_THEMES: ReadonlySet<ThemeMode> = new Set(['light', 'dark', 'system'])
const VALID_WHISPER_MODES: ReadonlySet<WhisperMode> = new Set(['off', 'auto', 'always'])
const VALID_ASR_BEAM_MODES: ReadonlySet<AsrBeamMode> = new Set(['accurate', 'fast'])

const toPlainRow = <T>(row: Record<string, unknown>): T => ({ ...row }) as T

const escapeLikePattern = (value: string): string => value.replace(/[\\%_]/g, (ch) => `\\${ch}`)

const toNonNegativeInt = (value: number | undefined, fallback = 0): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(0, Math.round(value))
}

const normalizeCategory = (category: DictionaryCategory | undefined): DictionaryCategory => {
  if (category && VALID_DICTIONARY_CATEGORIES.has(category)) {
    return category
  }
  return 'general'
}

const isValidSettingValue = <K extends keyof AppSettings>(
  key: K,
  value: unknown
): value is AppSettings[K] => {
  switch (key) {
    case 'onboardingCompleted':
    case 'doubleTapHandsFree':
    case 'swallowTriggerKey':
    case 'autoDetectLanguage':
    case 'showGhostSubtitles':
    case 'showLatencyBadge':
    case 'stripFillerWords':
    case 'smartPunctuation':
    case 'voiceScratchThat':
    case 'appAwareBpeBiasing':
    case 'smartAirpodsMicFallback':
    case 'soundChimes':
    case 'launchAtLogin':
      return typeof value === 'boolean'
    case 'hotkey':
      return typeof value === 'string' && VALID_HOTKEYS.has(value as HotkeyId)
    case 'primaryLanguage':
      return typeof value === 'string' && value.trim().length > 0
    case 'secondaryLanguage':
      return value === null || (typeof value === 'string' && value.trim().length > 0)
    case 'asrThreads':
      return typeof value === 'number' && Number.isFinite(value) && value >= 1
    case 'asrBeamMode':
      return typeof value === 'string' && VALID_ASR_BEAM_MODES.has(value as AsrBeamMode)
    case 'pillPosition':
      return typeof value === 'string' && VALID_PILL_POSITIONS.has(value as PillPositionMode)
    case 'pillIdleMode':
      return typeof value === 'string' && VALID_PILL_IDLE_MODES.has(value as PillIdleMode)
    case 'whisperMode':
      return typeof value === 'string' && VALID_WHISPER_MODES.has(value as WhisperMode)
    case 'codeSpeakMode':
      return typeof value === 'string' && VALID_CODE_SPEAK_MODES.has(value as CodeSpeakMode)
    case 'bpeBiasStrength':
      return typeof value === 'string' && VALID_BIAS_STRENGTHS.has(value as BiasStrength)
    case 'injectMode':
      return typeof value === 'string' && VALID_INJECT_MODES.has(value as InjectMode)
    case 'preferredMicDeviceId':
      return value === null || typeof value === 'string'
    case 'theme':
      return typeof value === 'string' && VALID_THEMES.has(value as ThemeMode)
    default:
      return false
  }
}

const isKnownSettingKey = (key: string): key is keyof AppSettings =>
  Object.prototype.hasOwnProperty.call(DEFAULT_APP_SETTINGS, key)

const assignSetting = <K extends keyof AppSettings>(
  target: AppSettings,
  key: K,
  value: unknown
): void => {
  if (isValidSettingValue(key, value)) {
    target[key] = value
  }
}

interface StatsAggregateRow {
  total_words: number
  words_today: number
  total_dictations: number
  total_audio_ms: number
  avg_inference_ms: number | null
  avg_wpm: number | null
}

interface LatestDictationRow {
  inference_ms: number
  wpm: number
  bpe_terms_count: number
}

interface CountRow {
  total: number
}

interface SettingRow {
  key: string
  value_json: string
}

interface IdRow {
  id: string
}

export const createDatabase = (dbPath: string): PitchFlowDatabase => {
  const isMemory = dbPath === ':memory:'

  if (!isMemory) {
    mkdirSync(dirname(dbPath), { recursive: true })
  }

  const db = new DatabaseSync(dbPath)
  let closed = false

  if (!isMemory) {
    db.exec('PRAGMA journal_mode = WAL;')
  }
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA synchronous = NORMAL;')
  db.exec(SCHEMA_SQL)

  const runInTransaction = <T>(fn: () => T): T => {
    db.exec('BEGIN')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // Ignore rollback failure when transaction is already aborted
      }
      throw error
    }
  }

  // Dictations prepared statements
  const insertDictationStmt = db.prepare(`
    INSERT INTO dictations (
      id, text, raw_text, language, word_count, audio_ms, inference_ms, wpm,
      app_bundle_id, app_name, bpe_terms_count, code_speak_used, whisper_used,
      inject_method, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const selectDictationByIdStmt = db.prepare('SELECT * FROM dictations WHERE id = ?')
  const deleteDictationStmt = db.prepare('DELETE FROM dictations WHERE id = ?')
  const clearDictationsStmt = db.prepare('DELETE FROM dictations')
  const statsAggregateStmt = db.prepare(`
    SELECT
      COALESCE(SUM(word_count), 0) AS total_words,
      COALESCE(SUM(CASE WHEN created_at >= ? THEN word_count ELSE 0 END), 0) AS words_today,
      COUNT(*) AS total_dictations,
      COALESCE(SUM(audio_ms), 0) AS total_audio_ms,
      AVG(inference_ms) AS avg_inference_ms,
      AVG(wpm) AS avg_wpm
    FROM dictations
  `)
  const latestDictationStmt = db.prepare(`
    SELECT inference_ms, wpm, bpe_terms_count
    FROM dictations
    ORDER BY created_at DESC, rowid DESC
    LIMIT 1
  `)

  // Dictionary prepared statements
  const listDictionaryStmt = db.prepare(
    'SELECT * FROM dictionary_entries ORDER BY created_at DESC, rowid DESC'
  )
  const findDictionaryByIdStmt = db.prepare('SELECT id FROM dictionary_entries WHERE id = ?')
  const selectDictionaryByIdStmt = db.prepare('SELECT * FROM dictionary_entries WHERE id = ?')
  const selectDictionaryByTermStmt = db.prepare('SELECT * FROM dictionary_entries WHERE term = ?')
  const deleteConflictingDictionaryTermStmt = db.prepare(
    'DELETE FROM dictionary_entries WHERE term = ? AND id != ?'
  )
  const updateDictionaryByIdStmt = db.prepare(`
    UPDATE dictionary_entries
    SET term = ?, replacement = ?, category = ?
    WHERE id = ?
  `)
  const upsertDictionaryByTermStmt = db.prepare(`
    INSERT INTO dictionary_entries (id, term, replacement, category, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(term) DO UPDATE SET
      replacement = excluded.replacement,
      category = excluded.category
  `)
  const deleteDictionaryStmt = db.prepare('DELETE FROM dictionary_entries WHERE id = ?')

  // Snippets prepared statements
  const listSnippetsStmt = db.prepare(
    'SELECT * FROM snippets ORDER BY updated_at DESC, rowid DESC'
  )
  const findSnippetByIdStmt = db.prepare('SELECT id FROM snippets WHERE id = ?')
  const selectSnippetByIdStmt = db.prepare('SELECT * FROM snippets WHERE id = ?')
  const selectSnippetByTriggerStmt = db.prepare('SELECT * FROM snippets WHERE trigger_phrase = ?')
  const deleteConflictingSnippetTriggerStmt = db.prepare(
    'DELETE FROM snippets WHERE trigger_phrase = ? AND id != ?'
  )
  const updateSnippetByIdStmt = db.prepare(`
    UPDATE snippets
    SET trigger_phrase = ?, expansion = ?, updated_at = ?
    WHERE id = ?
  `)
  const upsertSnippetByTriggerStmt = db.prepare(`
    INSERT INTO snippets (id, trigger_phrase, expansion, use_count, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, ?)
    ON CONFLICT(trigger_phrase) DO UPDATE SET
      expansion = excluded.expansion,
      updated_at = excluded.updated_at
  `)
  const incrementSnippetUseCountStmt = db.prepare(`
    UPDATE snippets
    SET use_count = use_count + 1, updated_at = ?
    WHERE id = ?
  `)
  const deleteSnippetStmt = db.prepare('DELETE FROM snippets WHERE id = ?')

  // Settings prepared statements
  const listSettingsStmt = db.prepare('SELECT key, value_json FROM settings')
  const upsertSettingStmt = db.prepare(`
    INSERT INTO settings (key, value_json)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
  `)

  const getSettings = (): AppSettings => {
    const merged: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      hotkey: getDefaultHotkeyForPlatform(process.platform)
    }
    const rows = listSettingsStmt.all() as Record<string, unknown>[]
    for (const rawRow of rows) {
      const row = toPlainRow<SettingRow>(rawRow)
      if (!isKnownSettingKey(row.key)) continue
      try {
        const parsed: unknown = JSON.parse(row.value_json)
        assignSetting(merged, row.key, parsed)
      } catch {
        // Ignore corrupt JSON entries cleanly and fall back to defaults
      }
    }
    return merged
  }

  return {
    dictations: {
      create: (input: CreateDictationInput): DictationRecord => {
        const id = input.id?.trim() || randomUUID()
        const language = input.language.trim() || 'en'
        const createdAt =
          typeof input.createdAt === 'number' && Number.isFinite(input.createdAt)
            ? Math.round(input.createdAt)
            : Date.now()

        insertDictationStmt.run(
          id,
          input.text,
          input.rawText,
          language,
          toNonNegativeInt(input.wordCount),
          toNonNegativeInt(input.audioMs),
          toNonNegativeInt(input.inferenceMs),
          toNonNegativeInt(input.wpm),
          input.appBundleId ?? null,
          input.appName ?? null,
          toNonNegativeInt(input.bpeTermsCount),
          input.codeSpeakUsed ? 1 : 0,
          input.whisperUsed ? 1 : 0,
          input.injectMethod ?? 'auto',
          createdAt
        )

        const raw = selectDictationByIdStmt.get(id) as Record<string, unknown> | undefined
        if (!raw) {
          throw new Error(`Failed to load created dictation record: ${id}`)
        }
        return toPlainRow<DictationRecord>(raw)
      },

      list: (query?: HistoryListQuery): HistoryListResponse => {
        const conditions: string[] = []
        const params: SQLInputValue[] = []

        const search = query?.search?.trim()
        if (search) {
          const pattern = `%${escapeLikePattern(search)}%`
          conditions.push(
            "(LOWER(text) LIKE LOWER(?) ESCAPE '\\' OR LOWER(COALESCE(app_name, '')) LIKE LOWER(?) ESCAPE '\\')"
          )
          params.push(pattern, pattern)
        }

        const language = query?.language?.trim()
        if (language) {
          conditions.push('language = ?')
          params.push(language)
        }

        const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

        const rawLimit = query?.limit
        const limit =
          typeof rawLimit === 'number' && Number.isFinite(rawLimit)
            ? Math.max(0, Math.floor(rawLimit))
            : 50

        const rawOffset = query?.offset
        const offset =
          typeof rawOffset === 'number' && Number.isFinite(rawOffset)
            ? Math.max(0, Math.floor(rawOffset))
            : 0

        const countRaw = db
          .prepare(`SELECT COUNT(*) AS total FROM dictations ${whereClause}`)
          .get(...params) as Record<string, unknown> | undefined
        const total = countRaw ? Number(toPlainRow<CountRow>(countRaw).total) : 0

        const rows = db
          .prepare(
            `SELECT * FROM dictations ${whereClause} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`
          )
          .all(...params, limit, offset) as Record<string, unknown>[]

        const items = rows.map((row) => toPlainRow<DictationRecord>(row))
        return {
          items,
          total,
          hasMore: offset + items.length < total
        }
      },

      getStats: (nowMs?: number): DictationStats => {
        const now = new Date(
          typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now()
        )
        const startOfDayMs = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate()
        ).getTime()

        const aggRaw = statsAggregateStmt.get(startOfDayMs) as
          | Record<string, unknown>
          | undefined
        const agg = aggRaw
          ? toPlainRow<StatsAggregateRow>(aggRaw)
          : {
              total_words: 0,
              words_today: 0,
              total_dictations: 0,
              total_audio_ms: 0,
              avg_inference_ms: null,
              avg_wpm: null
            }

        const totalWords = Number(agg.total_words ?? 0)
        const wordsToday = Number(agg.words_today ?? 0)
        const totalDictations = Number(agg.total_dictations ?? 0)
        const totalAudioMs = Number(agg.total_audio_ms ?? 0)
        const avgLatencyMs =
          totalDictations > 0 && agg.avg_inference_ms !== null
            ? Math.round(Number(agg.avg_inference_ms))
            : 0
        const avgWpm =
          totalDictations > 0 && agg.avg_wpm !== null ? Math.round(Number(agg.avg_wpm)) : 0
        const speedMultiplier = avgWpm > 0 ? +(avgWpm / 45).toFixed(1) : 0
        const timeSavedSeconds = Math.max(
          0,
          Math.round((totalWords / 45) * 60 - totalAudioMs / 1000)
        )

        const latestRaw = latestDictationStmt.get() as Record<string, unknown> | undefined
        const latest = latestRaw ? toPlainRow<LatestDictationRow>(latestRaw) : null

        return {
          totalWords,
          wordsToday,
          totalDictations,
          avgLatencyMs,
          avgWpm,
          speedMultiplier,
          timeSavedSeconds,
          lastInferenceMs: latest ? Number(latest.inference_ms) : null,
          lastWpm: latest ? Number(latest.wpm) : null,
          lastBpeTermsCount: latest ? Number(latest.bpe_terms_count) : 0
        }
      },

      remove: (id: string): boolean => {
        const result = deleteDictationStmt.run(id)
        return Number(result.changes) > 0
      },

      clearAll: (): void => {
        clearDictationsStmt.run()
      }
    },

    dictionary: {
      list: (): DictionaryEntry[] => {
        const rows = listDictionaryStmt.all() as Record<string, unknown>[]
        return rows.map((row) => toPlainRow<DictionaryEntry>(row))
      },

      upsert: (input: UpsertDictionaryInput): DictionaryEntry => {
        const term = input.term.trim()
        if (!term) {
          throw new Error('Dictionary term cannot be empty')
        }

        const replacement =
          typeof input.replacement === 'string' && input.replacement.trim().length > 0
            ? input.replacement.trim()
            : null
        const category = normalizeCategory(input.category)
        const requestedId = input.id?.trim()

        return runInTransaction(() => {
          if (requestedId) {
            const existingRaw = findDictionaryByIdStmt.get(requestedId) as
              | Record<string, unknown>
              | undefined
            const existing = existingRaw ? toPlainRow<IdRow>(existingRaw) : null
            if (existing) {
              deleteConflictingDictionaryTermStmt.run(term, requestedId)
              updateDictionaryByIdStmt.run(term, replacement, category, requestedId)
              const updated = selectDictionaryByIdStmt.get(requestedId) as
                | Record<string, unknown>
                | undefined
              if (!updated) {
                throw new Error(`Failed to load updated dictionary entry: ${requestedId}`)
              }
              return toPlainRow<DictionaryEntry>(updated)
            }
          }

          const id = requestedId || randomUUID()
          const createdAt = Date.now()
          upsertDictionaryByTermStmt.run(id, term, replacement, category, createdAt)
          const saved = selectDictionaryByTermStmt.get(term) as
            | Record<string, unknown>
            | undefined
          if (!saved) {
            throw new Error(`Failed to load dictionary entry for term: ${term}`)
          }
          return toPlainRow<DictionaryEntry>(saved)
        })
      },

      remove: (id: string): boolean => {
        const result = deleteDictionaryStmt.run(id)
        return Number(result.changes) > 0
      }
    },

    snippets: {
      list: (): SnippetEntry[] => {
        const rows = listSnippetsStmt.all() as Record<string, unknown>[]
        return rows.map((row) => toPlainRow<SnippetEntry>(row))
      },

      upsert: (input: UpsertSnippetInput): SnippetEntry => {
        const triggerPhrase = input.triggerPhrase.trim()
        const expansion = input.expansion.trim()
        if (!triggerPhrase) {
          throw new Error('Snippet trigger phrase cannot be empty')
        }
        if (!expansion) {
          throw new Error('Snippet expansion cannot be empty')
        }

        const requestedId = input.id?.trim()
        const now = Date.now()

        return runInTransaction(() => {
          if (requestedId) {
            const existingRaw = findSnippetByIdStmt.get(requestedId) as
              | Record<string, unknown>
              | undefined
            const existing = existingRaw ? toPlainRow<IdRow>(existingRaw) : null
            if (existing) {
              deleteConflictingSnippetTriggerStmt.run(triggerPhrase, requestedId)
              updateSnippetByIdStmt.run(triggerPhrase, expansion, now, requestedId)
              const updated = selectSnippetByIdStmt.get(requestedId) as
                | Record<string, unknown>
                | undefined
              if (!updated) {
                throw new Error(`Failed to load updated snippet: ${requestedId}`)
              }
              return toPlainRow<SnippetEntry>(updated)
            }
          }

          const id = requestedId || randomUUID()
          upsertSnippetByTriggerStmt.run(id, triggerPhrase, expansion, now, now)
          const saved = selectSnippetByTriggerStmt.get(triggerPhrase) as
            | Record<string, unknown>
            | undefined
          if (!saved) {
            throw new Error(`Failed to load snippet for trigger: ${triggerPhrase}`)
          }
          return toPlainRow<SnippetEntry>(saved)
        })
      },

      incrementUseCount: (id: string): void => {
        incrementSnippetUseCountStmt.run(Date.now(), id)
      },

      remove: (id: string): boolean => {
        const result = deleteSnippetStmt.run(id)
        return Number(result.changes) > 0
      }
    },

    settings: {
      get: getSettings,

      update: (patch: Partial<AppSettings>): AppSettings => {
        const entries = Object.entries(patch).filter(
          ([key, value]) => isKnownSettingKey(key) && value !== undefined
        )

        if (entries.length > 0) {
          runInTransaction(() => {
            for (const [key, value] of entries) {
              upsertSettingStmt.run(key, JSON.stringify(value))
            }
          })
        }

        return getSettings()
      }
    },

    close: (): void => {
      if (closed) return
      closed = true
      db.close()
    }
  }
}
