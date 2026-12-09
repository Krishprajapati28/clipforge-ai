export function bytes(n) {
  if (n == null || isNaN(n)) return '—'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++ }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`
}

/** 1:02:03 or 4:05 */
export function ts(sec, withMs = false) {
  if (sec == null || isNaN(sec)) return '—'
  const s = Math.max(0, sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const ss = withMs ? r.toFixed(2).padStart(5, '0') : String(Math.floor(r)).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** "1h 24m", "12m 30s", "45s" */
export function human(sec) {
  if (sec == null || isNaN(sec)) return '—'
  const s = Math.round(sec)
  if (s < 60) return `${s}s`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h) return `${h}h ${m}m`
  const r = s % 60
  return r ? `${m}m ${r}s` : `${m}m`
}

/** Parse "1:02:03", "12:30", "90" or "1.5m" into seconds. */
export function parseTs(str) {
  const t = String(str).trim()
  if (!t) return NaN
  if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t)
  const parts = t.split(':').map(Number)
  if (parts.some(isNaN)) return NaN
  return parts.reduce((acc, p) => acc * 60 + p, 0)
}

export function resLabel(w, h) {
  if (!w || !h) return '—'
  const short = Math.min(w, h)
  const tag = short >= 2160 ? '4K' : short >= 1440 ? '1440p' : short >= 1080 ? '1080p' : short >= 720 ? '720p' : `${short}p`
  return tag
}

export function timeAgo(t) {
  const d = Date.now() / 1000 - t
  if (d < 60) return 'just now'
  if (d < 3600) return `${Math.floor(d / 60)}m ago`
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`
  return `${Math.floor(d / 86400)}d ago`
}
