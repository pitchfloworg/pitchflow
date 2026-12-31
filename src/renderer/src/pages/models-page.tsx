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
  findPackForLanguage,
  getLanguageName,
  SUPPORTED_LANGUAGES,
  TINYASR_MODEL_CATALOG
} from '@shared/constants/models'
import type {
  DownloadProgress,
  ModelCatalogEntry,
  ModelDownloadPhase
} from '@shared/types/model'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { useModels } from '@/hooks/use-models'
import { useSettings } from '@/hooks/use-settings'
import { cn } from '@/libs/cn'
import { formatBytes } from '@/libs/formatters'

const STORAGE_METER_SOFT_CAP_BYTES = 250_000_000
const NO_SECONDARY_VALUE = '__none__'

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
      return 'Verifying'
    case 'extracting':
      return 'Installing'
    case 'ready':
      return 'Ready'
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

function normalizeBaseLang(code: string): string {
  return code.trim().toLowerCase().split(/[-_]/)[0] ?? ''
}

function packIncludesLanguage(pack: ModelCatalogEntry, langCode: string | null): boolean {
  if (!langCode) {
    return false
  }
  const target = normalizeBaseLang(langCode)
  if (!target) {
    return false
  }
  return pack.languages.some((code) => normalizeBaseLang(code) === target)
}

function getUniqueBaseLanguageCodes(languages: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const code of languages) {
    const base = normalizeBaseLang(code)
    if (!base || seen.has(base)) continue
    seen.add(base)
    result.push(base)
  }
  return result
}

function matchesSearchQuery(pack: ModelCatalogEntry, rawQuery: string): boolean {
  const normalized = rawQuery.trim().toLowerCase()
  if (!normalized) {
    return true
  }

  const languageNames = getUniqueBaseLanguageCodes(pack.languages).map((code) =>
    getLanguageName(code)
  )

  const haystack = [
    pack.label,
    pack.id,
    pack.description,
    ...pack.languages,
    ...languageNames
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

  // Count how many distinct languages are ready for auto-switching
  const activeCandidateLanguageCount = useMemo(() => {
    const langs = new Set<string>()
    const primaryBase = normalizeBaseLang(settings.primaryLanguage)
    if (primaryBase) langs.add(primaryBase)
    if (settings.secondaryLanguage) {
      const secondaryBase = normalizeBaseLang(settings.secondaryLanguage)
      if (secondaryBase) langs.add(secondaryBase)
    }
    if (installedAsrPacks.length >= 2) {
      for (const pack of installedAsrPacks) {
        for (const code of getUniqueBaseLanguageCodes(pack.languages)) {
          langs.add(code)
        }
      }
    }
    return langs.size
  }, [installedAsrPacks, settings.primaryLanguage, settings.secondaryLanguage])

  const sortedFilteredPacks = useMemo(() => {
    const filtered = asrPacks.filter((pack) => matchesSearchQuery(pack, searchQuery))
    const primaryLang = settings.primaryLanguage
    const secondaryLang = settings.secondaryLanguage

    return [...filtered].sort((a, b) => {
      const aInstalled = installedSet.has(a.id)
      const bInstalled = installedSet.has(b.id)
      const aPrimary = aInstalled && packIncludesLanguage(a, primaryLang)
      const bPrimary = bInstalled && packIncludesLanguage(b, primaryLang)
      const aSecondary = aInstalled && packIncludesLanguage(a, secondaryLang)
      const bSecondary = bInstalled && packIncludesLanguage(b, secondaryLang)

      if (aPrimary !== bPrimary) {
        return aPrimary ? -1 : 1
      }
      if (aSecondary !== bSecondary) {
        return aSecondary ? -1 : 1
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
  }, [asrPacks, installedSet, searchQuery, settings.primaryLanguage, settings.secondaryLanguage])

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

        if (pack.kind === 'asr') {
          const nextInstalledSet = new Set(nextStatus.installedIds)
          const remainingAsr = asrPacks.filter((entry) => nextInstalledSet.has(entry.id))
          const stillSupportsPrimary = remainingAsr.some((entry) =>
            packIncludesLanguage(entry, settings.primaryLanguage)
          )
          const fallbackLang = remainingAsr[0]?.languages[0]
          if (!stillSupportsPrimary && fallbackLang) {
            void updateSetting('primaryLanguage', fallbackLang).catch(() => undefined)
          }
          if (settings.secondaryLanguage) {
            const stillSupportsSecondary = remainingAsr.some((entry) =>
              packIncludesLanguage(entry, settings.secondaryLanguage)
            )
            if (!stillSupportsSecondary) {
              void updateSetting('secondaryLanguage', null).catch(() => undefined)
            }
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
    [
      asrPacks,
      remove,
      settings.primaryLanguage,
      settings.secondaryLanguage,
      updateSetting
    ]
  )

  const handlePrimaryLanguageChange = useCallback(
    async (nextCode: string) => {
      await updateSetting('primaryLanguage', nextCode)
      if (
        settings.secondaryLanguage &&
        normalizeBaseLang(settings.secondaryLanguage) === normalizeBaseLang(nextCode)
      ) {
        await updateSetting('secondaryLanguage', null)
      }
      const targetPack = findPackForLanguage(nextCode, status.installedIds)
      if (targetPack && !installedSet.has(targetPack.id) && !isPackDownloading(targetPack.id)) {
        void handleDownload(targetPack.id)
      }
    },
    [
      handleDownload,
      installedSet,
      isPackDownloading,
      settings.secondaryLanguage,
      status.installedIds,
      updateSetting
    ]
  )

  const handleSecondaryLanguageChange = useCallback(
    async (nextValue: string) => {
      const nextCode = nextValue === NO_SECONDARY_VALUE ? null : nextValue
      await updateSetting('secondaryLanguage', nextCode)
      if (!nextCode) {
        return
      }
      if (!settings.autoDetectLanguage) {
        await updateSetting('autoDetectLanguage', true)
      }
      const targetPack = findPackForLanguage(nextCode, status.installedIds)
      if (targetPack && !installedSet.has(targetPack.id) && !isPackDownloading(targetPack.id)) {
        void handleDownload(targetPack.id)
      }
    },
    [
      handleDownload,
      installedSet,
      isPackDownloading,
      settings.autoDetectLanguage,
      status.installedIds,
      updateSetting
    ]
  )

  const handleSetPrimary = useCallback(
    async (pack: ModelCatalogEntry) => {
      const targetLang = pack.languages[0]
      if (!targetLang) {
        return
      }
      await updateSetting('primaryLanguage', normalizeBaseLang(targetLang))
    },
    [updateSetting]
  )

  const handleToggleAutoDetect = useCallback(
    (checked: boolean) => {
      void updateSetting('autoDetectLanguage', checked)
    },
    [updateSetting]
  )

  const primaryBase = normalizeBaseLang(settings.primaryLanguage) || 'en'
  const secondaryBase = settings.secondaryLanguage
    ? normalizeBaseLang(settings.secondaryLanguage)
    : null

  const secondaryOptions = useMemo(
    () => SUPPORTED_LANGUAGES.filter((lang) => lang.code !== primaryBase),
    [primaryBase]
  )

  const storageMeterPercent =
    status.totalDiskBytes <= 0
      ? 0
      : Math.max(
          4,
          Math.min(100, Math.round((status.totalDiskBytes / STORAGE_METER_SOFT_CAP_BYTES) * 100))
        )

  const isAutoSwitchLive =
    settings.autoDetectLanguage && status.ready && activeCandidateLanguageCount >= 2

  return (
    <div data-testid="models-page" className="mx-auto flex w-full max-w-[840px] flex-col gap-6 pb-10">
      {/* Page Header */}
      <header>
        <h1 className="font-sans text-[26px] leading-[1.15] font-bold tracking-tight text-foreground">
          Languages
        </h1>
        <p className="mt-1.5 text-[14px] leading-[1.5] font-medium text-muted-foreground">
          Pick your primary and secondary languages. PitchFlow downloads what you need and
          switches automatically as you speak.
        </p>
      </header>

      {/* Active Languages & Auto-Switching Card */}
      <Card
        data-testid="models-storage-card"
        className="gap-0 overflow-hidden rounded-2xl border border-border bg-card py-0 shadow-none"
      >
        <div className="flex flex-col gap-4 px-5 py-5">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 items-center justify-center rounded-lg bg-[var(--brand)] text-[var(--brand-foreground)]">
              <Sparkles className="size-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold text-foreground">
                Your Speaking Languages
              </h2>
              <p className="text-[13px] font-medium text-muted-foreground">
                Choosing a new language automatically downloads its voice pack.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* Primary Language Picker */}
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="models-primary-lang"
                className="text-[13px] font-semibold text-foreground"
              >
                Primary Language
              </label>
              <Select
                value={primaryBase}
                onValueChange={(value) => {
                  void handlePrimaryLanguageChange(value)
                }}
              >
                <SelectTrigger
                  id="models-primary-lang"
                  data-testid="models-primary-language-select"
                  className="h-10 w-full rounded-xl border-border bg-background text-[14px] font-medium shadow-none"
                >
                  <SelectValue placeholder="Select primary language" />
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-72">
                  {SUPPORTED_LANGUAGES.map((lang) => (
                    <SelectItem
                      key={lang.code}
                      value={lang.code}
                      className="text-[14px] font-medium"
                    >
                      {lang.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Secondary Language Picker */}
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="models-secondary-lang"
                className="text-[13px] font-semibold text-foreground"
              >
                Secondary Language{' '}
                <span className="font-medium text-muted-foreground">(Optional)</span>
              </label>
              <Select
                value={secondaryBase ?? NO_SECONDARY_VALUE}
                onValueChange={(value) => {
                  void handleSecondaryLanguageChange(value)
                }}
              >
                <SelectTrigger
                  id="models-secondary-lang"
                  data-testid="models-secondary-language-select"
                  className="h-10 w-full rounded-xl border-border bg-background text-[14px] font-medium shadow-none"
                >
                  <SelectValue placeholder="None (single language)" />
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-72">
                  <SelectItem
                    value={NO_SECONDARY_VALUE}
                    className="text-[14px] font-medium text-muted-foreground"
                  >
                    None
                  </SelectItem>
                  {secondaryOptions.map((lang) => (
                    <SelectItem
                      key={lang.code}
                      value={lang.code}
                      className="text-[14px] font-medium"
                    >
                      {lang.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <Separator />

        {/* Automatic Language Switching Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <label htmlFor="auto-detect-language-switch" className="min-w-[220px] flex-1 cursor-pointer">
            <span className="block text-[14px] font-semibold text-foreground">
              Automatic Language Switching
            </span>
            <span className="mt-0.5 block text-[13px] leading-[1.45] font-medium text-muted-foreground">
              {activeCandidateLanguageCount >= 2
                ? `Automatically detects and switches between ${getLanguageName(primaryBase)}${
                    secondaryBase ? `, ${getLanguageName(secondaryBase)},` : ''
                  } and any other language packs you download below.`
                : 'Pick a secondary language above or download another pack below to switch languages automatically.'}
            </span>
          </label>

          <div className="flex shrink-0 items-center gap-3">
            {isAutoSwitchLive && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--success-solid)] px-3 py-1 text-[12px] font-semibold text-[var(--success-foreground)]">
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                Auto-Switch Active
              </span>
            )}
            <Switch
              id="auto-detect-language-switch"
              data-testid="tinylid-autodetect-switch"
              checked={settings.autoDetectLanguage}
              onCheckedChange={handleToggleAutoDetect}
              aria-label="Automatic Language Switching"
            />
          </div>
        </div>

        <Separator />

        {/* Storage Summary Footer */}
        <div className="flex flex-col gap-3 bg-muted/45 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <HardDrive className="size-4 text-muted-foreground" aria-hidden="true" />
              <span
                data-testid="models-storage-used"
                className="text-[13.5px] font-semibold text-foreground tabular-nums"
              >
                {`${formatBytes(status.totalDiskBytes)} stored on your Mac · ${installedAsrCount} ${
                  installedAsrCount === 1 ? 'pack' : 'packs'
                } installed`}
              </span>
            </div>

            <span
              data-testid="models-core-status"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold',
                status.ready
                  ? 'bg-[var(--success-solid)] text-[var(--success-foreground)]'
                  : 'bg-[var(--warning-solid)] text-[var(--warning-foreground)]'
              )}
            >
              {status.ready ? (
                <ShieldCheck className="size-3.5" aria-hidden="true" />
              ) : (
                <AlertCircle className="size-3.5" aria-hidden="true" />
              )}
              <span>{status.ready ? 'Ready Offline' : 'Download a Language'}</span>
            </span>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[var(--brand)] to-[var(--brand-hover)] transition-[width] duration-300"
              style={{ width: `${storageMeterPercent}%` }}
            />
          </div>
        </div>
      </Card>

      {/* Searchable All-38 Language Packs List */}
      <section aria-label="All Language Packs" className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="size-4 text-muted-foreground" aria-hidden="true" />
            <h2 className="text-[16px] font-semibold text-foreground">All Language Packs</h2>
          </div>

          <span
            data-testid="models-pack-count"
            className="inline-flex items-center rounded-full bg-[var(--badge-neutral-bg)] px-3 py-1 text-[12px] font-semibold text-[var(--badge-neutral-fg)] tabular-nums"
          >
            Showing {sortedFilteredPacks.length} of {asrPacks.length} packs
          </span>
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="text"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            data-testid="models-search-input"
            placeholder="Search any language (e.g. Hindi, Spanish, Japanese, French)…"
            aria-label="Search language packs"
            className="h-10 rounded-xl border-border bg-card pr-9 pl-10 text-[14px] font-medium shadow-none placeholder:text-muted-foreground/80"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear language pack search"
              className="absolute top-1/2 right-2.5 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <Card className="gap-0 overflow-hidden rounded-2xl border border-border bg-card py-0 shadow-none">
          {sortedFilteredPacks.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 px-6 py-12 text-center">
              <p className="text-[15px] font-semibold text-foreground">
                No language packs match &ldquo;{searchQuery.trim()}&rdquo;
              </p>
              <p className="text-[13.5px] font-medium text-muted-foreground">
                Try searching for English, Hindi, Spanish, French, or Japanese.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSearchQuery('')}
                className="mt-1 h-9 rounded-xl border-border px-4 text-[13px] font-semibold"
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
                const isSecondary =
                  isInstalled &&
                  !isPrimary &&
                  packIncludesLanguage(pack, settings.secondaryLanguage)
                const isRemoving = Boolean(removingIds[pack.id])
                const isCancelling = Boolean(cancellingIds[pack.id])
                const packProgress = progressByPack[pack.id]
                const metrics = getProgressMetrics(packProgress, pack.gzipBytes)
                const packError =
                  errorByPack[pack.id] ??
                  (packProgress?.phase === 'error' ? packProgress.error ?? null : null)
                const uniqueLangs = getUniqueBaseLanguageCodes(pack.languages)

                return (
                  <li
                    key={pack.id}
                    data-testid="model-pack-row"
                    data-pack-id={pack.id}
                    className={cn(
                      'flex flex-col gap-3 px-5 py-4 transition-colors duration-150',
                      isPrimary ? 'bg-[var(--brand-soft)]/50' : 'hover:bg-secondary/45'
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="text-[15px] font-semibold text-foreground">
                            {pack.label}
                          </span>
                          <span className="text-[13px] font-medium text-muted-foreground tabular-nums">
                            {formatBytes(pack.gzipBytes)}
                          </span>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {uniqueLangs.map((code) => {
                            const isSelectedLang =
                              (isPrimary && code === primaryBase) ||
                              (isInstalled && secondaryBase !== null && code === secondaryBase)
                            return (
                              <span
                                key={code}
                                className={cn(
                                  'inline-flex items-center rounded-md px-2 py-0.5 text-[12px] font-semibold',
                                  isSelectedLang
                                    ? 'bg-[var(--brand)] text-[var(--brand-foreground)]'
                                    : 'bg-[var(--badge-neutral-bg)] text-[var(--badge-neutral-fg)]'
                                )}
                              >
                                {getLanguageName(code)}
                              </span>
                            )
                          })}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {isDownloading ? (
                          <div className="flex items-center gap-3">
                            <div className="flex w-40 flex-col gap-1.5">
                              <div className="flex items-center justify-between gap-2 text-[12px] font-semibold tabular-nums">
                                <span className="truncate text-muted-foreground">
                                  {metrics.speedText ?? metrics.phaseText}
                                </span>
                                <span className="text-[var(--brand)]">{metrics.percent}%</span>
                              </div>
                              <Progress
                                value={metrics.percent}
                                className="h-2 bg-[var(--brand-soft)] [&>[data-slot=progress-indicator]]:bg-[var(--brand)]"
                              />
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isCancelling}
                              onClick={() => void handleCancel(pack.id)}
                              className="h-8 gap-1 rounded-lg border-border px-2.5 text-[12.5px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
                            >
                              <X className="size-3.5" aria-hidden="true" />
                              <span>{isCancelling ? 'Cancelling…' : 'Cancel'}</span>
                            </Button>
                          </div>
                        ) : isInstalled ? (
                          <>
                            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--success-solid)] px-2.5 py-1 text-[12px] font-semibold text-[var(--success-foreground)]">
                              <CheckCircle2 className="size-3.5" aria-hidden="true" />
                              <span>Installed</span>
                            </span>

                            {isPrimary ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand)] px-2.5 py-1 text-[12px] font-semibold text-[var(--brand-foreground)]">
                                <Star className="size-3 fill-current" aria-hidden="true" />
                                <span>Primary</span>
                              </span>
                            ) : isSecondary ? (
                              <span className="inline-flex items-center rounded-full bg-[var(--badge-neutral-bg)] px-2.5 py-1 text-[12px] font-semibold text-[var(--badge-neutral-fg)]">
                                Secondary
                              </span>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => void handleSetPrimary(pack)}
                                className="h-8 rounded-lg border-border bg-background px-3 text-[12.5px] font-semibold text-foreground hover:bg-secondary"
                              >
                                Make Primary
                              </Button>
                            )}

                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={isRemoving}
                              onClick={() => void handleRemove(pack)}
                              aria-label={`Delete ${pack.label}`}
                              className="h-8 gap-1 rounded-lg px-2.5 text-[12.5px] font-medium text-muted-foreground hover:bg-[var(--danger-solid)] hover:text-[var(--danger-foreground)]"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                              <span>{isRemoving ? 'Deleting…' : 'Delete'}</span>
                            </Button>
                          </>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void handleDownload(pack.id)}
                            className="h-8 gap-1.5 rounded-lg border-[var(--border-strong)] bg-background px-3.5 text-[13px] font-semibold text-foreground hover:border-[var(--brand)] hover:bg-[var(--brand)] hover:text-[var(--brand-foreground)]"
                          >
                            <Download className="size-3.5" aria-hidden="true" />
                            <span>Download</span>
                          </Button>
                        )}
                      </div>
                    </div>

                    {packError && (
                      <div className="flex items-start gap-2 rounded-xl border-2 border-[var(--danger-solid)] bg-background px-3.5 py-2.5 text-[13px] font-medium text-[var(--danger)]">
                        <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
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
