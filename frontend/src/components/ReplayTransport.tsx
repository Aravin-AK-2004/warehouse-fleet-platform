// Shared replay transport bar (playback controls, session picker, timeline, metadata).
import type { ReactNode } from 'react'
import { Clock, History, Pause, Play, RefreshCw } from 'lucide-react'
import { Button, EmptyState, ErrorBanner, Loading, cx, fmtSim } from '../ui'
import type { ReplayData, ReplaySessionInfo } from '../types'

const REPLAY_SPEEDS = [1, 2, 4, 8]

export interface ReplayTransportProps {
  sessions: ReplaySessionInfo[] | null
  sessionId: number | null
  onSelectSession: (id: number) => void
  onRefresh: () => void
  data: ReplayData | null
  loading: boolean
  error: string | null
  onRetry: () => void
  t: number
  duration: number
  playing: boolean
  speed: number
  onTogglePlay: () => void
  onSeek: (t: number) => void
  onSpeedChange: (speed: number) => void
  /** Optional custom option label (the demo page marks its own recorded sessions). */
  sessionLabel?: (session: ReplaySessionInfo) => string
  /** Optional empty-state hint override. */
  emptyHint?: string
  /** Optional session metadata rendered next to the sampling hint. */
  sessionSummary?: ReactNode
}

export function ReplayTransport({
  sessions,
  sessionId,
  onSelectSession,
  onRefresh,
  data,
  loading,
  error,
  onRetry,
  t,
  duration,
  playing,
  speed,
  onTogglePlay,
  onSeek,
  onSpeedChange,
  sessionLabel,
  emptyHint,
  sessionSummary,
}: ReplayTransportProps) {
  return (
    <div className="border-t border-white/[0.06] bg-ink-900/90 px-4 py-3">
      {error ? (
        <ErrorBanner message={error} onRetry={onRetry} />
      ) : loading ? (
        <Loading label="Loading replay frames…" />
      ) : data && data.frames.length > 0 ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="xs"
              icon={playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              onClick={onTogglePlay}
            >
              {playing ? 'Pause' : 'Play'}
            </Button>
            <div
              className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5"
              title="Replay speed (simulated seconds per real second)"
            >
              {REPLAY_SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => onSpeedChange(s)}
                  className={cx(
                    'rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors',
                    s === speed ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200',
                  )}
                >
                  {s}×
                </button>
              ))}
            </div>
            <span className="flex items-center gap-1.5 font-mono text-xs text-slate-300">
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              {fmtSim(t)} / {fmtSim(duration)}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <select
                className="input w-56 py-1 text-xs"
                value={sessionId ?? ''}
                onChange={(e) => onSelectSession(Number(e.target.value))}
                aria-label="Replay session"
              >
                {(sessions ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {sessionLabel
                      ? sessionLabel(s)
                      : `Session #${s.id} · seed ${s.seed} · ${fmtSim(s.sim_time)} · ${s.frames_count} frames${s.current ? ' (current)' : ''}`}
                  </option>
                ))}
              </select>
              <Button
                variant="ghost"
                size="xs"
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                onClick={onRefresh}
                title="Reload replay sessions and frames"
              />
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0.1, duration)}
            step={0.1}
            value={Math.min(t, duration)}
            onChange={(e) => onSeek(Number(e.target.value))}
            className="w-full accent-sky-400"
            aria-label="Replay timeline"
          />
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
            {data.truncated ? (
              <span className="chip border-amber-400/30 bg-amber-400/10 text-amber-300">
                truncated to last {data.frame_count} frames
              </span>
            ) : null}
            <span>{data.sampling_hint}.</span>
            {sessionSummary}
          </div>
        </div>
      ) : (
        <EmptyState
          icon={<History className="h-5 w-5" />}
          title="No replay frames for this session"
          hint={
            emptyHint ??
            'Run the simulation (or a demo scenario) for a few seconds — samples are recorded every ~2 simulated seconds — then try again.'
          }
        />
      )}
    </div>
  )
}
