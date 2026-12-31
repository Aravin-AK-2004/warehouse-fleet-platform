// Deployment-only shared-password helpers (kept in sessionStorage; never built into the bundle).
export const ACCESS_HEADER = 'X-Access-Password'
export const WS_CLOSE_UNAUTHORIZED = 4401

const STORAGE_KEY = 'wfp_access_password'

export function getAccessPassword(): string {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function setAccessPassword(password: string): void {
  try {
    if (password) window.sessionStorage.setItem(STORAGE_KEY, password)
    else window.sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    /* storage may be unavailable (private mode); the unlock gate will simply ask again */
  }
}

export function clearAccessPassword(): void {
  setAccessPassword('')
}
