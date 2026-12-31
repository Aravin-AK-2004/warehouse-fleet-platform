/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Optional API origin for split frontend/backend deployments (default: same-origin). */
  readonly VITE_API_BASE_URL?: string
  /** Optional explicit WebSocket URL (ws:// or wss://). Defaults to same-origin `/ws`. */
  readonly VITE_WS_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
