import { contextBridge } from 'electron'

// Phase 0 stub — the minimal typed `window.pitchflowPill` API plus the
// MessagePort audio forwarder lands in Phases 4–5.
contextBridge.exposeInMainWorld('pitchflowPill', {})
