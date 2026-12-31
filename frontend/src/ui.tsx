// Shared presentational primitives, formatting helpers and small hooks.
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useRef, useState } from 'react'
import { Inbox, Loader2, X } from 'lucide-react'

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------- style maps
export const STATUS_STYLES: Record<string, string> = {
  IDLE: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  MOVING: 'border-cyan-400/30 bg-cyan-400/10 text-cyan-300',
  EXECUTING: 'border-violet-400/30 bg-violet-400/10 text-violet-300',
  CHARGING: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
  WAITING: 'border-orange-400/30 bg-orange-400/10 text-orange-300',
  OFFLINE: 'border-slate-400/30 bg-slate-400/10 text-slate-300',
  FAILED: 'border-red-400/40 bg-red-400/10 text-red-300',
  PENDING: 'border-slate-400/30 bg-slate-400/10 text-slate-300',
  ASSIGNED: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  IN_PROGRESS: 'border-violet-400/30 bg-violet-400/10 text-violet-300',
  COMPLETED: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  CANCELLED: 'border-slate-500/30 bg-slate-500/10 text-slate-400',
  REASSIGNED: 'border-orange-400/30 bg-orange-400/10 text-orange-300',
}

export const STATUS_DOT: Record<string, string> = {
  IDLE: '#38bdf8',
  MOVING: '#22d3ee',
  EXECUTING: '#a78bfa',
  CHARGING: '#fbbf24',
  WAITING: '#fb923c',
  OFFLINE: '#94a3b8',
  FAILED: '#f87171',
}

export const TASK_TYPE_META: Record<string, { label: string; color: string; cls: string }> = {
  CLEANING: { label: 'Cleaning', color: '#22d3ee', cls: 'border-cyan-400/30 bg-cyan-400/10 text-cyan-300' },
  PICKING: { label: 'Picking', color: '#60a5fa', cls: 'border-blue-400/30 bg-blue-400/10 text-blue-300' },
  TRANSPORT: { label: 'Transport', color: '#fb923c', cls: 'border-orange-400/30 bg-orange-400/10 text-orange-300' },
  INSPECTION: { label: 'Inspection', color: '#a78bfa', cls: 'border-violet-400/30 bg-violet-400/10 text-violet-300' },
}

export const ROBOT_TYPE_COLORS: Record<string, string> = {
  cleaning: '#22d3ee',
  picking: '#60a5fa',
  transport: '#fb923c',
  inspection: '#a78bfa',
}

export const STATION_COLORS: Record<string, string> = {
  charging: '#22c55e',
  pickup: '#22d3ee',
  destination: '#3b82f6',
  loading: '#f59e0b',
  unloading: '#a855f7',
  inspection: '#ec4899',
  cleaning: '#14b8a6',
  obstacle: '#b45309',
}

export const SEVERITY_STYLES: Record<string, string> = {
  CRITICAL: 'border-red-500/40 bg-red-500/15 text-red-300',
  ERROR: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  WARNING: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  INFO: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
}

export function priorityInfo(priority: number): { label: string; cls: string } {
  if (priority >= 5) return { label: 'P5 · Critical', cls: 'border-red-500/40 bg-red-500/10 text-red-300' }
  if (priority === 4) return { label: 'P4 · High', cls: 'border-orange-500/40 bg-orange-500/10 text-orange-300' }
  if (priority === 3) return { label: 'P3 · Normal', cls: 'border-sky-500/40 bg-sky-500/10 text-sky-300' }
  if (priority === 2) return { label: 'P2 · Low', cls: 'border-slate-500/40 bg-slate-500/10 text-slate-300' }
  return { label: 'P1 · Minimal', cls: 'border-slate-500/40 bg-slate-500/10 text-slate-400' }
}

export function humanizePhase(phase: string | null): string {
  switch (phase) {
    case 'to_pickup':
      return 'Driving to pickup'
    case 'pickup_dwell':
      return 'Collecting load'
    case 'to_destination':
      return 'Driving to destination'
    case 'main_work':
      return 'Executing task work'
    case 'charging':
      return 'Charging'
    case 'leaving_charger':
      return 'Leaving charger'
    case 'parking':
      return 'Clearing station'
    default:
      return '—'
  }
}

// ---------------------------------------------------------------- formatters
export function fmtSim(seconds: number | null | undefined): string {
  const s = Math.max(0, Math.floor(Number(seconds ?? 0)))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso.endsWith('Z') ? iso : `${iso}Z`)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString([], { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function fmtNumber(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—'
  return Number(value).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function batteryTone(level: number): string {
  if (level <= 10) return '#ef4444'
  if (level <= 25) return '#f59e0b'
  if (level <= 50) return '#facc15'
  return '#34d399'
}

// ---------------------------------------------------------------- hooks
export function useInterval(callback: () => void | Promise<void>, ms: number | null): void {
  const saved = useRef(callback)
  useEffect(() => {
    saved.current = callback
  }, [callback])
  useEffect(() => {
    if (ms === null) return
    let cancelled = false
    const tick = () => {
      if (!cancelled) void saved.current()
    }
    tick()
    const id = window.setInterval(tick, ms)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [ms])
}

export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      return true
    } catch (e: any) {
      if (mounted.current) setError(e?.message ? String(e.message) : String(e))
      return false
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  return { busy, error, run, clearError: () => setError(null), setError }
}

// ---------------------------------------------------------------- primitives
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('card', className)}>{children}</div>
}

export function CardHeader({ title, subtitle, right }: { title: ReactNode; subtitle?: ReactNode; right?: ReactNode }) {
  return (
    <div className="card-header">
      <div className="min-w-0">
        <h3 className="truncate text-sm font-semibold text-slate-100">{title}</h3>
        {subtitle ? <p className="mt-0.5 truncate text-xs text-slate-500">{subtitle}</p> : null}
      </div>
      {right ? <div className="flex shrink-0 items-center gap-2">{right}</div> : null}
    </div>
  )
}

export function Badge({ className, children, title }: { className?: string; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={cx('chip', className)}>
      {children}
    </span>
  )
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'ghost' | 'danger' | 'warn'
  size?: 'sm' | 'xs'
  loading?: boolean
  icon?: ReactNode
}

export function Button({ variant = 'ghost', size = 'sm', loading, icon, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      className={cx('btn', `btn-${variant}`, size === 'xs' && 'btn-xs', className)}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon}
      {children}
    </button>
  )
}

export function StatCard({
  label,
  value,
  sub,
  icon,
  tone = 'slate',
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  icon?: ReactNode
  tone?: 'sky' | 'emerald' | 'amber' | 'red' | 'violet' | 'slate' | 'cyan'
}) {
  const tones: Record<string, string> = {
    sky: 'text-sky-300 bg-sky-400/10 border-sky-400/20',
    cyan: 'text-cyan-300 bg-cyan-400/10 border-cyan-400/20',
    emerald: 'text-emerald-300 bg-emerald-400/10 border-emerald-400/20',
    amber: 'text-amber-300 bg-amber-400/10 border-amber-400/20',
    red: 'text-red-300 bg-red-400/10 border-red-400/20',
    violet: 'text-violet-300 bg-violet-400/10 border-violet-400/20',
    slate: 'text-slate-300 bg-white/[0.04] border-white/10',
  }
  return (
    <div className="card flex items-start justify-between gap-3 px-4 py-3.5">
      <div className="min-w-0">
        <p className="label">{label}</p>
        <p className="kpi-value mt-1">{value}</p>
        {sub ? <p className="mt-1 truncate text-xs text-slate-500">{sub}</p> : null}
      </div>
      {icon ? <div className={cx('rounded-lg border p-2', tones[tone])}>{icon}</div> : null}
    </div>
  )
}

export function ProgressBar({
  value,
  color = '#38bdf8',
  className,
}: {
  value: number
  color?: string
  className?: string
}) {
  const pct = Math.max(0, Math.min(100, value))
  return (
    <div className={cx('h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]', className)}>
      <div
        className="h-full rounded-full transition-[width] duration-300"
        style={{ width: `${pct}%`, backgroundColor: color }}
      />
    </div>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="mt-1.5">{children}</div>
      {hint ? <p className="mt-1 text-[11px] text-slate-500">{hint}</p> : null}
    </label>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label?: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2 text-sm text-slate-300 disabled:opacity-50"
    >
      <span
        className={cx(
          'relative inline-flex h-5 w-9 items-center rounded-full border transition-colors',
          checked ? 'border-sky-400/50 bg-sky-500/70' : 'border-white/10 bg-white/[0.06]',
        )}
      >
        <span
          className={cx(
            'inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-[18px]' : 'translate-x-[3px]',
          )}
        />
      </span>
      {label ? <span>{label}</span> : null}
    </button>
  )
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  width = 'max-w-lg',
}: {
  title: ReactNode
  subtitle?: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  width?: string
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-950/75 p-4 backdrop-blur-sm sm:items-center">
      <div className="absolute inset-0" onClick={onClose} />
      <div className={cx('card relative z-10 my-auto w-full border-white/10 bg-ink-850', width)}>
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.06] px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-100">{title}</h3>
            {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-500 hover:bg-white/[0.06] hover:text-slate-200"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer ? (
          <div className="flex items-center justify-end gap-2 border-t border-white/[0.06] px-5 py-3">{footer}</div>
        ) : null}
      </div>
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon?: ReactNode
  title: string
  hint?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
      <div className="mb-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-slate-500">
        {icon ?? <Inbox className="h-5 w-5" />}
      </div>
      <p className="text-sm font-medium text-slate-300">{title}</p>
      {hint ? <p className="mt-1 max-w-sm text-xs text-slate-500">{hint}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-slate-500">
      <Loader2 className="h-4 w-4 animate-spin" />
      {label}
    </div>
  )
}

export function ErrorBanner({ message, onRetry }: { message: string | null; onRetry?: () => void }) {
  if (!message) return null
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
      <span className="break-words">{message}</span>
      {onRetry ? (
        <button type="button" onClick={onRetry} className="shrink-0 font-medium text-red-100 underline">
          Retry
        </button>
      ) : null}
    </div>
  )
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-[13px] font-semibold uppercase tracking-wider text-slate-400">{children}</h2>
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <Badge className={STATUS_STYLES[status] ?? 'border-white/10 bg-white/5 text-slate-300'}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: STATUS_DOT[status] ?? '#94a3b8' }} />
      {status.replace(/_/g, ' ')}
    </Badge>
  )
}
