import { createHash } from 'node:crypto'
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import {
  SILERO_VAD_ID,
  TINYASR_HF_BASE_URL,
  TINYASR_MODEL_CATALOG,
  TINYLID_ID,
  TINYPAR_ID,
  getDownloadUrl,
  getRequiredCoreIds
} from '../../shared/constants/models'
import type {
  DownloadProgress,
  InstalledModelEntry,
  ModelCatalogEntry,
  ModelDownloadPhase,
  ModelManifest,
  ModelsStatusSnapshot
} from '../../shared/types/model'

export interface ModelManagerOptions {
  modelsDir: string
  baseUrl?: string
  catalog?: readonly ModelCatalogEntry[]
  onProgress?: (progress: DownloadProgress) => void
  progressThrottleMs?: number
}

export interface ModelManager {
  getCatalog: () => readonly ModelCatalogEntry[]
  readManifest: () => ModelManifest
  checkModelsReady: () => ModelsStatusSnapshot
  getModelPath: (id: string) => string | null
  downloadModelFile: (id: string, packIdForProgress?: string) => Promise<InstalledModelEntry>
  downloadPack: (packId: string) => Promise<ModelsStatusSnapshot>
  cancelDownload: (packId: string) => boolean
  removeModel: (id: string) => ModelsStatusSnapshot
  onProgress: (listener: (progress: DownloadProgress) => void) => () => void
}

interface ActiveDownloadRecord {
  packId: string
  currentFileId: string
  controller: AbortController
  partPaths: Set<string>
  cancelled: boolean
  lastDownloadedBytes: number
  totalBytes: number
  lastPercent: number
}

interface AggregateProgressState {
  packId: string
  completedBytes: number
  totalBytes: number
  lastPercent: number
  isFinalFile: boolean
}

const DEFAULT_PROGRESS_THROTTLE_MS = 100
const MANIFEST_FILENAME = 'manifest.json'
const MANIFEST_TMP_FILENAME = 'manifest.json.tmp'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidInstalledEntry(value: unknown): value is InstalledModelEntry {
  if (!isRecord(value)) return false
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.rawFile === 'string' &&
    value.rawFile.length > 0 &&
    typeof value.rawBytes === 'number' &&
    Number.isFinite(value.rawBytes) &&
    value.rawBytes > 0 &&
    typeof value.gzipSha256 === 'string' &&
    value.gzipSha256.length > 0 &&
    typeof value.installedAt === 'number' &&
    Number.isFinite(value.installedAt)
  )
}

function createEmptyManifest(): ModelManifest {
  return { version: 1, entries: {} }
}

function createAbortError(message = 'Model download cancelled'): Error {
  const err = new Error(message)
  err.name = 'AbortError'
  return err
}

function isAbortError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const record = err as { name?: unknown; code?: unknown }
  return record.name === 'AbortError' || record.code === 'ABORT_ERR'
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

function safeUnlink(filePath: string): void {
  try {
    if (existsSync(filePath)) {
      unlinkSync(filePath)
    }
  } catch {
    // Ignore ENOENT or already-removed files during cleanup
  }
}

function safeReplaceFile(srcPath: string, destPath: string): void {
  try {
    renameSync(srcPath, destPath)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY')) {
      copyFileSync(srcPath, destPath)
      safeUnlink(srcPath)
      return
    }
    throw err
  }
}

function isEntryValidOnDisk(modelsDir: string, entry: InstalledModelEntry): boolean {
  if (entry.rawBytes <= 0) return false
  const rawPath = join(modelsDir, entry.rawFile)
  try {
    if (!existsSync(rawPath)) return false
    const stats = statSync(rawPath)
    return stats.isFile() && stats.size === entry.rawBytes
  } catch {
    return false
  }
}

function computeMonotonicPercent(
  completedBytes: number,
  fileProgressFraction: number,
  fileGzipBytes: number,
  totalBytes: number,
  lastPercent: number,
  capAt99: boolean
): number {
  if (totalBytes <= 0) return capAt99 ? Math.min(99, lastPercent) : 100
  const effectiveBytes = completedBytes + Math.max(0, Math.min(1, fileProgressFraction)) * fileGzipBytes
  const raw = Math.round((effectiveBytes / totalBytes) * 100)
  const bounded = capAt99 ? Math.min(99, Math.max(0, raw)) : Math.min(100, Math.max(0, raw))
  return Math.max(lastPercent, bounded)
}

export const createModelManager = (options: ModelManagerOptions): ModelManager => {
  const modelsDir = options.modelsDir
  const baseUrl = options.baseUrl ?? TINYASR_HF_BASE_URL
  const catalog: readonly ModelCatalogEntry[] = options.catalog ?? TINYASR_MODEL_CATALOG
  const progressThrottleMs = options.progressThrottleMs ?? DEFAULT_PROGRESS_THROTTLE_MS

  const catalogById = new Map<string, ModelCatalogEntry>()
  for (const entry of catalog) {
    catalogById.set(entry.id, entry)
  }

  const listeners = new Set<(progress: DownloadProgress) => void>()
  if (options.onProgress) {
    listeners.add(options.onProgress)
  }

  const activeControllers = new Map<string, ActiveDownloadRecord>()
  const inFlightFiles = new Map<string, { promise: Promise<InstalledModelEntry>; record: ActiveDownloadRecord }>()
  const inFlightPacks = new Map<string, Promise<ModelsStatusSnapshot>>()
  const activeDownloadIds = new Set<string>()

  const manifestPath = join(modelsDir, MANIFEST_FILENAME)
  const manifestTmpPath = join(modelsDir, MANIFEST_TMP_FILENAME)

  const emitProgress = (progress: DownloadProgress): void => {
    for (const listener of listeners) {
      try {
        listener(progress)
      } catch {
        // Never allow a progress listener failure to break downloads
      }
    }
  }

  const ensureModelsDir = (): void => {
    mkdirSync(modelsDir, { recursive: true })
  }

  const readManifest = (): ModelManifest => {
    if (!existsSync(manifestPath)) {
      return createEmptyManifest()
    }
    try {
      const raw = readFileSync(manifestPath, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.entries)) {
        return createEmptyManifest()
      }
      const entries: Record<string, InstalledModelEntry> = {}
      for (const [key, value] of Object.entries(parsed.entries)) {
        if (isValidInstalledEntry(value) && value.id === key) {
          entries[key] = value
        }
      }
      return { version: 1, entries }
    } catch {
      return createEmptyManifest()
    }
  }

  const writeManifestAtomic = (manifest: ModelManifest): void => {
    ensureModelsDir()
    const payload = `${JSON.stringify(manifest, null, 2)}\n`
    writeFileSync(manifestTmpPath, payload, 'utf8')
    safeReplaceFile(manifestTmpPath, manifestPath)
  }

  const upsertManifestEntry = (entry: InstalledModelEntry): void => {
    const manifest = readManifest()
    manifest.entries[entry.id] = entry
    writeManifestAtomic(manifest)
  }

  const deleteManifestEntry = (id: string): void => {
    const manifest = readManifest()
    if (id in manifest.entries) {
      delete manifest.entries[id]
      writeManifestAtomic(manifest)
    }
  }

  const getModelPath = (id: string): string | null => {
    const manifest = readManifest()
    const entry = manifest.entries[id]
    if (!entry) return null
    if (!isEntryValidOnDisk(modelsDir, entry)) return null
    return join(modelsDir, entry.rawFile)
  }

  const checkModelsReady = (): ModelsStatusSnapshot => {
    const manifest = readManifest()
    const installed: InstalledModelEntry[] = []
    const validIds = new Set<string>()
    let totalDiskBytes = 0
    let hasAnyAsrPack = false

    for (const entry of Object.values(manifest.entries)) {
      if (!isEntryValidOnDisk(modelsDir, entry)) continue
      installed.push(entry)
      validIds.add(entry.id)
      totalDiskBytes += entry.rawBytes

      const catalogEntry = catalogById.get(entry.id)
      if (catalogEntry ? catalogEntry.kind === 'asr' : entry.rawFile.endsWith('.tzf')) {
        hasAnyAsrPack = true
      }
    }

    const coreReady = validIds.has(SILERO_VAD_ID) && validIds.has(TINYPAR_ID)
    const hasTinyLid = validIds.has(TINYLID_ID)
    const ready = coreReady && hasAnyAsrPack

    return {
      ready,
      coreReady,
      hasAnyAsrPack,
      hasTinyLid,
      installedIds: installed.map((e) => e.id),
      installed,
      totalDiskBytes,
      activeDownloads: Array.from(activeDownloadIds)
    }
  }

  const registerControllerKey = (key: string, record: ActiveDownloadRecord): void => {
    activeControllers.set(key, record)
  }

  const unregisterControllerKey = (key: string, record: ActiveDownloadRecord): void => {
    if (activeControllers.get(key) === record) {
      activeControllers.delete(key)
    }
  }

  const downloadFileInternal = (
    entry: ModelCatalogEntry,
    packId: string,
    record: ActiveDownloadRecord,
    aggregate: AggregateProgressState,
    trackFileActiveId: boolean
  ): Promise<InstalledModelEntry> => {
    const existing = inFlightFiles.get(entry.id)
    if (existing) {
      registerControllerKey(packId, existing.record)
      return existing.promise
    }

    const gzPart = join(modelsDir, `${entry.rawFile}.gz.part`)
    const rawPart = join(modelsDir, `${entry.rawFile}.part`)
    const rawDest = join(modelsDir, entry.rawFile)

    record.currentFileId = entry.id
    record.partPaths.add(gzPart)
    record.partPaths.add(rawPart)
    registerControllerKey(entry.id, record)
    registerControllerKey(packId, record)
    if (trackFileActiveId) {
      activeDownloadIds.add(packId)
    }

    const emitFilePhase = (
      phase: ModelDownloadPhase,
      fileDownloadedBytes: number,
      fileFraction: number,
      speedBps: number,
      error?: string
    ): void => {
      const capAt99 = phase !== 'ready'
      const percent =
        phase === 'ready'
          ? 100
          : computeMonotonicPercent(
              aggregate.completedBytes,
              fileFraction,
              entry.gzipBytes,
              aggregate.totalBytes,
              aggregate.lastPercent,
              capAt99
            )
      aggregate.lastPercent = percent
      const overallDownloaded = Math.min(
        aggregate.totalBytes,
        aggregate.completedBytes + fileDownloadedBytes
      )
      record.lastDownloadedBytes = overallDownloaded
      record.lastPercent = percent

      const payload: DownloadProgress = {
        packId,
        fileId: entry.id,
        phase,
        downloadedBytes: phase === 'ready' ? aggregate.totalBytes : overallDownloaded,
        totalBytes: aggregate.totalBytes,
        speedBps,
        percent
      }
      if (error !== undefined) {
        payload.error = error
      }
      emitProgress(payload)
    }

    const run = async (): Promise<InstalledModelEntry> => {
      ensureModelsDir()
      safeUnlink(gzPart)
      safeUnlink(rawPart)

      const { signal } = record.controller
      const url = getDownloadUrl(entry, baseUrl)

      try {
        if (signal.aborted) {
          throw createAbortError()
        }

        const response = await fetch(url, { signal })
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} while downloading ${entry.gzFile} from ${url}`)
        }
        if (!response.body) {
          throw new Error(`Empty response body while downloading ${entry.gzFile} from ${url}`)
        }

        const hash = createHash('sha256')
        let downloadedBytes = 0
        const startedAt = Date.now()
        let lastEmitAt = 0
        let emittedDownloading = false

        const bodyStream = response.body
        async function* streamAndHash(): AsyncGenerator<Uint8Array> {
          const reader = bodyStream.getReader()
          const onAbort = (): void => {
            void reader.cancel().catch(() => undefined)
          }
          if (signal.aborted) {
            onAbort()
            throw createAbortError()
          }
          signal.addEventListener('abort', onAbort, { once: true })
          try {
            while (true) {
              if (signal.aborted) {
                throw createAbortError()
              }
              const { done, value } = await reader.read()
              if (done) break
              if (!value || value.byteLength === 0) continue

              hash.update(value)
              downloadedBytes += value.byteLength

              const now = Date.now()
              if (!emittedDownloading || now - lastEmitAt >= progressThrottleMs) {
                emittedDownloading = true
                lastEmitAt = now
                const elapsedSec = Math.max(0.001, (now - startedAt) / 1000)
                const speedBps = Math.round(downloadedBytes / elapsedSec)
                const fileFrac = entry.gzipBytes > 0 ? Math.min(1, downloadedBytes / entry.gzipBytes) * 0.9 : 0.9
                emitFilePhase('downloading', downloadedBytes, fileFrac, speedBps)
              }

              yield value
            }
          } finally {
            signal.removeEventListener('abort', onAbort)
            try {
              reader.releaseLock()
            } catch {
              // Ignore if stream was already released/errored
            }
          }
        }

        await pipeline(Readable.from(streamAndHash()), createWriteStream(gzPart), { signal })

        if (signal.aborted) {
          throw createAbortError()
        }

        if (!emittedDownloading) {
          const elapsedSec = Math.max(0.001, (Date.now() - startedAt) / 1000)
          emitFilePhase('downloading', downloadedBytes, 0.9, Math.round(downloadedBytes / elapsedSec))
        }

        // Verification phase
        emitFilePhase('verifying', downloadedBytes, 0.94, 0)

        if (downloadedBytes !== entry.gzipBytes) {
          throw new Error(
            `Byte size mismatch for ${entry.gzFile}: expected ${entry.gzipBytes} bytes, received ${downloadedBytes} bytes`
          )
        }

        const actualSha256 = hash.digest('hex')
        if (actualSha256 !== entry.sha256.toLowerCase()) {
          throw new Error(
            `SHA-256 checksum mismatch for ${entry.gzFile}: expected ${entry.sha256.toLowerCase()}, got ${actualSha256}`
          )
        }

        if (signal.aborted) {
          throw createAbortError()
        }

        // Extraction phase (stream gunzip -> rawPart)
        emitFilePhase('extracting', downloadedBytes, 0.98, 0)

        await pipeline(createReadStream(gzPart), createGunzip(), createWriteStream(rawPart), {
          signal
        })

        if (signal.aborted) {
          throw createAbortError()
        }

        // Atomic install + manifest update
        safeReplaceFile(rawPart, rawDest)
        safeUnlink(gzPart)

        const rawBytes = statSync(rawDest).size
        const installedEntry: InstalledModelEntry = {
          id: entry.id,
          rawFile: entry.rawFile,
          rawBytes,
          gzipSha256: entry.sha256.toLowerCase(),
          installedAt: Date.now()
        }
        upsertManifestEntry(installedEntry)

        if (aggregate.isFinalFile) {
          activeDownloadIds.delete(packId)
          emitFilePhase('ready', entry.gzipBytes, 1, 0)
        } else {
          aggregate.completedBytes += entry.gzipBytes
          aggregate.lastPercent = computeMonotonicPercent(
            aggregate.completedBytes,
            0,
            0,
            aggregate.totalBytes,
            aggregate.lastPercent,
            true
          )
          record.lastDownloadedBytes = aggregate.completedBytes
          record.lastPercent = aggregate.lastPercent
        }

        return installedEntry
      } catch (err) {
        safeUnlink(gzPart)
        safeUnlink(rawPart)

        if (signal.aborted || isAbortError(err)) {
          if (!record.cancelled) {
            record.cancelled = true
            emitProgress({
              packId,
              fileId: entry.id,
              phase: 'cancelled',
              downloadedBytes: record.lastDownloadedBytes,
              totalBytes: aggregate.totalBytes,
              speedBps: 0,
              percent: record.lastPercent
            })
          }
          throw isAbortError(err) ? err : createAbortError()
        }

        const message = getErrorMessage(err)
        emitProgress({
          packId,
          fileId: entry.id,
          phase: 'error',
          downloadedBytes: record.lastDownloadedBytes,
          totalBytes: aggregate.totalBytes,
          speedBps: 0,
          percent: record.lastPercent,
          error: message
        })
        throw err
      } finally {
        safeUnlink(gzPart)
        safeUnlink(rawPart)
        record.partPaths.delete(gzPart)
        record.partPaths.delete(rawPart)
        inFlightFiles.delete(entry.id)
        unregisterControllerKey(entry.id, record)
        if (trackFileActiveId) {
          unregisterControllerKey(packId, record)
          activeDownloadIds.delete(packId)
        }
      }
    }

    const promise = run()
    inFlightFiles.set(entry.id, { promise, record })
    return promise
  }

  const downloadModelFile = (
    id: string,
    packIdForProgress?: string
  ): Promise<InstalledModelEntry> => {
    const entry = catalogById.get(id)
    if (!entry) {
      return Promise.reject(new Error(`Unknown model ID: ${id}`))
    }

    const packId = packIdForProgress ?? id
    const existing = inFlightFiles.get(id)
    if (existing) {
      registerControllerKey(packId, existing.record)
      return existing.promise
    }

    const record: ActiveDownloadRecord = {
      packId,
      currentFileId: entry.id,
      controller: new AbortController(),
      partPaths: new Set<string>(),
      cancelled: false,
      lastDownloadedBytes: 0,
      totalBytes: entry.gzipBytes,
      lastPercent: 0
    }

    const aggregate: AggregateProgressState = {
      packId,
      completedBytes: 0,
      totalBytes: entry.gzipBytes,
      lastPercent: 0,
      isFinalFile: true
    }

    return downloadFileInternal(entry, packId, record, aggregate, true)
  }

  const downloadPack = (packId: string): Promise<ModelsStatusSnapshot> => {
    const packEntry = catalogById.get(packId)
    if (!packEntry) {
      return Promise.reject(new Error(`Unknown model pack ID: ${packId}`))
    }

    const existingPack = inFlightPacks.get(packId)
    if (existingPack) {
      return existingPack
    }

    const queue: ModelCatalogEntry[] = []
    if (packEntry.kind === 'asr') {
      for (const coreId of getRequiredCoreIds()) {
        if (getModelPath(coreId) !== null) continue
        const coreEntry = catalogById.get(coreId)
        if (!coreEntry) {
          if (coreId === TINYLID_ID) continue
          return Promise.reject(new Error(`Required core model missing from catalog: ${coreId}`))
        }
        queue.push(coreEntry)
      }
    }

    if (getModelPath(packEntry.id) === null) {
      queue.push(packEntry)
    }

    if (queue.length === 0) {
      emitProgress({
        packId,
        fileId: packEntry.id,
        phase: 'ready',
        downloadedBytes: packEntry.gzipBytes,
        totalBytes: packEntry.gzipBytes,
        speedBps: 0,
        percent: 100
      })
      return Promise.resolve(checkModelsReady())
    }

    const totalBytes = queue.reduce((sum, item) => sum + item.gzipBytes, 0)
    const record: ActiveDownloadRecord = {
      packId,
      currentFileId: queue[0].id,
      controller: new AbortController(),
      partPaths: new Set<string>(),
      cancelled: false,
      lastDownloadedBytes: 0,
      totalBytes,
      lastPercent: 0
    }

    const aggregate: AggregateProgressState = {
      packId,
      completedBytes: 0,
      totalBytes,
      lastPercent: 0,
      isFinalFile: false
    }

    registerControllerKey(packId, record)
    activeDownloadIds.add(packId)

    const runPack = async (): Promise<ModelsStatusSnapshot> => {
      try {
        for (let i = 0; i < queue.length; i += 1) {
          if (record.controller.signal.aborted) {
            throw createAbortError()
          }
          const item = queue[i]
          const wasAlreadyInFlight = inFlightFiles.has(item.id)
          aggregate.isFinalFile = i === queue.length - 1
          await downloadFileInternal(item, packId, record, aggregate, false)
          if (wasAlreadyInFlight) {
            aggregate.completedBytes += item.gzipBytes
            if (aggregate.isFinalFile) {
              emitProgress({
                packId,
                fileId: item.id,
                phase: 'ready',
                downloadedBytes: aggregate.totalBytes,
                totalBytes: aggregate.totalBytes,
                speedBps: 0,
                percent: 100
              })
            }
          }
        }
        activeDownloadIds.delete(packId)
        unregisterControllerKey(packId, record)
        inFlightPacks.delete(packId)
        return checkModelsReady()
      } finally {
        for (const partPath of record.partPaths) {
          safeUnlink(partPath)
        }
        record.partPaths.clear()
        unregisterControllerKey(packId, record)
        activeDownloadIds.delete(packId)
        inFlightPacks.delete(packId)
      }
    }

    const promise = runPack()
    inFlightPacks.set(packId, promise)
    return promise
  }

  const cancelDownload = (packId: string): boolean => {
    const record = activeControllers.get(packId)
    if (!record) return false

    const alreadyCancelled = record.cancelled
    record.cancelled = true
    record.controller.abort()

    for (const partPath of record.partPaths) {
      safeUnlink(partPath)
    }

    if (!alreadyCancelled) {
      emitProgress({
        packId: record.packId,
        fileId: record.currentFileId,
        phase: 'cancelled',
        downloadedBytes: record.lastDownloadedBytes,
        totalBytes: record.totalBytes,
        speedBps: 0,
        percent: record.lastPercent
      })
    }

    return true
  }

  const removeModel = (id: string): ModelsStatusSnapshot => {
    cancelDownload(id)

    const manifest = readManifest()
    const installedEntry = manifest.entries[id]
    const catalogEntry = catalogById.get(id)
    const rawFile = installedEntry?.rawFile ?? catalogEntry?.rawFile

    if (rawFile) {
      safeUnlink(join(modelsDir, rawFile))
      safeUnlink(join(modelsDir, `${rawFile}.part`))
      safeUnlink(join(modelsDir, `${rawFile}.gz.part`))
    }

    deleteManifestEntry(id)
    return checkModelsReady()
  }

  const onProgress = (listener: (progress: DownloadProgress) => void): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  return {
    getCatalog: () => catalog,
    readManifest,
    checkModelsReady,
    getModelPath,
    downloadModelFile,
    downloadPack,
    cancelDownload,
    removeModel,
    onProgress
  }
}
