import { useCallback } from 'react'
import useSWR from 'swr'
import { DEFAULT_APP_SETTINGS, type AppSettings } from '@shared/types/settings'
import { fetchSettings, updateSettings as updateSettingsFetcher } from '@/fetchers/settings'

export interface UseSettingsResult {
  settings: AppSettings
  data: AppSettings | undefined
  isLoading: boolean
  isValidating: boolean
  error: unknown
  mutate: () => Promise<AppSettings | undefined>
  updateSetting: <K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K]
  ) => Promise<AppSettings>
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>
}

export function useSettings(): UseSettingsResult {
  const { data, error, isLoading, isValidating, mutate } = useSWR<AppSettings>(
    'settings',
    fetchSettings
  )

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>): Promise<AppSettings> => {
      const updated = await mutate(
        async () => updateSettingsFetcher(patch),
        {
          optimisticData: (current) => ({
            ...(current ?? DEFAULT_APP_SETTINGS),
            ...patch
          }),
          rollbackOnError: true,
          populateCache: true,
          revalidate: false
        }
      )
      return updated ?? { ...(data ?? DEFAULT_APP_SETTINGS), ...patch }
    },
    [data, mutate]
  )

  const updateSetting = useCallback(
    async <K extends keyof AppSettings>(key: K, value: AppSettings[K]): Promise<AppSettings> => {
      return updateSettings({ [key]: value } as Partial<AppSettings>)
    },
    [updateSettings]
  )

  const revalidate = useCallback(() => mutate(), [mutate])

  return {
    settings: data ?? DEFAULT_APP_SETTINGS,
    data,
    isLoading,
    isValidating,
    error,
    mutate: revalidate,
    updateSetting,
    updateSettings
  }
}
