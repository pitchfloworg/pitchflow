import { contextBridge } from 'electron'

// Phase 0 stub — the fully typed `window.pitchflow` Dashboard/Onboarding
// API lands in Phase 4.
contextBridge.exposeInMainWorld('pitchflow', {})
