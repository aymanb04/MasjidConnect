// School logo processing, in the browser (no server image library).
//
// The admin picks a file; the browser decodes it (PNG, JPG, SVG, WebP, GIF, and
// HEIC on Safari). A local file is same-origin, so the canvas can be read back.
// Out come two PNGs that /api/tenant/logo stores in our own bucket:
//   - logo: margins trimmed, longest side at most LOGO_MAX (sharp enough to print)
//   - icon: ICON_SIZE square, for the small slots
//
// Why: the old flow hotlinked the school's website and cropped with jimp on the
// server, which can't read SVG or WebP. Wide logos also arrived with their
// whitespace, so they shrank to a few pixels in the sidebar.

export const LOGO_MAX = 1200
export const ICON_SIZE = 256
export const MIN_SIDE = 100
export const MAX_FILE_BYTES = 5 * 1024 * 1024
export const ACCEPT = 'image/png,image/jpeg,image/svg+xml,image/webp,image/gif'

export type LogoBg = 'light' | 'dark'

export interface ProcessedLogo {
  canvas: HTMLCanvasElement     // trimmed logo, longest side <= LOGO_MAX
  width: number
  height: number
  suggestedBg: LogoBg           // 'dark' for a light logo on a transparent background
}

/** A square crop in fractions of the trimmed logo (0..1 of width for x/size, of height for y). */
export interface IconCrop { x: number; y: number; size: number }

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => { URL.revokeObjectURL(url); resolve(img) }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Dit bestand kan niet als afbeelding gelezen worden.')) }
    img.src = url
  })
}

function canvasOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h))
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Je browser kan deze afbeelding niet verwerken.')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return [c, ctx]
}

/** Shrink in halving steps: one big drawImage step turns thin lines to mush. */
function downscale(src: HTMLCanvasElement, w: number, h: number): HTMLCanvasElement {
  let cur = src
  while (cur.width / 2 >= w && cur.height / 2 >= h) {
    const [c, ctx] = canvasOf(cur.width / 2, cur.height / 2)
    ctx.drawImage(cur, 0, 0, c.width, c.height)
    cur = c
  }
  if (cur.width === w && cur.height === h) return cur
  const [c, ctx] = canvasOf(w, h)
  ctx.drawImage(cur, 0, 0, c.width, c.height)
  return c
}

const lum = (r: number, g: number, b: number) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255

/**
 * The box around the logo itself. A transparent image is trimmed on alpha only
 * (a white logo on transparent must keep its white). An opaque image is trimmed
 * only when its corners are near-white: a logo whose design IS a coloured
 * rectangle keeps it.
 */
function trimBox(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const d = ctx.getImageData(0, 0, w, h).data
  const at = (x: number, y: number) => (y * w + x) * 4
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)]
  const transparent = corners.some(i => d[i + 3] < 200)
  const whiteCorners = !transparent && corners.every(i => d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240)
  const isInk = (i: number) => transparent
    ? d[i + 3] > 16
    : whiteCorners ? !(d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240) : true

  let minX = w, minY = h, maxX = -1, maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!isInk(at(x, y))) continue
      if (x < minX) minX = x; if (x > maxX) maxX = x
      if (y < minY) minY = y; if (y > maxY) maxY = y
    }
  }
  if (maxX < 0) throw new Error('De afbeelding is leeg (alleen doorzichtig of wit).')

  // Light logo on a transparent background: average lightness of its ink.
  let sum = 0, n = 0
  if (transparent) {
    for (let i = 0; i < d.length; i += 16) {          // every 4th pixel is plenty
      if (d[i + 3] > 128) { sum += lum(d[i], d[i + 1], d[i + 2]); n++ }
    }
  }
  const light = transparent && n > 0 && sum / n > 0.8
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, light }
}

export async function processLogo(file: File): Promise<ProcessedLogo> {
  if (file.size > MAX_FILE_BYTES) throw new Error('Het bestand is te groot (maximaal 5 MB).')
  const img = await loadImage(file)
  let w = img.naturalWidth, h = img.naturalHeight
  if (!w || !h) throw new Error('Deze afbeelding heeft geen afmetingen.')

  // Draw big enough that trimming still leaves LOGO_MAX: an SVG is drawn at
  // 2 x LOGO_MAX (it has no pixels of its own), a raster at its own size
  // (capped, a 10 000px photo would exhaust a phone's memory).
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)
  const target = isSvg ? LOGO_MAX * 2 : Math.min(Math.max(w, h), 4000)
  const k = target / Math.max(w, h)
  if (isSvg || k < 1) { w = Math.round(w * k); h = Math.round(h * k) }
  const [full, fctx] = canvasOf(w, h)
  fctx.drawImage(img, 0, 0, w, h)

  const box = trimBox(fctx, w, h)
  const [trimmed, tctx] = canvasOf(box.w, box.h)
  tctx.drawImage(full, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h)

  const s = Math.min(1, LOGO_MAX / Math.max(box.w, box.h))
  const out = s < 1 ? downscale(trimmed, Math.round(box.w * s), Math.round(box.h * s)) : trimmed
  // Below this the rapport prints it visibly blurred (56px CSS ~ 15 mm).
  if (Math.max(out.width, out.height) < MIN_SIDE) throw new Error(`Deze afbeelding is te klein. Kies een grotere versie van het logo (minstens ${MIN_SIDE} pixels).`)
  return { canvas: out, width: out.width, height: out.height, suggestedBg: box.light ? 'dark' : 'light' }
}

/** Default icon: the whole logo, centred, with a little room around it. */
export function defaultCrop(logo: { width: number; height: number }): IconCrop {
  // As a square over the logo: side = the longer edge. Values outside 0..1 mean
  // "past the edge", which renderIcon fills with transparency.
  const side = Math.max(logo.width, logo.height)
  return { x: (logo.width - side) / 2 / logo.width, y: (logo.height - side) / 2 / logo.height, size: side / logo.width }
}

/** The square icon from a crop of the trimmed logo. Transparent outside the logo. */
export function renderIcon(logo: ProcessedLogo, crop: IconCrop, padding = 0.08): HTMLCanvasElement {
  const sx = crop.x * logo.width, sy = crop.y * logo.height, side = crop.size * logo.width
  // Draw at 4x then downscale, for smooth edges.
  const big = ICON_SIZE * 4
  const [c, ctx] = canvasOf(big, big)
  const inner = big * (1 - 2 * padding)
  const k = inner / side
  // Only the cropped square: without the clip, logo next to the crop (the
  // wordmark beside an emblem) bled into the padding band.
  ctx.beginPath(); ctx.rect(big * padding, big * padding, inner, inner); ctx.clip()
  ctx.drawImage(logo.canvas, big * padding - sx * k, big * padding - sy * k, logo.width * k, logo.height * k)
  return downscale(c, ICON_SIZE, ICON_SIZE)
}

export function toPngBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob(b => b ? resolve(b) : reject(new Error('Opslaan als PNG mislukt.')), 'image/png'))
}
