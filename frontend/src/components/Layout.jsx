import { AnimatePresence, motion } from 'framer-motion'
import { FolderOpen, LayoutDashboard, Menu, Scissors, Settings, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { api } from '../lib/api'
import { CATEGORIES } from '../lib/categories'
import { useInterval } from '../lib/hooks'
import { cx, ProgressBar } from './ui'

export function Logo({ compact }) {
  return (
    <Link to="/" className="flex items-center gap-2.5">
      <div className="relative grid size-9 place-items-center rounded-xl bg-gradient-to-br from-neon to-violet shadow-glow">
        <Scissors className="size-4.5 -rotate-45 text-ink-950" strokeWidth={2.5} />
      </div>
      {!compact && (
        <div className="leading-tight">
          <div className="font-display text-[17px] font-bold tracking-tight text-white">ClipForge</div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-neon/80">AI Studio</div>
        </div>
      )}
    </Link>
  )
}

function NavItem({ to, icon: Icon, children, end, color }) {
  return (
    <NavLink to={to} end={end}
      className={({ isActive }) => cx(
        'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
        isActive ? 'bg-white/[0.06] text-white' : 'text-zinc-400 hover:bg-white/[0.03] hover:text-zinc-100',
      )}>
      {({ isActive }) => (
        <>
          {isActive && <motion.span layoutId="nav-pill" className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-neon" />}
          <span className="grid size-7 place-items-center rounded-lg transition"
            style={color ? { background: isActive ? `linear-gradient(135deg, ${color.from}, ${color.to})` : `${color.from}1a` } : undefined}>
            <Icon className={cx('size-4', color ? (isActive ? 'text-ink-950' : '') : '')}
              style={color && !isActive ? { color: color.from } : undefined} />
          </span>
          <span className="truncate">{children}</span>
        </>
      )}
    </NavLink>
  )
}

function ActiveJobs() {
  const [jobs, setJobs] = useState([])
  const [sys, setSys] = useState(null)
  const load = () => api.jobs('?active=1&limit=5').then(setJobs).catch(() => {})
  const loadSys = () => api.system().then(setSys).catch(() => setSys({ worker: false, redis: false, offline: true }))
  useEffect(() => { load(); loadSys() }, [])
  useInterval(load, 2500)
  useInterval(loadSys, 15000)
  const ok = sys && sys.worker && sys.redis
  return (
    <div className="space-y-3">
      {jobs.length > 0 && (
        <div className="space-y-2">
          <div className="label px-1">Processing now</div>
          {jobs.map((j) => (
            <Link key={j.id} to={j.kind === 'import' ? '/library' : `/jobs/${j.id}`}
              className="block rounded-xl border border-white/[0.06] bg-ink-800/60 p-2.5 transition hover:border-neon/30">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-zinc-200">
                  {j.kind === 'import' ? 'Importing video' : j.video?.title || 'Video'}
                </span>
                <span className="shrink-0 tabular-nums text-neon">{Math.round((j.progress || 0) * 100)}%</span>
              </div>
              <ProgressBar value={j.progress || 0} active className="h-1" />
              <div className="mt-1 truncate text-[11px] text-zinc-500">{j.stage_label || 'Queued'}</div>
            </Link>
          ))}
        </div>
      )}
      <Link to="/settings" className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs text-zinc-500 transition hover:bg-white/[0.03]">
        <span className={cx('size-2 rounded-full', !sys ? 'bg-zinc-600' : ok ? 'bg-neon shadow-[0_0_8px_#3dff9a]' : 'bg-red-500')} />
        {!sys ? 'Checking engine…' : sys.offline ? 'Backend offline' : ok ? 'Engine online' : !sys.redis ? 'Redis offline' : 'Worker offline'}
        {sys?.encoders?.gpu_available && <span className="ml-auto chip !text-[10px]">GPU</span>}
      </Link>
    </div>
  )
}

function SidebarContent() {
  return (
    <div className="flex h-full flex-col">
      <div className="px-5 pt-6 pb-6"><Logo /></div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-3">
        <NavItem to="/" end icon={LayoutDashboard}>Dashboard</NavItem>
        <div className="label px-3 pt-5 pb-2">Categories</div>
        {CATEGORIES.map((c) => (
          <NavItem key={c.id} to={`/studio/${c.id}`} icon={c.icon} color={c}>{c.name}</NavItem>
        ))}
        <div className="label px-3 pt-5 pb-2">Workspace</div>
        <NavItem to="/library" icon={FolderOpen}>Library</NavItem>
        <NavItem to="/settings" icon={Settings}>Settings</NavItem>
      </nav>
      <div className="border-t border-white/[0.05] p-3"><ActiveJobs /></div>
    </div>
  )
}

export default function Layout() {
  const [open, setOpen] = useState(false)
  const loc = useLocation()
  useEffect(() => { setOpen(false); window.scrollTo({ top: 0 }) }, [loc.pathname])

  return (
    <div className="min-h-dvh">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[260px] border-r border-white/[0.05] bg-ink-900/70 backdrop-blur-xl lg:block">
        <SidebarContent />
      </aside>

      {/* mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/[0.05] bg-ink-900/80 px-4 py-3 backdrop-blur-xl lg:hidden">
        <Logo />
        <button onClick={() => setOpen(true)} aria-label="Open menu" className="grid size-10 place-items-center rounded-xl bg-white/[0.05]">
          <Menu className="size-5" />
        </button>
      </header>
      <AnimatePresence>
        {open && (
          <motion.div className="fixed inset-0 z-50 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-black/70" onClick={() => setOpen(false)} />
            <motion.aside initial={{ x: -300 }} animate={{ x: 0 }} exit={{ x: -300 }} transition={{ type: 'spring', stiffness: 400, damping: 40 }}
              className="absolute inset-y-0 left-0 w-[280px] border-r border-white/[0.06] bg-ink-900">
              <button onClick={() => setOpen(false)} aria-label="Close menu" className="absolute right-3 top-6 grid size-9 place-items-center rounded-lg bg-white/[0.05]">
                <X className="size-4" />
              </button>
              <SidebarContent />
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      <main className="lg:pl-[260px]">
        <div className="mx-auto max-w-[1400px] px-4 pb-24 pt-6 sm:px-6 lg:px-10 lg:pt-10">
          <Outlet />
        </div>
      </main>

      {/* mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-white/[0.06] bg-ink-900/90 backdrop-blur-xl lg:hidden">
        {[['/', LayoutDashboard, 'Home'], ['/studio/movies', Scissors, 'Studio'], ['/library', FolderOpen, 'Library'], ['/settings', Settings, 'Settings']].map(([to, I, l]) => (
          <NavLink key={to} to={to} end={to === '/'}
            className={({ isActive }) => cx('flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium',
              isActive || (to.startsWith('/studio') && loc.pathname.startsWith('/studio')) ? 'text-neon' : 'text-zinc-500')}>
            <I className="size-5" />{l}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

export function PageHeader({ eyebrow, title, subtitle, actions, icon: Icon, color }) {
  return (
    <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex items-start gap-4">
        {Icon && (
          <div className="hidden size-14 shrink-0 place-items-center rounded-2xl sm:grid"
            style={{ background: color ? `linear-gradient(135deg, ${color.from}, ${color.to})` : undefined,
              boxShadow: color ? `0 10px 40px -10px ${color.from}` : undefined }}>
            <Icon className="size-6 text-ink-950" strokeWidth={2.2} />
          </div>
        )}
        <div>
          {eyebrow && <div className="label mb-1.5 !text-neon/80">{eyebrow}</div>}
          <h1 className="text-2xl font-bold sm:text-3xl">{title}</h1>
          {subtitle && <p className="mt-1.5 max-w-2xl text-sm text-zinc-400">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}
