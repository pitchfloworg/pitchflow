import type { ModelCatalogEntry, ModelsStatusSnapshot } from '@shared/types/model'

export function fetchModelCatalog(): Promise<ModelCatalogEntry[]> {
  return window.pitchflow.models.catalog()
}

export function fetchInstalledModels(): Promise<ModelsStatusSnapshot> {
  return window.pitchflow.models.installed()
}

export function downloadModelPack(packId: string): Promise<ModelsStatusSnapshot> {
  return window.pitchflow.models.download(packId)
}

export function cancelModelDownload(packId: string): Promise<boolean> {
  return window.pitchflow.models.cancelDownload(packId)
}

export function removeModelPack(packId: string): Promise<ModelsStatusSnapshot> {
  return window.pitchflow.models.remove(packId)
}
