import { app } from 'electron'

// Phase 0 stub — the full fast-boot lifecycle (single-instance guard, DB,
// KeyHook, Tray, Pill, lazy Dashboard, background WASM warmup) lands in
// Phase 5. This stub only guarantees a compiling, bootable Main entry.
function bootstrap(): void {
  const gotLock = app.requestSingleInstanceLock()
  if (!gotLock) {
    app.quit()
  }
}

bootstrap()
