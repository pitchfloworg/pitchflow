import { useCallback, useMemo, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  Globe,
  ShieldCheck,
  X
} from 'lucide-react'
import {
  ASR_LANGUAGE_PACKS,
  CORE_AUX_MODELS,
  DEFAULT_ASR_PACK_ID,
  SILERO_VAD_ID,
  TINYPAR_ID
} from '@shared/constants/models'
import type { DownloadProgress, ModelCatalogEntry, ModelDownloadPhase } from '@shared/types/model'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { useModels } from '@/hooks/use-models'
import { useSettings } from '@/hooks/use-settings'
import { formatBytes } from '@/libs/formatters'

export interface StepModelDownloadProps {
  onNext: () => void
  onBack: () => void
}

const DEFAULT_PACK_DISPLAY_LABEL = 'English + ES/IT/PT'
const FALLBACK_TOTAL_BYTES = 34_853_528 // en-es-it-pt + Silero VAD + TinyPar (~34.8 MB)

const ACTIVE_PHASES: ReadonlySet<ModelDownloadPhase> = new Set([
  'queued',
  'downloading',
  'verifying',
  'extracting'
])

function formatPackCompactLabel(entry: ModelCatalogEntry): string {
  if (entry.id === DEFAULT_ASR_PACK_ID) {
    return DEFAULT_PACK_DISPLAY_LABEL
  }
  return entry.label
}

function formatPhaseStatus(phase: ModelDownloadPhase): string {
  switch (phase) {
    case 'queued':
      return 'Preparing download'
    case 'downloading':
      return 'Downloading'
    case 'verifying':
      return 'Verifying SHA-256'
    case 'extracting':
      return 'Extracting locally'
    case 'ready':
      return 'SHA-256 Verified'
    case 'cancelled':
      return 'Cancelled'
    case 'error':
      return 'Download failed'
  }
}

function isCancellationError(err: unknown): boolean {
  if (err instanceof Error) {
    return err.name === 'AbortError' || /cancel/i.test(err.message)
  }
  return /cancel/i.test(String(err))
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message
  }
  return 'Could not reach Hugging Face. Check your connection or skip for now.'
}

function computeRequiredDownloadBytes(
  selectedPack: ModelCatalogEntry | undefined,
  installedSet: ReadonlySet<string>,
  catalog: readonly ModelCatalogEntry[]
): number {
  const auxSource = catalog.length > 0 ? catalog : CORE_AUX_MODELS
  let bytes = 0

  for (const coreId of [SILERO_VAD_ID, TINYPAR_ID]) {
    if (!installedSet.has(coreId)) {
      const coreEntry = auxSource.find((entry) => entry.id === coreId)
      if (coreEntry) {
        bytes += coreEntry.gzipBytes
      }
    }
  }

  if (selectedPack && !installedSet.has(selectedPack.id)) {
    bytes += selectedPack.gzipBytes
  }

  if (bytes === 0 && !selectedPack) {
    return FALLBACK_TOTAL_BYTES
  }

  return bytes
}

export function StepModelDownload({ onNext, onBack }: StepModelDownloadProps) {
  const { catalog, status, progressByPack, download, cancelDownload } = useModels()
  const { settings, updateSetting } = useSettings()

  const [selectedPackId, setSelectedPackId] = useState<string>(DEFAULT_ASR_PACK_ID)
  const [downloadingPackId, setDownloadingPackId] = useState<string | null>(null)
  const [isCancelling, setIsCancelling] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)

  const asrPacks = useMemo(() => {
    const fromCatalog = catalog.filter((entry) => entry.kind === 'asr')
    return fromCatalog.length > 0 ? fromCatalog : [...ASR_LANGUAGE_PACKS]
  }, [catalog])

  const { featuredPacks, otherPacks } = useMemo(() => {
    const featured: ModelCatalogEntry[] = []
    const other: ModelCatalogEntry[] = []
    for (const pack of asrPacks) {
      if (pack.isDefaultPack || pack.featured) {
        featured.push(pack)
      } else {
        other.push(pack)
      }
    }
    return { featuredPacks: featured, otherPacks: other }
  }, [asrPacks])

  const installedSet = useMemo(() => new Set(status.installedIds), [status.installedIds])

  const selectedPack = useMemo(
    () => asrPacks.find((pack) => pack.id === selectedPackId) ?? asrPacks[0],
    [asrPacks, selectedPackId]
  )

  const effectivePackId = selectedPack?.id ?? DEFAULT_ASR_PACK_ID

  const activePackId = useMemo(() => {
    if (downloadingPackId) {
      return downloadingPackId
    }
    const activeFromSnapshot = status.activeDownloads.find((id) =>
      asrPacks.some((pack) => pack.id === id)
    )
    if (activeFromSnapshot) {
      return activeFromSnapshot
    }
    const activeFromProgress = Object.values(progressByPack).find((entry) =>
      ACTIVE_PHASES.has(entry.phase)
    )
    return activeFromProgress?.packId ?? null
  }, [asrPacks, downloadingPackId, progressByPack, status.activeDownloads])

  const activeProgress: DownloadProgress | undefined = activePackId
    ? progressByPack[activePackId]
    : progressByPack[effectivePackId]

  const isDownloading =
    activePackId !== null &&
    (downloadingPackId !== null ||
      status.activeDownloads.includes(activePackId) ||
      (activeProgress !== undefined && ACTIVE_PHASES.has(activeProgress.phase)))

  const isSelectedPackInstalled =
    status.coreReady && installedSet.has(effectivePackId)

  const estimatedBytes = useMemo(
    () => computeRequiredDownloadBytes(selectedPack, installedSet, catalog),
    [catalog, installedSet, selectedPack]
  )

  const totalBundleBytes = useMemo(() => {
    const auxSource = catalog.length > 0 ? catalog : CORE_AUX_MODELS
    const coreBytes = [SILERO_VAD_ID, TINYPAR_ID].reduce((sum, id) => {
      const entry = auxSource.find((item) => item.id === id)
      return sum + (entry?.gzipBytes ?? 0)
    }, 0)
    return (selectedPack?.gzipBytes ?? 0) + coreBytes || FALLBACK_TOTAL_BYTES
  }, [catalog, selectedPack])

  const syncPrimaryLanguage = useCallback(
    (pack: ModelCatalogEntry | undefined) => {
      const primaryLang = pack?.languages[0]
      if (primaryLang && primaryLang !== settings.primaryLanguage) {
        void updateSetting('primaryLanguage', primaryLang).catch(() => undefined)
      }
    },
    [settings.primaryLanguage, updateSetting]
  )

  const handlePackChange = useCallback(
    (nextPackId: string) => {
      setSelectedPackId(nextPackId)
      setDownloadError(null)
      const nextPack = asrPacks.find((pack) => pack.id === nextPackId)
      if (nextPack && installedSet.has(nextPack.id)) {
        syncPrimaryLanguage(nextPack)
      }
    },
    [asrPacks, installedSet, syncPrimaryLanguage]
  )

  const handleStartDownload = useCallback(async () => {
    const targetPackId = effectivePackId
    setDownloadError(null)
    setDownloadingPackId(targetPackId)

    try {
      const nextStatus = await download(targetPackId)
      if (nextStatus.ready) {
        syncPrimaryLanguage(selectedPack)
      }
    } catch (err: unknown) {
      if (!isCancellationError(err)) {
        setDownloadError(formatErrorMessage(err))
      }
    } finally {
      setDownloadingPackId(null)
    }
  }, [download, effectivePackId, selectedPack, syncPrimaryLanguage])

  const handleCancelDownload = useCallback(async () => {
    const targetId = activePackId ?? effectivePackId
    setIsCancelling(true)
    try {
      await cancelDownload(targetId)
      setDownloadError(null)
    } finally {
      setIsCancelling(false)
      setDownloadingPackId(null)
    }
  }, [activePackId, cancelDownload, effectivePackId])

  const progressTotalBytes =
    activeProgress && activeProgress.totalBytes > 0
      ? activeProgress.totalBytes
      : estimatedBytes || FALLBACK_TOTAL_BYTES
  const progressDownloadedBytes = activeProgress?.downloadedBytes ?? 0
  const progressPercent = Math.max(0, Math.min(100, Math.round(activeProgress?.percent ?? 0)))
  const progressPhase: ModelDownloadPhase = activeProgress?.phase ?? 'downloading'
  const speedText =
    activeProgress && activeProgress.speedBps > 0
      ? `${formatBytes(activeProgress.speedBps)}/s`
      : null

  const errorBannerText =
    downloadError ?? (activeProgress?.phase === 'error' ? activeProgress.error ?? null : null)

  const installedPackLabel = useMemo(() => {
    const installedAsr = asrPacks.find((pack) => installedSet.has(pack.id))
    return installedAsr ? formatPackCompactLabel(installedAsr) : DEFAULT_PACK_DISPLAY_LABEL
  }, [asrPacks, installedSet])

  return (
    <section
      aria-label="TinyASR Engine Download"
      className="flex h-full w-full flex-col justify-between px-6 py-5"
    >
      <div className="mx-auto flex w-full max-w-[520px] flex-1 flex-col justify-center">
        <div className="mb-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] font-medium tracking-[0.14em] text-[var(--ink-tertiary)] uppercase">
              Step 03 · Local Speech Engine
            </span>
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              {status.ready
                ? `${formatBytes(status.totalDiskBytes || totalBundleBytes)} local`
                : `~${formatBytes(estimatedBytes || totalBundleBytes)} download`}
            </span>
          </div>

          <h2 className="font-serif text-[28px] leading-[1.1] font-normal tracking-[-0.02em] text-foreground">
            Install the TinyASR engine.
          </h2>
          <p className="mt-1.5 text-[13px] leading-[1.5] text-muted-foreground">
            One-time verified download of Silero VAD, TinyPar, and your language pack. Works
            completely offline thereafter.
          </p>
        </div>

        <Card className="gap-0 overflow-hidden rounded-xl border border-border bg-card py-0 shadow-none">
          {/* Language Pack Picker Row */}
          <div className="flex flex-col gap-2.5 px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="onboarding-pack-select"
                className="flex items-center gap-1.5 text-[12px] font-medium text-foreground"
              >
                <Globe className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>Language Pack</span>
              </label>
              <span className="font-mono text-[10.5px] text-[var(--ink-tertiary)] tabular-nums">
                Includes Silero VAD + TinyPar
              </span>
            </div>

            <Select
              value={effectivePackId}
              onValueChange={handlePackChange}
              disabled={isDownloading}
            >
              <SelectTrigger
                id="onboarding-pack-select"
                size="sm"
                className="h-9 w-full border-[var(--border-strong)] bg-background px-3 text-[12.5px] text-foreground"
              >
                <SelectValue placeholder="Choose language pack" />
              </SelectTrigger>
              <SelectContent position="popper" className="max-h-60">
                <SelectGroup>
                  <SelectLabel className="font-mono text-[10px] tracking-wider uppercase">
                    Featured Packs
                  </SelectLabel>
                  {featuredPacks.map((pack) => {
                    const packBytes =
                      pack.id === DEFAULT_ASR_PACK_ID && !status.coreReady
                        ? totalBundleBytes
                        : pack.gzipBytes
                    return (
                      <SelectItem key={pack.id} value={pack.id} className="text-[12.5px]">
                        <span className="inline-flex items-center gap-2">
                          <span>{formatPackCompactLabel(pack)}</span>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            · {formatBytes(packBytes)}
                            {installedSet.has(pack.id) ? ' · Installed' : ''}
                          </span>
                        </span>
                      </SelectItem>
                    )
                  })}
                </SelectGroup>

                {otherPacks.length > 0 && (
                  <SelectGroup>
                    <SelectLabel className="font-mono text-[10px] tracking-wider uppercase">
                      All Catalog Packs ({otherPacks.length})
                    </SelectLabel>
                    {otherPacks.map((pack) => (
                      <SelectItem key={pack.id} value={pack.id} className="text-[12.5px]">
                        <span className="inline-flex items-center gap-2">
                          <span>{pack.label}</span>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            · {formatBytes(pack.gzipBytes)}
                            {installedSet.has(pack.id) ? ' · Installed' : ''}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>

            {selectedPack && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="truncate">{selectedPack.description}</span>
                <span className="shrink-0 font-mono text-[10.5px] uppercase">
                  {selectedPack.languages.slice(0, 5).join(' · ')}
                </span>
              </div>
            )}
          </div>

          <Separator className="bg-border" />

          {/* Engine Download / Telemetry / Readiness Region */}
          <div className="px-4 py-4" aria-live="polite">
            {isDownloading ? (
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12.5px] font-medium text-foreground">
                    Installing {selectedPack ? formatPackCompactLabel(selectedPack) : 'TinyASR'}
                  </span>
                  <span className="font-mono text-[12px] font-medium text-[var(--brand)] tabular-nums">
                    {progressPercent}%
                  </span>
                </div>

                <Progress
                  value={progressPercent}
                  className="h-2 bg-[var(--brand-soft)] [&>[data-slot=progress-indicator]]:bg-[var(--brand)]"
                />

                <div className="flex items-center justify-between gap-3">
                  <p className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                    {formatBytes(progressDownloadedBytes)} / {formatBytes(progressTotalBytes)}
                    {speedText ? ` · ${speedText}` : ''}
                    {` · ${formatPhaseStatus(progressPhase)}`}
                  </p>

                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={isCancelling}
                    onClick={() => void handleCancelDownload()}
                    className="h-6.5 shrink-0 gap-1 border-border px-2 text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <X className="size-3" aria-hidden="true" />
                    <span>{isCancelling ? 'Cancelling…' : 'Cancel'}</span>
                  </Button>
                </div>
              </div>
            ) : status.ready && isSelectedPackInstalled ? (
              <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--success)]/30 bg-[var(--success)]/8 px-3.5 py-3">
                <div className="flex items-center gap-2 text-[var(--success)]">
                  <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                  <span className="text-[12px] font-semibold tracking-[-0.01em]">
                    TinyASR Ready on Apple Silicon · SHA-256 Verified · 100% Offline
                  </span>
                </div>
                <p className="pl-6 font-mono text-[11px] text-muted-foreground tabular-nums">
                  Active pack: {installedPackLabel} · {formatBytes(status.totalDiskBytes || totalBundleBytes)} on disk
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {status.ready && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--success)]/30 bg-[var(--success)]/8 px-3 py-2">
                    <span className="flex items-center gap-1.5 font-mono text-[11px] font-medium text-[var(--success)]">
                      <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>TinyASR Ready on Apple Silicon · SHA-256 Verified · 100% Offline</span>
                    </span>
                  </div>
                )}

                {errorBannerText && (
                  <div className="flex items-start gap-2 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger)]/8 px-3 py-2 text-[11.5px] text-[var(--danger)]">
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span>{errorBannerText}</span>
                  </div>
                )}

                <div className="flex flex-col items-center gap-2">
                  <Button
                    type="button"
                    size="default"
                    onClick={() => void handleStartDownload()}
                    className="h-10 w-full gap-2 rounded-lg bg-[var(--brand)] text-[13px] font-medium text-[var(--brand-foreground)] shadow-[0_1px_2px_rgba(22,21,19,0.16)] hover:bg-[var(--brand-hover)]"
                  >
                    <Download className="size-4" aria-hidden="true" />
                    <span>
                      {errorBannerText
                        ? 'Retry TinyASR Download'
                        : status.ready
                          ? `Download ${selectedPack ? formatPackCompactLabel(selectedPack) : 'Language Pack'}`
                          : 'Download TinyASR Engine'}
                    </span>
                  </Button>

                  <div className="flex items-center gap-1.5 font-mono text-[11px] text-[var(--ink-tertiary)] tabular-nums">
                    <ShieldCheck className="size-3 text-[var(--brand)]" aria-hidden="true" />
                    <span>
                      ~{formatBytes(estimatedBytes || totalBundleBytes)} · One-time offline setup ·
                      SHA-256 verified
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </Card>

        <div className="mt-3 flex items-center justify-center">
          <Badge
            variant="outline"
            className="border-transparent bg-transparent px-1 font-mono text-[10.5px] font-normal text-[var(--ink-tertiary)]"
          >
            Source: huggingface.co/TelegramMessenger/TinyASR (Apache-2.0)
          </Badge>
        </div>
      </div>

      {/* Footer bar */}
      <footer className="mx-auto flex w-full max-w-[520px] items-center justify-between border-t border-border pt-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="h-8 gap-1.5 px-2.5 text-[12.5px] text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <span>Back</span>
        </Button>

        <div className="flex items-center gap-3">
          {!status.ready && (
            <button
              type="button"
              data-testid="onboarding-models-skip"
              onClick={onNext}
              className="cursor-pointer text-[12px] text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              Skip for now
            </button>
          )}

          <Button
            type="button"
            size="sm"
            data-testid="onboarding-models-next"
            disabled={!status.ready || isDownloading}
            onClick={onNext}
            className="group h-8.5 gap-1.5 rounded-md bg-[var(--brand)] px-4 text-[12.5px] font-medium text-[var(--brand-foreground)] hover:bg-[var(--brand-hover)] disabled:opacity-45"
          >
            <span>Continue</span>
            <ArrowRight
              className="size-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Button>
        </div>
      </footer>
    </section>
  )
}
