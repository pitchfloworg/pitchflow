export type DictionaryCategory = 'general' | 'person' | 'code' | 'product' | 'acronym'

export interface DictionaryEntry {
  id: string
  term: string
  replacement: string | null
  category: DictionaryCategory
  created_at: number
}

export interface UpsertDictionaryInput {
  id?: string
  term: string
  replacement?: string | null
  category?: DictionaryCategory
}
