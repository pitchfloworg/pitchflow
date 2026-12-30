import { shell, systemPreferences } from 'electron'
import type { PermissionsSnapshot } from '@shared/types/ipc'
import type { KeyHookPermissionStatus } from '@shared/types/native'

type MicrophoneStatus = PermissionsSnapshot['microphone']

const ACCESSIBILITY_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'

const VALID_MICROPHONE_STATUSES: ReadonlySet<MicrophoneStatus> = new Set([
  'granted',
  'denied',
  'not-determined',
  'restricted',
  'unknown'
])

const normalizeMicrophoneStatus = (status: string): MicrophoneStatus =>
  VALID_MICROPHONE_STATUSES.has(status as MicrophoneStatus)
    ? (status as MicrophoneStatus)
    : 'unknown'

export interface PermissionsService {
  getPermissionsSnapshot: () => Promise<PermissionsSnapshot>
  requestMicrophonePermission: () => Promise<boolean>
  openAccessibilitySettings: () => Promise<void>
}

export const getPermissionsSnapshot = async (
  checkNative?: () => Promise<KeyHookPermissionStatus>
): Promise<PermissionsSnapshot> => {
  const microphone: MicrophoneStatus =
    process.platform === 'darwin'
      ? normalizeMicrophoneStatus(systemPreferences.getMediaAccessStatus('microphone'))
      : 'granted'

  const electronAccessibility =
    process.platform === 'darwin'
      ? systemPreferences.isTrustedAccessibilityClient(false)
      : true

  let nativeStatus: KeyHookPermissionStatus | null = null
  if (checkNative) {
    try {
      nativeStatus = await checkNative()
    } catch {
      nativeStatus = null
    }
  }

  const accessibility = nativeStatus
    ? electronAccessibility || nativeStatus.accessibility
    : electronAccessibility
  const inputMonitoring = nativeStatus ? nativeStatus.inputMonitoring : accessibility

  return {
    microphone,
    accessibility,
    inputMonitoring
  }
}

export const requestMicrophonePermission = async (): Promise<boolean> => {
  if (process.platform !== 'darwin') {
    return true
  }
  return systemPreferences.askForMediaAccess('microphone')
}

export const openAccessibilitySettings = async (): Promise<void> => {
  if (process.platform !== 'darwin') {
    return
  }
  systemPreferences.isTrustedAccessibilityClient(true)
  await shell.openExternal(ACCESSIBILITY_SETTINGS_URL)
}

export const createPermissionsService = (
  checkNative?: () => Promise<KeyHookPermissionStatus>
): PermissionsService => ({
  getPermissionsSnapshot: () => getPermissionsSnapshot(checkNative),
  requestMicrophonePermission,
  openAccessibilitySettings
})
