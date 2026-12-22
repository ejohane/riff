import type { Box, Vec } from './geom'

/** An elbow arrow's corners between its two ends, and which segment can be dragged. */
export interface ElbowPath {
  pts: Vec[]
  /** Index of the draggable segment's first point in [a, ...pts, b]; -1 when there is none. */
  grip: number
  /** How far that segment really is from where Riff would put it (the wish in `bend`, kept off the items). */
  bend: number
}

/** One end of an elbow: the places it can leave from, each with the way out. */
export interface ElbowEnd {
  options: { p: Vec; d: Vec }[]
  /** The item it is attached to, to go around. */
  box?: Box
  /** May slide a little along its side so a nearly straight arrow is straight. */
  slide?: boolean
}

export const DIRS: Vec[] = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]

const EPS = 1e-6

/** Drop repeated points and corners that aren't corners. Null when the path doubles back on itself. */
const simplify = (pts: Vec[]): Vec[] | null => {
  const out: Vec[] = []
  for (const p of pts) {
    const q = out[out.length - 1]
    if (q && Math.abs(p.x - q.x) < EPS && Math.abs(p.y - q.y) < EPS) continue
    const o = out[out.length - 2]
    if (o && q) {
      const sameX = Math.abs(o.x - q.x) < EPS && Math.abs(q.x - p.x) < EPS
      const sameY = Math.abs(o.y - q.y) < EPS && Math.abs(q.y - p.y) < EPS
      if (sameX || sameY) {
        if ((q.x - o.x) * (p.x - q.x) + (q.y - o.y) * (p.y - q.y) < 0) return null
        out.pop()
      }
    }
    out.push(p)
  }
  return out.length > 1 ? out : null
}

/** Does an upright or level segment pass through the inside of a box grown by `pad`? */
const crosses = (p: Vec, q: Vec, b: Box, pad: number) =>
  Math.max(p.x, q.x) > b.x - pad + EPS &&
  Math.min(p.x, q.x) < b.x + b.w + pad - EPS &&
  Math.max(p.y, q.y) > b.y - pad + EPS &&
  Math.min(p.y, q.y) < b.y + b.h + pad - EPS

const along = (p: Vec, q: Vec, d: Vec) => (q.x - p.x) * d.x + (q.y - p.y) * d.y

/**
 * The tidiest right-angled way between two ends: leaves and arrives square to
 * the sides, goes around the items instead of through them, and prefers sides
 * that face each other, few corners and a short way, in that order. Every
 * sensible route is tried, which is cheap: there are at most a few hundred.
 */
export const routeElbow = (A: ElbowEnd, B: ElbowEnd, stub: number, gap: number, bend = 0) => {
  let best: { pts: Vec[]; cost: number; da: Vec; db: Vec } | null = null
  const corner = stub * 2 + gap
  const boxes = [A.box, B.box].filter((b): b is Box => !!b)
  const stubA = A.box ? stub : 0
  const stubB = B.box ? stub : 0

  // Lines worth running along: just outside each item, and halfway between.
  const lanes = (axis: 'x' | 'y', a: number, b: number) => {
    const size = axis === 'x' ? 'w' : 'h'
    const out = [(a + b) / 2]
    for (const k of boxes) out.push(k[axis] - gap - stub, k[axis] + k[size] + gap + stub)
    if (boxes.length === 2) {
      const [s, t] = boxes[0][axis] < boxes[1][axis] ? boxes : [boxes[1], boxes[0]]
      out.push((s[axis] + s[size] + t[axis]) / 2)
    }
    return out
  }

  const consider = (raw: Vec[], da: Vec, db: Vec, extra: number) => {
    const pts = simplify(raw)
    if (!pts) return
    const n = pts.length
    if (along(pts[0], pts[1], da) <= EPS || along(pts[n - 1], pts[n - 2], db) <= EPS) return
    let cost = (n - 2) * corner + extra
    for (let i = 1; i < n; i++) {
      cost += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y)
      const end = i === 1 || i === n - 1
      for (const b of boxes) {
        if (crosses(pts[i - 1], pts[i], b, 0)) cost += corner * 1000
        else if (!end && crosses(pts[i - 1], pts[i], b, gap)) cost += corner * 4
      }
    }
    if (!best || cost < best.cost - EPS) best = { pts, cost, da, db }
  }

  const mid = (e: ElbowEnd) => (e.box ? { x: e.box.x + e.box.w / 2, y: e.box.y + e.box.h / 2 } : e.options[0].p)
  const ca = mid(A)
  const cb = mid(B)
  const wide = Math.abs(cb.x - ca.x) >= Math.abs(cb.y - ca.y)
  for (const { p: a, d: da } of A.options) {
    for (const { p: b, d: db } of B.options) {
      const facing = da.x === -db.x && da.y === -db.y
      const extra = (facing ? 0 : corner * 1.6) + ((da.x !== 0) === wide ? 0 : corner * 0.4)
      if (facing) {
        // Nearly in line: slide along the sides and go straight.
        const k = da.x ? 'y' : 'x'
        const side = da.x ? 'h' : 'w'
        const off = Math.abs(a[k] - b[k])
        const room = Math.min(A.slide ? A.box![side] : Infinity, B.slide ? B.box![side] : Infinity) * 0.15
        if (off > EPS && Number.isFinite(room) && off <= room) {
          const at = A.slide && B.slide ? (a[k] + b[k]) / 2 : A.slide ? b[k] : a[k]
          consider([{ ...a, [k]: at }, { ...b, [k]: at }], da, db, extra)
        }
      }
      const a1 = { x: a.x + da.x * stubA, y: a.y + da.y * stubA }
      const b1 = { x: b.x + db.x * stubB, y: b.y + db.y * stubB }
      // Of routes that cost the same the first one stays, so halfway between comes first.
      const xs = lanes('x', a.x, b.x)
      const ys = lanes('y', a.y, b.y)
      for (const x of xs) consider([a, a1, { x, y: a1.y }, { x, y: b1.y }, b1, b], da, db, extra)
      for (const y of ys) consider([a, a1, { x: a1.x, y }, { x: b1.x, y }, b1, b], da, db, extra)
      consider([a, a1, { x: b1.x, y: a1.y }, b1, b], da, db, extra)
      consider([a, a1, { x: a1.x, y: b1.y }, b1, b], da, db, extra)
    }
  }
  const tidy = () => !!best && best.cost < corner * 1000
  // Boxed in: go around an item and back, one lane each way.
  for (const { p: a, d: da } of tidy() ? [] : A.options) {
    for (const { p: b, d: db } of B.options) {
      const extra = 0
      const a1 = { x: a.x + da.x * stubA, y: a.y + da.y * stubA }
      const b1 = { x: b.x + db.x * stubB, y: b.y + db.y * stubB }
      const xs = lanes('x', a.x, b.x)
      const ys = lanes('y', a.y, b.y)
      for (const x of xs)
        for (const y of ys) {
          consider([a, a1, { x, y: a1.y }, { x, y }, { x: b1.x, y }, b1, b], da, db, extra)
          consider([a, a1, { x: a1.x, y }, { x, y }, { x, y: b1.y }, b1, b], da, db, extra)
        }
    }
  }
  if (!best) return null
  const { pts, da, db } = best as { pts: Vec[]; da: Vec; db: Vec }

  // The middle segment can be dragged sideways; of two in the middle, the longer.
  const n = pts.length
  const len = (i: number) => Math.abs(pts[i + 1].x - pts[i].x) + Math.abs(pts[i + 1].y - pts[i].y)
  let grip = n < 4 ? -1 : Math.floor((n - 2) / 2)
  if (grip > 0 && n % 2 && len(grip + 1) > len(grip)) grip++
  const axis: 'x' | 'y' = grip > 0 && Math.abs(pts[grip].x - pts[grip + 1].x) > EPS ? 'y' : 'x'
  let moved = 0
  if (grip > 0 && bend) {
    // Next to an end it has to stay out in front of the item that end is on.
    let lo = -Infinity
    let hi = Infinity
    const keep = (p: Vec, d: Vec, s: number) => {
      if (d[axis] > 0) lo = Math.max(lo, p[axis] + s)
      else if (d[axis] < 0) hi = Math.min(hi, p[axis] - s)
    }
    if (grip === 1 && A.box) keep(pts[0], da, stubA)
    if (grip === n - 3 && B.box) keep(pts[n - 1], db, stubB)
    const at = pts[grip][axis]
    if (lo <= hi) moved = Math.min(hi, Math.max(lo, at + bend)) - at
    pts[grip] = { ...pts[grip], [axis]: at + moved }
    pts[grip + 1] = { ...pts[grip + 1], [axis]: at + moved }
  }
  return { a: pts[0], b: pts[n - 1], axis, path: { pts: pts.slice(1, -1), grip, bend: moved } }
}
