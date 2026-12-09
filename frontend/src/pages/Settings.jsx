import { Captions, CircleCheck, CircleX, Cpu, Database, HardDrive, Lock, Save, Scissors, Server, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PageHeader } from '../components/Layout'
import { Button, ProgressBar, Segmented, Spinner, Toggle, cx, useToast } from '../components/ui'
import { api } from '../lib/api'
import { bytes } from '../lib/format'
import { useLoad } from '../lib/hooks'

function Status({ ok, label, detail }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-ink-900/60 p-3.5">
      {ok ? <CircleCheck className="size-5 shrink-0 text-neon" /> : <CircleX className="size-5 shrink-0 text-red-400" />}
      <div className="min-w-0">
        <div className="text-sm font-medium text-white">{label}</div>
        <div className="truncate text-xs text-zinc-500" title={detail}>{detail}</div>
      </div>
    </div>
  )
}

function Row({ title, desc, children, icon: Icon }) {
  return (
    <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex gap-3">
        {Icon && <Icon className="mt-0.5 size-4 shrink-0 text-zinc-500" />}
        <div>
          <div className="text-sm font-medium text-white">{title}</div>
          <div className="mt-0.5 max-w-lg text-xs text-zinc-500">{desc}</div>
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

export default function Settings() {
  const toast = useToast()
  const sys = useLoad(api.system)
  const [s, setS] = useState(null)
  const [saved, setSaved] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.settings().then((v) => { setS(v); setSaved(v) }).catch((e) => toast.error(e.message)) }, []) // eslint-disable-line

  const save = async () => {
    setBusy(true)
    try { const v = await api.saveSettings(s); setS(v); setSaved(v); toast.success('Settings saved') } catch (e) { toast.error(e.message) } finally { setBusy(false) }
  }
  const dirty = s && saved && JSON.stringify(s) !== JSON.stringify(saved)
  const d = sys.data
  const enc = d?.encoders?.backends
  const encOpts = [
    { value: 'auto', label: 'Auto' },
    { value: 'vaapi', label: `VAAPI${enc && !Object.values(enc.vaapi).some(Boolean) ? ' ✕' : ''}` },
    { value: 'nvenc', label: `NVENC${enc && !Object.values(enc.nvenc).some(Boolean) ? ' ✕' : ''}` },
    { value: 'cpu', label: 'CPU' },
  ]

  return (
    <div>
      <PageHeader eyebrow="Workspace" title="Settings" subtitle="Processing defaults and the health of your local clipping engine."
        actions={<Button variant="primary" icon={Save} onClick={save} loading={busy} disabled={!dirty}>Save changes</Button>} />
      <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
        <section className="card p-5 sm:p-6">
          <h2 className="text-lg font-semibold">Processing defaults</h2>
          <p className="text-sm text-zinc-500">Applied to new jobs. You can still change them per job in the studio.</p>
          {!s ? <div className="grid place-items-center py-16"><Spinner /></div> : (
            <div className="mt-2 divide-y divide-white/[0.05]">
              <Row icon={Lock} title="Cut precision" desc="Lossless stream copy keeps clips bit-identical to the source. Frame-accurate re-encodes at visually lossless quality for exact cut points.">
                <Segmented size="sm" value={s.precision} onChange={(v) => setS({ ...s, precision: v })}
                  options={[{ value: 'lossless', label: 'Lossless' }, { value: 'accurate', label: 'Frame-accurate' }]} />
              </Row>
              <Row icon={Scissors} title="Output container" desc="Original keeps the source format and every audio/subtitle track. MP4 is the most compatible for sharing.">
                <Segmented size="sm" value={s.container} onChange={(v) => setS({ ...s, container: v })}
                  options={[{ value: 'original', label: 'Original' }, { value: 'mp4', label: 'MP4' }, { value: 'mkv', label: 'MKV' }]} />
              </Row>
              <Row icon={Cpu} title="Encoder for frame-accurate cuts" desc="Auto uses a working GPU encoder when available and falls back to the CPU. Resolution and frame rate are never changed.">
                <Segmented size="sm" value={s.encoder} onChange={(v) => setS({ ...s, encoder: v })} options={encOpts} />
              </Row>
              <Row title="Re-encode quality" desc={`CRF ${s.quality_crf} — lower is higher quality and larger files. 14–18 is visually lossless.`}>
                <div className="flex w-56 items-center gap-3">
                  <input type="range" min={12} max={24} value={s.quality_crf} onChange={(e) => setS({ ...s, quality_crf: Number(e.target.value) })} className="flex-1" />
                  <span className="w-8 text-right font-mono text-sm tabular-nums text-neon">{s.quality_crf}</span>
                </div>
              </Row>
              <Row icon={Captions} title="Dialogue transcription" desc={d?.whisper_available ? 'Use Whisper to avoid cutting mid-sentence and detect laughter and hype moments.' : 'faster-whisper is not installed. Run: pip install -r backend/requirements-ai.txt'}>
                <div className="flex items-center gap-3">
                  <select className="input !w-28 !py-1.5 text-xs" value={s.whisper_model} disabled={!d?.whisper_available}
                    onChange={(e) => setS({ ...s, whisper_model: e.target.value })}>
                    {['tiny', 'base', 'small', 'medium'].map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                  <Toggle checked={s.transcription} disabled={!d?.whisper_available} onChange={(v) => setS({ ...s, transcription: v })} label="Transcription" />
                </div>
              </Row>
            </div>
          )}
        </section>

        <div className="space-y-6">
          <section className="card p-5 sm:p-6">
            <h2 className="mb-4 text-lg font-semibold">Engine status</h2>
            {!d ? <div className="grid place-items-center py-10"><Spinner /></div> : (
              <div className="grid gap-3">
                <Status ok={d.redis} label="Redis" detail={d.redis ? 'Task queue & live status connected' : 'Not reachable — start redis-server'} />
                <Status ok={d.worker} label="Processing worker" detail={d.worker ? 'Celery worker online' : 'Offline — run ./start.sh or start the Celery worker'} />
                <Status ok={!d.ffmpeg.includes('not installed')} label="FFmpeg" detail={d.ffmpeg} />
                <Status ok={d.encoders.gpu_available} label="GPU acceleration"
                  detail={d.encoders.gpu_available ? `${d.encoders.gpu_backends.map((x) => x.toUpperCase()).join(', ')} encoder ready` : 'No working GPU encoder — CPU (libx264/libx265) is used'} />
                <Status ok={d.whisper_available} label="Speech transcription" detail={d.whisper_available ? 'faster-whisper installed' : 'Optional — not installed'} />
              </div>
            )}
          </section>
          {d && (
            <section className="card p-5 sm:p-6">
              <h2 className="mb-4 text-lg font-semibold">Hardware & storage</h2>
              <div className="space-y-3 text-sm">
                {d.gpus.map((g) => <div key={g} className="flex items-center gap-2 text-zinc-300"><Server className="size-4 text-zinc-500" />{g}</div>)}
                <div className="flex items-center gap-2 text-zinc-300"><Cpu className="size-4 text-zinc-500" />{d.cpu_count} CPU threads</div>
                <div className="pt-2">
                  <div className="mb-1.5 flex justify-between text-xs"><span className="flex items-center gap-1.5 text-zinc-400"><HardDrive className="size-3.5" /> Disk</span>
                    <span className="tabular-nums text-zinc-400">{bytes(d.disk.free)} free of {bytes(d.disk.total)}</span></div>
                  <ProgressBar value={1 - d.disk.free / d.disk.total} tone={d.disk.free < 5e9 ? 'violet' : 'neon'} />
                  {d.disk.free < 5e9 && <p className="mt-2 text-xs text-amber-300">Low disk space — large videos and clips may not fit.</p>}
                </div>
                <div className="text-xs text-zinc-500"><div className="flex items-center gap-2"><Database className="size-3.5" />ClipForge uses {bytes(d.disk.used_by_app)}</div><code className="mt-1 block break-all text-zinc-400">{d.storage_dir}</code></div>
              </div>
            </section>
          )}
          <section className={cx('card p-5 text-xs leading-relaxed text-zinc-400')}>
            <div className="mb-1.5 flex items-center gap-1.5 text-sm font-semibold text-white"><ShieldCheck className="size-4 text-neon" /> Responsible use</div>
            Only process videos you own, have permission to use, or are otherwise legally authorized to process. ClipForge runs
            locally, never bypasses DRM, paywalls or platform download restrictions, and only imports directly accessible files.
          </section>
        </div>
      </div>
    </div>
  )
}
