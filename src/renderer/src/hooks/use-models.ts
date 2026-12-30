import { useCallback, useEffect, useState } from 'react'
import useSWR from 'swr'
import type {
  DownloadProgress,
  ModelCatalogEntry,
  ModelsStatusSnapshot
} from '@shared/types/model'
import {
  cancelModelDownload,
  downloadModelPack,
  fetchInstalledModels,
  fetchModelCatalog,
  removeModelPack
} from '@/fetchers/models'

export const DEFAULT_MODELS_STATUS: ModelsStatusSnapshot = {
  ready: false,
  coreReady: false,
  hasAnyAsrPack: false,
  hasTinyLid: false,
  installedIds: [],
  installed: [],
  totalDiskBytes: 0,
  activeDownloads: []
}

export interface UseModelsResult {
  catalog: ModelCatalogEntry[]
  status: ModelsStatusSnapshot
  installed: ModelsStatusSnapshot
  progress: Record<string, DownloadProgress>
  progressByPack: Record<string, DownloadProgress>
  isLoading: boolean
  isValidating: boolean
  error: unknown
  mutate: () => Promise<ModelsStatusSnapshot | undefined>
  download: (packId: string) => Promise<ModelsStatusSnapshot>
  cancelDownload: (packId: string) => Promise<boolean>
  remove: (packId: string) => Promise<ModelsStatusSnapshot>
}

export function useModels(): UseModelsResult {
  const {
    data: installedData,
    error: installedError,
    isLoading: isLoadingInstalled,
    isValidating: isValidatingInstalled,
    mutate: mutateInstalled
  } = useSWR<ModelsStatusSnapshot>('models', fetchInstalledModels)

  const {
    data: catalogData,
    error: catalogError,
    isLoading: isLoadingCatalog,
    isValidating: isValidatingCatalog
  } = useSWR<ModelCatalogEntry[]>('models-catalog', fetchModelCatalog)

  const [progressByPack, setProgressByPack] = useState<Record<string, DownloadProgress>>({})

  useEffect(() => {
    if (!window.pitchflow?.models?.onProgress) {
      return
    }

    const unsubscribe = window.pitchflow.models.onProgress((event) => {
      setProgressByPack((prev) => ({
        ...prev,
        [event.packId]: event
      }))

      if (event.phase === 'ready' || event.phase === 'cancelled' || event.phase === 'error') {
        void mutateInstalled()
      }
    })

    return unsubscribe
  }, [mutateInstalled])

  const download = useCallback(
    async (packId: string): Promise<ModelsStatusSnapshot> => {
      const snapshot = await downloadModelPack(packId)
      await mutateInstalled(snapshot, { revalidate: false })
      return snapshot
    },
    [mutateInstalled]
  )

  const cancelDownload = useCallback(
    async (packId: string): Promise<boolean> => {
      const cancelled = await cancelModelDownload(packId)
      if (cancelled) {
        setProgressByPack((prev) => {
          const next = { ...prev }
          delete next[packId]
          return next
        })
        await mutateInstalled()
      }
      return cancelled
    },
    [mutateInstalled]
  )

  const remove = useCallback(
    async (packId: string): Promise<ModelsStatusSnapshot> => {
      const snapshot = await removeModelPack(packId)
      setProgressByPack((prev) => {
        if (!(packId in prev)) {
          return prev
        }
        const next = { ...prev }
        delete next[packId]
        return next
      })
      await mutateInstalled(snapshot, { revalidate: false })
      return snapshot
    },
    [mutateInstalled]
  )

  const revalidate = useCallback(() => mutateInstalled(), [mutateInstalled])
  const snapshot = installedData ?? DEFAULT_MODELS_STATUS

  return {
    catalog: catalogData ?? [],
    status: snapshot,
    installed: snapshot,
    progress: progressByPack,
    progressByPack,
    isLoading: isLoadingInstalled || isLoadingCatalog,
    isValidating: isValidatingInstalled || isValidatingCatalog,
    error: installedError ?? catalogError,
    mutate: revalidate,
    download,
    cancelDownload,
    remove
  }
}
