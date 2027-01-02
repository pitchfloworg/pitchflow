import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createModelManager } from '../../src/main/libs/model-manager'
import {
  ASR_LANGUAGE_PACKS,
  CORE_AUX_MODELS,
  DEFAULT_ASR_PACK_ID,
  SILERO_VAD_ID,
  TINYASR_HF_BASE_URL,
  TINYASR_MODEL_CATALOG,
  TINYLID_ID,
  TINYPAR_ID,
  findPackForLanguage,
  getDownloadUrl,
  getModelById,
  getRequiredCoreIds
} from '../../src/shared/constants/models'
import type { DownloadProgress, ModelCatalogEntry } from '../../src/shared/types/model'

interface MockAsset {
  raw: Buffer
  gz: Buffer
  sha256: string
}

interface TestServer {
  server: Server
  baseUrl: string
  close: () => Promise<void>
}

function makeAsset(seed: string, repeatCount: number): MockAsset {
  const raw = Buffer.from(`${seed}:${'pitchflow-offline-asr-weights-'.repeat(repeatCount)}`, 'utf8')
  const gz = gzipSync(raw)
  const sha256 = createHash('sha256').update(gz).digest('hex')
  return { raw, gz, sha256 }
}

function createMockFixtures(): {
  assets: Record<string, MockAsset>
  catalog: ModelCatalogEntry[]
} {
  const vad = makeAsset('silero_vad', 400)
  const par = makeAsset('tinypar', 300)
  const asr = makeAsset('en-es-it-pt', 2500)
  const lid = makeAsset('tinylid', 600)

  const assets: Record<string, MockAsset> = {
    'silero_vad.onnx.gz': vad,
    'tinypar.tpar.gz': par,
    'en-es-it-pt.tzf.gz': asr,
    'tinylid.bin.gz': lid
  }

  const catalog: ModelCatalogEntry[] = [
    {
      id: SILERO_VAD_ID,
      kind: 'aux',
      gzFile: 'silero_vad.onnx.gz',
      rawFile: 'silero_vad.onnx',
      label: 'Silero VAD',
      description: 'Voice Activity Detection',
      languages: [],
      gzipBytes: vad.gz.byteLength,
      sha256: vad.sha256,
      required: true
    },
    {
      id: TINYPAR_ID,
      kind: 'aux',
      gzFile: 'tinypar.tpar.gz',
      rawFile: 'tinypar.tpar',
      label: 'TinyPar',
      description: 'Paragraph formatter',
      languages: [],
      gzipBytes: par.gz.byteLength,
      sha256: par.sha256,
      required: true
    },
    {
      id: TINYLID_ID,
      kind: 'aux',
      gzFile: 'tinylid.bin.gz',
      rawFile: 'tinylid.bin',
      label: 'TinyLID',
      description: 'Spoken language identification',
      languages: [],
      gzipBytes: lid.gz.byteLength,
      sha256: lid.sha256,
      required: false
    },
    {
      id: DEFAULT_ASR_PACK_ID,
      kind: 'asr',
      gzFile: 'en-es-it-pt.tzf.gz',
      rawFile: 'en-es-it-pt.tzf',
      label: 'English + Romance',
      description: 'English, Spanish, Italian, Portuguese',
      languages: ['en', 'es', 'it', 'pt'],
      gzipBytes: asr.gz.byteLength,
      sha256: asr.sha256,
      featured: true,
      isDefaultPack: true
    }
  ]

  return { assets, catalog }
}

async function startTestServer(
  handler: (req: IncomingMessage, res: ServerResponse) => void
): Promise<TestServer> {
  const server = createServer(handler)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address() as AddressInfo
  const baseUrl = `http://127.0.0.1:${address.port}/models`

  const close = async (): Promise<void> => {
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }

  return { server, baseUrl, close }
}

function listPartFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((name) => name.endsWith('.part') || name.endsWith('.tmp'))
}

describe('createModelManager', () => {
  let modelsDir: string
  let activeServers: TestServer[]

  beforeEach(() => {
    modelsDir = mkdtempSync(join(tmpdir(), 'pitchflow-models-test-'))
    activeServers = []
  })

  afterEach(async () => {
    for (const srv of activeServers) {
      await srv.close()
    }
    activeServers = []
    rmSync(modelsDir, { recursive: true, force: true })
  })

  it('downloads required core aux models + ASR pack atomically, emits full lifecycle phases, and works offline after server closes', async () => {
    const { assets, catalog } = createMockFixtures()

    const srv = await startTestServer((req, res) => {
      const fileName = (req.url ?? '').split('/').pop() ?? ''
      const asset = assets[fileName]
      if (!asset) {
        res.statusCode = 404
        res.end('Not found')
        return
      }
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/octet-stream')
      res.setHeader('Content-Length', String(asset.gz.byteLength))
      res.end(asset.gz)
    })
    activeServers.push(srv)

    const events: DownloadProgress[] = []
    const manager = createModelManager({
      modelsDir,
      baseUrl: srv.baseUrl,
      catalog,
      progressThrottleMs: 0
    })
    const unsubscribe = manager.onProgress((p) => {
      events.push(p)
    })

    const initial = manager.checkModelsReady()
    expect(initial.ready).toBe(false)
    expect(initial.coreReady).toBe(false)
    expect(initial.hasAnyAsrPack).toBe(false)
    expect(initial.installedIds).toEqual([])

    const snapshot = await manager.downloadPack(DEFAULT_ASR_PACK_ID)
    unsubscribe()

    expect(snapshot.ready).toBe(true)
    expect(snapshot.coreReady).toBe(true)
    expect(snapshot.hasAnyAsrPack).toBe(true)
    expect(snapshot.hasTinyLid).toBe(true)
    expect(snapshot.activeDownloads).toEqual([])
    expect(new Set(snapshot.installedIds)).toEqual(
      new Set([SILERO_VAD_ID, TINYPAR_ID, TINYLID_ID, DEFAULT_ASR_PACK_ID])
    )

    // Verify lifecycle phases and monotonic percent 0 -> 100
    const phases = events.map((e) => e.phase)
    expect(phases).toContain('downloading')
    expect(phases).toContain('verifying')
    expect(phases).toContain('extracting')
    expect(phases[phases.length - 1]).toBe('ready')
    expect(events[events.length - 1]?.percent).toBe(100)

    const firstDownloading = phases.indexOf('downloading')
    const firstVerifying = phases.indexOf('verifying')
    const firstExtracting = phases.indexOf('extracting')
    const readyIdx = phases.indexOf('ready')
    expect(firstDownloading).toBeLessThan(firstVerifying)
    expect(firstVerifying).toBeLessThan(firstExtracting)
    expect(firstExtracting).toBeLessThan(readyIdx)

    for (let i = 1; i < events.length; i += 1) {
      expect(events[i].packId).toBe(DEFAULT_ASR_PACK_ID)
      expect(events[i].percent).toBeGreaterThanOrEqual(events[i - 1].percent)
    }

    // Verify exact uncompressed bytes on disk
    const vadPath = manager.getModelPath(SILERO_VAD_ID)
    const parPath = manager.getModelPath(TINYPAR_ID)
    const lidPath = manager.getModelPath(TINYLID_ID)
    const asrPath = manager.getModelPath(DEFAULT_ASR_PACK_ID)
    expect(vadPath).toBe(join(modelsDir, 'silero_vad.onnx'))
    expect(parPath).toBe(join(modelsDir, 'tinypar.tpar'))
    expect(lidPath).toBe(join(modelsDir, 'tinylid.bin'))
    expect(asrPath).toBe(join(modelsDir, 'en-es-it-pt.tzf'))

    expect(readFileSync(vadPath!)).toEqual(assets['silero_vad.onnx.gz'].raw)
    expect(readFileSync(parPath!)).toEqual(assets['tinypar.tpar.gz'].raw)
    expect(readFileSync(lidPath!)).toEqual(assets['tinylid.bin.gz'].raw)
    expect(readFileSync(asrPath!)).toEqual(assets['en-es-it-pt.tzf.gz'].raw)

    // Verify manifest.json and ZERO leftover .part/.tmp files
    const manifest = manager.readManifest()
    expect(manifest.version).toBe(1)
    expect(Object.keys(manifest.entries).sort()).toEqual(
      [DEFAULT_ASR_PACK_ID, SILERO_VAD_ID, TINYLID_ID, TINYPAR_ID].sort()
    )
    expect(listPartFiles(modelsDir)).toEqual([])

    // Shut down server completely and verify checkModelsReady() works 100% offline
    await srv.close()
    activeServers = []

    const offlineManager = createModelManager({
      modelsDir,
      baseUrl: 'http://127.0.0.1:1/unreachable',
      catalog
    })
    const offlineSnapshot = offlineManager.checkModelsReady()
    expect(offlineSnapshot.ready).toBe(true)
    expect(offlineSnapshot.coreReady).toBe(true)
    expect(offlineSnapshot.hasAnyAsrPack).toBe(true)
    expect(offlineSnapshot.totalDiskBytes).toBe(
      assets['silero_vad.onnx.gz'].raw.byteLength +
        assets['tinypar.tpar.gz'].raw.byteLength +
        assets['tinylid.bin.gz'].raw.byteLength +
        assets['en-es-it-pt.tzf.gz'].raw.byteLength
    )
  })

  it('rejects cleanly on SHA-256 mismatch, removes all .part files, and leaves ready=false', async () => {
    const { assets, catalog } = createMockFixtures()
    const badCatalog = catalog.map((entry) =>
      entry.id === SILERO_VAD_ID
        ? { ...entry, sha256: '0'.repeat(64) }
        : entry
    )

    const srv = await startTestServer((req, res) => {
      const fileName = (req.url ?? '').split('/').pop() ?? ''
      const asset = assets[fileName]
      if (!asset) {
        res.statusCode = 404
        res.end()
        return
      }
      res.statusCode = 200
      res.end(asset.gz)
    })
    activeServers.push(srv)

    const events: DownloadProgress[] = []
    const manager = createModelManager({
      modelsDir,
      baseUrl: srv.baseUrl,
      catalog: badCatalog,
      onProgress: (p) => events.push(p),
      progressThrottleMs: 0
    })

    await expect(manager.downloadPack(DEFAULT_ASR_PACK_ID)).rejects.toThrow(/SHA-256/i)

    expect(events.some((e) => e.phase === 'verifying')).toBe(true)
    expect(events[events.length - 1]?.phase).toBe('error')
    expect(listPartFiles(modelsDir)).toEqual([])
    expect(existsSync(join(modelsDir, 'silero_vad.onnx'))).toBe(false)

    const status = manager.checkModelsReady()
    expect(status.ready).toBe(false)
    expect(status.coreReady).toBe(false)
    expect(status.activeDownloads).toEqual([])
  })

  it('rejects cleanly on byte-size mismatch with zero leftover .part files', async () => {
    const { assets, catalog } = createMockFixtures()
    const badSizeCatalog = catalog.map((entry) =>
      entry.id === SILERO_VAD_ID
        ? { ...entry, gzipBytes: entry.gzipBytes + 512 }
        : entry
    )

    const srv = await startTestServer((req, res) => {
      const fileName = (req.url ?? '').split('/').pop() ?? ''
      const asset = assets[fileName]
      if (!asset) {
        res.statusCode = 404
        res.end()
        return
      }
      res.statusCode = 200
      res.end(asset.gz)
    })
    activeServers.push(srv)

    const events: DownloadProgress[] = []
    const manager = createModelManager({
      modelsDir,
      baseUrl: srv.baseUrl,
      catalog: badSizeCatalog,
      onProgress: (p) => events.push(p),
      progressThrottleMs: 0
    })

    await expect(manager.downloadModelFile(SILERO_VAD_ID)).rejects.toThrow(/size mismatch/i)

    expect(events[events.length - 1]?.phase).toBe('error')
    expect(listPartFiles(modelsDir)).toEqual([])
    expect(existsSync(join(modelsDir, 'silero_vad.onnx'))).toBe(false)
    expect(manager.checkModelsReady().ready).toBe(false)
  })

  it('aborts mid-flight cleanly on cancelDownload and leaves zero .part files', async () => {
    const { assets, catalog } = createMockFixtures()
    const openTimers = new Set<ReturnType<typeof setTimeout>>()

    const srv = await startTestServer((req, res) => {
      const fileName = (req.url ?? '').split('/').pop() ?? ''
      const asset = assets[fileName]
      if (!asset) {
        res.statusCode = 404
        res.end()
        return
      }
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/octet-stream')
      res.setHeader('Content-Length', String(asset.gz.byteLength))

      const midpoint = Math.max(1, Math.floor(asset.gz.byteLength / 2))
      res.write(asset.gz.subarray(0, midpoint))

      const timer = setTimeout(() => {
        openTimers.delete(timer)
        if (!res.writableEnded && !res.destroyed) {
          res.end(asset.gz.subarray(midpoint))
        }
      }, 5000)
      openTimers.add(timer)

      req.on('close', () => {
        clearTimeout(timer)
        openTimers.delete(timer)
      })
    })
    activeServers.push(srv)

    const events: DownloadProgress[] = []
    let sawFirstChunkResolve: (() => void) | null = null
    const sawFirstChunk = new Promise<void>((resolve) => {
      sawFirstChunkResolve = resolve
    })

    const manager = createModelManager({
      modelsDir,
      baseUrl: srv.baseUrl,
      catalog,
      progressThrottleMs: 0,
      onProgress: (p) => {
        events.push(p)
        if (p.phase === 'downloading' && sawFirstChunkResolve) {
          sawFirstChunkResolve()
          sawFirstChunkResolve = null
        }
      }
    })

    expect(manager.cancelDownload('nonexistent')).toBe(false)

    const downloadPromise = manager.downloadPack(DEFAULT_ASR_PACK_ID)
    await sawFirstChunk

    expect(manager.checkModelsReady().activeDownloads).toContain(DEFAULT_ASR_PACK_ID)
    const cancelled = manager.cancelDownload(DEFAULT_ASR_PACK_ID)
    expect(cancelled).toBe(true)

    await expect(downloadPromise).rejects.toThrow()

    for (const timer of openTimers) {
      clearTimeout(timer)
    }

    expect(events.some((e) => e.phase === 'cancelled')).toBe(true)
    expect(listPartFiles(modelsDir)).toEqual([])
    expect(manager.checkModelsReady().ready).toBe(false)
    expect(manager.checkModelsReady().activeDownloads).toEqual([])
  })

  it('removeModel deletes the raw file, updates manifest.json, and updates checkModelsReady()', async () => {
    const { assets, catalog } = createMockFixtures()

    const srv = await startTestServer((req, res) => {
      const fileName = (req.url ?? '').split('/').pop() ?? ''
      const asset = assets[fileName]
      if (!asset) {
        res.statusCode = 404
        res.end()
        return
      }
      res.statusCode = 200
      res.end(asset.gz)
    })
    activeServers.push(srv)

    const manager = createModelManager({
      modelsDir,
      baseUrl: srv.baseUrl,
      catalog
    })

    await manager.downloadPack(DEFAULT_ASR_PACK_ID)
    expect(manager.checkModelsReady().ready).toBe(true)

    const asrFilePath = join(modelsDir, 'en-es-it-pt.tzf')
    expect(existsSync(asrFilePath)).toBe(true)

    const afterRemoveAsr = manager.removeModel(DEFAULT_ASR_PACK_ID)
    expect(existsSync(asrFilePath)).toBe(false)
    expect(manager.getModelPath(DEFAULT_ASR_PACK_ID)).toBeNull()
    expect(manager.readManifest().entries[DEFAULT_ASR_PACK_ID]).toBeUndefined()
    expect(afterRemoveAsr.hasAnyAsrPack).toBe(false)
    expect(afterRemoveAsr.coreReady).toBe(true)
    expect(afterRemoveAsr.ready).toBe(false)
    expect(afterRemoveAsr.installedIds).not.toContain(DEFAULT_ASR_PACK_ID)

    const afterRemoveVad = manager.removeModel(SILERO_VAD_ID)
    expect(afterRemoveVad.coreReady).toBe(false)
    expect(afterRemoveVad.ready).toBe(false)

    // Corrupted manifest.json falls back cleanly without throwing
    writeFileSync(join(modelsDir, 'manifest.json'), '{not valid json', 'utf8')
    expect(manager.readManifest()).toEqual({ version: 1, entries: {} })
    expect(manager.checkModelsReady().ready).toBe(false)
  })

  it('validates real TINYASR_MODEL_CATALOG integrity (42 entries, valid SHA-256s, positive byte lengths, default pack)', () => {
    expect(CORE_AUX_MODELS).toHaveLength(3)
    expect(ASR_LANGUAGE_PACKS).toHaveLength(39)
    expect(TINYASR_MODEL_CATALOG).toHaveLength(42)

    const ids = new Set<string>()
    const gzFiles = new Set<string>()
    const rawFiles = new Set<string>()
    const sha256Regex = /^[0-9a-f]{64}$/

    for (const entry of TINYASR_MODEL_CATALOG) {
      expect(entry.id.length).toBeGreaterThan(0)
      expect(ids.has(entry.id)).toBe(false)
      ids.add(entry.id)

      expect(entry.gzFile.endsWith('.gz')).toBe(true)
      expect(gzFiles.has(entry.gzFile)).toBe(false)
      gzFiles.add(entry.gzFile)

      expect(rawFiles.has(entry.rawFile)).toBe(false)
      rawFiles.add(entry.rawFile)

      expect(Number.isInteger(entry.gzipBytes)).toBe(true)
      expect(entry.gzipBytes).toBeGreaterThan(0)
      expect(entry.sha256).toMatch(sha256Regex)

      if (entry.kind === 'asr') {
        expect(entry.languages.length).toBeGreaterThan(0)
        expect(entry.rawFile.endsWith('.tzf')).toBe(true)
      }
    }

    const defaultPack = getModelById(DEFAULT_ASR_PACK_ID)
    expect(defaultPack).toBeDefined()
    expect(defaultPack?.id).toBe('en')
    expect(defaultPack?.gzFile).toBe('en.tzf.gz')
    expect(defaultPack?.kind).toBe('asr')
    expect(defaultPack?.languages).toContain('en')

    const requiredIds = getRequiredCoreIds()
    expect(requiredIds).toContain(SILERO_VAD_ID)
    expect(requiredIds).toContain(TINYPAR_ID)
    for (const reqId of requiredIds) {
      expect(getModelById(reqId)).toBeDefined()
    }

    const tinyLid = getModelById(TINYLID_ID)
    expect(tinyLid).toBeDefined()
    expect(tinyLid?.kind).toBe('aux')

    const englishPack = findPackForLanguage('en')
    expect(englishPack?.id).toBe('en')
    expect(findPackForLanguage('en-GB')?.id).toBe('en')
    expect(findPackForLanguage('en', ['en-es-it-pt'])?.id).toBe('en-es-it-pt')
    expect(findPackForLanguage('es')?.id).toBe('en-es-it-pt')

    const url = getDownloadUrl(defaultPack!)
    expect(url).toBe(`${TINYASR_HF_BASE_URL}/${defaultPack!.gzFile}`)
  })
})
