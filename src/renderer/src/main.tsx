import '@fontsource-variable/urbanist/wght.css'
import '@fontsource-variable/urbanist/wght-italic.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '@/styles/globals.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { SWRConfig } from 'swr'
import { App } from '@/App'
import { TooltipProvider } from '@/components/ui/tooltip'

const rootEl = document.getElementById('root')
if (rootEl === null) {
  throw new Error('Missing #root element')
}

createRoot(rootEl).render(
  <StrictMode>
    <SWRConfig
      value={{
        revalidateOnFocus: false,
        revalidateOnReconnect: false,
        shouldRetryOnError: false
      }}
    >
      <TooltipProvider delayDuration={250}>
        <App />
      </TooltipProvider>
    </SWRConfig>
  </StrictMode>
)
