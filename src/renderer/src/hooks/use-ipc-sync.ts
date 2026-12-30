import { useEffect } from 'react'
import { useSWRConfig } from 'swr'

export function useIpcSync(): void {
  const { mutate } = useSWRConfig()

  useEffect(() => {
    if (!window.pitchflow?.system?.onInvalidate) {
      return
    }

    const unsubscribe = window.pitchflow.system.onInvalidate(({ keys }) => {
      if (keys.length === 0) {
        return
      }
      const keySet = new Set<string>(keys)
      void mutate((swrKey) => {
        if (typeof swrKey === 'string') {
          return keySet.has(swrKey)
        }
        if (Array.isArray(swrKey) && typeof swrKey[0] === 'string') {
          return keySet.has(swrKey[0])
        }
        return false
      })
    })

    return unsubscribe
  }, [mutate])
}
