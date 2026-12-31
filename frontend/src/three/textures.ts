// Procedural canvas textures (no external assets / network required).
import * as THREE from 'three'
import type { SignStyle } from './warehouseLayout'
import { mulberry32 } from './warehouseLayout'

const cache = new Map<string, THREE.Texture>()

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D canvas context unavailable')
  return [canvas, ctx]
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

/** Industrial concrete slab texture (tileable). */
export function concreteTexture(): THREE.CanvasTexture {
  const key = 'concrete'
  const existing = cache.get(key)
  if (existing) return existing as THREE.CanvasTexture
  const [canvas, ctx] = makeCanvas(512, 512)
  const rng = mulberry32(0xc0ffee)
  ctx.fillStyle = '#3a4048'
  ctx.fillRect(0, 0, 512, 512)
  // large mottled patches
  for (let i = 0; i < 90; i++) {
    const x = rng() * 512
    const y = rng() * 512
    const radius = 25 + rng() * 85
    const grad = ctx.createRadialGradient(x, y, 0, x, y, radius)
    const light = rng() > 0.48
    grad.addColorStop(0, light ? `rgba(255,255,255,${0.02 + rng() * 0.035})` : `rgba(0,0,0,${0.03 + rng() * 0.05})`)
    grad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = grad
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  }
  // fine aggregate speckles
  for (let i = 0; i < 2800; i++) {
    const x = rng() * 512
    const y = rng() * 512
    const size = rng() * 2 + 0.5
    ctx.fillStyle = rng() > 0.5 ? `rgba(255,255,255,${0.03 + rng() * 0.06})` : `rgba(0,0,0,${0.05 + rng() * 0.08})`
    ctx.fillRect(x, y, size, size)
  }
  // expansion joints at the tile borders
  ctx.strokeStyle = 'rgba(8,10,14,0.62)'
  ctx.lineWidth = 5
  ctx.strokeRect(2.5, 2.5, 507, 507)
  ctx.strokeStyle = 'rgba(255,255,255,0.05)'
  ctx.lineWidth = 1.5
  ctx.strokeRect(6, 6, 500, 500)
  // subtle scuffs
  for (let i = 0; i < 14; i++) {
    ctx.strokeStyle = `rgba(0,0,0,${0.08 + rng() * 0.08})`
    ctx.lineWidth = 1 + rng() * 2
    ctx.beginPath()
    const x = rng() * 512
    const y = rng() * 512
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + (rng() - 0.5) * 90, y + (rng() - 0.5) * 60, x + (rng() - 0.5) * 140, y + (rng() - 0.5) * 100)
    ctx.stroke()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  cache.set(key, tex)
  return tex
}

export interface LabelOptions {
  width?: number
  height?: number
  subtitle?: string
  style?: SignStyle
  accent?: string
}

const SIGN_PALETTES: Record<SignStyle, { bg: string; panel: string; fg: string; sub: string; border: string }> = {
  zone: { bg: '#060b14', panel: '#0d1829', fg: '#f8fafc', sub: '#9fb0c7', border: '#38bdf8' },
  storage: { bg: '#060b14', panel: '#0c1728', fg: '#f8fafc', sub: '#94a3b8', border: '#38bdf8' },
  dock: { bg: '#0b0f16', panel: '#141b26', fg: '#fef3c7', sub: '#c7b28a', border: '#f59e0b' },
  exit: { bg: '#03140a', panel: '#052e16', fg: '#dcfce7', sub: '#86efac', border: '#22c55e' },
}

/** Industrial signage board texture (dark panel, accent bar, bold title, optional subtitle). */
export function labelTexture(text: string, opts: LabelOptions = {}): THREE.CanvasTexture {
  const style: SignStyle = opts.style ?? 'zone'
  const accent = opts.accent ?? SIGN_PALETTES[style].border
  const key = `label|${text}|${opts.subtitle ?? ''}|${style}|${accent}|${opts.width ?? 512}|${opts.height ?? 128}`
  const existing = cache.get(key)
  if (existing) return existing as THREE.CanvasTexture
  const W = opts.width ?? 512
  const H = opts.height ?? 128
  const [canvas, ctx] = makeCanvas(W, H)
  const palette = SIGN_PALETTES[style]
  ctx.fillStyle = palette.bg
  roundedRect(ctx, 0, 0, W, H, H * 0.14)
  ctx.fill()
  // inner panel with subtle vertical gradient
  const grad = ctx.createLinearGradient(0, 0, 0, H)
  grad.addColorStop(0, palette.panel)
  grad.addColorStop(1, palette.bg)
  ctx.fillStyle = grad
  roundedRect(ctx, 5, 5, W - 10, H - 10, H * 0.11)
  ctx.fill()
  // border
  ctx.lineWidth = 5
  ctx.strokeStyle = accent
  roundedRect(ctx, 4, 4, W - 8, H - 8, H * 0.12)
  ctx.stroke()
  // accent chevron block on the left
  if (style !== 'exit') {
    ctx.fillStyle = accent
    roundedRect(ctx, 14, 14, 18, H - 28, 5)
    ctx.fill()
  }
  // title
  const upper = text.toUpperCase()
  const hasSub = Boolean(opts.subtitle)
  const maxW = W - (style === 'exit' ? 70 : 86)
  let fontSize = Math.round(H * (hasSub ? 0.44 : 0.52))
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = palette.fg
  const setFont = (size: number) => {
    ctx.font = `800 ${size}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`
  }
  setFont(fontSize)
  while (ctx.measureText(upper).width > maxW && fontSize > 12) {
    fontSize -= 2
    setFont(fontSize)
  }
  const cx = W / 2 + (style === 'exit' ? 0 : 8)
  const titleY = hasSub ? H * 0.41 : H * 0.5
  ctx.fillText(upper, cx, titleY)
  if (hasSub && opts.subtitle) {
    ctx.fillStyle = palette.sub
    ctx.font = `600 ${Math.round(H * 0.17)}px "Helvetica Neue", Arial, sans-serif`
    ctx.fillText(opts.subtitle.toUpperCase(), cx, H * 0.76)
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  cache.set(key, tex)
  return tex
}

/** Painted floor text decal (transparent background). */
export function floorTextTexture(text: string, color = '#f8fafc'): THREE.CanvasTexture {
  const key = `floor|${text}|${color}`
  const existing = cache.get(key)
  if (existing) return existing as THREE.CanvasTexture
  const [canvas, ctx] = makeCanvas(256, 96)
  ctx.clearRect(0, 0, 256, 96)
  const upper = text.toUpperCase()
  let fontSize = 50
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = color
  ctx.font = `800 ${fontSize}px "Arial Narrow", Arial, sans-serif`
  while (ctx.measureText(upper).width > 232 && fontSize > 12) {
    fontSize -= 2
    ctx.font = `800 ${fontSize}px "Arial Narrow", Arial, sans-serif`
  }
  ctx.globalAlpha = 0.9
  ctx.fillText(upper, 128, 50)
  ctx.globalAlpha = 0.35
  ctx.strokeStyle = color
  ctx.lineWidth = 3
  ctx.strokeText(upper, 128, 50)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  cache.set(key, tex)
  return tex
}

/** Painted floor direction arrow (points toward canvas top / world -Z after plane rotation). */
export function arrowTexture(color = '#eab308'): THREE.CanvasTexture {
  const key = `arrow|${color}`
  const existing = cache.get(key)
  if (existing) return existing as THREE.CanvasTexture
  const [canvas, ctx] = makeCanvas(128, 128)
  ctx.clearRect(0, 0, 128, 128)
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(64, 10)
  ctx.lineTo(110, 60)
  ctx.lineTo(82, 60)
  ctx.lineTo(82, 116)
  ctx.lineTo(46, 116)
  ctx.lineTo(46, 60)
  ctx.lineTo(18, 60)
  ctx.closePath()
  ctx.fill()
  // worn paint effect
  const rng = mulberry32(77)
  ctx.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < 26; i++) {
    ctx.fillStyle = `rgba(0,0,0,${0.15 + rng() * 0.3})`
    ctx.fillRect(rng() * 128, rng() * 128, 1 + rng() * 6, 1 + rng() * 3)
  }
  ctx.globalCompositeOperation = 'source-over'
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  cache.set(key, tex)
  return tex
}

/** Corrugated roll-up dock door slats. */
export function slatTexture(): THREE.CanvasTexture {
  const key = 'slats'
  const existing = cache.get(key)
  if (existing) return existing as THREE.CanvasTexture
  const [canvas, ctx] = makeCanvas(128, 256)
  const grad = ctx.createLinearGradient(0, 0, 128, 0)
  grad.addColorStop(0, '#98a4b2')
  grad.addColorStop(0.45, '#c3ccd7')
  grad.addColorStop(1, '#8e9aa8')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 128, 256)
  for (let y = 0; y < 256; y += 16) {
    ctx.fillStyle = 'rgba(20,26,34,0.55)'
    ctx.fillRect(0, y, 128, 3)
    ctx.fillStyle = 'rgba(255,255,255,0.2)'
    ctx.fillRect(0, y + 3, 128, 1.5)
  }
  // grime at the bottom
  const dirt = ctx.createLinearGradient(0, 190, 0, 256)
  dirt.addColorStop(0, 'rgba(0,0,0,0)')
  dirt.addColorStop(1, 'rgba(0,0,0,0.35)')
  ctx.fillStyle = dirt
  ctx.fillRect(0, 190, 128, 66)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  cache.set(key, tex)
  return tex
}

/** Yellow / black diagonal hazard stripes. */
export function hazardTexture(): THREE.CanvasTexture {
  const key = 'hazard'
  const existing = cache.get(key)
  if (existing) return existing as THREE.CanvasTexture
  const [canvas, ctx] = makeCanvas(128, 32)
  ctx.fillStyle = '#eab308'
  ctx.fillRect(0, 0, 128, 32)
  ctx.fillStyle = '#111827'
  for (let x = -32; x < 160; x += 32) {
    ctx.beginPath()
    ctx.moveTo(x, 32)
    ctx.lineTo(x + 16, 32)
    ctx.lineTo(x + 16 + 16, 0)
    ctx.lineTo(x + 16, 0)
    ctx.closePath()
    ctx.fill()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  cache.set(key, tex)
  return tex
}
