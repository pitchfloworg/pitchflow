export type ModelKind = 'aux' | 'asr'

export interface ModelCatalogEntry {
  id: string
  kind: ModelKind
  gzFile: string
  rawFile: string
  label: string
  description: string
  languages: readonly string[]
  gzipBytes: number
  sha256: string
  required?: boolean
  featured?: boolean
  isDefaultPack?: boolean
}

export interface InstalledModelEntry {
  id: string
  rawFile: string
  rawBytes: number
  gzipSha256: string
  installedAt: number
}

export interface ModelManifest {
  version: 1
  entries: Record<string, InstalledModelEntry>
}

export type ModelDownloadPhase =
  | 'queued'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'ready'
  | 'cancelled'
  | 'error'

export interface DownloadProgress {
  packId: string
  fileId: string
  phase: ModelDownloadPhase
  downloadedBytes: number
  totalBytes: number
  speedBps: number
  percent: number
  error?: string
}

export interface ModelsStatusSnapshot {
  ready: boolean
  coreReady: boolean
  hasAnyAsrPack: boolean
  hasTinyLid: boolean
  installedIds: string[]
  installed: InstalledModelEntry[]
  totalDiskBytes: number
  activeDownloads: string[]
}
