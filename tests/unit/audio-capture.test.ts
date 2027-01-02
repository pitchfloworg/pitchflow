import { describe, expect, it, vi } from 'vitest'
import { acquireAudioStream, type MediaDevicesLike } from '@shared/utils/audio-stream'

interface FakeStream {
  label: string
}

function makeDomError(name: string, message: string): Error {
  const err = new Error(message)
  err.name = name
  return err
}

describe('acquireAudioStream cross-platform Windows/macOS fallback', () => {
  it('omits channelCount: 1 on Windows primary request while preserving it on macOS', async () => {
    const getUserMedia = vi.fn().mockResolvedValue({ label: 'Realtek Array' })
    const mediaDevices: MediaDevicesLike<FakeStream> = {
      getUserMedia,
      enumerateDevices: vi.fn().mockResolvedValue([])
    }

    await acquireAudioStream(mediaDevices, { windowsPlatform: true })
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(getUserMedia.mock.calls[0]?.[0]).toEqual({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      },
      video: false
    })

    getUserMedia.mockClear()
    await acquireAudioStream(mediaDevices, { windowsPlatform: false })
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(getUserMedia.mock.calls[0]?.[0]).toEqual({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      },
      video: false
    })
  })

  it('recovers from Requested device not found on Windows by falling back to { audio: true }', async () => {
    const fakeStream: FakeStream = { label: 'Microphone Array (Intel SST)' }
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(makeDomError('NotFoundError', 'Requested device not found'))
      .mockResolvedValueOnce(fakeStream)

    const mediaDevices: MediaDevicesLike<FakeStream> = {
      getUserMedia,
      enumerateDevices: vi.fn().mockResolvedValue([])
    }

    const stream = await acquireAudioStream(mediaDevices, { windowsPlatform: true })
    expect(stream).toBe(fakeStream)
    expect(getUserMedia).toHaveBeenCalledTimes(2)
    expect(getUserMedia.mock.calls[1]?.[0]).toEqual({ audio: true, video: false })
  })

  it('scans concrete enumerated audioinput devices on Windows when default endpoint fails', async () => {
    const fakeStream: FakeStream = { label: 'USB Condenser Mic' }
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(makeDomError('NotFoundError', 'Requested device not found'))
      .mockRejectedValueOnce(makeDomError('NotFoundError', 'Requested device not found'))
      .mockRejectedValueOnce(makeDomError('NotFoundError', 'Requested device not found'))
      .mockResolvedValueOnce(fakeStream)

    const enumerateDevices = vi.fn().mockResolvedValue([
      { kind: 'audioinput', deviceId: 'default', label: 'Default - Broken BT' },
      { kind: 'audioinput', deviceId: 'communications', label: 'Communications - Broken BT' },
      { kind: 'audioinput', deviceId: 'usb-mic-1', label: 'USB Condenser Mic' }
    ])

    const mediaDevices: MediaDevicesLike<FakeStream> = {
      getUserMedia,
      enumerateDevices
    }

    const stream = await acquireAudioStream(mediaDevices, {
      resolvedDeviceId: 'stale-id-from-dashboard',
      windowsPlatform: true
    })
    expect(stream).toBe(fakeStream)
    expect(getUserMedia).toHaveBeenLastCalledWith({
      audio: { deviceId: { exact: 'usb-mic-1' } },
      video: false
    })
  })

  it('surfaces an actionable Windows Privacy error when zero usable microphones exist', async () => {
    const mediaDevices: MediaDevicesLike<FakeStream> = {
      getUserMedia: vi
        .fn()
        .mockRejectedValue(makeDomError('NotFoundError', 'Requested device not found')),
      enumerateDevices: vi.fn().mockResolvedValue([])
    }

    await expect(acquireAudioStream(mediaDevices, { windowsPlatform: true })).rejects.toThrow(
      /Windows Privacy → Microphone/i
    )
  })
})
