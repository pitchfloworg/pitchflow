import type { DictionaryEntry, UpsertDictionaryInput } from '@shared/types/dictionary'

export function fetchDictionaryList(): Promise<DictionaryEntry[]> {
  return window.pitchflow.dictionary.list()
}

export function upsertDictionaryEntry(entry: UpsertDictionaryInput): Promise<DictionaryEntry> {
  return window.pitchflow.dictionary.upsert(entry)
}

export function removeDictionaryEntry(id: string): Promise<boolean> {
  return window.pitchflow.dictionary.remove(id)
}
