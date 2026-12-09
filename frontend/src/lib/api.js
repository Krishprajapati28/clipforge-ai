export class ApiError extends Error {
  constructor(message, status, data) {
    super(message)
    this.status = status
    this.data = data
  }
}

async function request(method, url, body, opts = {}) {
  const init = { method, headers: {}, signal: opts.signal }
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let res
  try {
    res = await fetch(url, init)
  } catch (e) {
    if (e.name === 'AbortError') throw e
    throw new ApiError('Cannot reach the ClipForge server. Is the backend running?', 0)
  }
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = { message: text } }
  if (!res.ok) {
    const msg = data?.message || (Array.isArray(data?.detail) ? data.detail.map((d) => d.msg).join('; ') : null)
      || `Request failed (${res.status})`
    throw new ApiError(msg, res.status, data)
  }
  return data
}

export const api = {
  get: (u, o) => request('GET', u, undefined, o),
  post: (u, b, o) => request('POST', u, b ?? {}, o),
  patch: (u, b) => request('PATCH', u, b),
  put: (u, b) => request('PUT', u, b),
  del: (u) => request('DELETE', u),

  videos: (category) => request('GET', `/api/videos${category ? `?category=${category}` : ''}`),
  video: (id) => request('GET', `/api/videos/${id}`),
  deleteVideo: (id) => request('DELETE', `/api/videos/${id}`),
  importUrl: (body) => request('POST', '/api/videos/import', body),

  createJob: (body) => request('POST', '/api/jobs', body),
  job: (id, logSince = 0) => request('GET', `/api/jobs/${id}?log_since=${logSince}`),
  jobs: (params = '') => request('GET', `/api/jobs${params}`),
  cancelJob: (id) => request('POST', `/api/jobs/${id}/cancel`),
  deleteJob: (id) => request('DELETE', `/api/jobs/${id}`),

  clips: (params = '') => request('GET', `/api/clips${params}`),
  renameClip: (id, name) => request('PATCH', `/api/clips/${id}`, { name }),
  deleteClip: (id) => request('DELETE', `/api/clips/${id}`),
  regenerate: (body) => request('POST', '/api/clips/regenerate', body),

  system: () => request('GET', '/api/system'),
  stats: () => request('GET', '/api/stats'),
  settings: () => request('GET', '/api/settings'),
  saveSettings: (v) => request('PUT', '/api/settings', v),
}

/** Trigger a browser download without leaving the page. */
export function download(url) {
  const a = document.createElement('a')
  a.href = url
  a.download = ''
  document.body.appendChild(a)
  a.click()
  a.remove()
}
