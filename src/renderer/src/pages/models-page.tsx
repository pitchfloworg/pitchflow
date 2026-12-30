import { useCallback, useMemo, useState, type JSX } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Globe,
  HardDrive,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  X
} from 'lucide-react'
import {
  TINYASR_MODEL_CATALOG,
  TINYLID_ID
} from '@shared/constants/models'
import type {
  DownloadProgress,
  ModelCatalogEntry,
  ModelDownloadPhase
} from '@shared/types/model'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { useModels } from '@/hooks/use-models'
import { useSettings } from '@/hooks/use-settings'
import { cn } from '@/libs/cn'
import { formatBytes } from '@/libs/formatters'

const STORAGE_METER_SOFT_CAP_BYTES = 250_000_000
const TINYLID_FALLBACK_GZIP_BYTES = 3_877_996

const ACTIVE_PHASES: ReadonlySet<ModelDownloadPhase> = new Set([
  'queued',
  'downloading',
  'verifying',
  'extracting'
])

function formatPhaseLabel(phase: ModelDownloadPhase): string {
  switch (phase) {
    case 'queued':
      return 'Preparing'
    case 'downloading':
      return 'Downloading'
    case 'verifying':
      return 'Verifying SHA-256'
    case 'extracting':
      return 'Extracting'
    case 'ready':
      return 'Verified'
    case 'cancelled':
      return 'Cancelled'
    case 'error':
      return 'Failed'
  }
}

function isCancellationError(err: unknown): boolean {
  if (err instanceof Error) {
    return err.name === 'AbortError' || /cancel/i.test(err.message)
  }
  return /cancel/i.test(String(err))
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message
  }
  return 'Download failed. Check your internet connection and try again.'
}

function packIncludesLanguage(pack: ModelCatalogEntry, langCode: string): boolean {
  const target = langCode.trim().toLowerCase()
  if (!target) {
    return false
  }
  return pack.languages.some((code) => code.toLowerCase() === target)
}

function matchesSearchQuery(pack: ModelCatalogEntry, rawQuery: string): boolean {
  const normalized = rawQuery.trim().toLowerCase()
  if (!normalized) {
    return true
  }

  const haystack = [
    pack.label,
    pack.id,
    pack.description,
    ...pack.languages
  ]
    .join(' ')
    .toLowerCase()

  const tokens = normalized.split(/\s+/).filter(Boolean)
  return tokens.every((token) => haystack.includes(token))
}

function getProgressMetrics(
  progress: DownloadProgress | undefined,
  fallbackBytes: number
): {
  percent: number
  downloadedText: string
  totalText: string
  speedText: string | null
  phaseText: string
} {
  const percent = Math.max(0, Math.min(100, Math.round(progress?.percent ?? 0)))
  const totalBytes = progress && progress.totalBytes > 0 ? progress.totalBytes : fallbackBytes
  const downloadedBytes = progress?.downloadedBytes ?? 0
  const speedText =
    progress && progress.speedBps > 0 ? `${formatBytes(progress.speedBps)}/s` : null
  const phaseText = formatPhaseLabel(progress?.phase ?? 'downloading')

  return {
    percent,
    downloadedText: formatBytes(downloadedBytes),
    totalText: formatBytes(totalBytes),
    speedText,
    phaseText
  }
}

export function ModelsPage(): JSX.Element {
  const { catalog, status, progressByPack, download, cancelDownload, remove } = useModels()
  const { settings, updateSetting } = useSettings()

  const [searchQuery, setSearchQuery] = useState('')
  const [pendingDownloads, setPendingDownloads] = useState<Record<string, boolean>>({})
  const [cancellingIds, setCancellingIds] = useState<Record<string, boolean>>({})
  const [removingIds, setRemovingIds] = useState<Record<string, boolean>>({})
  const [errorByPack, setErrorByPack] = useState<Record<string, string | null>>({})

  const effectiveCatalog = useMemo<readonly ModelCatalogEntry[]>(
    () => (catalog.length > 0 ? catalog : TINYASR_MODEL_CATALOG),
    [catalog]
  )

  const tinyLidPack = useMemo(
    () => effectiveCatalog.find((entry) => entry.id === TINYLID_ID),
    [effectiveCatalog]
  )

  const asrPacks = useMemo(
    () => effectiveCatalog.filter((entry) => entry.kind === 'asr'),
    [effectiveCatalog]
  )

  const installedSet = useMemo(() => new Set(status.installedIds), [status.installedIds])
  const activeDownloadsSet = useMemo(
    () => new Set(status.activeDownloads),
    [status.activeDownloads]
  )

  const installedAsrPacks = useMemo(
    () => asrPacks.filter((pack) => installedSet.has(pack.id)),
    [asrPacks, installedSet]
  )
  const installedAsrCount = installedAsrPacks.length

  const isPackDownloading = useCallback(
    (packId: string): boolean => {
      if (pendingDownloads[packId] || activeDownloadsSet.has(packId)) {
        return true
      }
      const progress = progressByPack[packId]
      return progress !== undefined && ACTIVE_PHASES.has(progress.phase)
    },
    [activeDownloadsSet, pendingDownloads, progressByPack]
  )

  const sortedFilteredPacks = useMemo(() => {
    const filtered = asrPacks.filter((pack) => matchesSearchQuery(pack, searchQuery))
    const primaryLang = settings.primaryLanguage

    return [...filtered].sort((a, b) => {
      const aInstalled = installedSet.has(a.id)
      const bInstalled = installedSet.has(b.id)
      const aPrimary = aInstalled && packIncludesLanguage(a, primaryLang)
      const bPrimary = bInstalled && packIncludesLanguage(b, primaryLang)

      if (aPrimary !== bPrimary) {
        return aPrimary ? -1 : 1
      }
      if (aInstalled !== bInstalled) {
        return aInstalled ? -1 : 1
      }
      const aFeatured = Boolean(a.isDefaultPack || a.featured)
      const bFeatured = Boolean(b.isDefaultPack || b.featured)
      if (aFeatured !== bFeatured) {
        return aFeatured ? -1 : 1
      }
      return 0
    })
  }, [asrPacks, installedSet, searchQuery, settings.primaryLanguage])

  const handleDownload = useCallback(
    async (packId: string) => {
      setErrorByPack((prev) => ({ ...prev, [packId]: null }))
      setPendingDownloads((prev) => ({ ...prev, [packId]: true }))

      try {
        await download(packId)
      } catch (err: unknown) {
        if (!isCancellationError(err)) {
          setErrorByPack((prev) => ({ ...prev, [packId]: extractErrorMessage(err) }))
        }
      } finally {
        setPendingDownloads((prev) => {
          const next = { ...prev }
          delete next[packId]
          return next
        })
      }
    },
    [download]
  )

  const handleCancel = useCallback(
    async (packId: string) => {
      setCancellingIds((prev) => ({ ...prev, [packId]: true }))
      try {
        await cancelDownload(packId)
        setErrorByPack((prev) => ({ ...prev, [packId]: null }))
      } finally {
        setCancellingIds((prev) => {
          const next = { ...prev }
          delete next[packId]
          return next
        })
        setPendingDownloads((prev) => {
          const next = { ...prev }
          delete next[packId]
          return next
        })
      }
    },
    [cancelDownload]
  )

  const handleRemove = useCallback(
    async (pack: ModelCatalogEntry) => {
      setRemovingIds((prev) => ({ ...prev, [pack.id]: true }))
      setErrorByPack((prev) => ({ ...prev, [pack.id]: null }))

      try {
        const nextStatus = await remove(pack.id)

        if (pack.id === TINYLID_ID && settings.autoDetectLanguage) {
          void updateSetting('autoDetectLanguage', false).catch(() => undefined)
        } else if (pack.kind === 'asr') {
          const nextInstalledSet = new Set(nextStatus.installedIds)
          const remainingAsr = asrPacks.filter((entry) => nextInstalledSet.has(entry.id))
          const stillSupportsPrimary = remainingAsr.some((entry) =>
            packIncludesLanguage(entry, settings.primaryLanguage)
          )
          const fallbackLang = remainingAsr[0]?.languages[0]
          if (!stillSupportsPrimary && fallbackLang) {
            void updateSetting('primaryLanguage', fallbackLang).catch(() => undefined)
          }
        }
      } catch (err: unknown) {
        setErrorByPack((prev) => ({ ...prev, [pack.id]: extractErrorMessage(err) }))
      } finally {
        setRemovingIds((prev) => {
          const next = { ...prev }
          delete next[pack.id]
          return next
        })
      }
    },
    [asrPacks, remove, settings.autoDetectLanguage, settings.primaryLanguage, updateSetting]
  )

  const handleSetPrimary = useCallback(
    async (pack: ModelCatalogEntry) => {
      const targetLang = pack.languages[0]
      if (!targetLang) {
        return
      }
      await updateSetting('primaryLanguage', targetLang)
    },
    [updateSetting]
  )

  const handleToggleAutoDetect = useCallback(
    (checked: boolean) => {
      void updateSetting('autoDetectLanguage', checked)
    },
    [updateSetting]
  )

  const storageMeterPercent =
    status.totalDiskBytes <= 0
      ? 0
      : Math.max(4, Math.min(100, Math.round((status.totalDiskBytes / STORAGE_METER_SOFT_CAP_BYTES) * 100)))

  const isTinyLidInstalled = status.hasTinyLid || installedSet.has(TINYLID_ID)
  const isTinyLidDownloading = isPackDownloading(TINYLID_ID)
  const tinyLidProgress = progressByPack[TINYLID_ID]
  const tinyLidBytes = tinyLidPack?.gzipBytes ?? TINYLID_FALLBACK_GZIP_BYTES
  const tinyLidMetrics = getProgressMetrics(tinyLidProgress, tinyLidBytes)
  const tinyLidError =
    errorByPack[TINYLID_ID] ??
    (tinyLidProgress?.phase === 'error' ? tinyLidProgress.error ?? null : null)

  return (
    <div data-testid="models-page" className="mx-auto flex w-full max-w-[740px] flex-col gap-5 pb-8">
      {/* Page Header */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-[28px] leading-[1.1] font-normal tracking-[-0.02em] text-foreground">
            Models &amp; Languages
          </h1>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            Manage on-device TinyASR language packs and spoken language detection. Every weight is
            SHA-256 verified and stored locally.
          </p>
        </div>

        <span className="font-mono text-[11px] text-[var(--ink-tertiary)] tabular-nums">
          Apache-2.0 · Zero Cloud
        </span>
      </header>

      {/* Top Local Storage Meter Card */}
      <Card
        data-testid="models-storage-card"
        className="gap-0 overflow-hidden rounded-xl border border-border bg-card px-4 py-3.5 shadow-none"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground">
              <HardDrive className="size-4" aria-hidden="true" />
            </div>
            <div>
              <div
                data-testid="models-storage-used"
                className="font-mono text-[13px] font-medium text-foreground tabular-nums"
              >
                {`${formatBytes(status.totalDiskBytes)} used · 100% Local`}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                <span className="tabular-nums">
                  {installedAsrCount} {installedAsrCount === 1 ? 'language pack' : 'language packs'}{' '}
                  installed
                </span>
                <span aria-hidden="true" className="text-[var(--border-strong)]">
                  ·
                </span>
                <span className="font-mono text-[11px] uppercase tabular-nums">
                  Primary: {settings.primaryLanguage}
                </span>
              </div>
            </div>
          </div>

          <Badge
            variant="outline"
            data-testid="models-core-status"
            className={cn(
              'h-6 gap-1.5 rounded-full px-2.5 font-mono text-[10.5px] font-medium',
              status.coreReady
                ? 'border-[var(--success)]/30 bg-[var(--success)]/10 text-[var(--success)]'
                : 'border-[var(--warning)]/35 bg-[var(--warning)]/10 text-[var(--warning)]'
            )}
          >
            {status.coreReady ? (
              <ShieldCheck className="size-3" aria-hidden="true" />
            ) : (
              <AlertCircle className="size-3" aria-hidden="true" />
            )}
            <span>{status.coreReady ? 'VAD + TinyPar Verified' : 'Setup Needed'}</span>
          </Badge>
        </div>

        <div className="mt-3.5 flex items-center gap-3">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-[var(--brand)] transition-[width] duration-300"
              style={{ width: `${storageMeterPercent}%` }}
            />
          </div>
          <span className="shrink-0 font-mono text-[10.5px] text-[var(--ink-tertiary)] tabular-nums">
            {installedAsrCount}/{asrPacks.length} ASR · {isTinyLidInstalled ? 'TinyLID On Disk' : 'TinyLID Optional'}
          </span>
        </div>
      </Card>

      {/* TinyLID Auto-Language Detection Card */}
      <Card
        data-testid="models-tinylid-card"
        className="gap-0 overflow-hidden rounded-xl border border-border bg-card px-4 py-3.5 shadow-none"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-[var(--brand)]">
              <Sparkles className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[13.5px] font-semibold tracking-[-0.01em] text-foreground">
                  TinyLID Auto-Language Detection
                </h2>
                <span className="font-mono text-[11px] text-[var(--ink-tertiary)] tabular-nums">
                  {formatBytes(tinyLidBytes)}
                </span>
                {isTinyLidInstalled && (
                  <Badge
                    variant="outline"
                    className="h-5 gap-1 border-[var(--success)]/30 bg-[var(--success)]/10 px-1.5 font-mono text-[10px] font-medium text-[var(--success)]"
                  >
                    <CheckCircle2 className="size-2.5" aria-hidden="true" />
                    <span>Installed</span>
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-[12px] leading-[1.45] text-muted-foreground">
                {tinyLidPack?.description ??
                  '78-language spoken language identification for automatic language switching across installed packs.'}
              </p>
            </div>
          </div>

          {!isTinyLidInstalled && !isTinyLidDownloading && (
            <Button
              type="button"
              size="sm"
              data-testid="tinylid-download-button"
              onClick={() => void handleDownload(TINYLID_ID)}
              className="h-8 shrink-0 gap-1.5 rounded-md bg-[var(--brand)] px-3 text-[12px] font-medium text-[var(--brand-foreground)] hover:bg-[var(--brand-hover)]"
            >
              <Download className="size-3.5" aria-hidden="true" />
              <span>Download TinyLID ({formatBytes(tinyLidBytes)})</span>
            </Button>
          )}
        </div>

        {isTinyLidDownloading && (
          <div className="mt-3.5 flex flex-col gap-2 rounded-lg border border-border/80 bg-background/70 px-3 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[12px] font-medium text-foreground">
                {tinyLidMetrics.phaseText} TinyLID…
              </span>
              <span className="font-mono text-[11.5px] font-medium text-[var(--brand)] tabular-nums">
                {tinyLidMetrics.percent}%
              </span>
            </div>
            <Progress
              value={tinyLidMetrics.percent}
              className="h-1.5 bg-[var(--brand-soft)] [&>[data-slot=progress-indicator]]:bg-[var(--brand)]"
            />
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                {tinyLidMetrics.downloadedText} / {tinyLidMetrics.totalText}
                {tinyLidMetrics.speedText ? ` · ${tinyLidMetrics.speedText}` : ''}
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={Boolean(cancellingIds[TINYLID_ID])}
                onClick={() => void handleCancel(TINYLID_ID)}
                className="h-6 gap-1 border-border px-2 text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <X className="size-3" aria-hidden="true" />
                <span>{cancellingIds[TINYLID_ID] ? 'Cancelling…' : 'Cancel'}</span>
              </Button>
            </div>
          </div>
        )}

        {isTinyLidInstalled && !isTinyLidDownloading && (
          <>
            <Separator className="my-3 bg-border" />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <label
                  htmlFor="auto-detect-language-switch"
                  className="cursor-pointer text-[12.5px] font-medium text-foreground"
                >
                  Auto-Detect Spoken Language
                </label>
                {installedAsrCount < 2 ? (
                  <p className="text-[11.5px] text-[var(--warning)]">
                    Download at least 2 language packs below so PitchFlow can switch automatically.
                  </p>
                ) : (
                  <p className="text-[11.5px] text-muted-foreground">
                    Automatically identifies spoken language across your {installedAsrCount}{' '}
                    installed packs.
                  </p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-3">
                <Switch
                  id="auto-detect-language-switch"
                  data-testid="tinylid-autodetect-switch"
                  checked={settings.autoDetectLanguage}
                  onCheckedChange={handleToggleAutoDetect}
                />
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-testid="tinylid-remove-button"
                  disabled={Boolean(removingIds[TINYLID_ID])}
                  onClick={() => {
                    if (tinyLidPack) {
                      void handleRemove(tinyLidPack)
                    }
                  }}
                  className="h-7 gap-1 px-2 text-[11.5px] text-muted-foreground hover:bg-[var(--danger)]/10 hover:text-[var(--danger)]"
                >
                  <Trash2 className="size-3" aria-hidden="true" />
                  <span>{removingIds[TINYLID_ID] ? 'Removing…' : 'Remove'}</span>
                </Button>
              </div>
            </div>
          </>
        )}

        {tinyLidError && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger)]/8 px-3 py-2 text-[11.5px] text-[var(--danger)]">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{tinyLidError}</span>
          </div>
        )}
      </Card>

      {/* Searchable All-38 TinyASR Language Packs List */}
      <section aria-label="TinyASR Language Packs" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-foreground">
              TinyASR Language Packs
            </h2>
          </div>

          <Badge
            variant="outline"
            data-testid="models-pack-count"
            className="h-5.5 rounded-full border-border bg-card px-2.5 font-mono text-[10.5px] font-normal text-muted-foreground tabular-nums"
          >
            Showing {sortedFilteredPacks.length} of {asrPacks.length} packs
          </Badge>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[var(--ink-tertiary)]"
            aria-hidden="true"
          />
          <Input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            data-testid="models-search-input"
            placeholder="Search language, pack, or ISO code (e.g. Hindi, hi, ja, Spanish, en)…"
            aria-label="Search TinyASR language packs"
            className="h-9 rounded-lg border-border bg-card pr-8 pl-8.5 text-[12.5px] shadow-none placeholder:text-[var(--ink-tertiary)]"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear language pack search"
              className="absolute top-1/2 right-2.5 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm text-[var(--ink-tertiary)] transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <Card className="gap-0 overflow-hidden rounded-xl border border-border bg-card py-0 shadow-none">
          {sortedFilteredPacks.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
              <p className="text-[13px] font-medium text-foreground">
                No language packs match &ldquo;{searchQuery.trim()}&rdquo;
              </p>
              <p className="text-[12px] text-muted-foreground">
                Try a language name or ISO code such as <span className="font-mono">en</span>,{' '}
                <span className="font-mono">hi</span>, <span className="font-mono">ja</span>, or{' '}
                <span className="font-mono">es</span>.
              </p>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => setSearchQuery('')}
                className="mt-1 h-7 border-border px-2.5 text-[11.5px]"
              >
                Clear search
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border" role="list">
              {sortedFilteredPacks.map((pack) => {
                const isInstalled = installedSet.has(pack.id)
                const isDownloading = isPackDownloading(pack.id)
                const isPrimary = isInstalled && packIncludesLanguage(pack, settings.primaryLanguage)
                const isRemoving = Boolean(removingIds[pack.id])
                const isCancelling = Boolean(cancellingIds[pack.id])
                const packProgress = progressByPack[pack.id]
                const metrics = getProgressMetrics(packProgress, pack.gzipBytes)
                const packError =
                  errorByPack[pack.id] ??
                  (packProgress?.phase === 'error' ? packProgress.error ?? null : null)

                return (
                  <li
                    key={pack.id}
                    data-testid="model-pack-row"
                    data-pack-id={pack.id}
                    className={cn(
                      'flex flex-col gap-2.5 px-4 py-3 transition-colors duration-150',
                      isPrimary ? 'bg-[var(--brand-soft)]/30' : 'hover:bg-secondary/45'
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium tracking-[-0.01em] text-foreground">
                            {pack.label}
                          </span>
                          {pack.isDefaultPack && (
                            <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[9.5px] font-medium tracking-wide text-muted-foreground uppercase">
                              Default
                            </span>
                          )}
                          <span className="font-mono text-[11px] text-[var(--ink-tertiary)] tabular-nums">
                            {formatBytes(pack.gzipBytes)}
                          </span>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          {pack.languages.map((code) => (
                            <span
                              key={code}
                              className={cn(
                                'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] leading-none',
                                isPrimary && code.toLowerCase() === settings.primaryLanguage.toLowerCase()
                                  ? 'border-[var(--brand)]/35 bg-[var(--brand-soft)] font-medium text-[var(--brand)]'
                                  : 'border-border bg-background text-muted-foreground'
                              )}
                            >
                              {code}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {isDownloading ? (
                          <div className="flex items-center gap-2.5">
                            <div className="flex w-36 flex-col gap-1">
                              <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] tabular-nums">
                                <span className="truncate text-muted-foreground">
                                  {metrics.speedText ?? metrics.phaseText}
                                </span>
                                <span className="font-medium text-[var(--brand)]">
                                  {metrics.percent}%
                                </span>
                              </div>
                              <Progress
                                value={metrics.percent}
                                className="h-1.5 bg-[var(--brand-soft)] [&>[data-slot=progress-indicator]]:bg-[var(--brand)]"
                              />
                            </div>
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={isCancelling}
                              onClick={() => void handleCancel(pack.id)}
                              className="h-7 gap-1 border-border px-2 text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground"
                            >
                              <X className="size-3" aria-hidden="true" />
                              <span>{isCancelling ? 'Cancelling…' : 'Cancel'}</span>
                            </Button>
                          </div>
                        ) : isInstalled ? (
                          <>
                            <Badge
                              variant="outline"
                              className="h-6 gap-1 border-[var(--success)]/30 bg-[var(--success)]/10 px-2 font-mono text-[10.5px] font-medium text-[var(--success)]"
                            >
                              <CheckCircle2 className="size-3" aria-hidden="true" />
                              <span>Installed</span>
                            </Badge>

                            {isPrimary ? (
                              <Badge
                                variant="outline"
                                className="h-6 gap-1 border-[var(--brand)]/30 bg-[var(--brand-soft)] px-2 font-mono text-[10.5px] font-medium text-[var(--brand)]"
                              >
                                <Star className="size-2.5 fill-current" aria-hidden="true" />
                                <span>Primary</span>
                              </Badge>
                            ) : (
                              <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                onClick={() => void handleSetPrimary(pack)}
                                className="h-7 border-border bg-background px-2.5 text-[11.5px] text-foreground hover:bg-secondary"
                              >
                                Set Primary
                              </Button>
                            )}

                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              disabled={isRemoving}
                              onClick={() => void handleRemove(pack)}
                              aria-label={`Delete ${pack.label}`}
                              className="h-7 gap-1 px-2 text-[11.5px] text-muted-foreground hover:bg-[var(--danger)]/10 hover:text-[var(--danger)]"
                            >
                              <Trash2 className="size-3" aria-hidden="true" />
                              <span>{isRemoving ? 'Deleting…' : 'Delete'}</span>
                            </Button>
                          </>
                        ) : (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => void handleDownload(pack.id)}
                            className="h-7 gap-1.5 border-[var(--border-strong)] bg-background px-2.5 text-[11.5px] font-medium text-foreground hover:border-[var(--brand)]/50 hover:bg-[var(--brand-soft)] hover:text-[var(--brand)]"
                          >
                            <Download className="size-3" aria-hidden="true" />
                            <span>Download</span>
                          </Button>
                        )}
                      </div>
                    </div>

                    {packError && (
                      <div className="flex items-start gap-1.5 rounded-md border border-[var(--danger)]/30 bg-[var(--danger)]/8 px-2.5 py-1.5 text-[11px] text-[var(--danger)]">
                        <AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                        <span>{packError}</span>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </Card>
      </section>
    </div>
  )
}
