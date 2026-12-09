import { motion } from 'framer-motion'
import { FolderOpen, Scissors, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { PageHeader } from '../components/Layout'
import { Button, EmptyState, IconButton, ProgressBar, Segmented, Spinner, StatusBadge, useConfirm, useToast } from '../components/ui'
import { api } from '../lib/api'
import { CATEGORIES, byId } from '../lib/categories'
import { bytes, human, resLabel, timeAgo, ts } from '../lib/format'
import { useInterval, useLoad } from '../lib/hooks'

function Videos() {
  const toast = useToast()
  const confirm = useConfirm()
  const nav = useNavigate()
  const { data, setData, loading } = useLoad(api.videos)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('all')
  if (loading) return <div className="grid place-items-center py-20"><Spinner /></div>
  const list = (data || []).filter((v) => (cat === 'all' || v.category === cat) && v.title.toLowerCase().includes(q.toLowerCase()))

  const remove = async (v) => {
    const ok = await confirm({ title: 'Delete video?', danger: true, confirmLabel: 'Delete video and clips',
      message: `“${v.title}” and all ${v.clip_count} of its clips will be permanently deleted from storage.` })
    if (!ok) return
    try { await api.deleteVideo(v.id); setData((d) => d.filter((x) => x.id !== v.id)); toast.success('Video deleted') } catch (e) { toast.error(e.message) }
  }

  return (
    <>
      <div className="mb-5 flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-500" />
          <input className="input !pl-10" placeholder="Search videos…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="input sm:!w-56" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="all">All categories</option>
          {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {list.length === 0 ? (
        <EmptyState icon={FolderOpen} title={data?.length ? 'No matches' : 'Your library is empty'}
          action={!data?.length && <Link to="/studio/movies"><Button variant="primary">Upload a video</Button></Link>}>
          {data?.length ? 'Try a different search or category.' : 'Uploaded and imported videos appear here so you can clip them again anytime.'}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {list.map((v, i) => {
            const c = byId[v.category]
            return (
              <motion.div key={v.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 10) * 0.03 }}
                className="card card-hover group overflow-hidden">
                <div className="relative aspect-video overflow-hidden bg-ink-700">
                  {v.thumb_url && <img src={v.thumb_url} alt="" loading="lazy" className="size-full object-cover transition duration-500 group-hover:scale-105" />}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent" />
                  <span className="absolute left-2.5 top-2.5 rounded-md bg-neon px-1.5 py-0.5 text-[10px] font-bold text-ink-950">{resLabel(v.width, v.height)}</span>
                  <span className="absolute bottom-2.5 right-2.5 rounded bg-black/70 px-1.5 py-0.5 text-xs font-semibold tabular-nums">{ts(v.duration)}</span>
                </div>
                <div className="p-4">
                  <div className="truncate font-semibold text-white" title={v.title}>{v.title}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {c && <span className="chip"><c.icon className="size-3" />{c.name}</span>}
                    <span className="chip">{v.width}×{v.height}</span>
                    <span className="chip">{bytes(v.size)}</span>
                    <span className="chip uppercase">{v.ext}</span>
                  </div>
                  <div className="mt-3 text-xs text-zinc-500">{v.clip_count} clips · added {timeAgo(v.created_at)}{v.source === 'url' ? ' · imported' : ''}</div>
                  <div className="mt-4 flex items-center gap-2 border-t border-white/[0.05] pt-3">
                    <Button size="sm" variant="primary" icon={Scissors} onClick={() => nav(`/studio/${v.category || 'movies'}?video=${v.id}`)}>Make clips</Button>
                    <IconButton icon={Trash2} label="Delete video" className="ml-auto hover:!text-red-400" onClick={() => remove(v)} />
                  </div>
                </div>
              </motion.div>
            )
          })}
        </div>
      )}
    </>
  )
}

function Jobs() {
  const toast = useToast()
  const confirm = useConfirm()
  const { data, setData, loading, reload } = useLoad(() => api.jobs('?limit=200'))
  const active = (data || []).some((j) => ['queued', 'running'].includes(j.status))
  useInterval(reload, 2000, active)
  if (loading) return <div className="grid place-items-center py-20"><Spinner /></div>
  const list = (data || []).filter((j) => j.kind === 'generate')
  if (!list.length) return <EmptyState icon={Scissors} title="No clip jobs yet">Jobs you start from a category studio show up here.</EmptyState>
  const remove = async (j) => {
    const ok = await confirm({ title: 'Delete this job?', danger: true, confirmLabel: 'Delete job and clips',
      message: `The job and its ${j.clip_count} clips will be permanently deleted. The source video stays in your library.` })
    if (!ok) return
    try { await api.deleteJob(j.id); setData((d) => d.filter((x) => x.id !== j.id)); toast.success('Job deleted') } catch (e) { toast.error(e.message) }
  }
  return (
    <div className="card divide-y divide-white/[0.05] overflow-hidden">
      {list.map((j) => (
        <div key={j.id} className="flex flex-col gap-3 p-4 transition hover:bg-white/[0.02] sm:flex-row sm:items-center">
          <Link to={`/jobs/${j.id}`} className="flex min-w-0 flex-1 items-center gap-3">
            <div className="aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-ink-700">
              {j.video?.thumb_url && <img src={j.video.thumb_url} alt="" loading="lazy" className="size-full object-cover" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-white">{j.video?.title || 'Deleted video'}</div>
              <div className="mt-0.5 text-xs text-zinc-500">
                {byId[j.category]?.name} · {j.mode === 'smart' ? 'AI Smart Clips' : 'Sequential Split'} · {human(j.min_len)}–{human(j.max_len)} · {timeAgo(j.created_at)}
              </div>
              {['queued', 'running'].includes(j.status) && (
                <div className="mt-2 flex items-center gap-3"><ProgressBar value={j.progress || 0} active className="h-1 flex-1" /><span className="text-xs tabular-nums text-zinc-400">{Math.round((j.progress || 0) * 100)}%</span></div>
              )}
              {j.status === 'failed' && <div className="mt-1 truncate text-xs text-red-300">{j.error}</div>}
            </div>
          </Link>
          <div className="flex items-center gap-3 sm:justify-end">
            <span className="text-xs tabular-nums text-zinc-500">{j.clip_count} clips</span>
            <StatusBadge status={j.status} />
            <IconButton icon={Trash2} label="Delete job" disabled={['queued', 'running'].includes(j.status)} className="hover:!text-red-400" onClick={() => remove(j)} />
          </div>
        </div>
      ))}
    </div>
  )
}

export default function Library() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') === 'jobs' ? 'jobs' : 'videos'
  return (
    <div>
      <PageHeader eyebrow="Workspace" title="Library" subtitle="Every video you've uploaded or imported, and every batch of clips generated from them."
        actions={<Segmented value={tab} onChange={(v) => setParams(v === 'jobs' ? { tab: 'jobs' } : {})}
          options={[{ value: 'videos', label: 'Videos' }, { value: 'jobs', label: 'Clip jobs' }]} />} />
      {tab === 'videos' ? <Videos /> : <Jobs />}
    </div>
  )
}
