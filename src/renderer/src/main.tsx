import '@fontsource/instrument-serif/latin-400.css'
import '@fontsource/instrument-serif/latin-400-italic.css'
import '@fontsource-variable/plus-jakarta-sans/wght.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './styles/globals.css'
import { StrictMode, type JSX } from 'react'
import { createRoot } from 'react-dom/client'

// Phase 0 stub — SWRConfig + ThemeProvider + App routing lands in Phase 6.
function BootstrapPlaceholder(): JSX.Element {
  return (
    <main className="font-sans">
      <h1>PitchFlow bootstrap</h1>
    </main>
  )
}

const rootEl = document.getElementById('root')
if (rootEl === null) {
  throw new Error('Missing #root element')
}

createRoot(rootEl).render(
  <StrictMode>
    <BootstrapPlaceholder />
  </StrictMode>
)
