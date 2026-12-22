import type { Vec } from './geom'

export type ShapeKind = 'rect' | 'ellipse' | 'diamond' | 'triangle' | 'hexagon' | 'parallelogram' | 'cylinder' | 'pill'

export const SHAPE_KINDS: { kind: ShapeKind; label: string; key?: string }[] = [
  { kind: 'rect', label: 'Box', key: 'R' },
  { kind: 'ellipse', label: 'Ellipse', key: 'O' },
  { kind: 'diamond', label: 'Diamond', key: 'G' },
  { kind: 'pill', label: 'Rounded (start / end)' },
  { kind: 'triangle', label: 'Triangle' },
  { kind: 'hexagon', label: 'Hexagon' },
  { kind: 'parallelogram', label: 'Parallelogram (input / output)' },
  { kind: 'cylinder', label: 'Cylinder (database)' },
]

/**
 * Polygon outlines in local coordinates (0..w, 0..h) for the straight-edged
 * kinds. Used for drawing, hit testing and clipping arrows to the outline.
 */
export const shapePolygon = (kind: ShapeKind, w: number, h: number): Vec[] | null => {
  switch (kind) {
    case 'diamond':
      return [{ x: w / 2, y: 0 }, { x: w, y: h / 2 }, { x: w / 2, y: h }, { x: 0, y: h / 2 }]
    case 'triangle':
      return [{ x: w / 2, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
    case 'hexagon': {
      const k = Math.min(w * 0.25, h * 0.5)
      return [{ x: k, y: 0 }, { x: w - k, y: 0 }, { x: w, y: h / 2 }, { x: w - k, y: h }, { x: k, y: h }, { x: 0, y: h / 2 }]
    }
    case 'parallelogram': {
      const k = Math.min(w * 0.2, h * 0.6)
      return [{ x: k, y: 0 }, { x: w, y: 0 }, { x: w - k, y: h }, { x: 0, y: h }]
    }
    default:
      return null
  }
}

export const pointInPolygon = (p: Vec, poly: Vec[]) => {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]
    const b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/** Is a local point inside the shape (with tolerance for thin outlines)? */
export const pointInShape = (kind: ShapeKind, w: number, h: number, p: Vec, tol = 0): boolean => {
  if (kind === 'ellipse') {
    const rx = w / 2 + tol
    const ry = h / 2 + tol
    return ((p.x - w / 2) / rx) ** 2 + ((p.y - h / 2) / ry) ** 2 <= 1
  }
  const poly = shapePolygon(kind, w, h)
  if (poly) {
    if (pointInPolygon(p, poly)) return true
    if (!tol) return false
    // Near an edge counts too.
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]
      const b = poly[(i + 1) % poly.length]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      if (Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= tol) return true
    }
    return false
  }
  return p.x >= -tol && p.y >= -tol && p.x <= w + tol && p.y <= h + tol
}

const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number, n: number): Vec[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / n
    return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry }
  })

/**
 * The outline of any kind as a closed polygon in local coordinates, round
 * parts included. Items that aren't shapes (no kind) are plain boxes. Used
 * for finding where on an edge an arrow attaches, and for highlighting it.
 */
export const outlinePoints = (kind: ShapeKind | undefined, w: number, h: number): Vec[] => {
  const PI = Math.PI
  if (kind === 'ellipse') return arc(w / 2, h / 2, w / 2, h / 2, 0, 2 * PI, 64).slice(0, 64)
  if (kind === 'pill') {
    const r = Math.min(w, h) / 2
    return w >= h
      ? [...arc(r, r, r, r, PI / 2, (3 * PI) / 2, 24), ...arc(w - r, r, r, r, -PI / 2, PI / 2, 24)]
      : [...arc(r, r, r, r, -PI, 0, 24), ...arc(r, h - r, r, r, 0, PI, 24)]
  }
  if (kind === 'cylinder') {
    const ry = Math.min(h * 0.15, w * 0.25)
    return [...arc(w / 2, ry, w / 2, ry, -PI, 0, 24), ...arc(w / 2, h - ry, w / 2, ry, 0, PI, 24)]
  }
  return (kind && shapePolygon(kind, w, h)) || [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
}

/**
 * Distance from the centre to the outline along direction (dx, dy), as a
 * multiple of (dx, dy). Local frame centred on the shape.
 */
export const outlineScale = (kind: ShapeKind | undefined, w: number, h: number, dx: number, dy: number): number => {
  const rx = Math.max(w / 2, 1e-6)
  const ry = Math.max(h / 2, 1e-6)
  if (kind === 'ellipse') return 1 / Math.hypot(dx / rx, dy / ry)
  const poly = kind && kind !== 'rect' ? outlinePoints(kind, w, h) : null
  if (poly) {
    // Ray from the centre against each edge (centred coordinates).
    let best = Infinity
    for (let i = 0; i < poly.length; i++) {
      const a = { x: poly[i].x - w / 2, y: poly[i].y - h / 2 }
      const b = { x: poly[(i + 1) % poly.length].x - w / 2, y: poly[(i + 1) % poly.length].y - h / 2 }
      const ex = b.x - a.x
      const ey = b.y - a.y
      const den = dx * ey - dy * ex
      if (Math.abs(den) < 1e-12) continue
      const t = (a.x * ey - a.y * ex) / den
      const u = (a.x * dy - a.y * dx) / den
      if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, t)
    }
    if (best < Infinity) return best
  }
  return Math.min(Math.abs(dx) > 1e-9 ? rx / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? ry / Math.abs(dy) : Infinity)
}

/** SVG path for a shape outline in local coordinates, inset by half the stroke. */
export const shapePath = (kind: ShapeKind, w: number, h: number, inset: number): string => {
  const i = inset
  const W = Math.max(0, w - 2 * i)
  const H = Math.max(0, h - 2 * i)
  const poly = shapePolygon(kind, W, H)
  if (poly) return 'M' + poly.map((p) => `${p.x + i},${p.y + i}`).join(' L') + ' Z'
  if (kind === 'ellipse') {
    const rx = W / 2
    const ry = H / 2
    return `M${i},${i + ry} a${rx},${ry} 0 1,0 ${W},0 a${rx},${ry} 0 1,0 ${-W},0 Z`
  }
  if (kind === 'cylinder') {
    const ry = Math.min(H * 0.15, W * 0.25)
    return `M${i},${i + ry} a${W / 2},${ry} 0 1,0 ${W},0 a${W / 2},${ry} 0 1,0 ${-W},0 Z ` +
      `M${i},${i + ry} V${i + H - ry} a${W / 2},${ry} 0 0,0 ${W},0 V${i + ry}`
  }
  const r = kind === 'pill' ? Math.min(W, H) / 2 : Math.min(8, W / 4, H / 4)
  return `M${i + r},${i} H${i + W - r} A${r},${r} 0 0 1 ${i + W},${i + r} V${i + H - r} A${r},${r} 0 0 1 ${i + W - r},${i + H} H${i + r} A${r},${r} 0 0 1 ${i},${i + H - r} V${i + r} A${r},${r} 0 0 1 ${i + r},${i} Z`
}
