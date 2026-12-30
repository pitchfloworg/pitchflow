import { useEffect } from 'react'
import type { ThemeMode } from '@shared/types/settings'

export function useTheme(themeMode: ThemeMode): void {
  useEffect(() => {
    const root = document.documentElement

    const applyDark = (isDark: boolean): void => {
      root.classList.toggle('dark', isDark)
    }

    if (themeMode === 'dark') {
      applyDark(true)
      return
    }

    if (themeMode === 'light') {
      applyDark(false)
      return
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    applyDark(mediaQuery.matches)

    const handleChange = (event: MediaQueryListEvent): void => {
      applyDark(event.matches)
    }

    mediaQuery.addEventListener('change', handleChange)
    return () => {
      mediaQuery.removeEventListener('change', handleChange)
    }
  }, [themeMode])
}
