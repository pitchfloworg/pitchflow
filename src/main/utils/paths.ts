import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app } from 'electron'

export type NativeBinaryName = 'pitchflow-key-hook' | 'pitchflow-paste'
export type WasmFileName = 'tinyasr-relaxed.wasm' | 'tinyasr-mt-relaxed.wasm'

export function getResourcesRoot(): string {
  if (app.isPackaged) {
    return process.resourcesPath
  }

  const appResourcesPath = join(app.getAppPath(), 'resources')
  if (existsSync(appResourcesPath)) {
    return appResourcesPath
  }

  return join(process.cwd(), 'resources')
}

export function getBinPath(
  binaryName: NativeBinaryName,
  platform: NodeJS.Platform = process.platform
): string {
  if (platform === 'win32') {
    const exeName = `${binaryName}.exe`
    if (app.isPackaged) {
      return join(getResourcesRoot(), 'bin', exeName)
    }
    const devArchPath = join(getResourcesRoot(), 'bin', 'win32-x64', exeName)
    if (existsSync(devArchPath)) {
      return devArchPath
    }
    return join(getResourcesRoot(), 'bin', exeName)
  }
  return join(getResourcesRoot(), 'bin', binaryName)
}

export function getWasmPath(fileName: WasmFileName): string {
  return join(getResourcesRoot(), 'wasm', fileName)
}

export function getTrayIconPath(fileName: string): string {
  return join(getResourcesRoot(), 'tray', fileName)
}

export function getUserDataDir(): string {
  const envOverride = process.env.PITCHFLOW_USER_DATA?.trim()
  if (envOverride && envOverride.length > 0) {
    return resolve(envOverride)
  }
  return app.getPath('userData')
}

export function getModelsDir(): string {
  return join(getUserDataDir(), 'models')
}

export function getDatabasePath(): string {
  return join(getUserDataDir(), 'pitchflow.db')
}
