import { AnimatePresence, motion } from 'framer-motion'
import { CircleCheck, CircleX, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'

const cx = (...c) => c.filter(Boolean).join(' ')
export { cx }

const VARIANTS = {
  primary:
    'bg-neon text-ink-950 hover:bg-[#5dffad] shadow-[0_0_0_1px_rgb(61_255_154/0.4),0_8px_30px_-8px_rgb(61_255_154/0.6)]',
  violet: 'bg-violet text-white hover:bg-[#b27aff] shadow-glow-violet',
  secondary: 'bg-white/[0.06] text-white hover:bg-white/[0.1] border border-white/[0.08]',
  ghost: 'text-zinc-300 hover:text-white hover:bg-white/[0.06]',
  danger: 'bg-red-500/10 text-red-300 hover:bg-red-500/20 border border-red-500/20',
}
const SIZES = { sm: 'h-8 px-3 text-xs gap-1.5', md: 'h-10 px-4 text-sm gap-2', lg: 'h-12 px-6 text-sm gap-2.5' }

export function Button({ variant = 'secondary', size = 'md', loading, icon: Icon, className, children, ...p }) {
  return (
    <button
      {...p}
      disabled={p.disabled || loading}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-xl font-semibold transition-all duration-200',
        'disabled:pointer-events-none disabled:opacity-45 active:scale-[0.98] cursor-pointer select-none',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neon',
        VARIANTS[variant], SIZES[size], className,
      )}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" /> : Icon ? <Icon className="size-4" /> : null}
      {children}
    </button>
  )
}

export function IconButton({ icon: Icon, label, className, active, ...p }) {
  return (
    <button
      {...p}
      title={label}
      aria-label={label}
      className={cx(
        'inline-flex size-8 items-center justify-center rounded-lg transition cursor-pointer',
        'text-zinc-400 hover:bg-white/[0.08] hover:text-white disabled:opacity-40 disabled:pointer-events-none',
        active && 'bg-white/[0.08] text-white', className,
      )}
    >
      <Icon className="size-4" />
    </button>
  )
}

export function Toggle({ checked, onChange, disabled, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'relative h-6 w-11 shrink-0 rounded-full transition-colors cursor-pointer disabled:opacity-40',
        checked ? 'bg-neon' : 'bg-ink-600',
      )}
    >
      <motion.span
        layout
        transition={{ type: 'spring', stiffness: 600, damping: 35 }}
        className={cx('absolute top-0.5 size-5 rounded-full bg-white shadow', checked ? 'right-0.5' : 'left-0.5')}
      />
    </button>
  )
}

export function Segmented({ value, onChange, options, size = 'md' }) {
  return (
    <div className="inline-flex rounded-xl border border-white/[0.06] bg-ink-900 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx(
            'relative rounded-lg font-medium transition-colors cursor-pointer',
            size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm',
            value === o.value ? 'text-ink-950' : 'text-zinc-400 hover:text-white',
          )}
        >
          {value === o.value && (
            <motion.span layoutId={`seg-${options.map((x) => x.value).join()}`}
              className="absolute inset-0 rounded-lg bg-neon" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
          )}
          <span className="relative flex items-center gap-1.5">{o.icon && <o.icon className="size-3.5" />}{o.label}</span>
        </button>
      ))}
    </div>
  )
}

export function Spinner({ className }) {
  return <LoaderCircle className={cx('animate-spin', className || 'size-5 text-neon')} />
}

export function ProgressBar({ value, active, className, tone = 'neon' }) {
  return (
    <div className={cx('relative h-2 overflow-hidden rounded-full bg-white/[0.06]', className)}>
      <motion.div
        className={cx('absolute inset-y-0 left-0 rounded-full',
          tone === 'neon' ? 'bg-gradient-to-r from-neon-soft to-neon' : 'bg-gradient-to-r from-violet-soft to-violet')}
        initial={false}
        animate={{ width: `${Math.max(0, Math.min(100, value * 100))}%` }}
        transition={{ type: 'spring', stiffness: 80, damping: 20 }}
      >
        {active && <div className="stripes absolute inset-0 opacity-40" />}
      </motion.div>
    </div>
  )
}

const STATUS = {
  queued: ['Queued', 'bg-zinc-500/15 text-zinc-300 border-zinc-500/20'],
  running: ['Processing', 'bg-neon/10 text-neon border-neon/25'],
  completed: ['Completed', 'bg-emerald-500/10 text-emerald-300 border-emerald-500/20'],
  failed: ['Failed', 'bg-red-500/10 text-red-300 border-red-500/20'],
  cancelled: ['Cancelled', 'bg-amber-500/10 text-amber-300 border-amber-500/20'],
}
export function StatusBadge({ status }) {
  const [label, cls] = STATUS[status] || [status, STATUS.queued[1]]
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold', cls)}>
      {status === 'running' && <span className="size-1.5 animate-pulse rounded-full bg-neon" />}
      {label}
    </span>
  )
}

export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="card grid-bg flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-4 grid size-14 place-items-center rounded-2xl border border-white/[0.08] bg-ink-800">
        <Icon className="size-6 text-zinc-400" />
      </div>
      <h3 className="text-lg font-semibold">{title}</h3>
      {children && <p className="mt-1.5 max-w-md text-sm text-zinc-400">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

// ------------------------------------------------------------------ modal
export function Modal({ open, onClose, title, children, wide, footer }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && onClose?.()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
          <motion.div
            role="dialog" aria-modal="true"
            initial={{ y: 30, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 20, opacity: 0, scale: 0.98 }} transition={{ type: 'spring', stiffness: 400, damping: 34 }}
            className={cx('relative max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-white/[0.08] bg-ink-850 shadow-2xl sm:rounded-2xl',
              wide ? 'sm:max-w-4xl' : 'sm:max-w-lg')}
          >
            {title && (
              <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/[0.06] bg-ink-850/95 px-5 py-4 backdrop-blur">
                <h3 className="truncate pr-4 text-base font-semibold">{title}</h3>
                <IconButton icon={X} label="Close" onClick={onClose} />
              </div>
            )}
            <div className="p-5">{children}</div>
            {footer && <div className="flex justify-end gap-2 border-t border-white/[0.06] px-5 py-4">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

const ConfirmCtx = createContext(null)
export function useConfirm() { return useContext(ConfirmCtx) }

// ------------------------------------------------------------------ toasts
const ToastCtx = createContext(null)
export function useToast() { return useContext(ToastCtx) }

export function Providers({ children }) {
  const [toasts, setToasts] = useState([])
  const [confirm, setConfirm] = useState(null)
  const idRef = useRef(0)

  const push = useCallback((type, message) => {
    const id = ++idRef.current
    setToasts((t) => [...t, { id, type, message }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), type === 'error' ? 7000 : 4000)
  }, [])
  const toast = useRef({
    success: (m) => push('success', m), error: (m) => push('error', m), info: (m) => push('info', m),
  }).current

  const ask = useCallback((opts) => new Promise((resolve) => setConfirm({ ...opts, resolve })), [])
  const close = (v) => { confirm?.resolve(v); setConfirm(null) }

  const ICON = { success: CircleCheck, error: CircleX, info: Info }
  return (
    <ToastCtx.Provider value={toast}>
      <ConfirmCtx.Provider value={ask}>
        {children}
        <Modal open={!!confirm} onClose={() => close(false)} title={confirm?.title}
          footer={<>
            <Button variant="ghost" onClick={() => close(false)}>Cancel</Button>
            <Button variant={confirm?.danger ? 'danger' : 'primary'} onClick={() => close(true)}>
              {confirm?.confirmLabel || 'Confirm'}
            </Button>
          </>}>
          <div className="flex gap-3 text-sm text-zinc-300">
            {confirm?.danger && <TriangleAlert className="mt-0.5 size-5 shrink-0 text-red-400" />}
            <p>{confirm?.message}</p>
          </div>
        </Modal>
        <div className="pointer-events-none fixed bottom-20 right-4 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2 lg:bottom-6">
          <AnimatePresence>
            {toasts.map((t) => {
              const I = ICON[t.type]
              return (
                <motion.div key={t.id} layout initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, x: 40 }}
                  className="pointer-events-auto flex items-start gap-3 rounded-xl border border-white/[0.08] bg-ink-800/95 p-3.5 text-sm shadow-2xl backdrop-blur">
                  <I className={cx('mt-0.5 size-4 shrink-0', t.type === 'success' ? 'text-neon' : t.type === 'error' ? 'text-red-400' : 'text-violet')} />
                  <span className="text-zinc-200">{t.message}</span>
                </motion.div>
              )
            })}
          </AnimatePresence>
        </div>
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  )
}
