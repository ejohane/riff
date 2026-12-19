import { getStroke, type StrokeOptions } from 'perfect-freehand'

export const inkOptions = (size: number, simulatePressure: boolean, last = true, highlight = false): StrokeOptions => ({
  size,
  thinning: highlight ? 0 : 0.55,
  smoothing: 0.5,
  streamline: 0.35,
  simulatePressure,
  last,
  start: { taper: 0, cap: true },
  end: { taper: 0, cap: true },
})

/** Flat [x, y, p, ...] to perfect-freehand input. */
export const toTriples = (flat: ArrayLike<number>): number[][] => {
  const out: number[][] = new Array(flat.length / 3)
  for (let i = 0, j = 0; i < flat.length; i += 3, j++) out[j] = [flat[i], flat[i + 1], flat[i + 2]]
  return out
}

const avg = (a: number, b: number) => (a + b) / 2
const r2 = (n: number) => Math.round(n * 100) / 100

/** Outline polygon to a smooth closed SVG path using quadratic midpoints. */
export const outlineToSvgPath = (pts: number[][]): string => {
  const n = pts.length
  if (n < 4) return ''
  let a = pts[0]
  let b = pts[1]
  const c = pts[2]
  let d = `M${r2(a[0])},${r2(a[1])} Q${r2(b[0])},${r2(b[1])} ${r2(avg(b[0], c[0]))},${r2(avg(b[1], c[1]))} T`
  for (let i = 2; i < n - 1; i++) {
    a = pts[i]
    b = pts[i + 1]
    d += `${r2(avg(a[0], b[0]))},${r2(avg(a[1], b[1]))} `
  }
  return d + 'Z'
}

/** Outline polygon to a Path2D for canvas drawing (live ink). */
export const outlineToPath2D = (pts: number[][], path = new Path2D()): Path2D => {
  const n = pts.length
  if (n < 2) return path
  path.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < n - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    path.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
  }
  path.closePath()
  return path
}

export const inkPath = (flat: ArrayLike<number>, size: number, simulatePressure: boolean, highlight = false) =>
  outlineToSvgPath(getStroke(toTriples(flat), inkOptions(size, simulatePressure, true, highlight)))

/**
 * Turn absolute world points into an ink item: origin at the padded bounds,
 * points stored relative to it.
 */
export const normalizeInk = (abs: number[], size: number) => {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (let i = 0; i < abs.length; i += 3) {
    minX = Math.min(minX, abs[i])
    maxX = Math.max(maxX, abs[i])
    minY = Math.min(minY, abs[i + 1])
    maxY = Math.max(maxY, abs[i + 1])
  }
  const pad = size
  const x = minX - pad
  const y = minY - pad
  const rel = new Array(abs.length)
  for (let i = 0; i < abs.length; i += 3) {
    rel[i] = r2(abs[i] - x)
    rel[i + 1] = r2(abs[i + 1] - y)
    rel[i + 2] = r2(abs[i + 2])
  }
  return { x, y, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2, points: rel }
}
