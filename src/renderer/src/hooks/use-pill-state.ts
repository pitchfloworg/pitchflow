import { useEffect, useState } from 'react'
import type { PillStatePayload } from '@shared/types/dictation'

export const DEFAULT_PILL_STATE: PillStatePayload = {
  status: 'idle',
  language: 'en',
  codeSpeakActive: false,
  whisperActive: false,
  ghostText: '',
  idleMode: 'slim-notch',
  showGhostSubtitles: true,
  showLatencyBadge: true
}

export function usePillState(): PillStatePayload {
  const [state, setState] = useState<PillStatePayload>(DEFAULT_PILL_STATE)

  useEffect(() => {
    if (!window.pitchflowPill?.onState) {
      return
    }

    const unsubscribe = window.pitchflowPill.onState((nextState) => {
      setState(nextState)
    })

    return unsubscribe
  }, [])

  return state
}
