import type { CSSProperties, JSX } from 'react'
import {
  BookOpen,
  Cpu,
  Home,
  NotebookPen,
  SlidersHorizontal,
  TextQuote,
  type LucideIcon
} from 'lucide-react'
import useSWR from 'swr'
import type { EngineStatusSnapshot } from '@shared/types/ipc'
import { PitchFlowMark } from '@/components/brand/pitchflow-mark'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@/components/ui/tooltip'
import { fetchEngineStatus } from '@/fetchers/system'
import { useModels } from '@/hooks/use-models'
import { useSettings } from '@/hooks/use-settings'
import { cn } from '@/libs/cn'
import { formatBytes, hotkeyDisplayLabel } from '@/libs/formatters'

export type DashboardViewId =
  | 'home'
  | 'dictionary'
  | 'snippets'
  | 'tweaks'
  | 'models'
  | 'scratchpad'

export interface SidebarNavProps {
  activeView: DashboardViewId
  onSelectView: (view: DashboardViewId) => void
}

export interface DashboardNavItem {
  id: DashboardViewId
  label: string
  icon: LucideIcon
}

export const DASHBOARD_NAV_ITEMS: readonly DashboardNavItem[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'dictionary', label: 'Dictionary', icon: BookOpen },
  { id: 'snippets', label: 'Snippets', icon: TextQuote },
  { id: 'tweaks', label: 'Tweaks', icon: SlidersHorizontal },
  { id: 'models', label: 'Models', icon: Cpu },
  { id: 'scratchpad', label: 'Scratchpad', icon: NotebookPen }
]

const DRAG_REGION_STYLE = {
  WebkitAppRegion: 'drag'
} as CSSProperties

const NO_DRAG_STYLE = {
  WebkitAppRegion: 'no-drag'
} as CSSProperties

export function SidebarNav({ activeView, onSelectView }: SidebarNavProps): JSX.Element {
  const { status, progressByPack } = useModels()
  const { settings } = useSettings()
  const { data: engineStatus } = useSWR<EngineStatusSnapshot>('engine', fetchEngineStatus)

  const hasActiveProgressDownload = Object.values(progressByPack).some(
    (entry) =>
      entry.phase === 'downloading' ||
      entry.phase === 'verifying' ||
      entry.phase === 'extracting'
  )
  const isDownloading = status.activeDownloads.length > 0 || hasActiveProgressDownload
  const isEngineError = engineStatus?.state === 'error'
  const isEngineWarming = engineStatus?.state === 'starting'
  const isReady = status.ready && !isDownloading && !isEngineError && !isEngineWarming

  const statusHeadline = isDownloading
    ? 'Downloading…'
    : !status.ready
      ? 'No Model'
      : isEngineError
        ? 'Engine Error'
        : isEngineWarming
          ? 'Warming Up…'
          : 'TinyASR Ready'

  const diskSummary = formatBytes(status.totalDiskBytes)
  const hotkeyLabel = hotkeyDisplayLabel(settings.hotkey)

  const telemetryTooltip = isReady
    ? engineStatus?.loadedPack
      ? `Pack: ${engineStatus.loadedPack}${engineStatus.threads > 1 ? ` · ${engineStatus.threads}T SIMD` : ' · WASM'}${engineStatus.warmupMs > 0 ? ` · ${Math.round(engineStatus.warmupMs)}ms boot` : ''}`
      : 'Local TinyASR WASM engine standing by — 0 bytes sent to cloud'
    : isDownloading
      ? 'Downloading and SHA-256 verifying TinyASR model files locally'
      : isEngineError
        ? (engineStatus?.lastError ?? 'Local ASR worker reported an error')
        : !status.ready
          ? 'Click to open Models and download a local TinyASR voice pack'
          : 'Initializing local TinyASR WebAssembly runtime'

  return (
    <aside
      aria-label="PitchFlow Studio Navigation"
      className="flex h-full w-[212px] shrink-0 flex-col border-r border-border bg-[var(--bg-sidebar)] select-none"
    >
      {/* Top 38px draggable spacer clear of macOS traffic lights */}
      <div style={DRAG_REGION_STYLE} className="h-[38px] shrink-0" />

      {/* Sidebar Brand Header */}
      <div style={DRAG_REGION_STYLE} className="flex items-center gap-2.5 px-4 pt-1 pb-4">
        <PitchFlowMark size={18} />
        <span className="text-[15px] font-semibold tracking-[-0.02em] text-foreground">
          Pitch
          <em className="font-serif text-[17px] font-normal italic">Flow</em>
        </span>
      </div>

      {/* Primary Studio Navigation */}
      <nav aria-label="Studio views" style={NO_DRAG_STYLE} className="flex-1 space-y-0.5 px-2.5">
        {DASHBOARD_NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const isActive = activeView === item.id

          return (
            <button
              key={item.id}
              type="button"
              data-testid={`nav-${item.id}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectView(item.id)}
              className={cn(
                'group relative flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                isActive
                  ? 'bg-[var(--brand-soft)] font-medium text-[var(--brand)]'
                  : 'font-normal text-muted-foreground hover:bg-[var(--bg-surface-hover)] hover:text-foreground'
              )}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 bottom-1.5 left-0 w-[2.5px] rounded-r-full bg-[var(--brand)]"
                />
              )}
              <Icon
                aria-hidden="true"
                className={cn(
                  'size-[15px] shrink-0 transition-colors',
                  isActive
                    ? 'text-[var(--brand)]'
                    : 'text-muted-foreground group-hover:text-foreground'
                )}
              />
              <span className="truncate">{item.label}</span>
            </button>
          )
        })}
      </nav>

      {/* Sidebar Footer — Hardware Telemetry Strip */}
      <div style={NO_DRAG_STYLE} className="p-2.5 pt-2">
        <TooltipProvider delayDuration={300}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-testid="sidebar-telemetry-card"
                onClick={() => onSelectView('models')}
                className="flex w-full cursor-pointer flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2.5 text-left transition-colors outline-none hover:border-[var(--border-strong)] focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="relative flex size-2 shrink-0 items-center justify-center">
                    {(isReady || isDownloading || isEngineWarming) && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute inline-flex size-full animate-ping rounded-full opacity-55',
                          isReady ? 'bg-[var(--success)]' : 'bg-[var(--warning)]'
                        )}
                      />
                    )}
                    <span
                      aria-hidden="true"
                      className={cn(
                        'relative inline-flex size-2 rounded-full',
                        isReady
                          ? 'bg-[var(--success)]'
                          : isEngineError
                            ? 'bg-[var(--danger)]'
                            : 'bg-[var(--warning)]'
                      )}
                    />
                  </span>
                  <span className="truncate text-[11.5px] font-medium tracking-[-0.01em] text-foreground tabular-nums">
                    {statusHeadline}
                    <span className="text-muted-foreground"> · {diskSummary}</span>
                  </span>
                </div>

                <div className="flex min-w-0 items-center gap-1 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                  <span className="shrink-0">Hold</span>
                  <kbd className="inline-flex shrink-0 items-center rounded-[4px] border border-border bg-background px-1 py-px font-mono text-[10px] leading-tight font-medium text-foreground shadow-[0_1px_0_0_var(--border)]">
                    {hotkeyLabel}
                  </kbd>
                  <span className="truncate">· 0 B cloud</span>
                </div>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8} className="max-w-[220px] font-mono text-[11px]">
              {telemetryTooltip}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </aside>
  )
}
