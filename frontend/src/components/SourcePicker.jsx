import { AnimatePresence, motion } from 'framer-motion'
import {
  CircleCheck, CircleX, CloudUpload, FileVideo, FolderOpen, Link as LinkIcon, Play, ShieldCheck, Upload, X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api'
import { byId } from '../lib/categories'
import { bytes, human, resLabel, ts } from '../lib/format'
import { useInterval } from '../lib/hooks'
import { SUPPORTED, extOf, uploadFile } from '../lib/upload'
import { Button, IconButton, Modal, ProgressBar, Segmented, Spinner, cx, useToast } from './ui'

function RightsCheck({ checked, onChange }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-xs text-zinc-400">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 cursor-pointer rounded accent-[#3dff9a]" />
      <span>
        I own this video or am authorized to use it. ClipForge doesn't bypass DRM, paywalls or platform
        download restrictions.
      </span>
    </label>
  )
}

// ---------------------------------------------------------------- upload
function UploadPanel({ category, onVideo }) {
  const toast = useToast()
  const [rights, setRights] = useState(false)
  const [drag, setDrag] = useState(false)
  const [queue, setQueue] = useState([])
  const inputRef = useRef(null)
  const running = useRef(false)
  const pickedFirst = useRef(false)

  const update = (id, patch) => setQueue((q) => q.map((x) => (x.id === id ? { ...x, ...patch } : x)))

  const addFiles = (files) => {
    if (!rights) {
      toast.error('Please confirm you own or are authorized to use the video first')
      return
    }
    const items = []
    for (const f of files) {
      const ext = extOf(f.name)
      if (!SUPPORTED.includes(ext)) {
        toast.error(`${f.name}: unsupported format. Use MP4, MKV, MOV, AVI or WEBM`)
        continue
      }
      items.push({ id: `${f.name}-${f.size}-${Math.random()}`, file: f, status: 'waiting', sent: 0, speed: 0 })
    }
    if (items.length) setQueue((q) => [...q, ...items])
  }

  useEffect(() => {
    if (running.current) return
    const next = queue.find((x) => x.status === 'waiting')
    if (!next) return
    running.current = true
    const ctrl = new AbortController()
    update(next.id, { status: 'uploading', ctrl })
    uploadFile(next.file, {
      category, signal: ctrl.signal,
      onProgress: (p) => update(next.id, { sent: p.sent, speed: p.speed, note: null }),
      onStatus: (note) => update(next.id, { note }),
    }).then((video) => {
      update(next.id, { status: 'done', video, note: null })
      toast.success(`Uploaded “${video.title}”`)
      if (!pickedFirst.current) { pickedFirst.current = true; onVideo(video) }
    }).catch((e) => {
      update(next.id, { status: e.name === 'AbortError' ? 'cancelled' : 'error', error: e.message, note: null })
      if (e.name !== 'AbortError') toast.error(`${next.file.name}: ${e.message}`)
    }).finally(() => { running.current = false; setQueue((q) => [...q]) })
  }, [queue]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files) }}
        onClick={() => (rights ? inputRef.current?.click() : toast.error('Please confirm you own or are authorized to use the video first'))}
        className={cx(
          'group relative flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed px-6 py-12 text-center transition-all',
          drag ? 'border-neon bg-neon/[0.06] shadow-glow' : 'border-white/[0.1] bg-ink-900/60 hover:border-neon/50 hover:bg-neon/[0.03]',
        )}
      >
        <div className="grid-bg pointer-events-none absolute inset-0 opacity-60" />
        <motion.div animate={drag ? { scale: 1.1, y: -4 } : { scale: 1, y: 0 }}
          className="relative mb-4 grid size-16 place-items-center rounded-2xl bg-gradient-to-br from-neon/20 to-violet/20 ring-1 ring-white/10">
          <CloudUpload className="size-7 text-neon" />
        </motion.div>
        <div className="relative text-base font-semibold text-white">{drag ? 'Drop to upload' : 'Drag & drop videos here'}</div>
        <div className="relative mt-1 text-sm text-zinc-400">or <span className="text-neon underline-offset-4 group-hover:underline">browse your device</span></div>
        <div className="relative mt-4 flex flex-wrap justify-center gap-1.5">
          {SUPPORTED.map((e) => <span key={e} className="chip uppercase">{e}</span>)}
          <span className="chip">Up to 4K+ · any length</span>
        </div>
        <input ref={inputRef} type="file" multiple hidden accept=".mp4,.mkv,.mov,.avi,.webm,video/*"
          onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
      </div>
      <RightsCheck checked={rights} onChange={setRights} />

      <AnimatePresence initial={false}>
        {queue.map((q) => {
          const pct = q.file.size ? q.sent / q.file.size : 0
          const eta = q.speed > 0 ? (q.file.size - q.sent) / q.speed : null
          return (
            <motion.div key={q.id} layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}
              className="card overflow-hidden p-3.5">
              <div className="flex items-center gap-3">
                <div className={cx('grid size-9 shrink-0 place-items-center rounded-lg',
                  q.status === 'done' ? 'bg-neon/15 text-neon' : q.status === 'error' ? 'bg-red-500/15 text-red-400' : 'bg-white/[0.05] text-zinc-400')}>
                  {q.status === 'done' ? <CircleCheck className="size-4.5" /> : q.status === 'error' ? <CircleX className="size-4.5" />
                    : q.status === 'uploading' ? <Spinner className="size-4.5 text-neon" /> : <FileVideo className="size-4.5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate font-medium text-white">{q.file.name}</span>
                    <span className="shrink-0 tabular-nums text-xs text-zinc-400">
                      {q.status === 'uploading' ? `${Math.floor(pct * 100)}%` : q.status === 'waiting' ? 'Waiting' :
                        q.status === 'done' ? 'Uploaded' : q.status === 'cancelled' ? 'Cancelled' : 'Failed'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-zinc-500">
                    {q.status === 'error' ? <span className="text-red-300">{q.error}</span> :
                      q.note ? q.note :
                        q.status === 'uploading' ? `${bytes(q.sent)} of ${bytes(q.file.size)} · ${bytes(q.speed)}/s${eta != null ? ` · ${human(eta)} left` : ''}` :
                          bytes(q.file.size)}
                  </div>
                  {q.status === 'uploading' && <ProgressBar value={pct} active className="mt-2 h-1.5" />}
                </div>
                {q.status === 'done' ? (
                  <Button size="sm" variant="secondary" onClick={() => onVideo(q.video)}>Use</Button>
                ) : q.status === 'uploading' ? (
                  <IconButton icon={X} label="Cancel upload" onClick={() => q.ctrl?.abort()} />
                ) : (
                  <IconButton icon={X} label="Remove" onClick={() => setQueue((x) => x.filter((i) => i.id !== q.id))} />
                )}
              </div>
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}

// ---------------------------------------------------------------- URL import
function detectPlatform(raw) {
  let u
  try { u = new URL(raw.trim()) } catch { return null }
  const h = u.hostname.replace(/^(www|m)\./, '')
  const is = (d) => h === d || h.endsWith(`.${d}`)
  if (is('youtube.com') || is('youtu.be')) return u.pathname.startsWith('/shorts/') ? 'YouTube Shorts' : 'YouTube'
  const map = [['vimeo.com', 'Vimeo'], ['dailymotion.com', 'Dailymotion'], ['twitch.tv', 'Twitch'], ['instagram.com', 'Instagram'],
    ['facebook.com', 'Facebook'], ['x.com', 'X'], ['twitter.com', 'X'], ['reddit.com', 'Reddit'], ['tiktok.com', 'TikTok']]
  for (const [d, n] of map) if (is(d)) return n
  if (/\.(mp4|mkv|mov|avi|webm)$/i.test(u.pathname)) return 'Direct video file'
  return h
}

function UrlPanel({ category, onVideo }) {
  const toast = useToast()
  const [url, setUrl] = useState('')
  const [quality, setQuality] = useState('best')
  const [rights, setRights] = useState(false)
  const [job, setJob] = useState(null)
  const [busy, setBusy] = useState(false)
  const active = job && ['queued', 'running'].includes(job.status)
  const platform = detectPlatform(url)

  const start = async () => {
    setBusy(true)
    try {
      const j = await api.importUrl({ url: url.trim(), category, quality, confirm_rights: rights })
      setJob(j)
    } catch (e) {
      toast.error(e.message)
    } finally { setBusy(false) }
  }

  useInterval(async () => {
    try {
      const j = await api.job(job.id, 0)
      setJob({ ...j, lastLog: j.logs?.length ? j.logs[j.logs.length - 1].msg.trim() : null })
      if (j.status === 'completed' && j.video_id) {
        const v = await api.video(j.video_id)
        toast.success(`Imported “${v.title}”`)
        onVideo(v)
      } else if (j.status === 'failed') {
        toast.error(j.error || 'Import failed')
      }
    } catch { /* retry next tick */ }
  }, 1000, !!active)

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <LinkIcon className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-zinc-500" />
          <input className="input !pl-10" placeholder="Paste a YouTube, Shorts, Vimeo or direct video link…" value={url}
            onChange={(e) => setUrl(e.target.value)} disabled={active}
            onKeyDown={(e) => e.key === 'Enter' && url && rights && start()} />
        </div>
        <select className="input sm:!w-36" value={quality} onChange={(e) => setQuality(e.target.value)} disabled={active}
          aria-label="Download quality">
          <option value="best">Best quality</option>
          <option value="2160">Up to 4K</option>
          <option value="1440">Up to 1440p</option>
          <option value="1080">Up to 1080p</option>
          <option value="720">Up to 720p</option>
          <option value="480">Up to 480p</option>
        </select>
        <Button variant="primary" icon={Upload} onClick={start} loading={busy} disabled={!url.trim() || !rights || active}>Import</Button>
      </div>
      {platform && !job && <div className="-mt-2 text-xs text-zinc-500">Detected: <span className="text-neon">{platform}</span></div>}
      <RightsCheck checked={rights} onChange={setRights} />
      {job && (
        <div className="card p-4">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-medium text-white">{job.stage_label || 'Queued'}</span>
            <span className="tabular-nums text-zinc-400">{Math.round((job.progress || 0) * 100)}%</span>
          </div>
          <ProgressBar value={job.progress || 0} active={active} />
          {active && job.lastLog && <p className="mt-2 truncate text-xs text-zinc-500">{job.lastLog}</p>}
          {job.status === 'failed' && <p className="mt-3 text-sm text-red-300">{job.error}</p>}
          {active && (
            <div className="mt-3 flex justify-end">
              <Button size="sm" variant="ghost" onClick={() => api.cancelJob(job.id).then(setJob).catch((e) => toast.error(e.message))}>
                Cancel import
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="rounded-xl border border-white/[0.06] bg-ink-900/60 p-4 text-xs leading-relaxed text-zinc-400">
        <div className="mb-2 flex items-center gap-1.5 font-semibold text-zinc-300"><ShieldCheck className="size-3.5 text-neon" /> Supported links</div>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {['YouTube', 'YouTube Shorts', 'Vimeo', 'Dailymotion', 'Twitch VODs', 'X / Twitter', 'Instagram', 'Facebook', 'Reddit', 'Direct .mp4 / .mkv / .mov links', '1,800+ more sites'].map((s) => (
            <span key={s} className="chip">{s}</span>
          ))}
        </div>
        Downloads the original-quality video and audio and merges them without re-encoding, then attaches the video here.
        Not supported: DRM-protected services (Netflix, Prime Video, Disney+…), private, members-only or paywalled
        videos, and live streams still in progress.
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- library
function LibraryPanel({ category, onVideo, selectedId }) {
  const [videos, setVideos] = useState(null)
  const [scope, setScope] = useState('all')
  useEffect(() => { api.videos().then(setVideos).catch(() => setVideos([])) }, [])
  if (!videos) return <div className="grid place-items-center py-16"><Spinner /></div>
  const list = scope === 'all' ? videos : videos.filter((v) => v.category === category)
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-sm text-zinc-400">{list.length} video{list.length !== 1 && 's'}</span>
        <Segmented size="sm" value={scope} onChange={setScope}
          options={[{ value: 'all', label: 'All videos' }, { value: 'cat', label: byId[category]?.name || 'This category' }]} />
      </div>
      {list.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.08] py-12 text-center text-sm text-zinc-500">
          <FolderOpen className="mx-auto mb-2 size-6" /> No uploaded videos yet
        </div>
      ) : (
        <div className="grid max-h-[460px] grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
          {list.map((v) => (
            <button key={v.id} onClick={() => onVideo(v)}
              className={cx('group flex items-center gap-3 rounded-xl border p-2 text-left transition cursor-pointer',
                selectedId === v.id ? 'border-neon/60 bg-neon/[0.06]' : 'border-white/[0.06] bg-ink-900/60 hover:border-white/[0.15]')}>
              <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-lg bg-ink-700">
                {v.thumb_url && <img src={v.thumb_url} alt="" className="size-full object-cover transition group-hover:scale-105" loading="lazy" />}
                <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-[10px] font-medium tabular-nums">{ts(v.duration)}</span>
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-white">{v.title}</div>
                <div className="mt-0.5 text-xs text-zinc-500">{v.width}×{v.height} · {bytes(v.size)}</div>
                <div className="mt-1 text-[11px] text-zinc-500">{v.clip_count} clips · {byId[v.category]?.name || 'Uncategorized'}</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function SourcePicker({ category, onVideo, selectedId }) {
  const [tab, setTab] = useState('upload')
  return (
    <div className="space-y-5">
      <Segmented value={tab} onChange={setTab} options={[
        { value: 'upload', label: 'Upload', icon: Upload },
        { value: 'url', label: 'Paste link', icon: LinkIcon },
        { value: 'library', label: 'Library', icon: FolderOpen },
      ]} />
      <div className={tab === 'upload' ? '' : 'hidden'}><UploadPanel category={category} onVideo={onVideo} /></div>
      {tab === 'url' && <UrlPanel category={category} onVideo={onVideo} />}
      {tab === 'library' && <LibraryPanel category={category} onVideo={onVideo} selectedId={selectedId} />}
    </div>
  )
}

// ---------------------------------------------------------------- info card
export function VideoInfoCard({ video, onChange }) {
  const [preview, setPreview] = useState(false)
  const [playErr, setPlayErr] = useState(false)
  const facts = [
    ['Duration', human(video.duration)],
    ['Resolution', `${video.width}×${video.height}`],
    ['Frame rate', video.fps ? `${video.fps} fps` : '—'],
    ['File size', bytes(video.size)],
    ['Format', `${video.ext.toUpperCase()} · ${(video.vcodec || '').toUpperCase()}${video.acodec ? ` / ${video.acodec.toUpperCase()}` : ''}`],
  ]
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col gap-5 md:flex-row">
      <button onClick={() => { setPlayErr(false); setPreview(true) }}
        className="group relative aspect-video w-full shrink-0 overflow-hidden rounded-xl bg-ink-700 md:w-72 cursor-pointer">
        {video.thumb_url && <img src={video.thumb_url} alt="" className="size-full object-cover transition duration-500 group-hover:scale-105" />}
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
        <span className="absolute left-2 top-2 rounded-md bg-neon px-1.5 py-0.5 text-[10px] font-bold text-ink-950">{resLabel(video.width, video.height)}</span>
        <span className="absolute inset-0 m-auto grid size-12 place-items-center rounded-full bg-white/15 opacity-0 backdrop-blur transition group-hover:opacity-100">
          <Play className="size-5 fill-white text-white" />
        </span>
        <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 py-0.5 text-xs font-medium tabular-nums">{ts(video.duration)}</span>
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="label mb-1">Source video</div>
            <h3 className="truncate text-lg font-semibold" title={video.title}>{video.title}</h3>
            <div className="mt-0.5 truncate text-xs text-zinc-500">{video.filename}</div>
          </div>
          {onChange && <Button size="sm" variant="ghost" onClick={onChange}>Change</Button>}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
          {facts.map(([k, v]) => (
            <div key={k} className={k === 'Format' ? 'col-span-2' : undefined}>
              <dt className="text-[11px] uppercase tracking-wider text-zinc-500">{k}</dt>
              <dd className="mt-0.5 truncate text-sm font-medium text-zinc-100">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <Modal open={preview} onClose={() => setPreview(false)} title={video.title} wide>
        {playErr ? (
          <div className="grid aspect-video place-items-center rounded-xl bg-ink-900 p-6 text-center text-sm text-zinc-400">
            Your browser can't preview this format ({video.ext.toUpperCase()} · {video.vcodec?.toUpperCase()}). Processing still works normally.
          </div>
        ) : (
          <video src={video.stream_url} controls autoPlay className="aspect-video w-full rounded-xl bg-black" onError={() => setPlayErr(true)} />
        )}
      </Modal>
    </motion.div>
  )
}
