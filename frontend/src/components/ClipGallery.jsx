import { AnimatePresence, motion } from 'framer-motion'
import {
  Archive, Check, Download, Eye, Film, Pencil, Play, RefreshCw, Scissors, Square, SquareCheck, Trash2, X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, download } from '../lib/api'
import { bytes, parseTs, resLabel, ts } from '../lib/format'
import { Button, IconButton, Modal, Segmented, Spinner, cx, useConfirm, useToast } from './ui'

const TAG_TONE = {
  Highlight: 'border-neon/40 bg-neon/10 text-neon',
  Action: 'border-orange-400/30 bg-orange-400/10 text-orange-300',
  Dialogue: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  Funny: 'border-yellow-400/30 bg-yellow-400/10 text-yellow-300',
  Intense: 'border-rose-400/30 bg-rose-400/10 text-rose-300',
}

function ClipCard({ clip, selected, onSelect, onPreview, onRename, onDelete, onRegenerate }) {
  const [hover, setHover] = useState(false)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(clip.name)
  const vidRef = useRef(null)
  const busy = clip.status === 'regenerating'
  useEffect(() => setName(clip.name), [clip.name])
  useEffect(() => {
    const v = vidRef.current
    if (!v) return
    if (hover) v.play().catch(() => {})
    else { v.pause(); v.currentTime = 0 }
  }, [hover])

  const save = () => {
    setEditing(false)
    if (name.trim() && name.trim() !== clip.name) onRename(name.trim())
    else setName(clip.name)
  }

  return (
    <motion.div layout initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95 }}
      className={cx('card card-hover group overflow-hidden', selected && '!border-neon/60 shadow-glow')}>
      <div className="relative aspect-video cursor-pointer overflow-hidden bg-ink-700" onClick={() => !busy && onPreview()}
        onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
        {clip.thumb_url && <img src={`${clip.thumb_url}?v=${clip.size}`} alt="" loading="lazy"
          className={cx('absolute inset-0 size-full object-cover transition duration-500', hover && 'scale-105 opacity-0')} />}
        {hover && !busy && <video ref={vidRef} src={clip.url} muted playsInline preload="none" className="absolute inset-0 size-full object-cover" />}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/0 to-black/30" />
        <button onClick={(e) => { e.stopPropagation(); onSelect() }} aria-label={selected ? 'Deselect clip' : 'Select clip'}
          className={cx('absolute left-2.5 top-2.5 grid size-7 place-items-center rounded-lg backdrop-blur transition cursor-pointer',
            selected ? 'bg-neon text-ink-950' : 'bg-black/50 text-white opacity-80 hover:opacity-100')}>
          {selected ? <Check className="size-4" strokeWidth={3} /> : <Square className="size-3.5" />}
        </button>
        <span className="absolute right-2.5 top-2.5 rounded-md bg-black/60 px-2 py-0.5 font-display text-xs font-bold text-white backdrop-blur">
          #{String(clip.idx).padStart(2, '0')}
        </span>
        {clip.score != null && (
          <span className="absolute bottom-2.5 left-2.5 flex items-center gap-1 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold text-neon backdrop-blur" title="Engagement score">
            ⚡ {Math.round(clip.score)}
          </span>
        )}
        <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-white">{ts(clip.duration)}</span>
        {!busy && (
          <span className="absolute inset-0 m-auto grid size-12 place-items-center rounded-full bg-white/15 opacity-0 backdrop-blur transition group-hover:opacity-100">
            <Play className="size-5 fill-white text-white" />
          </span>
        )}
        {busy && (
          <div className="absolute inset-0 grid place-items-center bg-black/60 backdrop-blur-sm">
            <div className="flex items-center gap-2 text-sm font-medium text-white"><Spinner className="size-4 text-neon" /> Regenerating…</div>
          </div>
        )}
      </div>
      <div className="p-4">
        {editing ? (
          <div className="flex items-center gap-1">
            <input autoFocus className="input !py-1.5 text-sm" value={name} maxLength={150} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setName(clip.name); setEditing(false) } }} onBlur={save} />
          </div>
        ) : (
          <button onClick={() => setEditing(true)} className="group/name flex w-full items-center gap-1.5 text-left cursor-text" title="Rename">
            <span className="truncate text-sm font-semibold text-white">{clip.name}</span>
            <Pencil className="size-3 shrink-0 text-zinc-600 opacity-0 transition group-hover/name:opacity-100" />
          </button>
        )}
        <div className="mt-1 flex items-center gap-1.5 font-mono text-xs tabular-nums text-zinc-400">
          {ts(clip.start)} <span className="text-zinc-600">→</span> {ts(clip.end)}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <span className="chip">{clip.width}×{clip.height}</span>
          <span className="chip">{bytes(clip.size)}</span>
          <span className="chip uppercase">{clip.container}</span>
          {(clip.tags || []).slice(0, 3).map((t) => <span key={t} className={cx('chip', TAG_TONE[t])}>{t}</span>)}
        </div>
        <div className="mt-4 flex items-center gap-1 border-t border-white/[0.05] pt-3">
          <Button size="sm" variant="primary" icon={Download} onClick={() => download(clip.download_url)} disabled={busy}>Download</Button>
          <div className="ml-auto flex">
            <IconButton icon={Eye} label="Preview" onClick={onPreview} disabled={busy} />
            <IconButton icon={RefreshCw} label="Regenerate" onClick={onRegenerate} disabled={busy} />
            <IconButton icon={Trash2} label="Delete" onClick={onDelete} disabled={busy} className="hover:!text-red-400" />
          </div>
        </div>
      </div>
    </motion.div>
  )
}

function PreviewModal({ clip, onClose, onRegenerate }) {
  const [err, setErr] = useState(false)
  useEffect(() => setErr(false), [clip?.id])
  return (
    <Modal open={!!clip} onClose={onClose} title={clip?.name} wide>
      {clip && (
        <div className="space-y-5">
          {err ? (
            <div className="grid aspect-video place-items-center rounded-xl bg-ink-900 p-6 text-center">
              <div>
                <Film className="mx-auto mb-3 size-8 text-zinc-500" />
                <p className="text-sm text-zinc-300">Your browser can't play {clip.container.toUpperCase()} / {clip.vcodec?.toUpperCase()} in-page.</p>
                <p className="mt-1 text-xs text-zinc-500">The file is fine — download it to watch in full original quality.</p>
              </div>
            </div>
          ) : (
            <video key={clip.id + clip.size} src={clip.url} controls autoPlay playsInline onError={() => setErr(true)}
              className="aspect-video w-full rounded-xl bg-black" />
          )}
          <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
            {[['Start', ts(clip.start, true)], ['End', ts(clip.end, true)], ['Duration', ts(clip.duration, true)],
              ['Resolution', `${clip.width}×${clip.height} (${resLabel(clip.width, clip.height)})`], ['Frame rate', `${clip.fps} fps`],
              ['Codec', clip.vcodec?.toUpperCase()], ['Size', bytes(clip.size)],
              ['Cut', clip.precision === 'lossless' ? 'Lossless copy' : 'Frame-accurate']].map(([k, v]) => (
              <div key={k}><div className="text-[11px] uppercase tracking-wider text-zinc-500">{k}</div><div className="mt-0.5 font-medium text-zinc-100 tabular-nums">{v}</div></div>
            ))}
          </div>
          {clip.reason && (
            <div className="rounded-xl border border-violet/20 bg-violet/[0.06] p-3 text-xs text-zinc-300">
              <span className="font-semibold text-violet">Why this clip: </span>{clip.reason}
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" icon={RefreshCw} onClick={() => onRegenerate(clip)}>Adjust & regenerate</Button>
            <Button variant="primary" icon={Download} onClick={() => download(clip.download_url)}>Download original quality</Button>
          </div>
        </div>
      )}
    </Modal>
  )
}

function RegenerateModal({ clips, open, onClose, onSubmit, duration }) {
  const single = clips.length === 1 ? clips[0] : null
  const [precision, setPrecision] = useState('lossless')
  const [container, setContainer] = useState('original')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open && single) { setStart(ts(single.start, true)); setEnd(ts(single.end, true)) }
    if (open) setBusy(false)
  }, [open, single?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const s = parseTs(start)
  const e = parseTs(end)
  const err = single && (isNaN(s) || isNaN(e) ? 'Use a time like 1:23 or 1:02:03.5' : e - s < 1 ? 'End must be at least 1 second after start'
    : duration && e > duration + 0.5 ? `End is past the video length (${ts(duration)})` : null)
  const nudge = (which, d) => {
    const cur = which === 'start' ? s : e
    if (isNaN(cur)) return
    const v = Math.max(0, Math.min(duration || Infinity, cur + d))
    which === 'start' ? setStart(ts(v, true)) : setEnd(ts(v, true))
  }
  const submit = async () => {
    setBusy(true)
    const overrides = single ? { [single.id]: { start: s, end: e } } : {}
    try { await onSubmit({ clip_ids: clips.map((c) => c.id), precision, container, overrides }) } catch { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title={single ? `Regenerate “${single.name}”` : `Regenerate ${clips.length} clips`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" icon={RefreshCw} onClick={submit} loading={busy} disabled={!!err}>Regenerate</Button></>}>
      <div className="space-y-5">
        {single && (
          <div className="grid grid-cols-2 gap-3">
            {[['start', 'Start', start, setStart], ['end', 'End', end, setEnd]].map(([k, l, v, set]) => (
              <div key={k}>
                <div className="mb-1.5 text-xs text-zinc-400">{l} time</div>
                <input className="input font-mono tabular-nums" value={v} onChange={(ev) => set(ev.target.value)} />
                <div className="mt-1.5 flex gap-1">
                  {[-5, -1, 1, 5].map((d) => (
                    <button key={d} onClick={() => nudge(k, d)} className="flex-1 rounded-md bg-white/[0.05] py-1 text-[11px] text-zinc-300 hover:bg-white/[0.1] cursor-pointer">{d > 0 ? `+${d}` : d}s</button>
                  ))}
                </div>
              </div>
            ))}
            {err && <p className="col-span-2 text-xs text-red-300">{err}</p>}
          </div>
        )}
        <div>
          <div className="label mb-2">Cut precision</div>
          <Segmented value={precision} onChange={setPrecision} options={[{ value: 'lossless', label: 'Lossless (keyframes)' }, { value: 'accurate', label: 'Frame-accurate' }]} />
          <p className="mt-2 text-xs text-zinc-500">
            {precision === 'lossless' ? 'Bit-identical stream copy. Times snap to the nearest keyframes around your selection.'
              : 'Cuts exactly at your times with a visually lossless re-encode at the original resolution and frame rate.'}
          </p>
        </div>
        <div>
          <div className="label mb-2">Container</div>
          <Segmented size="sm" value={container} onChange={setContainer} options={[{ value: 'original', label: 'Original' }, { value: 'mp4', label: 'MP4' }, { value: 'mkv', label: 'MKV' }]} />
        </div>
      </div>
    </Modal>
  )
}

export default function ClipGallery({ jobId, clips, setClips, video, onRegenJob }) {
  const toast = useToast()
  const confirm = useConfirm()
  const [selected, setSelected] = useState(new Set())
  const [preview, setPreview] = useState(null)
  const [regen, setRegen] = useState(null)
  const [sort, setSort] = useState('timeline')

  useEffect(() => {
    setSelected((s) => new Set([...s].filter((id) => clips.some((c) => c.id === id))))
  }, [clips])

  const sorted = [...clips].sort((a, b) => (sort === 'score' ? (b.score ?? 0) - (a.score ?? 0) : a.idx - b.idx))
  const toggle = (id) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const allSelected = clips.length > 0 && selected.size === clips.length
  const selClips = clips.filter((c) => selected.has(c.id))
  const totalSize = clips.reduce((a, c) => a + c.size, 0)

  const rename = async (c, name) => {
    try {
      const updated = await api.renameClip(c.id, name)
      setClips((cs) => cs.map((x) => (x.id === c.id ? updated : x)))
      toast.success('Clip renamed')
    } catch (e) { toast.error(e.message) }
  }
  const remove = async (list) => {
    const ok = await confirm({
      title: list.length > 1 ? `Delete ${list.length} clips?` : 'Delete clip?', danger: true, confirmLabel: 'Delete',
      message: `${list.length > 1 ? 'These clips' : `“${list[0].name}”`} will be permanently removed from storage. The source video is not affected.`,
    })
    if (!ok) return
    for (const c of list) {
      try { await api.deleteClip(c.id); setClips((cs) => cs.filter((x) => x.id !== c.id)) } catch (e) { toast.error(e.message) }
    }
    setPreview(null)
    toast.success(list.length > 1 ? `Deleted ${list.length} clips` : 'Clip deleted')
  }
  const submitRegen = async (body) => {
    try {
      const job = await api.regenerate(body)
      setClips((cs) => cs.map((c) => (body.clip_ids.includes(c.id) ? { ...c, status: 'regenerating' } : c)))
      setRegen(null)
      setPreview(null)
      onRegenJob(job.id)
      toast.info(`Regenerating ${body.clip_ids.length} clip${body.clip_ids.length > 1 ? 's' : ''}…`)
    } catch (e) { toast.error(e.message); throw e }
  }
  const zip = (ids) => download(`/api/jobs/${jobId}/zip${ids ? `?ids=${ids.join(',')}` : ''}`)

  if (!clips.length) return null
  return (
    <section className="mt-8">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold"><Scissors className="size-5 text-neon" /> Generated clips</h2>
          <p className="mt-0.5 text-sm text-zinc-400">{clips.length} clip{clips.length !== 1 && 's'} · {bytes(totalSize)} · original {video ? `${video.width}×${video.height}` : ''} quality</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented size="sm" value={sort} onChange={setSort} options={[{ value: 'timeline', label: 'Timeline' }, { value: 'score', label: 'Top scored' }]} />
          <Button size="sm" variant="primary" icon={Archive} onClick={() => zip()}>Download all (ZIP)</Button>
        </div>
      </div>

      <div className="sticky top-16 z-20 mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.06] bg-ink-850/90 p-2 backdrop-blur-xl lg:top-4">
        <Button size="sm" variant="ghost" icon={allSelected ? SquareCheck : Square}
          onClick={() => setSelected(allSelected ? new Set() : new Set(clips.map((c) => c.id)))}>
          {allSelected ? 'Clear selection' : 'Select all'}
        </Button>
        <AnimatePresence>
          {selected.size > 0 && (
            <motion.div initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="flex flex-wrap items-center gap-2">
              <span className="px-1 text-xs font-medium text-neon">{selected.size} selected</span>
              <Button size="sm" variant="secondary" icon={Archive} onClick={() => zip([...selected])}>Download ZIP</Button>
              <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => setRegen(selClips)}>Regenerate</Button>
              <Button size="sm" variant="danger" icon={Trash2} onClick={() => remove(selClips)}>Delete</Button>
              <IconButton icon={X} label="Clear" onClick={() => setSelected(new Set())} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <motion.div layout className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        <AnimatePresence>
          {sorted.map((c) => (
            <ClipCard key={c.id} clip={c} selected={selected.has(c.id)} onSelect={() => toggle(c.id)} onPreview={() => setPreview(c)}
              onRename={(n) => rename(c, n)} onDelete={() => remove([c])} onRegenerate={() => setRegen([c])} />
          ))}
        </AnimatePresence>
      </motion.div>

      <PreviewModal clip={preview} onClose={() => setPreview(null)} onRegenerate={(c) => setRegen([c])} />
      <RegenerateModal open={!!regen} clips={regen || []} onClose={() => setRegen(null)} onSubmit={submitRegen} duration={video?.duration} />
    </section>
  )
}
