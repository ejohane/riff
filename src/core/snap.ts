import type { Box, Vec } from './geom'

export interface Guide {
  x1: number
  y1: number
  x2: number
  y2: number
}

const xs = (b: Box) => [b.x, b.x + b.w / 2, b.x + b.w]
const ys = (b: Box) => [b.y, b.y + b.h / 2, b.y + b.h]

/**
 * Snap a moving box to the edges and centres of other boxes (or to a grid).
 * Returns the offset to add and guide lines to draw for each snapped axis.
 */
export const snapBox = (moving: Box, others: Box[], threshold: number, grid = 0): { dx: number; dy: number; guides: Guide[] } => {
  let bestX = { d: Infinity, v: 0, line: 0 }
  let bestY = { d: Infinity, v: 0, line: 0 }
  const mx = xs(moving)
  const my = ys(moving)
  for (const o of others) {
    for (const a of mx)
      for (const b of xs(o)) {
        const d = Math.abs(b - a)
        if (d < bestX.d && d <= threshold) bestX = { d, v: b - a, line: b }
      }
    for (const a of my)
      for (const b of ys(o)) {
        const d = Math.abs(b - a)
        if (d < bestY.d && d <= threshold) bestY = { d, v: b - a, line: b }
      }
  }
  let dx = bestX.d < Infinity ? bestX.v : 0
  let dy = bestY.d < Infinity ? bestY.v : 0
  if (grid) {
    if (bestX.d === Infinity) dx = Math.round(moving.x / grid) * grid - moving.x
    if (bestY.d === Infinity) dy = Math.round(moving.y / grid) * grid - moving.y
  }
  const guides: Guide[] = []
  const snapped = { x: moving.x + dx, y: moving.y + dy, w: moving.w, h: moving.h }
  if (bestX.d < Infinity) {
    // Span the guide over every box that shares the line.
    let y1 = snapped.y
    let y2 = snapped.y + snapped.h
    for (const o of others)
      if (xs(o).some((v) => Math.abs(v - bestX.line) < 0.5)) {
        y1 = Math.min(y1, o.y)
        y2 = Math.max(y2, o.y + o.h)
      }
    guides.push({ x1: bestX.line, y1, x2: bestX.line, y2 })
  }
  if (bestY.d < Infinity) {
    let x1 = snapped.x
    let x2 = snapped.x + snapped.w
    for (const o of others)
      if (ys(o).some((v) => Math.abs(v - bestY.line) < 0.5)) {
        x1 = Math.min(x1, o.x)
        x2 = Math.max(x2, o.x + o.w)
      }
    guides.push({ x1, y1: bestY.line, x2, y2: bestY.line })
  }
  return { dx, dy, guides }
}

/** Snap a single point (a resize corner or a new shape's corner) to other boxes' lines or a grid. */
export const snapPoint = (p: Vec, others: Box[], threshold: number, grid = 0): { p: Vec; guides: Guide[] } => {
  const r = snapBox({ x: p.x, y: p.y, w: 0, h: 0 }, others, threshold, grid)
  return { p: { x: p.x + r.dx, y: p.y + r.dy }, guides: r.guides }
}
