const TARGET_SAMPLE_RATE = 16000
const CHUNK_SAMPLES = 1600 // 100ms at 16kHz
const METER_SAMPLES = 528 // ~33ms at 16kHz (~30Hz updates)

const NOISE_GATE_RMS = 0.008 // ~-42 dBFS (above typical laptop room noise floor)
const WHISPER_AUTO_MAX_RMS = 0.024 // ~-32 dBFS (only boost genuinely quiet/whispered speech)
const TARGET_WHISPER_RMS = 0.075 // ~-22.5 dBFS (avoid tanh saturation/distortion)
const MIN_GAIN = 1.0
const MAX_GAIN = 3.2
const WHISPER_ACTIVE_GAIN = 1.45

const ATTACK_SECONDS = 0.02 // 20ms
const RELEASE_SECONDS = 0.3 // 300ms

const BAND_WEIGHTS = [0.36, 0.56, 0.78, 0.94, 1.0, 0.94, 0.78, 0.56, 0.36]
const BAND_HARMONICS = [1.7, 2.3, 1.3, 2.9, 1.1, 2.7, 1.5, 2.1, 1.9]

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value)

class PitchFlowCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()

    this.whisperMode = 'auto'
    this.ratio = sampleRate / TARGET_SAMPLE_RATE
    this.resampleAcc = 0
    this.resampleRemaining = this.ratio

    // Pre-allocated scratch buffer for downsampled 16kHz samples per render quantum
    const maxOutPerQuantum = Math.max(256, Math.ceil(512 / Math.min(this.ratio, 1)))
    this.resampled = new Float32Array(maxOutPerQuantum)

    // Whisper Mode AGC state
    this.gain = 1.0
    this.envMeanSq = 0

    // 100ms PCM accumulator
    this.pcmChunk = new Float32Array(CHUNK_SAMPLES)
    this.pcmOffset = 0
    this.pcmSumSq = 0
    this.pcmWhisperActive = false

    // ~33ms 9-band visual meter accumulator
    this.meterSamples = 0
    this.meterSumSq = 0
    this.meterDeltaSum = 0
    this.meterWhisperActive = false
    this.prevOutSample = 0
    this.meterPhase = 0
    this.prevLevels = [0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06]

    this.port.onmessage = (event) => {
      const data = event.data
      if (!data) return
      if (data.type === 'config') {
        const mode = data.whisperMode
        if (mode === 'off' || mode === 'auto' || mode === 'always') {
          this.whisperMode = mode
          if (mode === 'off') {
            this.gain = 1.0
          }
        }
        return
      }
      if (data.type === 'flush') {
        if (this.pcmOffset > 0) {
          const count = this.pcmOffset
          const partial = this.pcmChunk.slice(0, count)
          const rms = Math.sqrt(this.pcmSumSq / count)
          const whisperActive = this.pcmWhisperActive
          this.pcmOffset = 0
          this.pcmSumSq = 0
          this.pcmWhisperActive = false
          this.port.postMessage(
            {
              type: 'pcm',
              buffer: partial.buffer,
              rms,
              whisperActive
            },
            [partial.buffer]
          )
        }
        this.port.postMessage({ type: 'flushed' })
      }
    }
  }

  downsampleTo16k(input) {
    const chCount = input.length
    const ch0 = input[0]
    const frameLen = ch0.length
    let outCount = 0

    if (Math.abs(this.ratio - 1.0) < 1e-6) {
      if (chCount === 1) {
        for (let i = 0; i < frameLen; i++) {
          this.resampled[outCount++] = ch0[i]
        }
      } else {
        const invCh = 1 / chCount
        for (let i = 0; i < frameLen; i++) {
          let sum = 0
          for (let c = 0; c < chCount; c++) {
            sum += input[c][i]
          }
          this.resampled[outCount++] = sum * invCh
        }
      }
      return outCount
    }

    const invCh = chCount > 1 ? 1 / chCount : 1
    for (let i = 0; i < frameLen; i++) {
      let sample = ch0[i]
      if (chCount > 1) {
        let sum = sample
        for (let c = 1; c < chCount; c++) {
          sum += input[c][i]
        }
        sample = sum * invCh
      }

      let avail = 1.0
      while (avail > 1e-9) {
        if (avail < this.resampleRemaining - 1e-9) {
          this.resampleAcc += sample * avail
          this.resampleRemaining -= avail
          avail = 0
        } else {
          this.resampleAcc += sample * this.resampleRemaining
          const outSample = this.resampleAcc / this.ratio
          if (outCount < this.resampled.length) {
            this.resampled[outCount++] = outSample
          }
          avail -= this.resampleRemaining
          this.resampleAcc = 0
          this.resampleRemaining = this.ratio
        }
      }
    }

    return outCount
  }

  updateWhisperGain(outCount) {
    let sumSq = 0
    for (let i = 0; i < outCount; i++) {
      const s = this.resampled[i]
      sumSq += s * s
    }
    const frameMeanSq = sumSq / outCount
    const frameDt = outCount / TARGET_SAMPLE_RATE

    // Short-window power envelope prevents false noise-gate dips across waveform zero crossings
    const envAttack = 1 - Math.exp(-frameDt / 0.01)
    const envRelease = 1 - Math.exp(-frameDt / 0.035)
    const envCoeff = frameMeanSq > this.envMeanSq ? envAttack : envRelease
    this.envMeanSq += (frameMeanSq - this.envMeanSq) * envCoeff
    const rms = Math.sqrt(Math.max(frameMeanSq, this.envMeanSq))

    if (this.whisperMode === 'off') {
      this.gain = MIN_GAIN
      return false
    }

    const attackCoeff = 1 - Math.exp(-frameDt / ATTACK_SECONDS)
    const releaseCoeff = 1 - Math.exp(-frameDt / RELEASE_SECONDS)

    let targetGain = MIN_GAIN
    let coeff = releaseCoeff

    if (rms < NOISE_GATE_RMS) {
      // Noise gate: relax smoothly back toward 1.0x without amplifying room floor noise
      targetGain = MIN_GAIN
      coeff = releaseCoeff
    } else if (this.whisperMode === 'always' || rms <= WHISPER_AUTO_MAX_RMS) {
      targetGain = clamp(TARGET_WHISPER_RMS / rms, MIN_GAIN, MAX_GAIN)
      coeff = targetGain > this.gain ? attackCoeff : releaseCoeff
    } else {
      // Normal or loud speech in 'auto' mode: duck smoothly back toward 1.0x
      targetGain = MIN_GAIN
      coeff = attackCoeff
    }

    this.gain = clamp(this.gain + (targetGain - this.gain) * coeff, MIN_GAIN, MAX_GAIN)
    return this.gain > WHISPER_ACTIVE_GAIN
  }

  emitMeter() {
    const count = this.meterSamples
    const rms = count > 0 ? Math.sqrt(this.meterSumSq / count) : 0
    const avgDelta = count > 0 ? this.meterDeltaSum / count : 0
    const spectralDelta = clamp((avgDelta / Math.max(rms, 0.0001)) * 0.5, 0, 1)
    const energy = rms < 0.0012 ? 0 : clamp(Math.pow(rms * 5.0, 0.72), 0, 1)

    this.meterPhase += 0.42 + spectralDelta * 0.9

    const levels = new Array(9)
    for (let b = 0; b < 9; b++) {
      let target = 0.06
      if (energy > 0) {
        const dist = Math.abs(b - 4) / 4
        const spectralLift = dist * spectralDelta * 0.24 + (1 - dist) * 0.08
        const wave = 0.84 + 0.16 * Math.sin(this.meterPhase * BAND_HARMONICS[b] + b * 0.85)
        const shaped = clamp(energy * (BAND_WEIGHTS[b] + spectralLift) * wave, 0, 1)
        target = 0.06 + 0.94 * shaped
      }
      const prev = this.prevLevels[b]
      const smooth = target > prev ? 0.55 : 0.28
      const next = clamp(prev + (target - prev) * smooth, 0.06, 1.0)
      this.prevLevels[b] = next
      levels[b] = next
    }

    this.port.postMessage({
      type: 'meter',
      rms,
      levels,
      whisperActive: this.meterWhisperActive
    })

    this.meterSamples = 0
    this.meterSumSq = 0
    this.meterDeltaSum = 0
    this.meterWhisperActive = false
  }

  emitPcmChunk() {
    const chunk = this.pcmChunk
    const rms = Math.sqrt(this.pcmSumSq / CHUNK_SAMPLES)
    const whisperActive = this.pcmWhisperActive

    this.pcmChunk = new Float32Array(CHUNK_SAMPLES)
    this.pcmOffset = 0
    this.pcmSumSq = 0
    this.pcmWhisperActive = false

    this.port.postMessage(
      {
        type: 'pcm',
        buffer: chunk.buffer,
        rms,
        whisperActive
      },
      [chunk.buffer]
    )
  }

  process(inputs) {
    const input = inputs[0]
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true
    }

    const outCount = this.downsampleTo16k(input)
    if (outCount === 0) {
      return true
    }

    const whisperActive = this.updateWhisperGain(outCount)
    const applyAgc = this.whisperMode !== 'off'
    const gain = this.gain

    for (let i = 0; i < outCount; i++) {
      let y = this.resampled[i]
      if (applyAgc) {
        y = Math.tanh(y * gain)
      }

      const ySq = y * y

      // Update visual meter accumulator (~33ms)
      this.meterSumSq += ySq
      this.meterDeltaSum += Math.abs(y - this.prevOutSample)
      this.prevOutSample = y
      this.meterSamples++
      if (whisperActive) {
        this.meterWhisperActive = true
      }
      if (this.meterSamples >= METER_SAMPLES) {
        this.emitMeter()
      }

      // Update 100ms PCM chunk accumulator
      this.pcmChunk[this.pcmOffset++] = y
      this.pcmSumSq += ySq
      if (whisperActive) {
        this.pcmWhisperActive = true
      }
      if (this.pcmOffset >= CHUNK_SAMPLES) {
        this.emitPcmChunk()
      }
    }

    return true
  }
}

registerProcessor('pitchflow-capture-processor', PitchFlowCaptureProcessor)
