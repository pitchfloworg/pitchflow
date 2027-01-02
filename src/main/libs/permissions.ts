import { execFile } from 'node:child_process'
import { app, shell, systemPreferences } from 'electron'
import type { PermissionsSnapshot } from '@shared/types/ipc'
import type { KeyHookPermissionStatus } from '@shared/types/native'

type MicrophoneStatus = PermissionsSnapshot['microphone']

const ACCESSIBILITY_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
const PITCHFLOW_BUNDLE_ID = 'com.pitchflow.app'
const TCCUTIL_TIMEOUT_MS = 2000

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

const resetStaleAccessibilityTcc = (): Promise<void> =>
  new Promise((resolve) => {
    execFile(
      '/usr/bin/tccutil',
      ['reset', 'Accessibility', PITCHFLOW_BUNDLE_ID],
      { timeout: TCCUTIL_TIMEOUT_MS },
      () => {
        resolve()
      }
    )
  })

export interface PermissionsService {
  getPermissionsSnapshot: () => Promise<PermissionsSnapshot>
  requestMicrophonePermission: () => Promise<boolean>
  openAccessibilitySettings: () => Promise<void>
}

const WINDOWS_MIC_PRIVACY_SETTINGS_URL = 'ms-settings:privacy-microphone'

const getWindowsMicrophoneStatus = (): MicrophoneStatus => {
  try {
    const raw = systemPreferences.getMediaAccessStatus('microphone')
    if (raw === 'denied' || raw === 'restricted') {
      return raw
    }
    return 'granted'
  } catch {
    return 'granted'
  }
}

export const getPermissionsSnapshot = async (
  checkNative?: () => Promise<KeyHookPermissionStatus>
): Promise<PermissionsSnapshot> => {
  const microphone: MicrophoneStatus =
    process.platform === 'darwin'
      ? normalizeMicrophoneStatus(systemPreferences.getMediaAccessStatus('microphone'))
      : process.platform === 'win32'
        ? getWindowsMicrophoneStatus()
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
    ? nativeStatus.accessibility
    : electronAccessibility
  const inputMonitoring = nativeStatus ? nativeStatus.inputMonitoring : accessibility

  return {
    microphone,
    accessibility,
    inputMonitoring
  }
}

export const requestMicrophonePermission = async (): Promise<boolean> => {
  if (process.platform === 'win32') {
    const status = getWindowsMicrophoneStatus()
    if (status === 'denied' || status === 'restricted') {
      await shell.openExternal(WINDOWS_MIC_PRIVACY_SETTINGS_URL)
      return false
    }
    return true
  }
  if (process.platform !== 'darwin') {
    return true
  }
  return systemPreferences.askForMediaAccess('microphone')
}

export const openAccessibilitySettings = async (
  checkNative?: () => Promise<KeyHookPermissionStatus>
): Promise<void> => {
  if (process.platform !== 'darwin') {
    return
  }

  const isPackaged = Boolean((app as { isPackaged?: boolean } | undefined)?.isPackaged)
  if (isPackaged && process.env.PITCHFLOW_E2E !== '1') {
    let trusted = systemPreferences.isTrustedAccessibilityClient(false)
    if (checkNative) {
      try {
        const native = await checkNative()
        trusted = native.accessibility
      } catch {
        // Keep Electron trust status fallback
      }
    }
    if (!trusted) {
      // Ad-hoc signed builds change CDHash on every release; macOS keeps stale rows toggled ON
      // while rejecting them with "Failed to match existing code requirement". Purging the stale
      // row before prompting ensures System Settings presents one clean toggle for the active build.
      await resetStaleAccessibilityTcc()
    }
  }

  systemPreferences.isTrustedAccessibilityClient(true)
  await shell.openExternal(ACCESSIBILITY_SETTINGS_URL)
}

export const createPermissionsService = (
  checkNative?: () => Promise<KeyHookPermissionStatus>
): PermissionsService => ({
  getPermissionsSnapshot: () => getPermissionsSnapshot(checkNative),
  requestMicrophonePermission,
  openAccessibilitySettings: () => openAccessibilitySettings(checkNative)
})
