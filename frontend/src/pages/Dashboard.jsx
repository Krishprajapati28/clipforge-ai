import { motion } from 'framer-motion'
import { Activity, ArrowRight, Clock, Film, FolderOpen, HardDrive, Lock, Play, Scissors, Sparkles, Zap } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button, ProgressBar, StatusBadge } from '../components/ui'
import { api } from '../lib/api'
import { CATEGORIES, byId } from '../lib/categories'
import { bytes, human, timeAgo, ts } from '../lib/format'
import { useInterval, useLoad } from '../lib/hooks'

function HeroTimeline() {
  // Decorative timeline: segments light up as if the AI is picking highlights.
  const segs = [14, 8, 22, 10, 6, 18, 12, 9, 16, 7, 11]
  const hot = new Set([2, 5, 8])
  return (
    <div className="relative mt-8 rounded-2xl border border-white/[0.07] bg-ink-950/70 p-4 backdrop-blur">
      <div className="mb-3 flex items-center justify-between text-[11px] text-zinc-500">
        <span className="flex items-center gap-1.5"><Activity className="size-3.5 text-neon" /> Analysing timeline</span>
        <span className="font-mono">02:14:36</span>
      </div>
      <div className="flex h-12 gap-1">
        {segs.map((w, i) => (
          <motion.div key={i} style={{ flexGrow: w }}
            className={`relative overflow-hidden rounded-md ${hot.has(i) ? 'bg-gradient-to-b from-neon/70 to-neon/30' : 'bg-white/[0.06]'}`}
            initial={{ opacity: 0, scaleY: 0.3 }} animate={{ opacity: 1, scaleY: 1 }} transition={{ delay: 0.25 + i * 0.06 }}>
            {hot.has(i) && <div className="shimmer absolute inset-0" />}
          </motion.div>
        ))}
      </div>
      <motion.div className="pointer-events-none absolute top-11 h-14 w-0.5 bg-violet shadow-[0_0_12px_#a259ff]"
        initial={{ left: '4%' }} animate={{ left: ['4%', '95%'] }} transition={{ duration: 6, repeat: Infinity, ease: 'linear' }} />
      <div className="mt-3 flex gap-2 text-[11px]">
        {['Action · 0:42:10', 'Dialogue · 1:05:33', 'Highlight · 1:48:02'].map((t) => (
          <span key={t} className="chip !border-neon/25 !text-neon">{t}</span>
        ))}
      </div>
    </div>
  )
}

export default function Dashboard() {
  const stats = useLoad(api.stats)
  const jobs = useLoad(() => api.jobs('?kind=generate&limit=6'))
  const clips = useLoad(() => api.clips('?limit=12'))
  const anyActive = (jobs.data || []).some((j) => ['queued', 'running'].includes(j.status))
  useInterval(() => { jobs.reload(); if (anyActive) { stats.reload(); clips.reload() } }, 2000, anyActive)

  const s = stats.data
  const tiles = [
    [Film, 'Source videos', s ? s.videos : '—', s ? `${s.video_hours.toFixed(1)} hours of footage` : ''],
    [Scissors, 'Clips generated', s ? s.clips : '—', s ? `${s.clip_hours.toFixed(1)} hours of clips` : ''],
    [Activity, 'Active jobs', s ? s.active_jobs : '—', 'processing in background'],
    [HardDrive, 'Clip storage', s ? bytes(s.clip_bytes) : '—', s ? `${bytes(s.video_bytes)} of sources` : ''],
  ]

  return (
    <div className="space-y-10">
      <section className="card relative overflow-hidden p-6 sm:p-10">
        <div className="grid-bg pointer-events-none absolute inset-0 opacity-70" />
        <div className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-violet/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 left-1/3 size-80 rounded-full bg-neon/10 blur-3xl" />
        <div className="relative grid items-center gap-8 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="chip mb-5 !border-neon/30 !bg-neon/10 !px-3 !py-1 !text-neon">
              <Sparkles className="size-3.5" /> AI scene, audio & dialogue analysis
            </motion.div>
            <motion.h1 initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}
              className="text-4xl font-bold leading-[1.05] sm:text-5xl xl:text-6xl">
              Long videos in.<br /><span className="text-gradient">Perfect clips out.</span>
            </motion.h1>
            <motion.p initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}
              className="mt-5 max-w-xl text-base text-zinc-400 sm:text-lg">
              ClipForge finds the best moments in movies, series, cartoons, gameplay and streams — and cuts them
              at natural scene breaks in their original 1080p, 1440p or 4K quality.
            </motion.p>
            <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 }} className="mt-7 flex flex-wrap gap-3">
              <Link to="/studio/movies"><Button variant="primary" size="lg" icon={Zap}>Start clipping</Button></Link>
              <Link to="/library"><Button size="lg" icon={FolderOpen}>Open library</Button></Link>
            </motion.div>
            <div className="mt-7 flex flex-wrap gap-x-6 gap-y-2 text-xs text-zinc-400">
              <span className="flex items-center gap-1.5"><Lock className="size-3.5 text-neon" /> Lossless stream-copy cuts</span>
              <span className="flex items-center gap-1.5"><Zap className="size-3.5 text-neon" /> GPU-accelerated</span>
              <span className="flex items-center gap-1.5"><Clock className="size-3.5 text-neon" /> Never cuts mid-scene</span>
            </div>
          </div>
          <HeroTimeline />
        </div>
      </section>

      <section>
        <div className="mb-4 flex items-end justify-between">
          <div>
            <h2 className="text-xl font-bold">Choose a category</h2>
            <p className="text-sm text-zinc-400">Each studio tunes highlight detection to its content</p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {CATEGORIES.map((c, i) => (
            <motion.div key={c.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 * i }}>
              <Link to={`/studio/${c.id}`} className="group card card-hover relative block h-full overflow-hidden p-5 hover:-translate-y-1 xl:p-4 2xl:p-5">
                <div className="pointer-events-none absolute -right-10 -top-10 size-40 rounded-full opacity-25 blur-2xl transition-opacity group-hover:opacity-50"
                  style={{ background: `linear-gradient(135deg, ${c.from}, ${c.to})` }} />
                <div className="relative mb-8 grid size-12 place-items-center rounded-2xl transition-transform group-hover:scale-110"
                  style={{ background: `linear-gradient(135deg, ${c.from}, ${c.to})`, boxShadow: `0 10px 30px -10px ${c.from}` }}>
                  <c.icon className="size-6 text-ink-950" strokeWidth={2.2} />
                </div>
                <h3 className="relative text-lg font-bold">{c.name}</h3>
                <p className="relative mt-1 text-sm text-zinc-400">{c.tagline}</p>
                <div className="relative mt-5 flex items-center justify-between text-xs text-zinc-500">
                  <span>{s ? `${s.videos_by_category[c.id]} videos · ${s.clips_by_category[c.id]} clips` : ' '}</span>
                  <ArrowRight className="size-4 transition-transform group-hover:translate-x-1 group-hover:text-white" />
                </div>
              </Link>
            </motion.div>
          ))}
        </div>
      </section>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {tiles.map(([I, k, v, sub]) => (
          <div key={k} className="card p-5">
            <div className="flex items-center gap-2 text-xs text-zinc-500"><I className="size-4" />{k}</div>
            <div className="mt-2 font-display text-3xl font-bold tabular-nums text-white">{v}</div>
            <div className="mt-0.5 truncate text-xs text-zinc-500">{sub}</div>
          </div>
        ))}
      </section>

      <section className="grid gap-6 xl:grid-cols-[1fr_1.4fr]">
        <div>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-bold">Recent jobs</h2>
            <Link to="/library?tab=jobs" className="text-sm text-zinc-400 hover:text-white">View all</Link>
          </div>
          <div className="card divide-y divide-white/[0.05]">
            {(jobs.data || []).length === 0 && (
              <div className="p-8 text-center text-sm text-zinc-500">No jobs yet — pick a category above to start.</div>
            )}
            {(jobs.data || []).map((j) => (
              <Link key={j.id} to={`/jobs/${j.id}`} className="flex items-center gap-3 p-3.5 transition hover:bg-white/[0.02]">
                <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-lg bg-ink-700">
                  {j.video?.thumb_url && <img src={j.video.thumb_url} alt="" className="size-full object-cover" loading="lazy" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-white">{j.video?.title || 'Deleted video'}</div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    {byId[j.category]?.name} · {j.mode === 'smart' ? 'Smart' : 'Sequential'} · {timeAgo(j.created_at)}
                  </div>
                  {['queued', 'running'].includes(j.status) && <ProgressBar value={j.progress || 0} active className="mt-2 h-1" />}
                </div>
                <div className="flex flex-col items-end gap-1">
                  <StatusBadge status={j.status} />
                  {j.status === 'completed' && <span className="text-[11px] text-zinc-500">{j.clip_count} clips</span>}
                </div>
              </Link>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-bold">Latest clips</h2>
          </div>
          {(clips.data || []).length === 0 ? (
            <div className="card grid-bg p-10 text-center text-sm text-zinc-500">Your generated clips will appear here.</div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {clips.data.slice(0, 6).map((c) => (
                <Link key={c.id} to={`/jobs/${c.job_id}`} className="group relative aspect-video overflow-hidden rounded-xl bg-ink-700 ring-1 ring-white/[0.06]">
                  {c.thumb_url && <img src={c.thumb_url} alt="" loading="lazy" className="size-full object-cover transition duration-500 group-hover:scale-110" />}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-transparent" />
                  <Play className="absolute inset-0 m-auto size-8 fill-white/90 text-white opacity-0 transition group-hover:opacity-100" />
                  <div className="absolute inset-x-2 bottom-1.5">
                    <div className="truncate text-xs font-medium text-white">{c.name}</div>
                    <div className="text-[10px] tabular-nums text-zinc-400">{ts(c.duration)} · {c.height}p · {human(c.duration)}</div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
