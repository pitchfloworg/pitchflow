import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { createDatabase, type PitchFlowDatabase } from '../../src/main/libs/db'
import { DEFAULT_APP_SETTINGS } from '../../src/shared/types/settings'

const openDbs: PitchFlowDatabase[] = []
const tempDirs: string[] = []

const createMemoryDb = (): PitchFlowDatabase => {
  const db = createDatabase(':memory:')
  openDbs.push(db)
  return db
}

const createTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'pitchflow-db-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (openDbs.length > 0) {
    const db = openDbs.pop()
    db?.close()
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('createDatabase (node:sqlite persistence)', () => {
  describe('plain object prototype sanitization', () => {
    it('returns Object.prototype rows for DictationRecord, DictionaryEntry, and SnippetEntry', () => {
      const db = createMemoryDb()

      const createdDictation = db.dictations.create({
        text: 'Hello PitchFlow',
        rawText: 'hello pitchflow',
        language: 'en',
        wordCount: 2,
        audioMs: 1200,
        inferenceMs: 72,
        wpm: 100,
        appBundleId: 'com.todesktop.230313mzl4w4u92',
        appName: 'Cursor',
        bpeTermsCount: 3,
        codeSpeakUsed: true,
        whisperUsed: false,
        injectMethod: 'type'
      })
      expect(Object.getPrototypeOf(createdDictation)).toBe(Object.prototype)

      const listedDictations = db.dictations.list()
      expect(listedDictations.items).toHaveLength(1)
      expect(Object.getPrototypeOf(listedDictations.items[0])).toBe(Object.prototype)

      const createdDict = db.dictionary.upsert({
        term: 'TinyASR',
        replacement: 'TinyASR',
        category: 'product'
      })
      expect(Object.getPrototypeOf(createdDict)).toBe(Object.prototype)

      const listedDict = db.dictionary.list()
      expect(listedDict).toHaveLength(1)
      expect(Object.getPrototypeOf(listedDict[0])).toBe(Object.prototype)

      const createdSnippet = db.snippets.upsert({
        triggerPhrase: 'my email',
        expansion: 'hello@pitchflow.dev'
      })
      expect(Object.getPrototypeOf(createdSnippet)).toBe(Object.prototype)

      const listedSnippets = db.snippets.list()
      expect(listedSnippets).toHaveLength(1)
      expect(Object.getPrototypeOf(listedSnippets[0])).toBe(Object.prototype)
    })
  })

  describe('dictations repository', () => {
    it('creates, searches (text & app_name), filters by language, paginates, removes, and clears', () => {
      const db = createMemoryDb()
      const baseTime = 1_750_000_000_000

      const d1 = db.dictations.create({
        text: 'Ship PitchFlow at eighty milliseconds flat.',
        rawText: 'ship pitchflow at eighty milliseconds flat',
        language: 'en',
        wordCount: 6,
        audioMs: 2400,
        inferenceMs: 74,
        wpm: 150,
        appBundleId: 'com.tinyspeck.slackmacgap',
        appName: 'Slack',
        bpeTermsCount: 2,
        codeSpeakUsed: false,
        whisperUsed: true,
        injectMethod: 'type',
        createdAt: baseTime + 1000
      })

      const d2 = db.dictations.create({
        text: 'const sample_rate = 16000',
        rawText: 'const sample rate equals 16000',
        language: 'en',
        wordCount: 4,
        audioMs: 1800,
        inferenceMs: 68,
        wpm: 133,
        appBundleId: 'com.todesktop.230313mzl4w4u92',
        appName: 'Cursor',
        bpeTermsCount: 4,
        codeSpeakUsed: true,
        whisperUsed: false,
        injectMethod: 'paste',
        createdAt: baseTime + 2000
      })

      const d3 = db.dictations.create({
        text: 'Hola mundo desde PitchFlow',
        rawText: 'hola mundo desde pitchflow',
        language: 'es',
        wordCount: 4,
        audioMs: 1600,
        inferenceMs: 80,
        wpm: 150,
        appBundleId: 'com.apple.Notes',
        appName: 'Notes',
        createdAt: baseTime + 3000
      })

      expect(d1.code_speak_used).toBe(0)
      expect(d1.whisper_used).toBe(1)
      expect(d2.code_speak_used).toBe(1)
      expect(d2.whisper_used).toBe(0)
      expect(d3.inject_method).toBe('auto')

      // Default list ordered newest first
      const all = db.dictations.list()
      expect(all.total).toBe(3)
      expect(all.hasMore).toBe(false)
      expect(all.items.map((item) => item.id)).toEqual([d3.id, d2.id, d1.id])

      // Case-insensitive LIKE search on text
      const textSearch = db.dictations.list({ search: 'PITCHFLOW' })
      expect(textSearch.total).toBe(2)
      expect(textSearch.items.map((item) => item.id)).toEqual([d3.id, d1.id])

      // Case-insensitive LIKE search on app_name
      const appSearch = db.dictations.list({ search: 'cur' })
      expect(appSearch.total).toBe(1)
      expect(appSearch.items[0]?.id).toBe(d2.id)

      // Literal underscore in LIKE search should not act as single-char wildcard
      const underscoreSearch = db.dictations.list({ search: 'sample_rate' })
      expect(underscoreSearch.total).toBe(1)
      expect(underscoreSearch.items[0]?.id).toBe(d2.id)

      // Language filter
      const spanishOnly = db.dictations.list({ language: 'es' })
      expect(spanishOnly.total).toBe(1)
      expect(spanishOnly.items[0]?.id).toBe(d3.id)

      // Pagination: limit + offset + hasMore
      const page1 = db.dictations.list({ limit: 2, offset: 0 })
      expect(page1.total).toBe(3)
      expect(page1.items.map((item) => item.id)).toEqual([d3.id, d2.id])
      expect(page1.hasMore).toBe(true)

      const page2 = db.dictations.list({ limit: 2, offset: 2 })
      expect(page2.total).toBe(3)
      expect(page2.items.map((item) => item.id)).toEqual([d1.id])
      expect(page2.hasMore).toBe(false)

      // Remove single record
      expect(db.dictations.remove(d2.id)).toBe(true)
      expect(db.dictations.remove(d2.id)).toBe(false)
      expect(db.dictations.list().total).toBe(2)

      // Clear all records
      db.dictations.clearAll()
      const afterClear = db.dictations.list()
      expect(afterClear.total).toBe(0)
      expect(afterClear.items).toEqual([])
      expect(afterClear.hasMore).toBe(false)
    })

    it('computes accurate stats for empty, normal, and slow-speech datasets', () => {
      const db = createMemoryDb()
      const now = new Date(2026, 4, 15, 14, 30, 0).getTime()
      const startOfDay = new Date(2026, 4, 15, 0, 0, 0).getTime()

      // Empty state
      expect(db.dictations.getStats(now)).toEqual({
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
      })

      // Yesterday dictation
      db.dictations.create({
        text: 'yesterday words',
        rawText: 'yesterday words',
        language: 'en',
        wordCount: 45,
        audioMs: 20_000,
        inferenceMs: 80,
        wpm: 135,
        bpeTermsCount: 2,
        createdAt: startOfDay - 5_000
      })

      // Today dictations
      db.dictations.create({
        text: 'today morning',
        rawText: 'today morning',
        language: 'en',
        wordCount: 30,
        audioMs: 10_000,
        inferenceMs: 65,
        wpm: 180,
        bpeTermsCount: 1,
        createdAt: startOfDay + 60_000
      })

      db.dictations.create({
        text: 'today afternoon',
        rawText: 'today afternoon',
        language: 'en',
        wordCount: 60,
        audioMs: 20_000,
        inferenceMs: 59,
        wpm: 180,
        bpeTermsCount: 5,
        createdAt: now - 1_000
      })

      const stats = db.dictations.getStats(now)
      // totalWords = 45 + 30 + 60 = 135
      // wordsToday = 30 + 60 = 90
      // avgLatencyMs = round((80 + 65 + 59) / 3) = round(68) = 68
      // avgWpm = round((135 + 180 + 180) / 3) = round(165) = 165
      // speedMultiplier = +(165 / 45).toFixed(1) = 3.7
      // totalAudioMs = 50_000 -> (135 / 45) * 60 - 50 = 180 - 50 = 130
      expect(stats).toEqual({
        totalWords: 135,
        wordsToday: 90,
        totalDictations: 3,
        avgLatencyMs: 68,
        avgWpm: 165,
        speedMultiplier: 3.7,
        timeSavedSeconds: 130,
        lastInferenceMs: 59,
        lastWpm: 180,
        lastBpeTermsCount: 5
      })

      // Clamps negative timeSavedSeconds to 0
      db.dictations.clearAll()
      db.dictations.create({
        text: 'slow',
        rawText: 'slow',
        language: 'en',
        wordCount: 5,
        audioMs: 30_000,
        inferenceMs: 50,
        wpm: 10,
        createdAt: now
      })
      const slowStats = db.dictations.getStats(now)
      expect(slowStats.timeSavedSeconds).toBe(0)
      expect(slowStats.speedMultiplier).toBe(0.2)
    })
  })

  describe('dictionary repository', () => {
    it('supports CRUD, duplicate term upsert, id update, and rejects empty terms', () => {
      const db = createMemoryDb()

      expect(() => db.dictionary.upsert({ term: '' })).toThrow(/empty/i)
      expect(() => db.dictionary.upsert({ term: '   ' })).toThrow(/empty/i)

      const first = db.dictionary.upsert({
        term: '  TinyASR  ',
        category: 'product'
      })
      expect(first.term).toBe('TinyASR')
      expect(first.replacement).toBeNull()
      expect(first.category).toBe('product')

      // Duplicate term upsert updates replacement & category without creating duplicate row
      const upsertedByTerm = db.dictionary.upsert({
        term: 'TinyASR',
        replacement: '  TinyASR WASM  ',
        category: 'code'
      })
      expect(upsertedByTerm.id).toBe(first.id)
      expect(upsertedByTerm.replacement).toBe('TinyASR WASM')
      expect(upsertedByTerm.category).toBe('code')
      expect(db.dictionary.list()).toHaveLength(1)

      // Update by id
      const updatedById = db.dictionary.upsert({
        id: first.id,
        term: 'PitchFlow',
        replacement: 'PitchFlow',
        category: 'product'
      })
      expect(updatedById.id).toBe(first.id)
      expect(updatedById.term).toBe('PitchFlow')

      const second = db.dictionary.upsert({
        term: 'CGEventTap',
        category: 'code'
      })

      const entries = db.dictionary.list()
      expect(entries.map((entry) => entry.id)).toEqual([second.id, first.id])

      expect(db.dictionary.remove(first.id)).toBe(true)
      expect(db.dictionary.remove(first.id)).toBe(false)
      expect(db.dictionary.list().map((entry) => entry.id)).toEqual([second.id])
    })
  })

  describe('snippets repository', () => {
    it('supports CRUD, incrementUseCount, updating existing trigger, and empty validation', () => {
      const db = createMemoryDb()

      expect(() => db.snippets.upsert({ triggerPhrase: '   ', expansion: 'hello' })).toThrow(
        /empty/i
      )
      expect(() => db.snippets.upsert({ triggerPhrase: 'sig', expansion: '  ' })).toThrow(/empty/i)

      const first = db.snippets.upsert({
        triggerPhrase: '  my calendar  ',
        expansion: '  https://cal.com/pitchflow  '
      })
      expect(first.trigger_phrase).toBe('my calendar')
      expect(first.expansion).toBe('https://cal.com/pitchflow')
      expect(first.use_count).toBe(0)

      db.snippets.incrementUseCount(first.id)
      db.snippets.incrementUseCount(first.id)

      // Upsert on same triggerPhrase updates expansion and preserves use_count
      const updatedByTrigger = db.snippets.upsert({
        triggerPhrase: 'my calendar',
        expansion: 'https://cal.com/pitchflow/30min'
      })
      expect(updatedByTrigger.id).toBe(first.id)
      expect(updatedByTrigger.expansion).toBe('https://cal.com/pitchflow/30min')
      expect(updatedByTrigger.use_count).toBe(2)

      // Update by id
      const renamedById = db.snippets.upsert({
        id: first.id,
        triggerPhrase: 'booking link',
        expansion: 'https://cal.com/pitchflow/15min'
      })
      expect(renamedById.id).toBe(first.id)
      expect(renamedById.trigger_phrase).toBe('booking link')
      expect(renamedById.use_count).toBe(2)

      const second = db.snippets.upsert({
        triggerPhrase: 'sign off',
        expansion: 'Best regards,\nPitchFlow Team'
      })

      const listed = db.snippets.list()
      expect(listed).toHaveLength(2)
      expect(listed.map((s) => s.id)).toEqual([second.id, first.id])

      expect(db.snippets.remove(first.id)).toBe(true)
      expect(db.snippets.remove(first.id)).toBe(false)
      expect(db.snippets.list()).toHaveLength(1)
    })
  })

  describe('settings & on-disk WAL persistence', () => {
    it('merges defaults, ignores corrupt/unknown settings, and persists across reopens on disk', () => {
      const dir = createTempDir()
      const dbPath = join(dir, 'nested', 'pitchflow.db')

      const db1 = createDatabase(dbPath)
      openDbs.push(db1)

      // Defaults on fresh DB
      expect(db1.settings.get()).toEqual(DEFAULT_APP_SETTINGS)

      // Partial settings update
      const updated = db1.settings.update({
        onboardingCompleted: true,
        hotkey: 'right_option',
        theme: 'dark',
        asrThreads: 2,
        preferredMicDeviceId: 'BuiltInMic'
      })

      expect(updated).toEqual({
        ...DEFAULT_APP_SETTINGS,
        onboardingCompleted: true,
        hotkey: 'right_option',
        theme: 'dark',
        asrThreads: 2,
        preferredMicDeviceId: 'BuiltInMic'
      })

      // Also persist one dictation, dictionary entry, and snippet to verify disk durability
      const dict = db1.dictations.create({
        text: 'Persisted across restart',
        rawText: 'persisted across restart',
        language: 'en',
        wordCount: 3,
        audioMs: 1100,
        inferenceMs: 62,
        wpm: 163
      })
      const term = db1.dictionary.upsert({ term: 'PitchFlow', category: 'product' })
      const snippet = db1.snippets.upsert({
        triggerPhrase: 'gh repo',
        expansion: 'https://github.com/pitchfloworg/pitchflow'
      })
      db1.close()

      // Inject corrupt JSON & unknown key directly into SQLite file and verify WAL mode
      const rawSql = new DatabaseSync(dbPath)
      const journalModeRow = rawSql.prepare('PRAGMA journal_mode;').get() as
        | Record<string, unknown>
        | undefined
      expect(String(journalModeRow?.journal_mode ?? '').toLowerCase()).toBe('wal')

      rawSql
        .prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)')
        .run('unknownFutureKey', JSON.stringify('ignored'))
      rawSql
        .prepare('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)')
        .run('soundChimes', '{corrupt-json')
      rawSql
        .prepare('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)')
        .run('asrBeamMode', JSON.stringify('not-a-valid-beam-mode'))
      rawSql.close()

      // Reopen database from the same file path
      const db2 = createDatabase(dbPath)
      openDbs.push(db2)

      const persistedSettings = db2.settings.get()
      expect(persistedSettings).toEqual({
        ...DEFAULT_APP_SETTINGS,
        onboardingCompleted: true,
        hotkey: 'right_option',
        theme: 'dark',
        asrThreads: 2,
        preferredMicDeviceId: 'BuiltInMic',
        soundChimes: DEFAULT_APP_SETTINGS.soundChimes,
        asrBeamMode: DEFAULT_APP_SETTINGS.asrBeamMode
      })
      expect('unknownFutureKey' in persistedSettings).toBe(false)

      const persistedHistory = db2.dictations.list()
      expect(persistedHistory.total).toBe(1)
      expect(persistedHistory.items[0]?.id).toBe(dict.id)
      expect(Object.getPrototypeOf(persistedHistory.items[0])).toBe(Object.prototype)

      const persistedDictionary = db2.dictionary.list()
      expect(persistedDictionary).toHaveLength(1)
      expect(persistedDictionary[0]?.id).toBe(term.id)
      expect(Object.getPrototypeOf(persistedDictionary[0])).toBe(Object.prototype)

      const persistedSnippets = db2.snippets.list()
      expect(persistedSnippets).toHaveLength(1)
      expect(persistedSnippets[0]?.id).toBe(snippet.id)
      expect(Object.getPrototypeOf(persistedSnippets[0])).toBe(Object.prototype)
    })
  })
})
