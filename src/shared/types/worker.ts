import type { BiasStrength } from './settings'

export interface WorkerInitPayload {
  wasmDir: string
  modelsDir: string
  threads: number
  defaultPackFile?: string
  enableTinyPar?: boolean
  enableTinyLid?: boolean
}

export interface WorkerStartSessionPayload {
  sessionId: string
  packFile: string
  language: string
  beam: 0 | 1
  lowCpu?: 0 | 1
  bpeTerms?: string[]
  bpeStrength?: BiasStrength
  autoDetect?: boolean
  candidateLanguages?: string[]
  installedPacksByLang?: Record<string, string>
}

export type WorkerControlRequest =
  | { type: 'init'; payload: WorkerInitPayload }
  | { type: 'warmup'; payload: { packFile: string } }
  | { type: 'start_session'; payload: WorkerStartSessionPayload }
  | { type: 'finish_session'; payload: { sessionId: string } }
  | { type: 'cancel_session'; payload: { sessionId: string } }
  | { type: 'reload_models'; payload: { modelsDir: string; packFile?: string } }
  | { type: 'shutdown' }

export interface WorkerWord {
  text: string
  start?: number
  end?: number
  join?: boolean
}

export type WorkerControlResponse =
  | {
      type: 'ready'
      payload: {
        mtEnabled: boolean
        threads: number
        loadedPack: string | null
        hasVad: boolean
        hasTinyPar: boolean
        hasTinyLid: boolean
        warmupMs: number
      }
    }
  | {
      type: 'partial'
      payload: {
        sessionId: string
        text: string
        language: string
      }
    }
  | {
      type: 'language_detected'
      payload: {
        sessionId: string
        language: string
        probability: number
      }
    }
  | {
      type: 'final'
      payload: {
        sessionId: string
        text: string
        words: WorkerWord[]
        language: string
        inferenceMs: number
        audioMs: number
      }
    }
  | {
      type: 'error'
      payload: {
        sessionId?: string
        code: string
        message: string
      }
    }
  | {
      type: 'status'
      payload: {
        loadedPack: string | null
        mtEnabled: boolean
        threads: number
        hasVad?: boolean
        hasTinyPar?: boolean
        hasTinyLid?: boolean
      }
    }

export interface AudioPortChunkMessage {
  type: 'pcm'
  sessionId?: string
  seq: number
  rms: number
  whisperActive?: boolean
  buffer: ArrayBuffer
}

export interface AudioPortEosMessage {
  type: 'eos'
  sessionId?: string
}

export type AudioPortMessage = AudioPortChunkMessage | AudioPortEosMessage
