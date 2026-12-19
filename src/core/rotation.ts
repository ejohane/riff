import type { Box, Vec } from './geom'

export interface Frame extends Box {
  rot?: number
}

export const rotate = (p: Vec, c: Vec, a: number): Vec => {
  if (!a) return { x: p.x, y: p.y }
  const s = Math.sin(a)
  const k = Math.cos(a)
  const dx = p.x - c.x
  const dy = p.y - c.y
  return { x: c.x + dx * k - dy * s, y: c.y + dx * s + dy * k }
}

export const frameCenter = (f: Box): Vec => ({ x: f.x + f.w / 2, y: f.y + f.h / 2 })

/** The four corners of a (possibly rotated) frame in world space, clockwise from top-left. */
export const frameCorners = (f: Frame): Vec[] => {
  const c = frameCenter(f)
  const pts = [
    { x: f.x, y: f.y },
    { x: f.x + f.w, y: f.y },
    { x: f.x + f.w, y: f.y + f.h },
    { x: f.x, y: f.y + f.h },
  ]
  return f.rot ? pts.map((p) => rotate(p, c, f.rot!)) : pts
}

/** Axis-aligned bounds of a rotated frame. Used for culling, snapping and selection bounds. */
export const frameAABB = (f: Frame): Box => {
  if (!f.rot) return { x: f.x, y: f.y, w: f.w, h: f.h }
  const cs = frameCorners(f)
  const xs = cs.map((p) => p.x)
  const ys = cs.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/** A world point in the frame's own unrotated space (same origin as the world). */
export const toLocal = (f: Frame, p: Vec): Vec => (f.rot ? rotate(p, frameCenter(f), -f.rot) : p)
export const toWorld = (f: Frame, p: Vec): Vec => (f.rot ? rotate(p, frameCenter(f), f.rot) : p)

/** Snap an angle to 15 degree steps. */
export const snapRotation = (a: number) => Math.round(a / (Math.PI / 12)) * (Math.PI / 12)

export const normalizeAngle = (a: number) => {
  const t = Math.PI * 2
  return ((a % t) + t) % t
}
