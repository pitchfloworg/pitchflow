import type { CSSProperties, JSX } from 'react'
import {
  BookOpen,
  Globe,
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
import { hotkeyDisplayLabel } from '@/libs/formatters'
import { isWindowsPlatform, platformDeviceName } from '@/libs/platform'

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
  { id: 'tweaks', label: 'Settings', icon: SlidersHorizontal },
  { id: 'models', label: 'Languages', icon: Globe },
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
      ? 'Setup Needed'
      : isEngineError
        ? 'Needs Attention'
        : isEngineWarming
          ? 'Starting Up…'
          : 'Ready · Offline'

  const hotkeyLabel = hotkeyDisplayLabel(settings.hotkey)

  const deviceName = platformDeviceName()
  const isWindows = isWindowsPlatform()
  const telemetryTooltip = isReady
    ? `Voice typing is active and runs privately on your ${deviceName}.`
    : isDownloading
      ? `Downloading your selected language packs onto your ${deviceName}.`
      : isEngineError
        ? (engineStatus?.lastError ?? 'Voice engine encountered an error.')
        : !status.ready
          ? 'Open Languages to download a language pack.'
          : `Warming up voice recognition on your ${deviceName}…`

  return (
    <aside
      aria-label="PitchFlow Navigation"
      className="flex h-full w-[232px] shrink-0 flex-col border-r border-border bg-[var(--bg-sidebar)] select-none"
    >
      {/* Top 44px draggable spacer clear of macOS traffic lights */}
      {!isWindows && <div style={DRAG_REGION_STYLE} className="h-[44px] shrink-0" />}

      {/* Sidebar Brand Header */}
      <div
        style={DRAG_REGION_STYLE}
        className={cn('flex items-center gap-3 px-5 pb-6', isWindows ? 'pt-5' : 'pt-1')}
      >
        <PitchFlowMark size={20} />
        <span className="text-[17px] font-semibold tracking-wide text-foreground">
          Pitch<span className="font-semibold text-[var(--brand)]">Flow</span>
        </span>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Main views" style={NO_DRAG_STYLE} className="flex-1 space-y-1.5 px-3.5">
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
                'group flex h-10 w-full cursor-pointer items-center gap-3 rounded-lg px-3.5 text-[14px] font-medium tracking-wide transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                isActive
                  ? 'bg-gradient-to-r from-[#E64319] to-[#F25A2B] text-white shadow-xs'
                  : 'text-muted-foreground hover:bg-[var(--bg-surface-hover)] hover:text-foreground'
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  'size-[18px] shrink-0 transition-colors',
                  isActive ? 'text-white' : 'text-muted-foreground group-hover:text-foreground'
                )}
              />
              <span className="truncate">{item.label}</span>
            </button>
          )
        })}
      </nav>

      {/* Sidebar Footer — Clean Status Card */}
      <div style={NO_DRAG_STYLE} className="p-3.5 pt-2">
        <TooltipProvider delayDuration={300}>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                data-testid="sidebar-telemetry-card"
                onClick={() => onSelectView('models')}
                className="flex w-full cursor-pointer flex-col gap-2 rounded-xl border border-border bg-card px-3.5 py-3 text-left transition-colors outline-none hover:border-[var(--border-strong)] focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'inline-flex size-2.5 shrink-0 rounded-full',
                      isReady
                        ? 'bg-[var(--success-solid)]'
                        : isEngineError
                          ? 'bg-[var(--danger-solid)]'
                          : 'bg-[var(--warning-solid)]'
                    )}
                  />
                  <span className="truncate text-[13px] font-semibold text-foreground">
                    {statusHeadline}
                  </span>
                </div>

                <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground">
                  <span className="shrink-0">Hold</span>
                  <kbd className="inline-flex shrink-0 items-center rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-[11px] leading-tight font-semibold text-foreground">
                    {hotkeyLabel}
                  </kbd>
                  <span className="truncate">to speak</span>
                </div>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={8} className="max-w-[230px] text-[12.5px]">
              {telemetryTooltip}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </aside>
  )
}
