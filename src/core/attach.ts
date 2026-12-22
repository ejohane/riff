import type { Item } from './board'
import type { Vec } from './geom'
import { edgePoint, kindOf, nearestOnOutline, type Anchor, type BindTarget } from './arrows'
import { frameCenter, rotate, toLocal } from './rotation'
import { outlinePoints, pointInPolygon } from './shapes'

/**
 * How an arrow end would attach at a point.
 * - `item`: well inside, so to the item as a whole; the arrow picks its side.
 * - `edge`: near the outline, so to that spot of it (sticking to side middles).
 * - `inside`: to exactly this spot inside the item.
 * - `free`: to nothing. Only used to mark where a click started an arrow.
 */
export type AttachMode = 'item' | 'edge' | 'inside' | 'free'

export interface Attach {
  id: string | null
  mode: AttachMode
  at: Anchor | null
  /** Where to draw the dot, in world coordinates. */
  point: Vec
  /** The side middle it stuck to, as an index into `sideMiddles`. */
  side: number
}

/** Side middles, clockwise from the top. */
export const SIDES: Record<'top' | 'right' | 'bottom' | 'left', Anchor> = {
  top: { x: 0.5, y: 0, edge: true },
  right: { x: 1, y: 0.5, edge: true },
  bottom: { x: 0.5, y: 1, edge: true },
  left: { x: 0, y: 0.5, edge: true },
}

export const sideMiddles = (t: BindTarget): Vec[] => Object.values(SIDES).map((at) => edgePoint(t, at).p)

/** An item's real outline in world coordinates. */
export const worldOutline = (t: BindTarget): Vec[] => {
  const c = frameCenter(t)
  return outlinePoints(kindOf(t), t.w, t.h).map((p) => rotate({ x: t.x + p.x, y: t.y + p.y }, c, t.rot ?? 0))
}

/** Smaller than this on screen, an item has no room for picking a spot on its edge. */
export const MIN_EDGE_PX = 30

/** A point inside an item as an anchor. */
export const anchorInside = (t: BindTarget, p: Vec): Anchor => {
  const l = toLocal(t, p)
  const f = (v: number) => Math.min(1, Math.max(0, v))
  return { x: f((l.x - t.x) / (t.w || 1)), y: f((l.y - t.y) / (t.h || 1)) }
}

/**
 * How an arrow end dropped at world point `p` attaches to `t`, or null when it
 * is too far away. `px` is one screen pixel in world units, so it feels the
 * same at every zoom; `reach` is how close counts, in pixels.
 */
export const attachTo = (t: Item & BindTarget, p: Vec, px: number, reach: number, inside = false): (Attach & { within: boolean }) | null => {
  const l = toLocal(t, p)
  const q = { x: l.x - t.x, y: l.y - t.y }
  const kind = kindOf(t)
  const within = pointInPolygon(q, outlinePoints(kind, t.w, t.h))
  if (within && inside) return { id: t.id, mode: 'inside', at: anchorInside(t, p), point: p, side: -1, within }
  const near = nearestOnOutline(kind, t.w, t.h, q)
  const d = near.d / px
  if (!within && d > reach) return null
  const small = Math.min(t.w, t.h) / px
  // Leave a comfortable middle to aim at, however small the item.
  if (small < MIN_EDGE_PX || (within && d > Math.min(reach * 0.75, small * 0.2))) return { id: t.id, mode: 'item', at: null, point: frameCenter(t), side: -1, within }
  const mids = Object.values(SIDES)
  let side = -1
  let best = Math.min(reach * 1.15, small * 0.3) * px
  const here = rotate({ x: t.x + near.p.x, y: t.y + near.p.y }, frameCenter(t), t.rot ?? 0)
  mids.forEach((at, i) => {
    const m = edgePoint(t, at).p
    const dm = Math.hypot(m.x - here.x, m.y - here.y)
    if (dm < best) {
      best = dm
      side = i
    }
  })
  const at = side >= 0 ? mids[side] : { x: near.p.x / t.w, y: near.p.y / t.h, edge: true }
  return { id: t.id, mode: 'edge', at, point: side >= 0 ? edgePoint(t, at).p : here, side, within }
}

/** An anchor from what an agent says: a side name, or fractions of the item's box. On the outline counts as the edge. */
export const readAnchor = (t: BindTarget, v: string | { x: number; y: number }): Anchor => {
  if (typeof v === 'string') return SIDES[v as keyof typeof SIDES]
  const near = nearestOnOutline(kindOf(t), t.w, t.h, { x: v.x * t.w, y: v.y * t.h })
  return near.d <= 0.02 * Math.min(t.w, t.h) ? { x: v.x, y: v.y, edge: true } : { x: v.x, y: v.y }
}

/** The other way round, for telling an agent. */
export const describeAnchor = (at: Anchor): string | { x: number; y: number } => {
  const r = (n: number) => Math.round(n * 1000) / 1000
  if (at.edge) for (const [name, s] of Object.entries(SIDES)) if (r(s.x) === r(at.x) && r(s.y) === r(at.y)) return name
  return { x: r(at.x), y: r(at.y) }
}
