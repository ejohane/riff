import { DIRS, routeElbow, type ElbowEnd, type ElbowPath } from './elbow'
import { boxContainsBox, type Box, type Vec } from './geom'
import { frameAABB, frameCenter, rotate } from './rotation'
import { outlinePoints, outlineScale, type ShapeKind } from './shapes'

export type { ShapeKind } from './shapes'

export type ArrowRoute = 'straight' | 'curve' | 'elbow'

/** The minimum an arrow needs to know about a shape it is attached to. */
export interface BindTarget extends Box {
  id?: string
  type: string
  kind?: ShapeKind
  rot?: number
}

/**
 * A chosen spot on the item an arrow end is attached to, as fractions of its
 * box (0..1), so it stays put when the item moves, turns or is resized.
 * `edge`: on the outline, and the arrow stops just outside it. Otherwise the
 * arrow runs into the item, right up to the spot. An attached end without an
 * anchor belongs to the item as a whole, and Riff picks the best side.
 */
export interface Anchor {
  x: number
  y: number
  edge?: boolean
}

/** Space between an outline and the end of an arrow, for stroke `size` made at unit `u`. */
export const gapFor = (size: number, u = 1) => 4 * u + 0.8 * size

/** Where a ray from the centre of `t` towards `toward` crosses the outline, `gap` further out. */
export const clipToOutline = (t: BindTarget, toward: Vec, gap = 6): Vec => {
  const c = frameCenter(t)
  const local = t.rot ? rotate(toward, c, -t.rot) : toward
  const dx = local.x - c.x
  const dy = local.y - c.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return c
  const k = outlineScale(kindOf(t), t.w, t.h, dx, dy)
  const s = Math.min(k + gap / len, 1)
  const p = { x: c.x + dx * s, y: c.y + dy * s }
  return t.rot ? rotate(p, c, t.rot) : p
}

export const kindOf = (t: BindTarget): ShapeKind | undefined => (t.type === 'shape' ? t.kind : undefined)

/** The outline point on the ray from the centre through an edge anchor, and which way is out. World coordinates. */
export const edgePoint = (t: BindTarget, at: Anchor): { p: Vec; n: Vec } => {
  const c = frameCenter(t)
  const kind = kindOf(t)
  let dx = (at.x - 0.5) * t.w
  let dy = (at.y - 0.5) * t.h
  if (Math.hypot(dx, dy) < 1e-9) dx = t.w / 2 || 1
  const k = outlineScale(kind, t.w, t.h, dx, dy)
  const q = { x: t.w / 2 + dx * k, y: t.h / 2 + dy * k }
  let n: Vec
  // The middle of a side faces straight out, also where it is a corner (a diamond's tip).
  if (Math.abs(at.x - 0.5) < 1e-3) n = { x: 0, y: Math.sign(dy) }
  else if (Math.abs(at.y - 0.5) < 1e-3) n = { x: Math.sign(dx), y: 0 }
  else {
    const near = nearestOnOutline(kind, t.w, t.h, q)
    n = near.n
  }
  const rot = t.rot ?? 0
  return { p: rotate({ x: t.x + q.x, y: t.y + q.y }, c, rot), n: rotate(n, { x: 0, y: 0 }, rot) }
}

/** The point of the outline closest to a local point, how far it is, and the outward normal there. */
export const nearestOnOutline = (kind: ShapeKind | undefined, w: number, h: number, p: Vec) => {
  const poly = outlinePoints(kind, w, h)
  let best = { p: poly[0], d: Infinity, n: { x: 0, y: -1 } }
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const l2 = dx * dx + dy * dy
    if (l2 < 1e-18) continue
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2))
    const q = { x: a.x + t * dx, y: a.y + t * dy }
    const d = Math.hypot(p.x - q.x, p.y - q.y)
    if (d >= best.d) continue
    const l = Math.sqrt(l2)
    let n = { x: dy / l, y: -dx / l }
    // Outlines may run either way round: out is away from the centre.
    if (n.x * (q.x - w / 2) + n.y * (q.y - h / 2) < 0) n = { x: -n.x, y: -n.y }
    best = { p: q, d, n }
  }
  return best
}

export interface ArrowInput {
  start: Vec
  end: Vec
  startTarget?: BindTarget
  endTarget?: BindTarget
  startAt?: Anchor | null
  endAt?: Anchor | null
  route?: ArrowRoute
  bend?: number
  size?: number
  /** Unit the arrow was drawn at (see unitFor): spacing scales with it. */
  u?: number
}

export interface ResolvedArrow {
  a: Vec
  b: Vec
  /** Elbow arrows: the axis the draggable segment slides along. */
  axis: 'x' | 'y'
  /** Elbow arrows: the way round. */
  path?: ElbowPath
}

/** The space between two boxes, or null when one holds the other. */
const spaceBetween = (s: Box, t: Box): number | null => {
  if (boxContainsBox(s, t) || boxContainsBox(t, s)) return null
  const dx = Math.max(s.x - (t.x + t.w), t.x - (s.x + s.w))
  const dy = Math.max(s.y - (t.y + t.h), t.y - (s.y + s.h))
  return Math.max(dx, dy)
}

/** Resolve an arrow's visible end points from its raw points, route and what it is attached to. */
export const resolveArrow = (input: ArrowInput): ResolvedArrow => {
  const { start, end, startTarget: st, endTarget: et, route = 'straight', bend = 0, size = 2.5, u = 1 } = input
  const startAt = st ? input.startAt : null
  const endAt = et ? input.endAt : null
  if (st && et && st.id === et.id && (!startAt || !endAt)) return { a: start, b: end, axis: 'x' }
  // Items close together leave less room: tighten up rather than overlap.
  let gap = gapFor(size, u)
  const space = st && et ? spaceBetween(frameAABB(st), frameAABB(et)) : null
  if (space !== null) gap = Math.min(gap, Math.max(0, space / 4))
  const place = (t: BindTarget | undefined, at: Anchor | null | undefined, raw: Vec) => {
    if (!t) return { p: raw, auto: false, n: null }
    if (!at) return { p: frameCenter(t), auto: true, n: null }
    if (!at.edge) return { p: rotate({ x: t.x + at.x * t.w, y: t.y + at.y * t.h }, frameCenter(t), t.rot ?? 0), auto: false, n: null }
    const e = edgePoint(t, at)
    return { p: { x: e.p.x + e.n.x * gap, y: e.p.y + e.n.y * gap }, auto: false, n: e.n }
  }
  const s = place(st, startAt, start)
  const e = place(et, endAt, end)
  if (route === 'elbow') {
    const elbowEnd = (x: typeof s, t: BindTarget | undefined): ElbowEnd => {
      if (x.auto) {
        const straightSides = !t!.rot && (kindOf(t!) === undefined || kindOf(t!) === 'rect')
        return {
          options: DIRS.map((d) => {
            const c = frameCenter(t!)
            const far = t!.w + t!.h + gap * 2
            return { p: clipToOutline(t!, { x: c.x + d.x * far, y: c.y + d.y * far }, gap), d }
          }),
          box: frameAABB(t!),
          slide: straightSides,
        }
      }
      if (x.n) return { options: [{ p: x.p, d: Math.abs(x.n.x) >= Math.abs(x.n.y) ? { x: Math.sign(x.n.x), y: 0 } : { x: 0, y: Math.sign(x.n.y) } }], box: frameAABB(t!) }
      return { options: DIRS.map((d) => ({ p: x.p, d })) }
    }
    const stub = space === null ? 20 * u + size : Math.min(20 * u + size, Math.max(space / 2 - gap, 2 * u))
    const r = routeElbow(elbowEnd(s, st), elbowEnd(e, et), stub, gap, bend)
    if (r) return r
    return { a: s.p, b: e.p, axis: 'x' }
  }
  const aim = route === 'curve' && bend ? curveControl(s.p, e.p, bend) : null
  const a = s.auto ? clipToOutline(st!, aim ?? e.p, gap) : s.p
  const b = e.auto ? clipToOutline(et!, aim ?? s.p, gap) : e.p
  // Overlapping items leave nothing to draw between them: join their centres instead.
  if (space !== null && space <= 0 && (b.x - a.x) * (e.p.x - s.p.x) + (b.y - a.y) * (e.p.y - s.p.y) <= 0) return { a: s.p, b: e.p, axis: 'x' }
  return { a, b, axis: 'x' }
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
  path?: ElbowPath | null
  u?: number
}

/** The stored fields of an arrow that decide its shape. */
export const arrowShape = (ar: { a: Vec; b: Vec; route?: ArrowRoute; bend?: number; axis?: 'x' | 'y'; path?: ElbowPath | null; u?: number }): ArrowShape => ({
  a: ar.a,
  b: ar.b,
  route: ar.route ?? 'straight',
  bend: ar.bend ?? 0,
  axis: ar.axis ?? 'x',
  path: ar.path,
  u: ar.u,
})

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
  /** Is there anything to drag there? An elbow with one corner has no middle segment. */
  bendable: boolean
}

/** Path data through right-angled corners, each softened a little. */
const roundedPath = (pts: Vec[], r: number) => {
  let d = `M${pts[0].x},${pts[0].y}`
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, c, n] = [pts[i - 1], pts[i], pts[i + 1]]
    const l1 = Math.hypot(c.x - p.x, c.y - p.y)
    const l2 = Math.hypot(n.x - c.x, n.y - c.y)
    const k = Math.min(r, l1 / 2, l2 / 2)
    d += ` L${c.x + ((p.x - c.x) / l1) * k},${c.y + ((p.y - c.y) / l1) * k} Q${c.x},${c.y} ${c.x + ((n.x - c.x) / l2) * k},${c.y + ((n.y - c.y) / l2) * k}`
  }
  const e = pts[pts.length - 1]
  return `${d} L${e.x},${e.y}`
}

const halfway = (pts: Vec[]): Vec => {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y))
  let left = lens.reduce((x, y) => x + y, 0) / 2
  for (let i = 0; i < lens.length; i++) {
    if (left <= lens[i] && lens[i]) {
      const t = left / lens[i]
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t }
    }
    left -= lens[i]
  }
  return pts[0]
}

export const arrowGeometry = ({ a, b, route, bend, axis, path, u = 1 }: ArrowShape): ArrowGeometry => {
  if (route === 'elbow') {
    let pts: Vec[]
    if (path) pts = [a, ...path.pts, b]
    else if (axis === 'x') {
      // Saved before elbows knew their way round shapes.
      const mx = (a.x + b.x) / 2 + bend
      pts = [a, { x: mx, y: a.y }, { x: mx, y: b.y }, b]
    } else {
      const my = (a.y + b.y) / 2 + bend
      pts = [a, { x: a.x, y: my }, { x: b.x, y: my }, b]
    }
    const grip = path ? path.grip : 1
    const g0 = pts[grip]
    const g1 = pts[grip + 1]
    // Drop zero-length segments so heads point the right way.
    pts = pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) > 0.02 * u)
    if (pts.length < 2) pts = [a, b]
    const mid = grip > 0 && g1 ? { x: (g0.x + g1.x) / 2, y: (g0.y + g1.y) / 2 } : halfway(pts)
    return { d: roundedPath(pts, 8 * u), samples: pts, startFrom: pts[1], endFrom: pts[pts.length - 2], mid, bendable: grip > 0 }
  }
  if (route === 'curve' && bend) {
    const c = curveControl(a, b, bend)
    const samples: Vec[] = []
    for (let i = 0; i <= 24; i++) {
      const t = i / 24
      const u = 1 - t
      samples.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y })
    }
    return { d: `M${a.x},${a.y} Q${c.x},${c.y} ${b.x},${b.y}`, samples, startFrom: samples[2], endFrom: samples[22], mid: samples[12], bendable: true }
  }
  return { d: `M${a.x},${a.y} L${b.x},${b.y}`, samples: [a, b], startFrom: b, endFrom: a, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, bendable: true }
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

/** How far a curved arrow bows out before anyone has bent it. */
export const defaultBend = (a: Vec, b: Vec) => {
  const k = 0.18 * Math.hypot(b.x - a.x, b.y - a.y)
  // Always bow upwards, whichever way the arrow points.
  return b.x >= a.x ? -k : k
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
export const arrowHeadSvg = (head: ArrowHead, from: Vec, tip: Vec, size: number, color: string, u = 1): string => {
  if (head === 'none') return ''
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x)
  const len = 9 * u + size * 2.6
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
      const r = 2.5 * u + size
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
export const headInset = (head: ArrowHead, size: number, u = 1) => (head === 'triangle' || head === 'diamond' ? 4 * u + size : head === 'dot' ? 2.5 * u + size : 0)

export const dashArray = (dash: string | undefined, size: number) =>
  dash === 'dashed' ? `${size * 3.2} ${size * 2.6}` : dash === 'dotted' ? `0 ${size * 2.4}` : ''
