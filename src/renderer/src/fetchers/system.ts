import type { EngineStatusSnapshot, PermissionsSnapshot } from '@shared/types/ipc'

export function fetchPermissions(): Promise<PermissionsSnapshot> {
  return window.pitchflow.system.getPermissions()
}

export function requestMicrophoneAccess(): Promise<boolean> {
  return window.pitchflow.system.requestMicrophone()
}

export function openAccessibilitySettings(): Promise<void> {
  return window.pitchflow.system.openAccessibilitySettings()
}

export function fetchEngineStatus(): Promise<EngineStatusSnapshot> {
  return window.pitchflow.system.getEngineStatus()
}

export function startHotkeyTest(): Promise<void> {
  return window.pitchflow.system.startHotkeyTest()
}

export function stopHotkeyTest(): Promise<void> {
  return window.pitchflow.system.stopHotkeyTest()
}
