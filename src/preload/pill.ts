import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { IPC_CHANNELS } from '@shared/constants/channels'
import type { PillStatePayload } from '@shared/types/dictation'
import type { PillAudioCommand, PitchFlowPillApi } from '@shared/types/ipc'

type PreloadWindowTarget = typeof globalThis & {
  postMessage?: (
    message: unknown,
    targetOrigin: string,
    transfer?: IpcRendererEvent['ports']
  ) => void
}

const subscribe = <T>(channel: string, cb: (payload: T) => void): (() => void) => {
  const handler = (_event: IpcRendererEvent, payload: T): void => {
    cb(payload)
  }
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

// Forward transferred MessagePort across contextIsolation to pill renderer's audio-capture.ts.
// Using globalThis (which is `window` in Electron's sandboxed preload) avoids pulling lib.dom
// into tsconfig.node.json while remaining safe in headless test environments.
ipcRenderer.on(IPC_CHANNELS.PILL_ASR_AUDIO_PORT, (event: IpcRendererEvent) => {
  if (event.ports && event.ports.length > 0) {
    const target = globalThis as PreloadWindowTarget
    target.postMessage?.({ type: IPC_CHANNELS.PILL_ASR_AUDIO_PORT }, '*', event.ports)
  }
})

const pillApi: PitchFlowPillApi = {
  platform: process.platform,
  signalReady: () => {
    ipcRenderer.send(IPC_CHANNELS.PILL_READY)
  },
  setInteractive: (interactive) => {
    ipcRenderer.send(IPC_CHANNELS.PILL_SET_INTERACTIVE, interactive)
  },
  startHandsFree: () => {
    ipcRenderer.send(IPC_CHANNELS.PILL_HANDSFREE_START)
  },
  confirmHandsFree: () => {
    ipcRenderer.send(IPC_CHANNELS.PILL_HANDSFREE_CONFIRM)
  },
  cancelHandsFree: () => {
    ipcRenderer.send(IPC_CHANNELS.PILL_HANDSFREE_CANCEL)
  },
  reportAudioStatus: (status) => {
    ipcRenderer.send(IPC_CHANNELS.PILL_AUDIO_STATUS, status)
  },
  onState: (cb) => subscribe<PillStatePayload>(IPC_CHANNELS.PILL_STATE_EVENT, cb),
  onAudioCommand: (cb) => subscribe<PillAudioCommand>(IPC_CHANNELS.PILL_AUDIO_COMMAND_EVENT, cb)
}

contextBridge.exposeInMainWorld('pitchflowPill', pillApi)
