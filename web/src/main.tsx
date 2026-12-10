import { StrictMode, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { applyTheme, useUi } from '@/store/ui'
import { subscribe } from '@/mock/api'
import { router } from './router'
import './i18n'
import './index.css'

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } })

// Background changes in the mock (PM replies, merges finishing) stand in for SSE pushes.
subscribe(() => queryClient.invalidateQueries())
// Switching the demo data mode re-runs every query so loading / empty / error show up at once.
useUi.subscribe((s, prev) => {
  if (s.demoMode !== prev.demoMode) queryClient.resetQueries()
})

function App() {
  const theme = useUi((s) => s.theme)
  useEffect(() => {
    applyTheme(theme)
    if (theme !== 'system') return
    const m = window.matchMedia('(prefers-color-scheme: dark)')
    const fn = () => applyTheme('system')
    m.addEventListener('change', fn)
    const obs = new MutationObserver(fn)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      m.removeEventListener('change', fn)
      obs.disconnect()
    }
  }, [theme])
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delay={350}>
        <RouterProvider router={router} />
        <Toaster position="top-center" />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
