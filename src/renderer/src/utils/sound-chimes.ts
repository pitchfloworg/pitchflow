let sharedChimeContext: AudioContext | null = null

function getChimeAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const AudioCtx = window.AudioContext
  if (typeof AudioCtx !== 'function') return null

  try {
    if (!sharedChimeContext || sharedChimeContext.state === 'closed') {
      sharedChimeContext = new AudioCtx()
    }
    if (sharedChimeContext.state === 'suspended') {
      void sharedChimeContext.resume().catch(() => undefined)
      return null
    }
    if (sharedChimeContext.state !== 'running') {
      return null
    }
    return sharedChimeContext
  } catch {
    return null
  }
}

interface ToneSpec {
  type: OscillatorType
  startFreq: number
  endFreq: number
  rampSec: number
  durationSec: number
  peakGain: number
  delaySec?: number
}

function scheduleStudioTick(tones: readonly ToneSpec[]): void {
  const ctx = getChimeAudioContext()
  if (!ctx) return

  try {
    const baseTime = ctx.currentTime
    for (const tone of tones) {
      const startAt = baseTime + (tone.delaySec ?? 0)
      const endAt = startAt + tone.durationSec

      const osc = ctx.createOscillator()
      const gain = ctx.createGain()

      osc.type = tone.type
      osc.frequency.setValueAtTime(tone.startFreq, startAt)
      if (tone.endFreq !== tone.startFreq) {
        osc.frequency.exponentialRampToValueAtTime(tone.endFreq, startAt + tone.rampSec)
      }

      gain.gain.setValueAtTime(0.0001, startAt)
      gain.gain.linearRampToValueAtTime(tone.peakGain, startAt + 0.005)
      gain.gain.exponentialRampToValueAtTime(0.0001, endAt)

      osc.connect(gain)
      gain.connect(ctx.destination)

      osc.onended = () => {
        osc.disconnect()
        gain.disconnect()
      }

      osc.start(startAt)
      osc.stop(endAt + 0.005)
    }
  } catch {
    // Safely no-op if audio output is unavailable
  }
}

export function playStartChime(): void {
  scheduleStudioTick([
    {
      type: 'sine',
      startFreq: 587.33,
      endFreq: 880,
      rampSec: 0.022,
      durationSec: 0.072,
      peakGain: 0.055
    }
  ])
}

export function playStopChime(): void {
  scheduleStudioTick([
    {
      type: 'sine',
      startFreq: 783.99,
      endFreq: 523.25,
      rampSec: 0.024,
      durationSec: 0.078,
      peakGain: 0.05
    }
  ])
}

export function playUndoChime(): void {
  scheduleStudioTick([
    {
      type: 'sine',
      startFreq: 659.25,
      endFreq: 554.37,
      rampSec: 0.02,
      durationSec: 0.062,
      peakGain: 0.045,
      delaySec: 0
    },
    {
      type: 'sine',
      startFreq: 523.25,
      endFreq: 440,
      rampSec: 0.02,
      durationSec: 0.068,
      peakGain: 0.042,
      delaySec: 0.036
    }
  ])
}

export function playErrorChime(): void {
  scheduleStudioTick([
    {
      type: 'triangle',
      startFreq: 260,
      endFreq: 190,
      rampSec: 0.035,
      durationSec: 0.088,
      peakGain: 0.05
    }
  ])
}
