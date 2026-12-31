import { useCallback, useEffect, useMemo, useState } from 'react'
import { BellOff, Check, CheckCheck, RefreshCw, ShieldAlert } from 'lucide-react'
import { api } from '../api'
import { useFleet } from '../store'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorBanner,
  Loading,
  SEVERITY_STYLES,
  cx,
  fmtDateTime,
  fmtSim,
  useAction,
  useInterval,
} from '../ui'
import type { AlertList } from '../types'

const CATEGORIES = [
  'LOW_BATTERY',
  'CRITICAL_BATTERY',
  'ROBOT_FAILURE',
  'ROBOT_UNAVAILABLE',
  'PATH_BLOCKED',
  'COLLISION_CONFLICT',
  'TASK_REASSIGNMENT',
  'TASK_COMPLETION',
  'TASK_FAILURE',
  'COMMUNICATION_FAILURE',
]
const SEVERITIES = ['CRITICAL', 'ERROR', 'WARNING', 'INFO']

function prettyCategory(category: string): string {
  return category
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

export default function Alerts() {
  const alertVersion = useFleet((s) => s.alertVersion)
  const setUnacked = useFleet((s) => s.setUnacked)
  const [ackFilter, setAckFilter] = useState<'all' | 'unacked' | 'acked'>('all')
  const [category, setCategory] = useState('ALL')
  const [severity, setSeverity] = useState('ALL')
  const [data, setData] = useState<AlertList | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const { busy, error, run } = useAction()

  const refresh = useCallback(async () => {
    try {
      const res = await api.alerts({
        acknowledged: ackFilter === 'all' ? undefined : ackFilter === 'acked',
        category: category === 'ALL' ? undefined : category,
        severity: severity === 'ALL' ? undefined : severity,
        limit: 200,
      })
      setData(res)
      setUnacked(res.unacknowledged)
      setLoadError(null)
    } catch (e: any) {
      setLoadError(e?.message ?? String(e))
    }
  }, [ackFilter, category, severity, setUnacked])

  useEffect(() => {
    void refresh()
  }, [refresh, alertVersion])
  useInterval(refresh, 3000)

  const ack = async (id: number) => {
    const ok = await run(() => api.ackAlert(id))
    if (ok) await refresh()
  }

  const ackAll = async () => {
    const ok = await run(() => api.ackAllAlerts())
    if (ok) await refresh()
  }

  const bySeverity = data?.unacknowledged_by_severity ?? {}
  const alerts = data?.alerts ?? []
  const categoryOptions = useMemo(() => CATEGORIES, [])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="border-white/10 bg-white/[0.04] text-slate-200">
            <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
            {data?.unacknowledged ?? 0} unacknowledged
          </Badge>
          {SEVERITIES.map((sev) =>
            bySeverity[sev] ? (
              <Badge key={sev} className={SEVERITY_STYLES[sev]}>
                {bySeverity[sev]} {sev}
              </Badge>
            ) : null,
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={busy} onClick={() => void refresh()}>
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={<CheckCheck className="h-3.5 w-3.5" />}
            loading={busy}
            disabled={(data?.unacknowledged ?? 0) === 0}
            onClick={() => void ackAll()}
          >
            Acknowledge all
          </Button>
        </div>
      </div>

      <ErrorBanner message={error ?? loadError} onRetry={() => void refresh()} />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2.5">
          <div className="flex items-center gap-1 rounded-lg border border-white/[0.06] bg-white/[0.02] p-0.5">
            {(
              [
                ['all', 'All'],
                ['unacked', 'Unacknowledged'],
                ['acked', 'Acknowledged'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setAckFilter(key)}
                className={cx(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  ackFilter === key ? 'bg-sky-400/15 text-sky-200' : 'text-slate-400 hover:text-slate-200',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select className="input w-44 py-1.5 text-xs" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="ALL">All categories</option>
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {prettyCategory(c)}
                </option>
              ))}
            </select>
            <select className="input w-32 py-1.5 text-xs" value={severity} onChange={(e) => setSeverity(e.target.value)}>
              <option value="ALL">All severities</option>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>

        {data === null ? (
          <Loading label="Loading alerts…" />
        ) : alerts.length === 0 ? (
          <EmptyState
            icon={<BellOff className="h-5 w-5" />}
            title="No alerts match these filters"
            hint="Alerts are raised for low/critical battery, robot failures, communication loss, blocked paths, collision conflicts, reassignments and task completions."
          />
        ) : (
          <ul className="divide-y divide-white/[0.04]">
            {alerts.map((a) => (
              <li key={a.id} className={cx('flex flex-wrap items-start gap-3 px-4 py-3', a.acknowledged && 'opacity-65')}>
                <Badge className={cx('mt-0.5 shrink-0', SEVERITY_STYLES[a.severity] ?? SEVERITY_STYLES.INFO)}>{a.severity}</Badge>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-slate-100">{a.title}</p>
                    <Badge className="border-white/10 bg-white/[0.03] text-slate-400">{prettyCategory(a.category)}</Badge>
                    {a.robot_id ? (
                      <Badge className="border-white/10 bg-white/[0.03] text-slate-300">robot {a.robot_id}</Badge>
                    ) : null}
                    {a.task_id ? (
                      <Badge className="border-white/10 bg-white/[0.03] text-slate-300">task {a.task_id}</Badge>
                    ) : null}
                  </div>
                  <p className="mt-1 break-words text-xs text-slate-400">{a.message}</p>
                  <p className="mt-1 text-[11px] text-slate-600">
                    sim time {fmtSim(a.sim_time)} · {fmtDateTime(a.created_at)}
                    {a.acknowledged && a.acknowledged_at ? ` · acknowledged ${fmtDateTime(a.acknowledged_at)}` : ''}
                  </p>
                </div>
                {a.acknowledged ? (
                  <span className="flex shrink-0 items-center gap-1 rounded-md border border-emerald-400/20 bg-emerald-400/10 px-2 py-1 text-[11px] font-medium text-emerald-300">
                    <Check className="h-3.5 w-3.5" /> Acknowledged
                  </span>
                ) : (
                  <Button size="xs" variant="ghost" icon={<Check className="h-3.5 w-3.5" />} loading={busy} onClick={() => void ack(a.id)}>
                    Acknowledge
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
