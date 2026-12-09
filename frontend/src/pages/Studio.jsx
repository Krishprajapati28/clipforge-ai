import { AnimatePresence, motion } from 'framer-motion'
import {
  ChevronDown, Captions, Cpu, Gauge, Layers, ListOrdered, Lock, Scissors, ShieldCheck, Sparkles, Timer, TriangleAlert,
  WandSparkles, Zap,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { PageHeader } from '../components/Layout'
import { SourcePicker, VideoInfoCard } from '../components/SourcePicker'
import { Button, Segmented, Toggle, cx, useToast } from '../components/ui'
import { api } from '../lib/api'
import { CATEGORIES, DURATIONS, byId } from '../lib/categories'
import { bytes, human } from '../lib/format'

function Step({ n, title, subtitle, done, children, right }) {
  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className={cx('grid size-8 shrink-0 place-items-center rounded-lg text-sm font-bold transition',
            done ? 'bg-neon text-ink-950' : 'bg-white/[0.06] text-zinc-300')}>{n}</div>
          <div>
            <h2 className="text-base font-semibold sm:text-lg">{title}</h2>
            {subtitle && <p className="text-xs text-zinc-500 sm:text-sm">{subtitle}</p>}
          </div>
        </div>
        {right}
      </div>
      {children}
    </section>
  )
}

function OptionCard({ active, onClick, children, className, tone = 'neon' }) {
  return (
    <button type="button" onClick={onClick}
      className={cx('relative rounded-2xl border p-4 text-left transition-all duration-200 cursor-pointer',
        active
          ? tone === 'neon' ? 'border-neon/70 bg-neon/[0.07] shadow-glow' : 'border-violet/70 bg-violet/[0.08] shadow-glow-violet'
          : 'border-white/[0.07] bg-ink-900/60 hover:border-white/[0.16] hover:bg-ink-800/60', className)}>
      {children}
    </button>
  )
}

function DurationStep({ preset, setPreset, custom, setCustom, range, target, setTarget, video }) {
  const est = video ? Math.max(1, Math.round(video.duration / target)) : null
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {DURATIONS.map((d) => (
          <OptionCard key={d.id} active={preset === d.id} onClick={() => setPreset(d.id)}>
            <Timer className={cx('mb-3 size-5', preset === d.id ? 'text-neon' : 'text-zinc-500')} />
            <div className="font-display text-lg font-bold text-white">{d.label}</div>
            <div className="mt-0.5 text-xs text-zinc-400">{d.hint}</div>
          </OptionCard>
        ))}
        <OptionCard active={preset === 'custom'} onClick={() => setPreset('custom')}>
          <Gauge className={cx('mb-3 size-5', preset === 'custom' ? 'text-neon' : 'text-zinc-500')} />
          <div className="font-display text-lg font-bold text-white">Custom</div>
          <div className="mt-0.5 text-xs text-zinc-400">Set your own range</div>
        </OptionCard>
      </div>
      <AnimatePresence>
        {preset === 'custom' && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
            <div className="mt-4 grid grid-cols-2 gap-3 sm:max-w-md">
              {[['min', 'Minimum (minutes)'], ['max', 'Maximum (minutes)']].map(([k, l]) => (
                <label key={k} className="block">
                  <span className="mb-1.5 block text-xs text-zinc-400">{l}</span>
                  <input type="number" min="0.1" step="0.5" className="input tabular-nums" value={custom[k]}
                    onChange={(e) => setCustom({ ...custom, [k]: e.target.value })} />
                </label>
              ))}
            </div>
            {range.error && <p className="mt-2 text-xs text-red-300">{range.error}</p>}
          </motion.div>
        )}
      </AnimatePresence>
      {!range.error && (
        <div className="mt-5 rounded-xl border border-white/[0.06] bg-ink-900/60 p-4">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm text-zinc-300">Preferred clip length</span>
            <span className="font-display text-xl font-bold text-neon tabular-nums">{human(target)}</span>
          </div>
          <input type="range" className="w-full" min={range.min} max={range.max} step={range.max - range.min > 600 ? 30 : 5}
            value={target} onChange={(e) => setTarget(Number(e.target.value))} disabled={range.min === range.max} />
          <div className="mt-1 flex justify-between text-[11px] text-zinc-500 tabular-nums">
            <span>{human(range.min)}</span>
            <span>Each clip will be {human(range.min)}–{human(range.max)}, cut at natural scene breaks</span>
            <span>{human(range.max)}</span>
          </div>
          {video && video.duration < range.min && (
            <p className="mt-3 flex items-center gap-2 text-xs text-amber-300">
              <TriangleAlert className="size-3.5" /> This video ({human(video.duration)}) is shorter than the minimum — you'll get one clip of the full video.
            </p>
          )}
          {video && video.duration >= range.min && (
            <p className="mt-3 text-xs text-zinc-400">Sequential split would produce about <b className="text-white">{est}</b> clip{est !== 1 && 's'} from this {human(video.duration)} video.</p>
          )}
        </div>
      )}
    </>
  )
}

function ModeStep({ mode, setMode, count, setCount }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <OptionCard active={mode === 'smart'} onClick={() => setMode('smart')} tone="violet" className="p-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="grid size-10 place-items-center rounded-xl bg-gradient-to-br from-violet to-fuchsia-500"><WandSparkles className="size-5 text-white" /></div>
          <span className="chip !border-violet/30 !text-violet">Recommended</span>
        </div>
        <div className="font-display text-lg font-bold text-white">AI Smart Clips</div>
        <p className="mt-1 text-sm text-zinc-400">Analyses the whole video and extracts only the most engaging moments — action, dialogue, laughs and audio peaks.</p>
        {mode === 'smart' && (
          <div className="mt-4 flex items-center justify-between gap-3 border-t border-white/[0.08] pt-4" onClick={(e) => e.stopPropagation()}>
            <span className="text-xs text-zinc-400">Number of clips</span>
            <div className="flex items-center gap-2">
              <Segmented size="sm" value={count === null ? 'auto' : 'n'} onChange={(v) => setCount(v === 'auto' ? null : 5)}
                options={[{ value: 'auto', label: 'Auto' }, { value: 'n', label: 'Fixed' }]} />
              {count !== null && (
                <input type="number" min={1} max={50} value={count} onChange={(e) => setCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                  className="input !w-16 !py-1 text-center tabular-nums" />
              )}
            </div>
          </div>
        )}
      </OptionCard>
      <OptionCard active={mode === 'sequential'} onClick={() => setMode('sequential')} className="p-5">
        <div className="mb-3 grid size-10 place-items-center rounded-xl bg-gradient-to-br from-neon to-cyan-400"><ListOrdered className="size-5 text-ink-950" /></div>
        <div className="font-display text-lg font-bold text-white">Sequential Split</div>
        <p className="mt-1 text-sm text-zinc-400">Splits the entire video into consecutive parts near your target length, cutting at scene changes and pauses — never mid-sentence.</p>
      </OptionCard>
    </div>
  )
}

function AdvancedStep({ opts, setOpts, system, video }) {
  const [open, setOpen] = useState(false)
  const whisper = system?.whisper_available
  const gpu = system?.encoders?.gpu_backends?.length ? system.encoders.gpu_backends.map((g) => g.toUpperCase()).join(', ') : null
  return (
    <section className="card">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between p-5 text-left sm:px-6 cursor-pointer">
        <div className="flex items-center gap-3">
          <div className="grid size-8 place-items-center rounded-lg bg-white/[0.06]"><Layers className="size-4 text-zinc-300" /></div>
          <div>
            <h2 className="text-base font-semibold">Quality & output</h2>
            <p className="text-xs text-zinc-500">
              {opts.precision === 'lossless' ? 'Lossless stream copy' : 'Frame-accurate re-encode'} · {opts.container === 'original' ? `original container${video ? ` (.${video.ext})` : ''}` : `.${opts.container}`}
              {opts.transcription ? ' · transcription on' : ''}
            </p>
          </div>
        </div>
        <ChevronDown className={cx('size-5 text-zinc-500 transition', open && 'rotate-180')} />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="space-y-6 border-t border-white/[0.06] p-5 sm:px-6">
              <div>
                <div className="label mb-3">Cut precision</div>
                <div className="grid gap-3 md:grid-cols-2">
                  <OptionCard active={opts.precision === 'lossless'} onClick={() => setOpts({ ...opts, precision: 'lossless' })}>
                    <div className="flex items-center gap-2 font-semibold text-white"><Lock className="size-4 text-neon" /> Lossless</div>
                    <p className="mt-1 text-xs text-zinc-400">Stream copy — bit-identical to the original, instant. Cuts land on keyframes chosen at scene breaks.</p>
                  </OptionCard>
                  <OptionCard active={opts.precision === 'accurate'} onClick={() => setOpts({ ...opts, precision: 'accurate' })}>
                    <div className="flex items-center gap-2 font-semibold text-white"><Scissors className="size-4 text-violet" /> Frame-accurate</div>
                    <p className="mt-1 text-xs text-zinc-400">Exact-frame cuts with visually lossless re-encoding (CRF {opts.quality_crf}){gpu ? `, GPU accelerated (${gpu})` : ''}. Same resolution & frame rate.</p>
                  </OptionCard>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-white">Output container</div>
                  <div className="text-xs text-zinc-500">Original keeps every audio & subtitle track</div>
                </div>
                <Segmented size="sm" value={opts.container} onChange={(v) => setOpts({ ...opts, container: v })}
                  options={[{ value: 'original', label: video ? `Original (.${video.ext})` : 'Original' }, { value: 'mp4', label: 'MP4' }, { value: 'mkv', label: 'MKV' }]} />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-sm font-medium text-white"><Captions className="size-4 text-zinc-400" /> Dialogue transcription</div>
                  <div className="text-xs text-zinc-500">
                    {whisper ? 'Whisper speech recognition: never cuts mid-sentence, detects laughter & hype. Slower on long videos.'
                      : 'Install faster-whisper to enable (pip install -r requirements-ai.txt). Acoustic speech detection is always on.'}
                  </div>
                </div>
                <Toggle checked={opts.transcription && !!whisper} disabled={!whisper} label="Dialogue transcription"
                  onChange={(v) => setOpts({ ...opts, transcription: v })} />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}

export default function Studio() {
  const { category = 'movies' } = useParams()
  const cat = byId[category] || CATEGORIES[0]
  const [params, setParams] = useSearchParams()
  const nav = useNavigate()
  const toast = useToast()

  const [video, setVideo] = useState(null)
  const [picking, setPicking] = useState(true)
  const [preset, setPreset] = useState('short')
  const [custom, setCustom] = useState({ min: 2, max: 5 })
  const [target, setTarget] = useState(330)
  const [mode, setMode] = useState('smart')
  const [count, setCount] = useState(null)
  const [opts, setOpts] = useState({ precision: 'lossless', container: 'original', transcription: false, encoder: 'auto', quality_crf: 16, whisper_model: 'base' })
  const [system, setSystem] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api.settings().then((s) => setOpts((o) => ({ ...o, ...s }))).catch(() => {})
    api.system().then(setSystem).catch(() => {})
  }, [])

  useEffect(() => {
    const vid = params.get('video')
    if (vid) api.video(vid).then((v) => { setVideo(v); setPicking(false) }).catch(() => {})
  }, [params])

  const range = useMemo(() => {
    if (preset !== 'custom') {
      const d = DURATIONS.find((x) => x.id === preset)
      return { min: d.min, max: d.max }
    }
    const mn = Number(custom.min) * 60
    const mx = Number(custom.max) * 60
    if (!(mn >= 5)) return { error: 'Minimum must be at least 5 seconds (0.1 min)' }
    if (!(mx >= mn)) return { error: 'Maximum must be greater than or equal to minimum' }
    if (mx > 240 * 60) return { error: 'Maximum is 240 minutes' }
    return { min: Math.round(mn), max: Math.round(mx) }
  }, [preset, custom])

  useEffect(() => { if (!range.error) setTarget(Math.round((range.min + range.max) / 2)) }, [range.min, range.max, range.error])

  const chooseVideo = (v) => {
    setVideo(v)
    setPicking(false)
    setParams({ video: v.id }, { replace: true })
  }

  const estClips = video ? (mode === 'sequential' ? Math.max(1, Math.round(video.duration / target))
    : count ?? Math.max(1, Math.min(15, Math.round((0.35 * video.duration) / target)))) : null
  const estBytes = video ? (mode === 'sequential' ? video.size : Math.min(video.size, (video.size / video.duration) * target * estClips)) *
    (opts.precision === 'accurate' ? 1.2 : 1) : null

  const blockers = [!video && 'Select a source video', range.error].filter(Boolean)
  const start = async () => {
    setBusy(true)
    try {
      const job = await api.createJob({
        video_id: video.id, category: cat.id, mode, min_len: range.min, max_len: range.max, target_len: target,
        options: { ...opts, clip_count: mode === 'smart' ? count : null },
      })
      nav(`/jobs/${job.id}`)
    } catch (e) {
      toast.error(e.message)
      setBusy(false)
    }
  }

  return (
    <div>
      <PageHeader eyebrow="Clip Studio" title={cat.name} subtitle={cat.tagline} icon={cat.icon} color={cat}
        actions={<div className="flex flex-wrap gap-1.5">{cat.detects.map((d) => <span key={d} className="chip">{d}</span>)}</div>} />

      <div className="mb-6 flex gap-2 overflow-x-auto pb-1 lg:hidden">
        {CATEGORIES.map((c) => (
          <button key={c.id} onClick={() => nav(`/studio/${c.id}${video ? `?video=${video.id}` : ''}`)}
            className={cx('flex shrink-0 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium',
              c.id === cat.id ? 'border-neon/50 bg-neon/10 text-neon' : 'border-white/[0.08] text-zinc-400')}>
            <c.icon className="size-3.5" />{c.name}
          </button>
        ))}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <Step n={1} title="Source video" subtitle="Upload, import from a link, or reuse a previous video" done={!!video}>
            {video && !picking ? <VideoInfoCard video={video} onChange={() => setPicking(true)} /> : (
              <>
                {video && (
                  <div className="mb-4 flex items-center justify-between rounded-xl border border-white/[0.06] bg-ink-900/60 px-4 py-2.5 text-sm">
                    <span className="truncate text-zinc-300">Current: <b className="text-white">{video.title}</b></span>
                    <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>Keep</Button>
                  </div>
                )}
                <SourcePicker category={cat.id} onVideo={chooseVideo} selectedId={video?.id} />
              </>
            )}
          </Step>
          <Step n={2} title="Clip duration" subtitle="Target length of each generated clip — not the whole video" done={!range.error}>
            <DurationStep preset={preset} setPreset={setPreset} custom={custom} setCustom={setCustom} range={range}
              target={target} setTarget={setTarget} video={video} />
          </Step>
          <Step n={3} title="Processing mode" subtitle="How the AI should choose your clips" done>
            <ModeStep mode={mode} setMode={setMode} count={count} setCount={setCount} />
          </Step>
          <AdvancedStep opts={opts} setOpts={setOpts} system={system} video={video} />
        </div>

        <aside className="xl:sticky xl:top-8 xl:self-start">
          <div className="card overflow-hidden">
            <div className="relative h-24 overflow-hidden" style={{ background: `linear-gradient(135deg, ${cat.from}, ${cat.to})` }}>
              {video?.thumb_url && <img src={video.thumb_url} alt="" className="absolute inset-0 size-full object-cover opacity-50 mix-blend-luminosity" />}
              <div className="absolute inset-0 bg-gradient-to-t from-ink-850 to-transparent" />
              <div className="absolute bottom-3 left-5 flex items-center gap-2 text-sm font-semibold text-white">
                <cat.icon className="size-4" /> {cat.name}
              </div>
            </div>
            <div className="space-y-3 p-5 text-sm">
              {[
                ['Source', video ? video.title : '—'],
                ['Quality', video ? `${video.width}×${video.height} · ${video.fps} fps` : '—'],
                ['Clip length', range.error ? '—' : `${human(range.min)} – ${human(range.max)}`],
                ['Mode', mode === 'smart' ? 'AI Smart Clips' : 'Sequential Split'],
                ['Estimated clips', estClips != null ? `≈ ${estClips}` : '—'],
                ['Estimated output', estBytes ? `≈ ${bytes(estBytes)}` : '—'],
              ].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-4">
                  <span className="text-zinc-500">{k}</span>
                  <span className="truncate text-right font-medium text-zinc-100" title={v}>{v}</span>
                </div>
              ))}
              <div className="rounded-xl border border-neon/20 bg-neon/[0.05] p-3 text-xs text-zinc-300">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-neon"><ShieldCheck className="size-3.5" /> Original quality preserved</div>
                {opts.precision === 'lossless'
                  ? 'No re-encoding, no resizing. Clips keep the exact resolution, frame rate, bitrate and audio of the source.'
                  : 'Same resolution, frame rate and aspect ratio, visually lossless encode. Never downscaled.'}
              </div>
              <motion.div whileHover={{ scale: blockers.length ? 1 : 1.01 }}>
                <Button variant="primary" size="lg" className="mt-2 w-full !h-14 text-base tracking-wide" icon={Zap}
                  onClick={start} loading={busy} disabled={blockers.length > 0}>
                  START GENERATING
                </Button>
              </motion.div>
              {blockers.length > 0 && <p className="text-center text-xs text-zinc-500">{blockers[0]}</p>}
              <div className="flex items-center justify-center gap-4 pt-1 text-[11px] text-zinc-500">
                <span className="flex items-center gap-1"><Sparkles className="size-3" /> Scene detection</span>
                <span className="flex items-center gap-1"><Cpu className="size-3" /> {system?.encoders?.gpu_available ? 'GPU ready' : 'CPU'}</span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
