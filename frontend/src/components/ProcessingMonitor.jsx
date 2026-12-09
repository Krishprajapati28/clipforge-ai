import { motion } from 'framer-motion'
import { Ban, Check, Clock, Film, LoaderCircle, Terminal, Timer } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { human } from '../lib/format'
import { Button, cx } from './ui'

export function ProgressRing({ value, size = 168, stroke = 10, active }) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id="ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#3dff9a" /><stop offset="100%" stopColor="#a259ff" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="rgb(255 255 255 / 0.06)" strokeWidth={stroke} fill="none" />
        <motion.circle cx={size / 2} cy={size / 2} r={r} stroke="url(#ring)" strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={c} initial={false} animate={{ strokeDashoffset: c * (1 - Math.min(1, value)) }}
          transition={{ type: 'spring', stiffness: 60, damping: 18 }}
          style={{ filter: active ? 'drop-shadow(0 0 8px rgb(61 255 154 / 0.5))' : undefined }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-display text-4xl font-bold tabular-nums text-white">{Math.floor(value * 100)}<span className="text-xl text-zinc-400">%</span></span>
        <span className="mt-0.5 text-[11px] uppercase tracking-widest text-zinc-500">complete</span>
      </div>
    </div>
  )
}

const LEVEL = { info: 'text-zinc-300', success: 'text-neon', warn: 'text-amber-300', error: 'text-red-400' }

export function LogConsole({ logs, className }) {
  const ref = useRef(null)
  const stick = useRef(true)
  useEffect(() => {
    const el = ref.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [logs.length])
  return (
    <div className={cx('overflow-hidden rounded-xl border border-white/[0.06] bg-[#06070a]', className)}>
      <div className="flex items-center gap-2 border-b border-white/[0.06] px-4 py-2.5 text-xs text-zinc-400">
        <Terminal className="size-3.5" /> Processing log
        <span className="ml-auto tabular-nums text-zinc-600">{logs.length} lines</span>
      </div>
      <div ref={ref} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}
        className="h-64 overflow-y-auto px-4 py-3 font-mono text-[12px] leading-relaxed">
        {logs.map((l, i) => (
          <div key={i} className="flex gap-3">
            <span className="shrink-0 select-none tabular-nums text-zinc-600">{new Date(l.t * 1000).toLocaleTimeString([], { hour12: false })}</span>
            <span className={cx('whitespace-pre-wrap break-words', LEVEL[l.level] || LEVEL.info)}>{l.msg}</span>
          </div>
        ))}
        {logs.length === 0 && <span className="text-zinc-600">Waiting for output…</span>}
      </div>
    </div>
  )
}

export default function ProcessingMonitor({ job, logs, onCancel, cancelling }) {
  const active = ['queued', 'running'].includes(job.status)
  const stages = (job.stages || []).filter((s) => s.status !== 'skipped')
  const stats = [
    [Clock, 'Elapsed', job.elapsed != null ? human(job.elapsed) : '—'],
    [Timer, 'Remaining', job.status === 'completed' ? 'Done' : job.eta_seconds != null ? `~${human(job.eta_seconds)}` : 'Estimating…'],
    [Film, 'Clips', job.clips_total != null ? `${job.clips_done ?? 0} / ${job.clips_total}` : 'Planning…'],
  ]
  return (
    <div className="card relative overflow-hidden p-5 sm:p-6">
      {active && <div className="pointer-events-none absolute -right-32 -top-32 size-80 rounded-full bg-neon/10 blur-3xl" />}
      <div className="relative grid gap-8 lg:grid-cols-[auto_minmax(0,1fr)]">
        <div className="flex flex-col items-center gap-5">
          <ProgressRing value={job.progress || 0} active={active} />
          <div className="text-center">
            <div className="label">Current stage</div>
            <div className="mt-1 flex items-center justify-center gap-2 font-semibold text-white">
              {active && <LoaderCircle className="size-4 animate-spin text-neon" />}
              {job.status === 'queued' ? (job.stage_label || 'Waiting for worker') : job.stage_label || '—'}
            </div>
            {active && job.stage_progress != null && job.status === 'running' && (
              <div className="mt-0.5 text-xs tabular-nums text-zinc-500">{Math.round(job.stage_progress * 100)}% of this stage</div>
            )}
          </div>
          {active && (
            <Button variant="danger" icon={Ban} onClick={onCancel} loading={cancelling}>Cancel processing</Button>
          )}
        </div>

        <div className="min-w-0 space-y-5">
          <div className="grid grid-cols-3 gap-3">
            {stats.map(([I, k, v]) => (
              <div key={k} className="rounded-xl border border-white/[0.06] bg-ink-900/60 p-3">
                <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-zinc-500"><I className="size-3.5" />{k}</div>
                <div className="mt-1 truncate font-display text-lg font-bold tabular-nums text-white">{v}</div>
              </div>
            ))}
          </div>
          {stages.length > 0 && (
            <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {stages.map((s, i) => (
                <li key={s.key} className={cx('flex items-center gap-2.5 rounded-xl border px-3 py-2 text-xs transition',
                  s.status === 'active' ? 'border-neon/40 bg-neon/[0.06] text-white' :
                    s.status === 'done' ? 'border-white/[0.06] text-zinc-300' :
                      ['failed', 'cancelled'].includes(s.status) ? 'border-red-500/30 text-red-300' : 'border-white/[0.04] text-zinc-600')}>
                  <span className={cx('grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-bold',
                    s.status === 'done' ? 'bg-neon text-ink-950' : s.status === 'active' ? 'bg-neon/20 text-neon' : 'bg-white/[0.06]')}>
                    {s.status === 'done' ? <Check className="size-3" strokeWidth={3} /> : s.status === 'active' ? <LoaderCircle className="size-3 animate-spin" /> : i + 1}
                  </span>
                  <span className="truncate">{s.label}</span>
                </li>
              ))}
            </ol>
          )}
          <LogConsole logs={logs} />
        </div>
      </div>
    </div>
  )
}
