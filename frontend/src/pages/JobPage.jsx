import { motion } from 'framer-motion'
import { ArrowLeft, CircleCheck, CircleX, ListOrdered, RefreshCw, Timer, TriangleAlert, WandSparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import ClipGallery from '../components/ClipGallery'
import ProcessingMonitor, { LogConsole } from '../components/ProcessingMonitor'
import { Button, EmptyState, ProgressBar, Spinner, StatusBadge, useConfirm, useToast } from '../components/ui'
import { api } from '../lib/api'
import { byId } from '../lib/categories'
import { human } from '../lib/format'
import { useInterval } from '../lib/hooks'

export default function JobPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const confirm = useConfirm()
  const [job, setJob] = useState(null)
  const [logs, setLogs] = useState([])
  const [clips, setClips] = useState([])
  const [video, setVideo] = useState(null)
  const [error, setError] = useState(null)
  const [cancelling, setCancelling] = useState(false)
  const [regenJob, setRegenJob] = useState(null)
  const [showLog, setShowLog] = useState(false)
  const cursor = useRef(0)
  const lastSig = useRef('')

  const load = async () => {
    try {
      const j = await api.job(id, cursor.current)
      cursor.current = j.log_cursor
      if (j.logs.length) setLogs((l) => [...l, ...j.logs])
      setJob(j)
      // Merge clip list without clobbering local edits (only when the server set changed).
      const sig = j.clips.map((c) => `${c.id}:${c.size}:${c.status}:${c.name}`).join('|')
      if (sig !== lastSig.current) { lastSig.current = sig; setClips(j.clips) }
      if (!video && j.video_id) api.video(j.video_id).then(setVideo).catch(() => {})
    } catch (e) { setError(e) }
  }
  useEffect(() => {
    cursor.current = 0; lastSig.current = ''
    setLogs([]); setJob(null); setClips([]); setVideo(null); setError(null)
    load()
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  const active = job && ['queued', 'running'].includes(job.status)
  useInterval(load, 1000, !!active)

  const prevStatus = useRef(null)
  useEffect(() => {
    if (!job) return
    if (prevStatus.current && prevStatus.current !== job.status) {
      if (job.status === 'completed') toast.success(`${job.clip_count || clips.length} clips ready`)
      if (job.status === 'failed') toast.error('Processing failed')
    }
    prevStatus.current = job.status
  }, [job?.status]) // eslint-disable-line react-hooks/exhaustive-deps

  useInterval(async () => {
    try {
      const r = await api.job(regenJob.id, 1e9)
      setRegenJob(r)
      if (!['queued', 'running'].includes(r.status)) {
        if (r.status === 'completed') toast.success('Clips regenerated')
        else toast.error(r.error || `Regeneration ${r.status}`)
        lastSig.current = ''
        await load()
        setTimeout(() => setRegenJob(null), 1500)
      }
    } catch { /* retry */ }
  }, 1000, !!regenJob && ['queued', 'running'].includes(regenJob.status))

  const cancel = async () => {
    const ok = await confirm({ title: 'Cancel processing?', danger: true, confirmLabel: 'Cancel processing',
      message: 'Processing stops immediately. Clips that are already finished are kept.' })
    if (!ok) return
    setCancelling(true)
    try { await api.cancelJob(id); await load() } catch (e) { toast.error(e.message) } finally { setCancelling(false) }
  }
  const retry = async () => {
    try {
      const j = await api.createJob({ video_id: job.video_id, category: job.category, mode: job.mode, min_len: job.min_len,
        max_len: job.max_len, target_len: job.target_len, options: job.options })
      nav(`/jobs/${j.id}`)
    } catch (e) { toast.error(e.message) }
  }

  if (error) return <EmptyState icon={CircleX} title="Job not found" action={<Link to="/"><Button>Back to dashboard</Button></Link>}>{error.message}</EmptyState>
  if (!job) return <div className="grid place-items-center py-32"><Spinner className="size-8 text-neon" /></div>

  const cat = byId[job.category]
  const ModeIcon = job.mode === 'smart' ? WandSparkles : ListOrdered
  return (
    <div>
      <Link to={cat ? `/studio/${cat.id}?video=${job.video_id}` : '/'} className="mb-5 inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-white">
        <ArrowLeft className="size-4" /> {cat ? `${cat.name} studio` : 'Back'}
      </Link>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center">
        {job.video?.thumb_url && <img src={job.video.thumb_url} alt="" className="aspect-video w-full rounded-xl object-cover sm:w-40" />}
        <div className="min-w-0 flex-1">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <StatusBadge status={job.status} />
            {cat && <span className="chip"><cat.icon className="size-3" />{cat.name}</span>}
            <span className="chip"><ModeIcon className="size-3" />{job.mode === 'smart' ? 'AI Smart Clips' : 'Sequential Split'}</span>
            <span className="chip"><Timer className="size-3" />{human(job.min_len)}–{human(job.max_len)}</span>
            <span className="chip">{job.options?.precision === 'accurate' ? 'Frame-accurate' : 'Lossless'}</span>
          </div>
          <h1 className="truncate text-2xl font-bold sm:text-3xl">{job.video?.title || 'Processing'}</h1>
        </div>
      </div>

      {(active || job.status !== 'completed') && (
        <ProcessingMonitor job={job} logs={logs} onCancel={cancel} cancelling={cancelling} />
      )}

      {job.status === 'failed' && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
          className="mt-5 flex flex-col gap-4 rounded-2xl border border-red-500/25 bg-red-500/[0.06] p-5 sm:flex-row sm:items-center">
          <TriangleAlert className="size-6 shrink-0 text-red-400" />
          <div className="flex-1">
            <div className="font-semibold text-red-200">Processing failed</div>
            <div className="mt-0.5 text-sm text-red-200/80">{job.error}</div>
          </div>
          <Button icon={RefreshCw} onClick={retry}>Try again</Button>
        </motion.div>
      )}
      {job.status === 'cancelled' && (
        <div className="mt-5 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-5 text-sm text-amber-200">
          Processing was cancelled.{clips.length ? ` ${clips.length} finished clip${clips.length > 1 ? 's were' : ' was'} kept.` : ''}
          <Button size="sm" className="ml-3" icon={RefreshCw} onClick={retry}>Start again</Button>
        </div>
      )}

      {job.status === 'completed' && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
          className="card relative flex flex-col gap-4 overflow-hidden p-5 sm:flex-row sm:items-center">
          <div className="pointer-events-none absolute -left-20 -top-20 size-60 rounded-full bg-neon/10 blur-3xl" />
          <div className="relative grid size-12 shrink-0 place-items-center rounded-2xl bg-neon/15"><CircleCheck className="size-6 text-neon" /></div>
          <div className="relative flex-1">
            <div className="font-display text-lg font-bold text-white">{clips.length} clip{clips.length !== 1 && 's'} ready</div>
            <div className="text-sm text-zinc-400">
              Processed in {human(job.elapsed ?? (job.finished_at - job.started_at))} · {job.precision_used === 'accurate' ? 'frame-accurate, visually lossless' : 'lossless stream copy, original bitrate'}
            </div>
          </div>
          <Button size="sm" variant="ghost" className="relative" onClick={() => setShowLog((v) => !v)}>
            {showLog ? 'Hide processing log' : 'View processing log'}
          </Button>
        </motion.div>
      )}
      {job.status === 'completed' && showLog && <LogConsole logs={logs} className="mt-4" />}

      {regenJob && (
        <div className="mt-5 rounded-2xl border border-violet/25 bg-violet/[0.06] p-4">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="flex items-center gap-2 font-medium text-white"><RefreshCw className="size-4 animate-spin text-violet" /> {regenJob.stage_label || 'Regenerating clips'}</span>
            <span className="tabular-nums text-zinc-400">{Math.round((regenJob.progress || 0) * 100)}%</span>
          </div>
          <ProgressBar value={regenJob.progress || 0} active tone="violet" />
        </div>
      )}

      <ClipGallery jobId={id} clips={clips} setClips={setClips} video={video}
        onRegenJob={(jid) => setRegenJob({ id: jid, status: 'queued', progress: 0 })} />

      {job.status === 'completed' && clips.length === 0 && (
        <div className="mt-8"><EmptyState icon={CircleX} title="No clips left">All clips from this run were deleted.</EmptyState></div>
      )}
    </div>
  )
}
