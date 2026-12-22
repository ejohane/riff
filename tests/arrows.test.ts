import { describe, expect, it } from 'vitest'
import { applyOps, readBoard } from '../src/agent/boardTools'
import { arrowGeometry, resolveArrow, type Anchor, type BindTarget } from '../src/core/arrows'
import { attachTo, SIDES } from '../src/core/attach'
import { Board, type ArrowItem, type Item } from '../src/core/board'
import type { Box, Vec } from '../src/core/geom'
import { SHAPE_KINDS, type ShapeKind } from '../src/core/shapes'

const box = (id: string, x: number, y: number, w = 120, h = 80, kind: ShapeKind = 'rect', rot = 0) => ({ id, type: 'shape', kind, x, y, w, h, rot }) as BindTarget & Item
const elbow = (s: BindTarget | undefined, t: BindTarget | undefined, o: { startAt?: Anchor; endAt?: Anchor; start?: Vec; end?: Vec; bend?: number } = {}) => {
  const r = resolveArrow({ start: o.start ?? { x: 0, y: 0 }, end: o.end ?? { x: 0, y: 0 }, startTarget: s, endTarget: t, route: 'elbow', ...o })
  return { ...r, pts: arrowGeometry({ ...r, route: 'elbow', bend: 0 }).samples }
}
const square = (pts: Vec[]) => pts.every((p, i) => !i || Math.abs(p.x - pts[i - 1].x) < 1e-6 || Math.abs(p.y - pts[i - 1].y) < 1e-6)
const through = (pts: Vec[], b: Box) =>
  pts.some((p, i) => {
    if (!i) return false
    const q = pts[i - 1]
    return Math.max(p.x, q.x) > b.x + 0.01 && Math.min(p.x, q.x) < b.x + b.w - 0.01 && Math.max(p.y, q.y) > b.y + 0.01 && Math.min(p.y, q.y) < b.y + b.h - 0.01
  })

describe('elbow arrows', () => {
  it('never cut through the items they join, wherever those are', () => {
    const a = box('a', 0, 0)
    let tried = 0
    for (let x = -400; x <= 400; x += 50)
      for (let y = -300; y <= 300; y += 50) {
        const b = box('b', x, y)
        // Touching or overlapping boxes have no way round.
        if (Math.max(x - 120, -x - 120, y - 80, -y - 80) < 10) continue
        const r = elbow(a, b)
        expect(square(r.pts), `${x},${y}`).toBe(true)
        expect(through(r.pts, a) || through(r.pts, b), `${x},${y}`).toBe(false)
        tried++
      }
    expect(tried).toBeGreaterThan(100)
  })

  it('leave and arrive at the sides that were picked, going around when needed', () => {
    const a = box('a', 0, 0)
    for (const [name, startAt] of Object.entries(SIDES))
      for (const [to, endAt] of Object.entries(SIDES))
        for (const [x, y] of [[300, 0], [300, 250], [0, 250], [-300, -250]]) {
          const b = box('b', x, y)
          const r = elbow(a, b, { startAt, endAt })
          const what = `${name} to ${to} at ${x},${y}`
          expect(square(r.pts), what).toBe(true)
          expect(through(r.pts, a) || through(r.pts, b), what).toBe(false)
          expect(r.a.x, what).toBeCloseTo(startAt.x * 120 + (startAt.x - 0.5) * 12, 5)
          expect(r.a.y, what).toBeCloseTo(startAt.y * 80 + (startAt.y - 0.5) * 12, 5)
        }
  })

  it('go straight between boxes that are nearly in line', () => {
    expect(elbow(box('a', 0, 0), box('b', 300, 8)).pts).toHaveLength(2)
    expect(elbow(box('a', 0, 0), box('b', 300, 60)).pts).toHaveLength(4)
  })

  it('a dragged middle segment stays out of the items', () => {
    const [a, b] = [box('a', 0, 0), box('b', 400, 200)]
    const free = elbow(a, b)
    const moved = elbow(a, b, { bend: 50 })
    expect(moved.path!.pts[0].x - free.path!.pts[0].x).toBeCloseTo(50, 5)
    for (const bend of [-5000, 5000]) {
      const far = elbow(a, b, { bend })
      expect(through(far.pts, a) || through(far.pts, b)).toBe(false)
    }
  })
})

describe('attaching', () => {
  const at = (t: BindTarget & Item, x: number, y: number, inside = false) => attachTo(t, { x, y }, 1, 12, inside)

  it('the middle means the whole item, the edge a spot on it, and side middles are sticky', () => {
    const t = box('t', 0, 0, 200, 100)
    expect(at(t, 90, 45)).toMatchObject({ mode: 'item', at: null })
    expect(at(t, 207, 54)).toMatchObject({ mode: 'edge', side: 1, at: SIDES.right, point: { x: 200, y: 50 } })
    const spot = at(t, 40, -8)!
    expect(spot).toMatchObject({ mode: 'edge', side: -1 })
    expect(spot.point).toEqual({ x: 40, y: 0 })
    expect(at(t, 230, 50)).toBeNull()
    expect(at(t, 30, 20, true)).toMatchObject({ mode: 'inside', at: { x: 0.15, y: 0.2 } })
  })

  it('uses the real outline, not the box around it', () => {
    const e = box('e', 0, 0, 200, 100, 'ellipse')
    expect(at(e, 4, 4)).toBeNull()
    expect(at(e, 100, 104)).toMatchObject({ mode: 'edge', side: 2 })
  })

  it('an edge spot stays on the outline of every kind when it moves, turns and is resized', () => {
    for (const { kind } of SHAPE_KINDS) {
      const spot = at(box('t', 0, 0, 200, 100, kind), 150, 4)
      if (!spot) continue
      const t = box('t', 500, 300, 320, 90, kind, 0.7)
      const r = resolveArrow({ start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, endTarget: t, endAt: spot.at })
      const near = attachTo(t, r.b, 1, 7)
      expect(near, kind).toMatchObject({ within: false })
    }
  })

  it('stays put on screen at any zoom: reach is in pixels', () => {
    const t = box('t', 0, 0, 200, 100)
    expect(attachTo(t, { x: 40, y: -30 }, 4, 12)).not.toBeNull()
    expect(attachTo(t, { x: 40, y: -30 }, 1, 12)).toBeNull()
  })
})

describe('agents', () => {
  it('pick a side with fromAt and toAt, read it back, and let go again', () => {
    const b = new Board()
    const r = applyOps(b, [
      { op: 'create', ref: 'a', type: 'shape', x: 0, y: 0, w: 100, h: 100 },
      { op: 'create', ref: 'b', type: 'shape', x: 400, y: 0, w: 100, h: 100 },
      { op: 'create', ref: 'l', type: 'arrow', from: '$a', to: '$b', fromAt: 'bottom', toAt: { x: 0.2, y: 0 } },
    ])
    const id = r.created.l
    const ar = () => b.get(id) as ArrowItem
    expect(ar().a).toEqual({ x: 50, y: 106 })
    expect(ar().b.y).toBeCloseTo(-6)
    expect(JSON.stringify(readBoard(b, {}))).toContain('"fromAt":"bottom"')
    applyOps(b, [{ op: 'update', id, fromAt: null }])
    expect(ar().startAt).toBeNull()
    expect(ar().startBind).toBe(r.created.a)
    expect(() => applyOps(b, [{ op: 'update', id, toAt: 'middle' as 'top' }])).toThrow(/toAt/)
  })
})
