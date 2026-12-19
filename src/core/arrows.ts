import type { Box, Vec } from './geom'
import { frameCenter, rotate } from './rotation'
import { outlineScale, type ShapeKind } from './shapes'

export type { ShapeKind } from './shapes'

export type ArrowRoute = 'straight' | 'curve' | 'elbow'

/** The minimum an arrow needs to know about a shape it is attached to. */
export interface BindTarget extends Box {
  type: string
  kind?: ShapeKind
  rot?: number
}

const GAP = 6

/**
 * Where a ray from the centre of `t` towards `toward` leaves the shape's
 * outline, pushed out by a small gap so the arrowhead doesn't touch it.
 * Works for rotated shapes by doing the maths in the shape's own frame.
 */
export const clipToOutline = (t: BindTarget, toward: Vec): Vec => {
  const c = frameCenter(t)
  const local = t.rot ? rotate(toward, c, -t.rot) : toward
  const dx = local.x - c.x
  const dy = local.y - c.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return c
  const k = outlineScale(t.type === 'shape' ? t.kind : undefined, t.w, t.h, dx, dy)
  const s = Math.min(k + GAP / len, 1)
  const p = { x: c.x + dx * s, y: c.y + dy * s }
  return t.rot ? rotate(p, c, t.rot) : p
}

/** Midpoint of the side of `t` facing `dir` along one axis, plus the gap. Used by elbow arrows. */
const sidePoint = (t: BindTarget, axis: 'x' | 'y', sign: number): Vec => {
  const c = frameCenter(t)
  if (axis === 'x') return { x: c.x + sign * (t.w / 2 + GAP), y: c.y }
  return { x: c.x, y: c.y + sign * (t.h / 2 + GAP) }
}

export interface ArrowInput {
  start: Vec
  end: Vec
  startTarget?: BindTarget
  endTarget?: BindTarget
  route?: ArrowRoute
  bend?: number
}

export interface ResolvedArrow {
  a: Vec
  b: Vec
  /** Elbow arrows: which axis the first and last segments run along. */
  axis: 'x' | 'y'
}

/** Resolve an arrow's visible end points from its raw points, route and the shapes it is bound to. */
export const resolveArrow = ({ start, end, startTarget, endTarget, route = 'straight', bend = 0 }: ArrowInput): ResolvedArrow => {
  const sAnchor = startTarget ? frameCenter(startTarget) : start
  const eAnchor = endTarget ? frameCenter(endTarget) : end
  if (startTarget && endTarget && startTarget === endTarget) return { a: start, b: end, axis: 'x' }
  if (route === 'elbow') {
    const dx = eAnchor.x - sAnchor.x
    const dy = eAnchor.y - sAnchor.y
    const axis: 'x' | 'y' = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'
    const sign = axis === 'x' ? Math.sign(dx) || 1 : Math.sign(dy) || 1
    const a = startTarget ? sidePoint(startTarget, axis, sign) : start
    const b = endTarget ? sidePoint(endTarget, axis, -sign) : end
    return { a, b, axis }
  }
  if (route === 'curve' && bend) {
    const ctrl = curveControl(sAnchor, eAnchor, bend)
    return {
      a: startTarget ? clipToOutline(startTarget, ctrl) : start,
      b: endTarget ? clipToOutline(endTarget, ctrl) : end,
      axis: 'x',
    }
  }
  return {
    a: startTarget ? clipToOutline(startTarget, eAnchor) : start,
    b: endTarget ? clipToOutline(endTarget, sAnchor) : end,
    axis: 'x',
  }
}

/** Quadratic control point whose curve passes `bend` px to the left of the chord's midpoint. */
export const curveControl = (a: Vec, b: Vec, bend: number): Vec => {
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
  const nx = -(b.y - a.y) / len
  const ny = (b.x - a.x) / len
  return { x: mx + nx * bend * 2, y: my + ny * bend * 2 }
}

export interface ArrowShape {
  a: Vec
  b: Vec
  route: ArrowRoute
  bend: number
  axis: 'x' | 'y'
}

export interface ArrowGeometry {
  /** SVG path data in world coordinates. */
  d: string
  /** A polyline along the arrow, for hit testing and bounds. */
  samples: Vec[]
  /** Points the heads aim from: a point just before each end along the path. */
  startFrom: Vec
  endFrom: Vec
  /** Where the label and the bend handle sit. */
  mid: Vec
}

export const arrowGeometry = ({ a, b, route, bend, axis }: ArrowShape): ArrowGeometry => {
  if (route === 'elbow') {
    let pts: Vec[]
    if (axis === 'x') {
      const mx = (a.x + b.x) / 2 + bend
      pts = [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b]
    } else {
      const my = (a.y + b.y) / 2 + bend
      pts = [a, { x: a.x, y: my }, { x: b.x, y: my }, b]
    }
    // Drop zero-length segments so heads point the right way.
    pts = pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) > 0.5)
    if (pts.length < 2) pts = [a, b]
    const d = 'M' + pts.map((p) => `${p.x},${p.y}`).join(' L')
    const mid = { x: (pts[1].x + pts[pts.length - 2].x) / 2, y: (pts[1].y + pts[pts.length - 2].y) / 2 }
    return { d, samples: pts, startFrom: pts[1], endFrom: pts[pts.length - 2], mid: pts.length === 2 ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : mid }
  }
  if (route === 'curve' && bend) {
    const c = curveControl(a, b, bend)
    const samples: Vec[] = []
    for (let i = 0; i <= 24; i++) {
      const t = i / 24
      const u = 1 - t
      samples.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y })
    }
    return { d: `M${a.x},${a.y} Q${c.x},${c.y} ${b.x},${b.y}`, samples, startFrom: samples[2], endFrom: samples[22], mid: samples[12] }
  }
  return { d: `M${a.x},${a.y} L${b.x},${b.y}`, samples: [a, b], startFrom: b, endFrom: a, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
}

export const ARROW_PAD = 24

export const arrowFrame = (samples: Vec[]): Box => {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const p of samples) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { x: minX - ARROW_PAD, y: minY - ARROW_PAD, w: maxX - minX + ARROW_PAD * 2, h: maxY - minY + ARROW_PAD * 2 }
}

/** Snap the direction from `from` to `to` to 15 degree steps (Shift while drawing). */
export const snapAngle = (from: Vec, to: Vec): Vec => {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy)
  const step = Math.PI / 12
  const a = Math.round(Math.atan2(dy, dx) / step) * step
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len }
}

export type ArrowHead = 'none' | 'arrow' | 'triangle' | 'dot' | 'bar' | 'diamond'

/** SVG for an arrowhead at `tip`, pointing away from `from`. */
export const arrowHeadSvg = (head: ArrowHead, from: Vec, tip: Vec, size: number, color: string): string => {
  if (head === 'none') return ''
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x)
  const len = 9 + size * 2.6
  const at = (d: number, off: number) => ({
    x: tip.x - Math.cos(ang) * d - Math.sin(ang) * off,
    y: tip.y - Math.sin(ang) * d + Math.cos(ang) * off,
  })
  const pts = (ps: Vec[]) => ps.map((p) => `${p.x},${p.y}`).join(' ')
  switch (head) {
    case 'arrow': {
      const w = len * 0.48
      return `<polyline points="${pts([at(len, -w), tip, at(len, w)])}" fill="none"/>`
    }
    case 'triangle': {
      const w = len * 0.45
      return `<polygon points="${pts([at(len, -w), tip, at(len, w)])}" fill="${color}"/>`
    }
    case 'diamond': {
      const w = len * 0.35
      return `<polygon points="${pts([tip, at(len * 0.6, -w), at(len * 1.2, 0), at(len * 0.6, w)])}" fill="${color}"/>`
    }
    case 'dot': {
      const r = 2.5 + size
      const c = at(r, 0)
      return `<circle cx="${c.x}" cy="${c.y}" r="${r}" fill="${color}"/>`
    }
    case 'bar': {
      const w = len * 0.5
      return `<polyline points="${pts([at(0, -w), at(0, w)])}" fill="none"/>`
    }
  }
}

/** How far the line should stop short of the tip so it doesn't poke through a filled head. */
export const headInset = (head: ArrowHead, size: number) => (head === 'triangle' || head === 'diamond' ? 4 + size : head === 'dot' ? 2.5 + size : 0)

export const dashArray = (dash: string | undefined, size: number) =>
  dash === 'dashed' ? `${size * 3.2} ${size * 2.6}` : dash === 'dotted' ? `0 ${size * 2.4}` : ''
