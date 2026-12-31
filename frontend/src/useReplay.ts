// Shared replay playback controller used by the 3D Simulation page and the Guided Demo page.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from './api'
import { sampleReplay, type ReplaySample } from './replay'
import type { ReplayData, ReplaySessionInfo } from './types'

export interface ReplayController {
  sessions: ReplaySessionInfo[] | null
  sessionId: number | null
  currentSession: ReplaySessionInfo | null
  data: ReplayData | null
  t: number
  duration: number
  playing: boolean
  speed: number
  loading: boolean
  error: string | null
  sample: ReplaySample | null
  selectSession: (id: number) => void
  setT: (t: number) => void
  setSpeed: (speed: number) => void
  togglePlay: () => void
  refresh: () => void
  retry: () => void
}

/**
 * Loads replay sessions/frames through the existing `/api/replay` endpoints and plays them back.
 * `active` mirrors the old behaviour: the live simulation keeps running in the background.
 */
export function useReplay(active: boolean, preferSessionId?: number | null): ReplayController {
  const [sessions, setSessions] = useState<ReplaySessionInfo[] | null>(null)
  const [sessionId, setSessionId] = useState<number | null>(null)
  const [data, setData] = useState<ReplayData | null>(null)
  const [t, setTState] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(4)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadSessions = useCallback(async (prefer?: number | null) => {
    setError(null)
    try {
      const rows = await api.replaySessions()
      setSessions(rows)
      setSessionId((prev) => {
        if (prefer != null) {
          const preferred = rows.find((s) => s.id === prefer && s.replayable)
          if (preferred) return preferred.id
        }
        if (prev != null && rows.some((s) => s.id === prev)) return prev
        const target = rows.find((s) => s.replayable) ?? rows[0]
        return target ? target.id : null
      })
    } catch (e: any) {
      setError(e?.message ?? String(e))
    }
  }, [])

  useEffect(() => {
    if (active && sessions === null) void loadSessions(preferSessionId ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sessions])

  // When a preferred session becomes available (e.g. the just-finished demo session) select it.
  useEffect(() => {
    if (!active || !sessions || preferSessionId == null) return
    const preferred = sessions.find((s) => s.id === preferSessionId && s.replayable)
    if (preferred && preferred.id !== sessionId) setSessionId(preferred.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, preferSessionId, sessions])

  const load = useCallback(async (id: number) => {
    setLoading(true)
    setError(null)
    setPlaying(false)
    try {
      const d = await api.replaySession(id)
      setData(d)
      setTState(0)
    } catch (e: any) {
      setError(e?.message ?? String(e))
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (active && sessionId !== null) void load(sessionId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, sessionId])

  const duration = data && data.frames.length > 0 ? data.frames[data.frames.length - 1].t : 0

  useEffect(() => {
    if (!active || !playing || !data) return
    const timer = window.setInterval(() => {
      setTState((cur) => {
        const next = cur + 0.05 * speed
        if (next >= duration) {
          setPlaying(false)
          return duration
        }
        return next
      })
    }, 50)
    return () => window.clearInterval(timer)
  }, [active, playing, data, speed, duration])

  const sample = useMemo(() => (data ? sampleReplay(data, t) : null), [data, t])

  const selectSession = useCallback((id: number) => {
    setSessionId(id)
  }, [])

  const setT = useCallback((value: number) => {
    setPlaying(false)
    setTState(value)
  }, [])

  const togglePlay = useCallback(() => {
    if (!playing && duration > 0 && t >= duration) setTState(0)
    setPlaying((p) => !p)
  }, [playing, t, duration])

  const refresh = useCallback(() => {
    setSessions(null)
    setData(null)
    if (sessionId !== null) void load(sessionId)
    void loadSessions(preferSessionId ?? null)
  }, [load, loadSessions, sessionId, preferSessionId])

  const retry = useCallback(() => {
    if (sessionId !== null) void load(sessionId)
  }, [load, sessionId])

  const currentSession = sessions?.find((s) => s.id === sessionId) ?? null

  return {
    sessions,
    sessionId,
    currentSession,
    data,
    t,
    duration,
    playing,
    speed,
    loading,
    error,
    sample,
    selectSession,
    setT,
    setSpeed,
    togglePlay,
    refresh,
    retry,
  }
}
