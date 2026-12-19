import type { Box, Vec } from './geom'

export type ShapeKind = 'rect' | 'ellipse' | 'diamond'

/** The minimum an arrow needs to know about a shape it is attached to. */
export interface BindTarget extends Box {
  type: string
  kind?: ShapeKind
}

const GAP = 6

const center = (b: Box): Vec => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })

/**
 * Where a ray from the centre of `t` towards `toward` leaves the shape's
 * outline, pushed out by a small gap so the arrowhead doesn't touch the edge.
 */
export const clipToOutline = (t: BindTarget, toward: Vec): Vec => {
  const c = center(t)
  const dx = toward.x - c.x
  const dy = toward.y - c.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return c
  const rx = Math.max(t.w / 2, 1e-6)
  const ry = Math.max(t.h / 2, 1e-6)
  let k: number
  if (t.type === 'shape' && t.kind === 'ellipse') k = 1 / Math.hypot(dx / rx, dy / ry)
  else if (t.type === 'shape' && t.kind === 'diamond') k = 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry)
  else k = Math.min(Math.abs(dx) > 1e-9 ? rx / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? ry / Math.abs(dy) : Infinity)
  // Never let the clipped point pass the target point.
  const s = Math.min(k + GAP / len, 1)
  return { x: c.x + dx * s, y: c.y + dy * s }
}

export interface ArrowEnds {
  start: Vec
  end: Vec
  startTarget?: BindTarget
  endTarget?: BindTarget
}

/** Resolve an arrow's two visible end points from its raw points and the shapes it is bound to. */
export const resolveArrow = ({ start, end, startTarget, endTarget }: ArrowEnds): { a: Vec; b: Vec } => {
  const sAnchor = startTarget ? center(startTarget) : start
  const eAnchor = endTarget ? center(endTarget) : end
  if (startTarget && endTarget && startTarget === endTarget) return { a: start, b: end }
  const a = startTarget ? clipToOutline(startTarget, eAnchor) : start
  const b = endTarget ? clipToOutline(endTarget, sAnchor) : end
  return { a, b }
}

export const ARROW_PAD = 20

export const arrowFrame = (a: Vec, b: Vec): Box => ({
  x: Math.min(a.x, b.x) - ARROW_PAD,
  y: Math.min(a.y, b.y) - ARROW_PAD,
  w: Math.abs(a.x - b.x) + ARROW_PAD * 2,
  h: Math.abs(a.y - b.y) + ARROW_PAD * 2,
})

/** Snap the direction from `from` to `to` to 15 degree steps (Shift while drawing). */
export const snapAngle = (from: Vec, to: Vec): Vec => {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy)
  const step = Math.PI / 12
  const a = Math.round(Math.atan2(dy, dx) / step) * step
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len }
}
