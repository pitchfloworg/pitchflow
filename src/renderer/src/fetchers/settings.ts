import type { AppSettings } from '@shared/types/settings'

export function fetchSettings(): Promise<AppSettings> {
  return window.pitchflow.settings.get()
}

export function updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  return window.pitchflow.settings.update(patch)
}
