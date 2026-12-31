import { useCallback, useMemo, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  Globe,
  Languages,
  Sparkles,
  X
} from 'lucide-react'
import {
  CORE_AUX_MODELS,
  SILERO_VAD_ID,
  SUPPORTED_LANGUAGES,
  TINYLID_ID,
  TINYPAR_ID,
  getLanguageName,
  getPacksForLanguages
} from '@shared/constants/models'
import type { DownloadProgress, ModelCatalogEntry, ModelDownloadPhase } from '@shared/types/model'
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

const SECONDARY_NONE_VALUE = '__none__'
const FALLBACK_SINGLE_BYTES = 38_700_000

const ACTIVE_PHASES: ReadonlySet<ModelDownloadPhase> = new Set([
  'queued',
  'downloading',
  'verifying',
  'extracting'
])

function formatPhaseStatus(phase: ModelDownloadPhase): string {
  switch (phase) {
    case 'queued':
      return 'Preparing…'
    case 'downloading':
      return 'Downloading…'
    case 'verifying':
      return 'Checking files…'
    case 'extracting':
      return 'Setting up…'
    case 'ready':
      return 'Ready'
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
  return 'Could not connect to download your language files. Check your internet connection or skip for now.'
}

function computeRequiredDownloadBytes(
  neededPacks: readonly ModelCatalogEntry[],
  installedSet: ReadonlySet<string>,
  catalog: readonly ModelCatalogEntry[]
): number {
  const auxSource = catalog.length > 0 ? catalog : CORE_AUX_MODELS
  let bytes = 0

  for (const coreId of [SILERO_VAD_ID, TINYPAR_ID, TINYLID_ID]) {
    if (!installedSet.has(coreId)) {
      const coreEntry = auxSource.find((entry) => entry.id === coreId)
      if (coreEntry) {
        bytes += coreEntry.gzipBytes
      }
    }
  }

  for (const pack of neededPacks) {
    if (!installedSet.has(pack.id)) {
      bytes += pack.gzipBytes
    }
  }

  if (bytes === 0 && neededPacks.length === 0) {
    return FALLBACK_SINGLE_BYTES
  }

  return bytes
}

export function StepModelDownload({ onNext, onBack }: StepModelDownloadProps) {
  const { catalog, status, progressByPack, download, cancelDownload } = useModels()
  const { settings, updateSetting } = useSettings()

  const [primaryLang, setPrimaryLang] = useState<string>(settings.primaryLanguage || 'en')
  const [secondaryLang, setSecondaryLang] = useState<string | null>(
    settings.secondaryLanguage ?? null
  )
  const [activeQueuePackId, setActiveQueuePackId] = useState<string | null>(null)
  const [queueProgress, setQueueProgress] = useState<{ index: number; total: number } | null>(null)
  const [isCancelling, setIsCancelling] = useState(false)
  const [downloadError, setDownloadError] = useState<string | null>(null)

  const installedSet = useMemo(() => new Set(status.installedIds), [status.installedIds])

  const { featuredLanguages, otherLanguages } = useMemo(() => {
    const featured = SUPPORTED_LANGUAGES.filter((l) => l.featured)
    const other = SUPPORTED_LANGUAGES.filter((l) => !l.featured)
    return { featuredLanguages: featured, otherLanguages: other }
  }, [])

  const requiredPacks = useMemo(
    () => getPacksForLanguages(primaryLang, secondaryLang, status.installedIds),
    [primaryLang, secondaryLang, status.installedIds]
  )

  const missingPacks = useMemo(
    () => requiredPacks.filter((pack) => !installedSet.has(pack.id)),
    [installedSet, requiredPacks]
  )

  const allSelectedInstalled =
    status.coreReady && requiredPacks.length > 0 && missingPacks.length === 0

  const estimatedBytes = useMemo(
    () => computeRequiredDownloadBytes(requiredPacks, installedSet, catalog),
    [catalog, installedSet, requiredPacks]
  )

  const activePackId = useMemo(() => {
    if (activeQueuePackId) return activeQueuePackId
    const activeFromSnapshot = status.activeDownloads[0]
    if (activeFromSnapshot) return activeFromSnapshot
    const activeFromProgress = Object.values(progressByPack).find((entry) =>
      ACTIVE_PHASES.has(entry.phase)
    )
    return activeFromProgress?.packId ?? null
  }, [activeQueuePackId, progressByPack, status.activeDownloads])

  const activeProgress: DownloadProgress | undefined = activePackId
    ? progressByPack[activePackId]
    : undefined

  const isDownloading =
    activePackId !== null &&
    (activeQueuePackId !== null ||
      status.activeDownloads.includes(activePackId) ||
      (activeProgress !== undefined && ACTIVE_PHASES.has(activeProgress.phase)))

  const handlePrimaryChange = useCallback(
    (nextCode: string) => {
      setPrimaryLang(nextCode)
      if (secondaryLang === nextCode) {
        setSecondaryLang(null)
        void updateSetting('secondaryLanguage', null).catch(() => undefined)
      }
      setDownloadError(null)
      void updateSetting('primaryLanguage', nextCode).catch(() => undefined)
    },
    [secondaryLang, updateSetting]
  )

  const handleSecondaryChange = useCallback(
    (nextValue: string) => {
      const resolved = nextValue === SECONDARY_NONE_VALUE ? null : nextValue
      setSecondaryLang(resolved)
      setDownloadError(null)
      void updateSetting('secondaryLanguage', resolved).catch(() => undefined)
      if (resolved) {
        void updateSetting('autoDetectLanguage', true).catch(() => undefined)
      }
    },
    [updateSetting]
  )

  const handleStartDownload = useCallback(async () => {
    setDownloadError(null)
    const packsToInstall =
      missingPacks.length > 0 ? missingPacks : requiredPacks.slice(0, 1)
    if (packsToInstall.length === 0) return

    try {
      await updateSetting('primaryLanguage', primaryLang)
      await updateSetting('secondaryLanguage', secondaryLang)
      await updateSetting('autoDetectLanguage', true)

      for (let i = 0; i < packsToInstall.length; i += 1) {
        const pack = packsToInstall[i]
        setActiveQueuePackId(pack.id)
        setQueueProgress({ index: i + 1, total: packsToInstall.length })
        await download(pack.id)
      }
    } catch (err: unknown) {
      if (!isCancellationError(err)) {
        setDownloadError(formatErrorMessage(err))
      }
    } finally {
      setActiveQueuePackId(null)
      setQueueProgress(null)
    }
  }, [download, missingPacks, primaryLang, requiredPacks, secondaryLang, updateSetting])

  const handleCancelDownload = useCallback(async () => {
    const targetId = activePackId
    if (!targetId) return
    setIsCancelling(true)
    try {
      await cancelDownload(targetId)
      setDownloadError(null)
    } finally {
      setIsCancelling(false)
      setActiveQueuePackId(null)
      setQueueProgress(null)
    }
  }, [activePackId, cancelDownload])

  const packPercent = Math.max(0, Math.min(100, Math.round(activeProgress?.percent ?? 0)))
  const overallPercent = useMemo(() => {
    if (!queueProgress || queueProgress.total <= 1) return packPercent
    const completedFraction = (queueProgress.index - 1) / queueProgress.total
    const currentFraction = packPercent / 100 / queueProgress.total
    return Math.max(0, Math.min(100, Math.round((completedFraction + currentFraction) * 100)))
  }, [packPercent, queueProgress])

  const progressPhase: ModelDownloadPhase = activeProgress?.phase ?? 'downloading'
  const speedText =
    activeProgress && activeProgress.speedBps > 0
      ? `${formatBytes(activeProgress.speedBps)}/s`
      : null

  const errorBannerText =
    downloadError ?? (activeProgress?.phase === 'error' ? activeProgress.error ?? null : null)

  const primaryName = getLanguageName(primaryLang)
  const secondaryName = secondaryLang ? getLanguageName(secondaryLang) : null
  const languageSummaryLabel = secondaryName
    ? `${primaryName} & ${secondaryName}`
    : primaryName

  return (
    <section
      aria-label="Choose Your Languages"
      className="flex h-full w-full flex-col justify-between px-6 py-6"
    >
      <div className="mx-auto flex w-full max-w-[580px] flex-1 flex-col justify-center">
        <div className="mb-6">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold tracking-wide text-[var(--brand)] uppercase">
              Step 3 · Languages
            </span>
            <span className="rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--badge-neutral-fg)] tabular-nums">
              {allSelectedInstalled
                ? 'Ready offline'
                : `~${formatBytes(estimatedBytes || FALLBACK_SINGLE_BYTES)} download`}
            </span>
          </div>

          <h2 className="font-sans text-[28px] leading-[1.15] font-semibold tracking-wide text-foreground">
            Choose your languages.
          </h2>
          <p className="mt-2 text-[14.5px] leading-[1.55] font-medium text-muted-foreground">
            Pick your main language and an optional second language. PitchFlow detects what
            you&apos;re speaking and switches automatically.
          </p>
        </div>

        <Card className="gap-0 overflow-hidden rounded-2xl border border-border bg-card py-0 shadow-none">
          {/* Primary & Secondary Language Selectors */}
          <div className="grid grid-cols-1 gap-4 px-5 py-5 sm:grid-cols-2">
            {/* Primary Language */}
            <div className="flex flex-col gap-2">
              <label
                htmlFor="onboarding-primary-language"
                className="flex items-center gap-1.5 text-[13.5px] font-semibold text-foreground"
              >
                <Globe className="size-4 text-[var(--brand)]" aria-hidden="true" />
                <span>Primary Language</span>
              </label>

              <Select
                value={primaryLang}
                onValueChange={handlePrimaryChange}
                disabled={isDownloading}
              >
                <SelectTrigger
                  id="onboarding-primary-language"
                  data-testid="onboarding-primary-language"
                  className="h-10 w-full rounded-lg border-[var(--border-strong)] bg-background px-3.5 text-[14px] font-medium text-foreground"
                >
                  <SelectValue placeholder="Choose primary language" />
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-64">
                  <SelectGroup>
                    <SelectLabel className="text-[11.5px] font-semibold text-muted-foreground">
                      Popular
                    </SelectLabel>
                    {featuredLanguages.map((lang) => (
                      <SelectItem
                        key={lang.code}
                        value={lang.code}
                        className="text-[14px] font-medium"
                      >
                        {lang.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  {otherLanguages.length > 0 && (
                    <SelectGroup>
                      <SelectLabel className="text-[11.5px] font-semibold text-muted-foreground">
                        All Languages
                      </SelectLabel>
                      {otherLanguages.map((lang) => (
                        <SelectItem
                          key={lang.code}
                          value={lang.code}
                          className="text-[14px] font-medium"
                        >
                          {lang.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
            </div>

            {/* Secondary Language */}
            <div className="flex flex-col gap-2">
              <label
                htmlFor="onboarding-secondary-language"
                className="flex items-center gap-1.5 text-[13.5px] font-semibold text-foreground"
              >
                <Languages className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>Secondary (Optional)</span>
              </label>

              <Select
                value={secondaryLang ?? SECONDARY_NONE_VALUE}
                onValueChange={handleSecondaryChange}
                disabled={isDownloading}
              >
                <SelectTrigger
                  id="onboarding-secondary-language"
                  data-testid="onboarding-secondary-language"
                  className="h-10 w-full rounded-lg border-[var(--border-strong)] bg-background px-3.5 text-[14px] font-medium text-foreground"
                >
                  <SelectValue placeholder="None (English only)" />
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-64">
                  <SelectItem
                    value={SECONDARY_NONE_VALUE}
                    className="text-[14px] font-medium text-muted-foreground"
                  >
                    None — single language
                  </SelectItem>
                  <SelectGroup>
                    <SelectLabel className="text-[11.5px] font-semibold text-muted-foreground">
                      Popular
                    </SelectLabel>
                    {featuredLanguages
                      .filter((lang) => lang.code !== primaryLang)
                      .map((lang) => (
                        <SelectItem
                          key={lang.code}
                          value={lang.code}
                          className="text-[14px] font-medium"
                        >
                          {lang.name}
                        </SelectItem>
                      ))}
                  </SelectGroup>
                  {otherLanguages.length > 0 && (
                    <SelectGroup>
                      <SelectLabel className="text-[11.5px] font-semibold text-muted-foreground">
                        All Languages
                      </SelectLabel>
                      {otherLanguages
                        .filter((lang) => lang.code !== primaryLang)
                        .map((lang) => (
                          <SelectItem
                            key={lang.code}
                            value={lang.code}
                            className="text-[14px] font-medium"
                          >
                            {lang.name}
                          </SelectItem>
                        ))}
                    </SelectGroup>
                  )}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="px-5 pb-4">
            <div className="flex items-center gap-2 rounded-xl bg-[var(--badge-neutral-bg)] px-3.5 py-2.5 text-[13px] font-medium text-[var(--badge-neutral-fg)]">
              <Sparkles className="size-4 shrink-0 text-[var(--brand)]" aria-hidden="true" />
              <span>
                {secondaryName
                  ? `Automatic switching between ${primaryName} and ${secondaryName} is included.`
                  : 'You can add any other language later and PitchFlow will switch automatically.'}
              </span>
            </div>
          </div>

          <Separator className="bg-border" />

          {/* Download Action / Progress / Ready State */}
          <div className="px-5 py-5" aria-live="polite">
            {isDownloading ? (
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[14px] font-semibold text-foreground">
                    Setting up {languageSummaryLabel}
                    {queueProgress && queueProgress.total > 1
                      ? ` (${queueProgress.index} of ${queueProgress.total})`
                      : ''}
                  </span>
                  <span className="text-[14px] font-semibold text-[var(--brand)] tabular-nums">
                    {overallPercent}%
                  </span>
                </div>

                <Progress
                  value={overallPercent}
                  className="h-2.5 bg-[var(--badge-neutral-bg)] [&>[data-slot=progress-indicator]]:bg-[var(--brand)]"
                />

                <div className="flex items-center justify-between gap-3">
                  <p className="truncate text-[13px] font-medium text-muted-foreground tabular-nums">
                    {formatPhaseStatus(progressPhase)}
                    {speedText ? ` · ${speedText}` : ''}
                  </p>

                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={isCancelling}
                    onClick={() => void handleCancelDownload()}
                    className="h-8 shrink-0 gap-1.5 border-border px-3 text-[12.5px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                    <span>{isCancelling ? 'Cancelling…' : 'Cancel'}</span>
                  </Button>
                </div>
              </div>
            ) : allSelectedInstalled ? (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-[var(--success-solid)] px-4 py-3.5 text-white">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-[14px] font-semibold">
                      {languageSummaryLabel} installed &amp; ready
                    </p>
                    <p className="text-[12.5px] text-white/90">
                      Runs completely offline on your Mac with automatic language switching.
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {errorBannerText && (
                  <div className="flex items-start gap-2.5 rounded-xl border-l-4 border-l-[var(--danger-solid)] bg-[#FEF2F2] px-4 py-3 text-[13.5px] font-medium text-[#991B1B] dark:bg-[#291717] dark:text-[#FCA5A5]">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>{errorBannerText}</span>
                  </div>
                )}

                <Button
                  type="button"
                  size="default"
                  onClick={() => void handleStartDownload()}
                  className="h-11 w-full gap-2 rounded-xl bg-gradient-to-b from-[#F04E23] to-[#D93810] text-[14.5px] font-semibold text-white shadow-sm hover:from-[#FA592E] hover:to-[#E23E14]"
                >
                  <Download className="size-4" aria-hidden="true" />
                  <span>
                    {errorBannerText
                      ? 'Retry Download'
                      : `Download ${languageSummaryLabel} (~${formatBytes(estimatedBytes || FALLBACK_SINGLE_BYTES)})`}
                  </span>
                </Button>

                <p className="text-center text-[13px] font-medium text-muted-foreground">
                  One-time download · Works 100% offline afterward
                </p>
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Footer bar */}
      <footer className="mx-auto flex w-full max-w-[580px] items-center justify-between border-t border-border pt-5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="h-9 gap-1.5 px-3 text-[13.5px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Back</span>
        </Button>

        <div className="flex items-center gap-4">
          {!status.ready && (
            <button
              type="button"
              data-testid="onboarding-models-skip"
              onClick={onNext}
              className="cursor-pointer text-[13.5px] font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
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
            className="group h-10 gap-2 rounded-lg bg-gradient-to-b from-[#F04E23] to-[#D93810] px-5 text-[14px] font-semibold text-white hover:from-[#FA592E] hover:to-[#E23E14] disabled:opacity-45"
          >
            <span>Continue</span>
            <ArrowRight
              className="size-4 transition-transform duration-150 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </Button>
        </div>
      </footer>
    </section>
  )
}
