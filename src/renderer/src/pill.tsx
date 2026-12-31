import '@fontsource-variable/urbanist/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '@/styles/globals.css'
import './components/pill/pill.css'

import { StrictMode, useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { createRoot } from 'react-dom/client'
import type { PillStatePayload } from '@shared/types/dictation'
import { usePillState } from '@/hooks/use-pill-state'
import { createAudioCaptureBridge } from '@/utils/audio-capture'
import { ResonancePill } from './components/pill/resonance-pill'

interface LiveAudioMeter {
  active: boolean
  levels: number[]
  whisperActive: boolean
}

const INACTIVE_AUDIO_METER: LiveAudioMeter = {
  active: false,
  levels: [],
  whisperActive: false
}

function PillApp(): JSX.Element {
  const baseState = usePillState()
  const [liveAudio, setLiveAudio] = useState<LiveAudioMeter>(INACTIVE_AUDIO_METER)
  const lastWhisperRef = useRef<boolean | null>(null)

  useEffect(() => {
    const bridge = createAudioCaptureBridge({
      onLevels: (levels, _rms, whisperActive) => {
        setLiveAudio({
          active: true,
          levels,
          whisperActive
        })

        if (lastWhisperRef.current !== whisperActive) {
          lastWhisperRef.current = whisperActive
          window.pitchflowPill?.reportAudioStatus({
            ok: true,
            whisperActive
          })
        }
      },
      onError: (error) => {
        setLiveAudio(INACTIVE_AUDIO_METER)
        lastWhisperRef.current = null
        window.pitchflowPill?.reportAudioStatus({
          ok: false,
          error
        })
      }
    })

    const unsubscribe = window.pitchflowPill?.onAudioCommand((cmd) => {
      if (cmd.action === 'start') {
        lastWhisperRef.current = null
        void bridge.start(cmd).then((result) => {
          if (result.ok) {
            window.pitchflowPill?.reportAudioStatus({
              ok: true,
              ...(result.deviceLabel ? { deviceLabel: result.deviceLabel } : {})
            })
          }
        })
        return
      }

      if (cmd.action === 'stop') {
        lastWhisperRef.current = null
        setLiveAudio(INACTIVE_AUDIO_METER)
        void bridge.stop({
          ...(cmd.sessionId !== undefined ? { sessionId: cmd.sessionId } : {}),
          ...(cmd.soundChimes !== undefined ? { soundChimes: cmd.soundChimes } : {}),
          ...(cmd.cancelled !== undefined ? { cancelled: cmd.cancelled } : {})
        })
      }
    })

    window.pitchflowPill?.signalReady()

    return () => {
      unsubscribe?.()
      bridge.dispose()
    }
  }, [])

  const handleInteractiveChange = useCallback((interactive: boolean) => {
    window.pitchflowPill?.setInteractive(interactive)
  }, [])

  const handleStartHandsFree = useCallback(() => {
    window.pitchflowPill?.startHandsFree()
  }, [])

  const handleConfirmHandsFree = useCallback(() => {
    window.pitchflowPill?.confirmHandsFree()
  }, [])

  const handleCancelHandsFree = useCallback(() => {
    window.pitchflowPill?.cancelHandsFree()
  }, [])

  const isCaptureStatus = baseState.status === 'listening' || baseState.status === 'handsfree'
  const mergedState: PillStatePayload =
    isCaptureStatus && liveAudio.active
      ? {
          ...baseState,
          levels: liveAudio.levels,
          whisperActive: baseState.whisperActive || liveAudio.whisperActive
        }
      : baseState

  return (
    <ResonancePill
      state={mergedState}
      onInteractiveChange={handleInteractiveChange}
      onStartHandsFree={handleStartHandsFree}
      onConfirmHandsFree={handleConfirmHandsFree}
      onCancelHandsFree={handleCancelHandsFree}
    />
  )
}

const rootEl = document.getElementById('pill-root')
if (rootEl === null) {
  throw new Error('Missing #pill-root element')
}

createRoot(rootEl).render(
  <StrictMode>
    <PillApp />
  </StrictMode>
)
