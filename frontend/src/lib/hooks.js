import { useCallback, useEffect, useRef, useState } from 'react'

/** Load data once (and on `deps` change), with manual reload. */
export function useLoad(fn, deps = []) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const reload = useCallback(async () => {
    try {
      const d = await fnRef.current()
      setData(d)
      setError(null)
      return d
    } catch (e) {
      setError(e)
    } finally {
      setLoading(false)
    }
  }, [])
  useEffect(() => { setLoading(true); reload() }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  return { data, setData, error, loading, reload }
}

/** Run `fn` every `ms` while `active`. */
export function useInterval(fn, ms, active = true) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => ref.current(), ms)
    return () => clearInterval(id)
  }, [ms, active])
}
