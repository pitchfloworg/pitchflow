import { useEffect, useRef, type CSSProperties, type JSX, type ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import {
  DASHBOARD_NAV_ITEMS,
  SidebarNav,
  type DashboardViewId
} from '@/components/layout/sidebar-nav'

export interface DashboardShellProps {
  activeView: DashboardViewId
  onSelectView: (view: DashboardViewId) => void
  children: ReactNode
}

const DRAG_HEADER_STYLE = {
  WebkitAppRegion: 'drag'
} as CSSProperties

const VIEW_TITLE_MAP: Record<DashboardViewId, string> = DASHBOARD_NAV_ITEMS.reduce(
  (acc, item) => {
    acc[item.id] = item.label
    return acc
  },
  {} as Record<DashboardViewId, string>
)

export function DashboardShell({
  activeView,
  onSelectView,
  children
}: DashboardShellProps): JSX.Element {
  const currentTitle = VIEW_TITLE_MAP[activeView]
  const mainRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (mainRef.current !== null) {
      mainRef.current.scrollTop = 0
    }
  }, [activeView])

  return (
    <div
      data-testid="dashboard-shell"
      data-active-view={activeView}
      className="flex h-screen w-screen overflow-hidden bg-background text-foreground"
    >
      <SidebarNav activeView={activeView} onSelectView={onSelectView} />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top 38px macOS hiddenInset draggable header strip */}
        <header
          style={DRAG_HEADER_STYLE}
          className="flex h-[38px] shrink-0 items-center justify-between border-b border-border/80 bg-background px-6 select-none"
        >
          <div className="flex items-center gap-2">
            <h1 className="text-[13px] font-semibold tracking-[-0.01em] text-foreground">
              {currentTitle}
            </h1>
          </div>

          <span
            data-testid="offline-status-chip"
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 font-mono text-[10.5px] font-medium text-muted-foreground"
          >
            <ShieldCheck aria-hidden="true" className="size-3 text-[var(--success)]" />
            100% Offline
          </span>
        </header>

        <main ref={mainRef} className="flex-1 overflow-y-auto px-6 pt-3 pb-6">
          {children}
        </main>
      </div>
    </div>
  )
}
