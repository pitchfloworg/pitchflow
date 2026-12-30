import { useCallback, useEffect, useState, type JSX } from 'react'
import { DashboardShell } from '@/components/layout/dashboard-shell'
import type { DashboardViewId } from '@/components/layout/sidebar-nav'
import { useIpcSync } from '@/hooks/use-ipc-sync'
import { useSettings } from '@/hooks/use-settings'
import { useTheme } from '@/hooks/use-theme'
import { DictionaryPage } from '@/pages/dictionary-page'
import { HomePage } from '@/pages/home-page'
import { ModelsPage } from '@/pages/models-page'
import { OnboardingPage } from '@/pages/onboarding-page'
import { ScratchpadPage } from '@/pages/scratchpad-page'
import { SnippetsPage } from '@/pages/snippets-page'
import { TweaksPage } from '@/pages/tweaks-page'

const VALID_DASHBOARD_VIEWS: ReadonlySet<DashboardViewId> = new Set([
  'home',
  'dictionary',
  'snippets',
  'tweaks',
  'models',
  'scratchpad'
])

function parseHashToView(hash: string): DashboardViewId | null {
  const normalized = hash.replace(/^#\/?/, '').split('?')[0]?.trim().toLowerCase() ?? ''
  if (VALID_DASHBOARD_VIEWS.has(normalized as DashboardViewId)) {
    return normalized as DashboardViewId
  }
  return null
}

function getInitialDashboardView(): DashboardViewId {
  if (typeof window === 'undefined') {
    return 'home'
  }
  return parseHashToView(window.location.hash) ?? 'home'
}

export function App(): JSX.Element {
  useIpcSync()

  const { settings, isLoading, updateSetting } = useSettings()
  useTheme(settings.theme)

  const [activeView, setActiveView] = useState<DashboardViewId>(getInitialDashboardView)

  useEffect(() => {
    const handleHashChange = (): void => {
      const nextView = parseHashToView(window.location.hash)
      if (nextView) {
        setActiveView(nextView)
      }
    }

    window.addEventListener('hashchange', handleHashChange)
    return () => {
      window.removeEventListener('hashchange', handleHashChange)
    }
  }, [])

  const handleSelectView = useCallback((view: DashboardViewId): void => {
    setActiveView(view)
    const targetHash = `#/${view}`
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, '', targetHash)
    }
  }, [])

  const handleOnboardingComplete = useCallback((): void => {
    const hashView = parseHashToView(window.location.hash)
    handleSelectView(hashView ?? 'home')
  }, [handleSelectView])

  const handleRerunOnboarding = useCallback((): void => {
    void updateSetting('onboardingCompleted', false)
  }, [updateSetting])

  if (isLoading) {
    return (
      <div
        data-testid="app-loading"
        aria-busy="true"
        className="min-h-screen w-screen bg-background"
      />
    )
  }

  if (!settings.onboardingCompleted) {
    return <OnboardingPage onComplete={handleOnboardingComplete} />
  }

  return (
    <DashboardShell activeView={activeView} onSelectView={handleSelectView}>
      {activeView === 'home' && <HomePage onNavigate={handleSelectView} />}
      {activeView === 'dictionary' && <DictionaryPage />}
      {activeView === 'snippets' && <SnippetsPage />}
      {activeView === 'tweaks' && <TweaksPage onRerunOnboarding={handleRerunOnboarding} />}
      {activeView === 'models' && <ModelsPage />}
      {activeView === 'scratchpad' && <ScratchpadPage />}
    </DashboardShell>
  )
}
