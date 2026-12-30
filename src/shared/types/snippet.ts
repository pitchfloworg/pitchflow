export interface SnippetEntry {
  id: string
  trigger_phrase: string
  expansion: string
  use_count: number
  created_at: number
  updated_at: number
}

export interface UpsertSnippetInput {
  id?: string
  triggerPhrase: string
  expansion: string
}
