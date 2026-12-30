import '@fontsource-variable/plus-jakarta-sans/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './styles/globals.css'
import { StrictMode, type JSX } from 'react'
import { createRoot } from 'react-dom/client'

// Phase 0 stub — the Resonance Pill + AudioCaptureBridge lands in Phase 5.
function PillPlaceholder(): JSX.Element {
  return <div className="font-sans">PitchFlow pill bootstrap</div>
}

const rootEl = document.getElementById('pill-root')
if (rootEl === null) {
  throw new Error('Missing #pill-root element')
}

createRoot(rootEl).render(
  <StrictMode>
    <PillPlaceholder />
  </StrictMode>
)
