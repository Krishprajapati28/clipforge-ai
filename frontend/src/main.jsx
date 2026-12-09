import '@fontsource-variable/inter'
import '@fontsource/space-grotesk/500.css'
import '@fontsource/space-grotesk/700.css'
import './index.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import { Button, EmptyState, Providers } from './components/ui'
import Dashboard from './pages/Dashboard'
import JobPage from './pages/JobPage'
import Library from './pages/Library'
import Settings from './pages/Settings'
import Studio from './pages/Studio'
import { Film } from 'lucide-react'

function NotFound() {
  return <EmptyState icon={Film} title="Page not found" action={<Link to="/"><Button>Go to dashboard</Button></Link>}>This page doesn't exist.</EmptyState>
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <Providers>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="studio/:category" element={<Studio />} />
            <Route path="jobs/:id" element={<JobPage />} />
            <Route path="library" element={<Library />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Providers>
    </BrowserRouter>
  </StrictMode>,
)
