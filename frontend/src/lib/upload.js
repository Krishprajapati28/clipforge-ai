/**
 * Chunked, resumable uploader. Large files (tens of GB) are sent in 16 MB pieces;
 * failed chunks are retried with backoff and resumed from the server's offset.
 */
import { ApiError, api } from './api'

export const SUPPORTED = ['mp4', 'mkv', 'mov', 'avi', 'webm']

export function extOf(name) {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i + 1).toLowerCase() : ''
}

function putChunk(url, blob, signal, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded)
    xhr.onload = () => {
      let data = null
      try { data = JSON.parse(xhr.responseText) } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data)
      else reject(new ApiError(data?.message || `Upload failed (${xhr.status})`, xhr.status, data))
    }
    xhr.onerror = () => reject(new ApiError('Network error while uploading', 0))
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'))
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(blob)
  })
}

export async function uploadFile(file, { category, signal, onProgress, onStatus }) {
  const ext = extOf(file.name)
  if (!SUPPORTED.includes(ext)) {
    throw new ApiError(`Unsupported format .${ext || '?'} — use MP4, MKV, MOV, AVI or WEBM`, 415)
  }
  const init = await api.post('/api/uploads', {
    filename: file.name, size: file.size, category, confirm_rights: true,
  })
  const id = init.id
  const chunk = init.chunk_size
  let offset = 0
  let retries = 0
  const t0 = performance.now()
  signal?.addEventListener('abort', () => { api.del(`/api/uploads/${id}`).catch(() => {}) }, { once: true })

  while (offset < file.size) {
    const end = Math.min(file.size, offset + chunk)
    try {
      const res = await putChunk(`/api/uploads/${id}?offset=${offset}`, file.slice(offset, end), signal, (loaded) => {
        const sent = offset + loaded
        const secs = (performance.now() - t0) / 1000
        onProgress?.({ sent, total: file.size, speed: sent / Math.max(secs, 0.001) })
      })
      offset = res.received
      retries = 0
    } catch (e) {
      if (e.name === 'AbortError') throw e
      if (e.status === 409 && typeof e.data?.received === 'number') {
        offset = e.data.received // resume where the server is
        continue
      }
      if (e.status && e.status < 500 && e.status !== 0) throw e
      if (++retries > 6) throw e
      onStatus?.(`Connection issue — retrying (${retries}/6)…`)
      await new Promise((r) => setTimeout(r, Math.min(15000, 800 * 2 ** retries)))
      try {
        const st = await api.get(`/api/uploads/${id}`)
        offset = st.received
      } catch { /* keep current offset */ }
    }
  }
  onStatus?.('Reading video information…')
  return api.post(`/api/uploads/${id}/complete`, {})
}
