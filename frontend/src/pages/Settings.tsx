import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, Database, Radio, RefreshCw, Save, Server, SlidersHorizontal, Wifi } from 'lucide-react'
import { api } from '../api'
import { useFleet } from '../store'
import { SimControls } from '../components/Layout'
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ErrorBanner,
  Field,
  Loading,
  Toggle,
  cx,
  fmtDateTime,
  fmtSim,
  useAction,
  useInterval,
} from '../ui'
import type { CommunicationStatus, LogEntry, SimulationSessionRow } from '../types'

type FormKey =
  | 'low_battery'
  | 'critical_battery'
  | 'charge_target'
  | 'charge_rate'
  | 'min_battery_to_accept'
  | 'reserve_margin'
  | 'station_capacity'
  | 'pickup_dwell'
  | 'reroute_delay'
  | 'deadlock_timeout'
  | 'auto_generate_interval'
  | 'weight_eta'
  | 'weight_battery'
  | 'weight_workload'
  | 'weight_capability'

const EMPTY_FORM: Record<FormKey, string> = {
  low_battery: '',
  critical_battery: '',
  charge_target: '',
  charge_rate: '',
  min_battery_to_accept: '',
  reserve_margin: '',
  station_capacity: '',
  pickup_dwell: '',
  reroute_delay: '',
  deadlock_timeout: '',
  auto_generate_interval: '',
  weight_eta: '',
  weight_battery: '',
  weight_workload: '',
  weight_capability: '',
}

const THRESHOLD_FIELDS: { key: FormKey; label: string; hint: string; step: string }[] = [
  { key: 'low_battery', label: 'Low battery threshold (%)', hint: 'Idle robots at/below this level automatically seek a charger.', step: '1' },
  { key: 'critical_battery', label: 'Critical battery threshold (%)', hint: 'Active tasks are aborted and preserved for reassignment.', step: '1' },
  { key: 'charge_target', label: 'Charge target (%)', hint: 'Charging stops and the robot leaves the station at this level.', step: '1' },
  { key: 'charge_rate', label: 'Charge rate (% / sim s)', hint: 'Energy gained per simulated second while charging.', step: '0.5' },
  { key: 'min_battery_to_accept', label: 'Minimum battery to accept a task (%)', hint: 'Hard eligibility filter in the allocation engine.', step: '1' },
  { key: 'reserve_margin', label: 'Battery reserve margin (%)', hint: 'Energy that must remain after an estimated round trip.', step: '1' },
  { key: 'station_capacity', label: 'Station slot capacity (tasks)', hint: 'Max concurrent tasks targeting one station/zone (1–4). Extra tasks wait in the queue.', step: '1' },
  { key: 'pickup_dwell', label: 'Pickup dwell time (sim s)', hint: 'Time spent collecting a load at the pickup station.', step: '0.1' },
  { key: 'reroute_delay', label: 'Conflict reroute delay (sim s)', hint: 'Wait before a blocked robot yields, backs up or reroutes.', step: '0.1' },
  { key: 'deadlock_timeout', label: 'Deadlock watchdog timeout (sim s)', hint: 'Stuck robots pull over to free floor after this wait; higher than the reroute delay.', step: '0.5' },
]

const WEIGHT_FIELDS: { key: FormKey; label: string; hint: string }[] = [
  { key: 'weight_eta', label: 'Speed / ETA weight', hint: 'Prefers robots that reach and finish sooner (distance ÷ speed).' },
  { key: 'weight_battery', label: 'Battery health weight', hint: 'Prefers robots with a higher state of charge.' },
  { key: 'weight_workload', label: 'Workload weight', hint: 'Penalises robots that already carry work.' },
  { key: 'weight_capability', label: 'Capability match bonus', hint: 'Subtracted from the score when all required capabilities match.' },
]

export default function Settings() {
  const state = useFleet((s) => s.state)
  const [loaded, setLoaded] = useState(false)
  const [form, setForm] = useState<Record<FormKey, string>>(EMPTY_FORM)
  const [autoGenerate, setAutoGenerate] = useState(true)
  const [seedInput, setSeedInput] = useState('')
  const [comm, setComm] = useState<CommunicationStatus | null>(null)
  const [sessions, setSessions] = useState<SimulationSessionRow[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [logCategory, setLogCategory] = useState('ALL')
  const [loadError, setLoadError] = useState<string | null>(null)
  const { busy, error, run, clearError } = useAction()

  useEffect(() => {
    api
      .settings()
      .then(({ settings }) => {
        setForm({
          low_battery: String(settings.low_battery),
          critical_battery: String(settings.critical_battery),
          charge_target: String(settings.charge_target),
          charge_rate: String(settings.charge_rate),
          min_battery_to_accept: String(settings.min_battery_to_accept),
          reserve_margin: String(settings.reserve_margin),
          station_capacity: String(settings.station_capacity),
          pickup_dwell: String(settings.pickup_dwell),
          reroute_delay: String(settings.reroute_delay),
          deadlock_timeout: String(settings.deadlock_timeout),
          auto_generate_interval: String(settings.auto_generate_interval),
          weight_eta: String(settings.weight_eta),
          weight_battery: String(settings.weight_battery),
          weight_workload: String(settings.weight_workload),
          weight_capability: String(settings.weight_capability),
        })
        setAutoGenerate(settings.auto_generate)
        setLoaded(true)
      })
      .catch((e) => setLoadError(e?.message ?? String(e)))
  }, [])

  const loadMeta = useCallback(async () => {
    try {
      const [c, s, l] = await Promise.all([api.communication(), api.sessions(), api.logs(200)])
      setComm(c)
      setSessions(s)
      setLogs(l.logs)
    } catch (e: any) {
      setLoadError(e?.message ?? String(e))
    }
  }, [])

  useEffect(() => {
    void loadMeta()
  }, [loadMeta])
  useInterval(loadMeta, 3000)

  const parse = (keys: FormKey[]) => {
    const out: Record<string, number> = {}
    for (const k of keys) {
      const raw = form[k].trim()
      const value = Number(raw)
      if (raw === '' || Number.isNaN(value)) {
        throw new Error(`"${k.replace(/_/g, ' ')}" must be a valid number`)
      }
      out[k] = value
    }
    return out
  }

  const setField = (key: FormKey, value: string) => setForm((f) => ({ ...f, [key]: value }))

  const saveThresholds = () =>
    run(async () => {
      const payload = parse(THRESHOLD_FIELDS.map((f) => f.key))
      await api.updateSettings(payload as any)
    })

  const saveWeights = () =>
    run(async () => {
      const payload = parse(WEIGHT_FIELDS.map((f) => f.key))
      await api.updateSettings(payload as any)
    })

  const saveAuto = () =>
    run(async () => {
      const payload = parse(['auto_generate_interval'])
      await api.updateSettings({ auto_generate: autoGenerate, auto_generate_interval: payload.auto_generate_interval })
    })

  const resetWithSeed = () =>
    run(async () => {
      let seed: number | undefined
      if (seedInput.trim() !== '') {
        seed = Number(seedInput)
        if (!Number.isInteger(seed) || seed < 0) throw new Error('Seed must be a non-negative integer')
      }
      await api.reset(seed)
    })

  const weightSum = useMemo(
    () =>
      ['weight_eta', 'weight_battery', 'weight_workload', 'weight_capability'].reduce(
        (acc, k) => acc + (Number(form[k as FormKey]) || 0),
        0,
      ),
    [form],
  )

  const logCategories = useMemo(() => Array.from(new Set(logs.map((l) => l.category))).sort(), [logs])
  const filteredLogs = useMemo(
    () => logs.filter((l) => logCategory === 'ALL' || l.category === logCategory),
    [logs, logCategory],
  )

  if (!loaded) {
    return (
      <Card>
        {loadError ? <ErrorBanner message={loadError} onRetry={() => window.location.reload()} /> : <Loading label="Loading settings…" />}
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <ErrorBanner message={error ?? loadError} />

      <div className="grid gap-4 xl:grid-cols-2">
        {/* simulation control */}
        <Card>
          <CardHeader
            title="Simulation Control"
            subtitle="Start / pause / resume the simulation clock, change speed and reset with a reproducible seed"
            right={<SlidersHorizontal className="h-4 w-4 text-slate-500" />}
          />
          <div className="space-y-4 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <SimControls showReset={false} />
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-44">
                <Field label="Random seed for reset" hint="Blank = keep current seed">
                  <input
                    className="input"
                    type="number"
                    min={0}
                    placeholder={state ? `current: ${state.seed}` : 'e.g. 42'}
                    value={seedInput}
                    onChange={(e) => setSeedInput(e.target.value)}
                  />
                </Field>
              </div>
              <Button variant="warn" size="sm" loading={busy} onClick={() => void resetWithSeed()}>
                Reset with seed
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              {[
                ['Session', state?.session_id != null ? `#${state.session_id}` : '—'],
                ['Sim time', fmtSim(state?.sim_time)],
                ['Seed', String(state?.seed ?? '—')],
                ['Speed', `${state?.speed ?? 1}×`],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                  <p className="label">{label}</p>
                  <p className="mt-0.5 font-mono text-sm text-slate-200">{value}</p>
                </div>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">
              Same seed + same administrator actions produce an identical simulation run. Reset archives the current
              session, cancels unfinished tasks, clears dynamic obstacles and returns the fleet to its bays.
            </p>
          </div>
        </Card>

        {/* auto generation */}
        <Card>
          <CardHeader
            title="Automatic Task Generation"
            subtitle="Periodically create demonstration warehouse tasks using the seeded RNG"
            right={<Radio className="h-4 w-4 text-slate-500" />}
          />
          <div className="space-y-4 p-4">
            <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
              <div>
                <p className="text-sm font-medium text-slate-200">Auto-generate tasks</p>
                <p className="text-[11px] text-slate-500">Random task type, priority and valid locations</p>
              </div>
              <Toggle checked={autoGenerate} onChange={setAutoGenerate} />
            </div>
            <Field label="Generation interval (simulated seconds)" hint="New task every N simulated seconds while the clock runs (2–300s)">
              <input
                className="input w-40"
                type="number"
                min={2}
                max={300}
                step={1}
                value={form.auto_generate_interval}
                onChange={(e) => setField('auto_generate_interval', e.target.value)}
              />
            </Field>
            <Button variant="primary" size="sm" icon={<Save className="h-3.5 w-3.5" />} loading={busy} onClick={() => void saveAuto()}>
              Save generation settings
            </Button>
          </div>
        </Card>

        {/* thresholds */}
        <Card>
          <CardHeader
            title="Battery, Charging & Safety Thresholds"
            subtitle="Applied immediately by the fleet engine"
            right={<Activity className="h-4 w-4 text-slate-500" />}
          />
          <div className="p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {THRESHOLD_FIELDS.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint}>
                  <input
                    className="input"
                    type="number"
                    step={f.step}
                    value={form[f.key]}
                    onChange={(e) => setField(f.key, e.target.value)}
                  />
                </Field>
              ))}
            </div>
            <div className="mt-4 flex items-center gap-3">
              <Button variant="primary" size="sm" icon={<Save className="h-3.5 w-3.5" />} loading={busy} onClick={() => void saveThresholds()}>
                Save thresholds
              </Button>
              <span className="text-[11px] text-slate-500">Invalid combinations (e.g. critical ≥ low) are rejected by validation.</span>
            </div>
          </div>
        </Card>

        {/* weights */}
        <Card>
          <CardHeader
            title="Task Allocation Weights"
            subtitle="Weighted scoring of eligible robots — lower score wins"
            right={<SlidersHorizontal className="h-4 w-4 text-slate-500" />}
          />
          <div className="p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {WEIGHT_FIELDS.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint}>
                  <input
                    className="input"
                    type="number"
                    step={0.05}
                    min={0}
                    max={1}
                    value={form[f.key]}
                    onChange={(e) => setField(f.key, e.target.value)}
                  />
                </Field>
              ))}
            </div>
            <div className="mt-3 rounded-lg border border-white/[0.06] bg-ink-950/40 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-slate-400">
              score = (w_eta · η_norm + w_battery · (1 − battery/100) + w_workload · workload − w_cap · capability_match) ÷ Σw
              <span className={cx('ml-2', weightSum > 0 ? 'text-emerald-300' : 'text-red-300')}>Σw = {weightSum.toFixed(2)}</span>
            </div>
            <p className="mt-2 text-[11px] text-slate-500">
              Hard constraints still apply first: robot type/capabilities, availability, minimum battery and energy reserve.
            </p>
            <div className="mt-3">
              <Button variant="primary" size="sm" icon={<Save className="h-3.5 w-3.5" />} loading={busy} onClick={() => void saveWeights()}>
                Save allocation weights
              </Button>
            </div>
          </div>
        </Card>

        {/* communication */}
        <Card>
          <CardHeader
            title="Communication Layer"
            subtitle="REST commands · WebSocket real-time stream · optional MQTT mirror"
            right={<Wifi className="h-4 w-4 text-slate-500" />}
          />
          <div className="space-y-3 p-4 text-xs">
            {comm ? (
              <>
                <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                  <span className="flex items-center gap-2 text-slate-300">
                    <Server className="h-3.5 w-3.5 text-sky-400" /> REST API
                  </span>
                  <Badge className="border-emerald-400/30 bg-emerald-400/10 text-emerald-300">{comm.rest.active ? 'ACTIVE' : 'DOWN'} · {comm.rest.base_path}</Badge>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                  <span className="flex items-center gap-2 text-slate-300">
                    <Wifi className="h-3.5 w-3.5 text-emerald-400" /> WebSocket {comm.websocket.path}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Badge className="border-sky-400/30 bg-sky-400/10 text-sky-300">{comm.websocket.active_connections} live</Badge>
                    <Badge className="border-white/10 bg-white/[0.03] text-slate-400">{comm.websocket.total_connections} total</Badge>
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-slate-300">
                      <Radio className="h-3.5 w-3.5 text-slate-400" /> MQTT adapter (optional)
                    </span>
                    <Badge
                      className={
                        comm.mqtt.connected
                          ? 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300'
                          : 'border-white/10 bg-white/[0.03] text-slate-400'
                      }
                    >
                      {comm.mqtt.connected ? 'CONNECTED' : comm.mqtt.configured ? 'CONFIGURED / OFFLINE' : 'NOT CONFIGURED'}
                    </Badge>
                  </div>
                  <p className="mt-1.5 leading-relaxed text-slate-500">
                    Topic prefix <span className="font-mono text-slate-400">{comm.mqtt.topic_prefix}</span> · published{' '}
                    {comm.mqtt.published} messages. Mirror events by setting <span className="font-mono">WFP_MQTT_URL</span> and
                    installing the optional <span className="font-mono">paho-mqtt</span> package. The platform is fully functional without MQTT.
                  </p>
                  {comm.mqtt.last_error ? <p className="mt-1 text-amber-300/80">{comm.mqtt.last_error}</p> : null}
                </div>
              </>
            ) : (
              <Loading label="Checking communication status…" />
            )}
          </div>
        </Card>

        {/* sessions */}
        <Card>
          <CardHeader
            title="Session History"
            subtitle="Every reset starts a new persisted simulation session"
            right={<Database className="h-4 w-4 text-slate-500" />}
          />
          <div className="max-h-72 overflow-auto">
            {sessions.length === 0 ? (
              <Loading label="Loading sessions…" />
            ) : (
              <table className="w-full min-w-[640px]">
                <thead className="sticky top-0 border-b border-white/[0.05] bg-ink-900">
                  <tr>
                    <th className="table-th">#</th>
                    <th className="table-th">Seed</th>
                    <th className="table-th">Status</th>
                    <th className="table-th text-right">Sim time</th>
                    <th className="table-th text-right">Completed</th>
                    <th className="table-th text-right">Failed</th>
                    <th className="table-th text-right">Reassign</th>
                    <th className="table-th text-right">Conflicts</th>
                    <th className="table-th">Started</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {sessions.map((s) => (
                    <tr key={s.id} className={cx(s.current && 'bg-sky-400/[0.04]')}>
                      <td className="table-td py-2 font-mono text-xs">
                        {s.id}
                        {s.current ? <span className="ml-1 text-[10px] text-sky-300">current</span> : null}
                      </td>
                      <td className="table-td py-2 font-mono text-xs">{s.seed}</td>
                      <td className="table-td py-2 text-xs">{s.status}</td>
                      <td className="table-td py-2 text-right text-xs tabular-nums">{s.sim_time.toFixed(1)}</td>
                      <td className="table-td py-2 text-right text-xs tabular-nums">{s.tasks_completed}</td>
                      <td className="table-td py-2 text-right text-xs tabular-nums">{s.tasks_failed}</td>
                      <td className="table-td py-2 text-right text-xs tabular-nums">{s.reassignments}</td>
                      <td className="table-td py-2 text-right text-xs tabular-nums">{s.collisions_avoided}</td>
                      <td className="table-td py-2 text-xs text-slate-500">{fmtDateTime(s.started_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>

      {/* logs */}
      <Card>
        <CardHeader
          title="Simulation Logs"
          subtitle="Persisted activity log of every engine event and administrator action"
          right={
            <div className="flex items-center gap-2">
              <select className="input w-48 py-1.5 text-xs" value={logCategory} onChange={(e) => setLogCategory(e.target.value)}>
                <option value="ALL">All categories</option>
                {logCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <Button variant="ghost" size="xs" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={busy} onClick={() => void loadMeta()}>
                Refresh
              </Button>
            </div>
          }
        />
        {filteredLogs.length === 0 ? (
          <div className="px-4 py-8 text-center text-xs text-slate-500">No log entries for this category yet.</div>
        ) : (
          <div className="max-h-[380px] overflow-auto">
            <table className="w-full min-w-[720px]">
              <thead className="sticky top-0 border-b border-white/[0.05] bg-ink-900">
                <tr>
                  <th className="table-th w-20">Sim time</th>
                  <th className="table-th w-44">Category</th>
                  <th className="table-th w-16">Level</th>
                  <th className="table-th">Message</th>
                  <th className="table-th w-36">Recorded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {filteredLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="table-td py-2 font-mono text-[11px] text-slate-500">{fmtSim(l.sim_time)}</td>
                    <td className="table-td py-2 font-mono text-[11px] text-slate-400">{l.category}</td>
                    <td className="table-td py-2 text-[11px] uppercase">
                      <span className={l.level === 'error' ? 'text-red-300' : l.level === 'warning' ? 'text-amber-300' : 'text-slate-500'}>
                        {l.level}
                      </span>
                    </td>
                    <td className="table-td py-2 text-xs text-slate-300">{l.message}</td>
                    <td className="table-td py-2 text-[11px] text-slate-600">{fmtDateTime(l.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
