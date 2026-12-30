import { useCallback } from 'react'
import useSWR from 'swr'
import type { PermissionsSnapshot } from '@shared/types/ipc'
import {
  fetchPermissions,
  openAccessibilitySettings as openAccessibilitySettingsFetcher,
  requestMicrophoneAccess
} from '@/fetchers/system'

export const DEFAULT_PERMISSIONS: PermissionsSnapshot = {
  microphone: 'not-determined',
  accessibility: false,
  inputMonitoring: false
}

export interface UsePermissionsOptions {
  pollMs?: number
}

export interface UsePermissionsResult {
  permissions: PermissionsSnapshot
  data: PermissionsSnapshot | undefined
  isLoading: boolean
  isValidating: boolean
  error: unknown
  mutate: () => Promise<PermissionsSnapshot | undefined>
  requestMicrophone: () => Promise<boolean>
  openAccessibilitySettings: () => Promise<void>
}

export function usePermissions(options?: UsePermissionsOptions): UsePermissionsResult {
  const { data, error, isLoading, isValidating, mutate } = useSWR<PermissionsSnapshot>(
    'permissions',
    fetchPermissions,
    {
      refreshInterval: options?.pollMs ?? 0
    }
  )

  const requestMicrophone = useCallback(async (): Promise<boolean> => {
    const granted = await requestMicrophoneAccess()
    await mutate()
    return granted
  }, [mutate])

  const openAccessibilitySettings = useCallback(async (): Promise<void> => {
    await openAccessibilitySettingsFetcher()
  }, [])

  const revalidate = useCallback(() => mutate(), [mutate])

  return {
    permissions: data ?? DEFAULT_PERMISSIONS,
    data,
    isLoading,
    isValidating,
    error,
    mutate: revalidate,
    requestMicrophone,
    openAccessibilitySettings
  }
}
