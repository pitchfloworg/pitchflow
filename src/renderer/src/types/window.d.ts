import type { PitchFlowApi, PitchFlowPillApi } from '@shared/types/ipc'

declare global {
  interface Window {
    pitchflow: PitchFlowApi
    pitchflowPill: PitchFlowPillApi
  }
}

export {}
