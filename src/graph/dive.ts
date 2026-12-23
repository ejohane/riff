/**
 * The arithmetic of an endless zoom. Pure.
 *
 * One thing is at the centre at full size. What it connects to sits in a ring
 * around it, smaller by K, and each of those has its own ring, smaller by K
 * again. Zoom towards one and, when it is big enough, it becomes the centre
 * and the numbers start over: the camera is rewritten in the new centre's
 * units so not a pixel moves. Zoom therefore never runs out of digits, and
 * going round in circles is fine.
 */
import type { Vec } from '../core/geom'

/** Size of a card at the centre, in the centre's own units. */
export const CARD = { w: 420, h: 280 }
/** How much smaller each step out is. */
export const K = 0.3
/** Most things in a ring; the rest are a click away. */
export const RING = 14

/** Screen point = (p + c) * z, with p in the centre's units. */
export interface Cam {
  x: number
  y: number
  z: number
}

export const toScreen = (c: Cam, p: Vec): Vec => ({ x: (p.x + c.x) * c.z, y: (p.y + c.y) * c.z })
export const fromScreen = (c: Cam, s: Vec): Vec => ({ x: s.x / c.z - c.x, y: s.y / c.z - c.y })

/** The same view, in the units of the thing at `at` (one step further in). */
export const inward = (c: Cam, at: Vec): Cam => ({ x: (at.x + c.x) / K, y: (at.y + c.y) / K, z: c.z * K })
/** The same view, in the units of the thing this one sits around (`at` is where it sits). */
export const outward = (c: Cam, at: Vec): Cam => ({ x: c.x * K - at.x, y: c.y * K - at.y, z: c.z / K })

export interface Shape {
  rx: number
  ry: number
}
/** A wide ring for a wide window, a tall one for a phone. */
export const ringShape = (vw: number, vh: number): Shape => (vw >= vh ? { rx: 450, ry: 292 } : { rx: 292, ry: 450 })

/** The camera that shows the centre and its whole ring. */
export const fitCam = (vw: number, vh: number, s = ringShape(vw, vh), chrome = 56): Cam => {
  const w = 2 * (s.rx + (CARD.w * K) / 2) + 40
  const h = 2 * (s.ry + (CARD.h * K) / 2) + 40
  const z = Math.min(vw / w, Math.max(1, vh - chrome) / h)
  return { x: vw / 2 / z, y: (vh + chrome) / 2 / z, z }
}

/**
 * Where a ring's things sit: evenly along an ellipse, by distance and not by
 * angle, so the flat sides don't bunch up. `back` is the direction you came
 * from: the first thing in the ring (the way back) goes there.
 */
export const ringSpots = (n: number, s: Shape, back?: Vec): Vec[] => {
  if (!n) return []
  const STEPS = 720
  const at = (i: number): Vec => ({ x: s.rx * Math.cos((i / STEPS) * 2 * Math.PI), y: s.ry * Math.sin((i / STEPS) * 2 * Math.PI) })
  const len = [0]
  for (let i = 1; i <= STEPS; i++) {
    const a = at(i - 1)
    const b = at(i)
    len.push(len[i - 1] + Math.hypot(b.x - a.x, b.y - a.y))
  }
  const total = len[STEPS]
  // Starts at the top, or towards where you came from.
  const dir = back && Math.hypot(back.x, back.y) > 1e-9 ? back : { x: 0, y: -1 }
  const start = len[Math.round((((Math.atan2(dir.y / s.ry, dir.x / s.rx) / (2 * Math.PI)) % 1) + 1) * STEPS) % STEPS]
  return Array.from({ length: n }, (_, i) => {
    const d = (start + (i / n) * total) % total
    let lo = 0
    let hi = STEPS
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1
      len[m] <= d ? (lo = m) : (hi = m)
    }
    return at(lo + (d - len[lo]) / (len[hi] - len[lo] || 1))
  })
}

/** Where a line from the centre card to a ring card starts and ends: at their edges, a little apart. */
export const spoke = (to: Vec): { a: Vec; b: Vec } => {
  const edge = (w: number, h: number) => Math.min(w / 2 / Math.max(1e-9, Math.abs(to.x)), h / 2 / Math.max(1e-9, Math.abs(to.y)))
  const t0 = edge(CARD.w + 14, CARD.h + 14)
  const t1 = 1 - edge(CARD.w * K + 12, CARD.h * K + 12)
  return { a: { x: to.x * t0, y: to.y * t0 }, b: { x: to.x * t1, y: to.y * t1 } }
}
