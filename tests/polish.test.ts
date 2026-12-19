import { describe, expect, it } from 'vitest'
import type { Item } from '../src/core/board'
import { alignPatches, distributePatches } from '../src/core/arrange'
import { arrowGeometry, resolveArrow } from '../src/core/arrows'
import { frameAABB, rotate } from '../src/core/rotation'
import { pointInShape, shapePath } from '../src/core/shapes'
import { snapBox } from '../src/core/snap'
import { resizePatches, rotatePatches } from '../src/core/transform'
import { tint } from '../src/export/svg'

const rect = (id: string, x: number, y: number, w = 100, h = 50, extra: Partial<Item> = {}): Item =>
  ({ id, type: 'shape', kind: 'rect', x, y, w, h, z: 0, color: '#000', fill: 'none', text: '', ...extra }) as Item

describe('arrange', () => {
  it('aligns left, right and centre to the selection bounds', () => {
    const items = [rect('a', 0, 0), rect('b', 50, 100, 200)]
    expect(alignPatches(items, 'left').get('b')).toMatchObject({ x: 0 })
    expect(alignPatches(items, 'right').get('a')).toMatchObject({ x: 150 })
    expect(alignPatches(items, 'hcenter').get('a')).toMatchObject({ x: 75 })
  })

  it('a group aligns as one block', () => {
    const items = [rect('a', 0, 0), rect('b', 300, 0, 100, 50, { groupId: 'g' }), rect('c', 500, 40, 100, 50, { groupId: 'g' })]
    const p = alignPatches(items, 'left')
    expect(p.get('b')).toMatchObject({ x: 0 })
    expect(p.get('c')).toMatchObject({ x: 200 })
  })

  it('distributes so the gaps are equal', () => {
    const items = [rect('a', 0, 0, 100), rect('b', 120, 0, 50), rect('c', 400, 0, 100)]
    const p = distributePatches(items, 'x')
    // span 500, widths 250 → gap 125
    expect(p.get('b')).toMatchObject({ x: 225 })
    expect(p.has('a')).toBe(false)
  })
})

describe('snapping', () => {
  it('snaps to the nearest edge or centre within the threshold, with a guide', () => {
    const r = snapBox({ x: 103, y: 300, w: 50, h: 50 }, [{ x: 100, y: 0, w: 80, h: 80 }], 6)
    expect(r.dx).toBe(-3)
    expect(r.guides.length).toBeGreaterThan(0)
    expect(snapBox({ x: 250, y: 300, w: 50, h: 50 }, [{ x: 100, y: 0, w: 80, h: 80 }], 6).dx).toBe(0)
  })

  it('snaps to the grid when one is on', () => {
    const r = snapBox({ x: 23, y: 37, w: 40, h: 40 }, [], 6, 20)
    expect(23 + r.dx).toBe(20)
    expect(37 + r.dy).toBe(40)
  })
})

describe('rotate and resize', () => {
  it('rotating two items about their centre turns both and moves them round it', () => {
    const items = [rect('a', 0, 0, 100, 100), rect('b', 200, 0, 100, 100)]
    const p = rotatePatches(items, { x: 150, y: 50 }, Math.PI)
    expect(p.get('a')).toMatchObject({ x: 200, rot: Math.PI })
    expect(p.get('b')!.x).toBeCloseTo(0)
  })

  it('resizing a rotated shape keeps the opposite corner where it was', () => {
    const it = rect('a', 0, 0, 100, 50, { rot: Math.PI / 2 })
    const frame = { x: 0, y: 0, w: 100, h: 50, rot: Math.PI / 2 }
    const c = { x: 50, y: 25 }
    const nw = rotate({ x: 0, y: 0 }, c, Math.PI / 2)
    const seNow = rotate({ x: 100, y: 50 }, c, Math.PI / 2)
    const p = resizePatches([it], frame, 1, 1, { x: seNow.x - 20, y: seNow.y + 40 }).get('a') as any
    const nc = { x: p.x + p.w / 2, y: p.y + p.h / 2 }
    const nwAfter = rotate({ x: p.x, y: p.y }, nc, Math.PI / 2)
    expect(nwAfter.x).toBeCloseTo(nw.x)
    expect(nwAfter.y).toBeCloseTo(nw.y)
    expect(p.w).toBeCloseTo(140)
    expect(p.h).toBeCloseTo(70)
  })

  it('a rotated frame has the right bounding box', () => {
    const b = frameAABB({ x: 0, y: 0, w: 100, h: 50, rot: Math.PI / 2 })
    expect(b.w).toBeCloseTo(50)
    expect(b.h).toBeCloseTo(100)
  })
})

describe('shapes', () => {
  it('a point in a triangle’s empty corner is not in the shape', () => {
    expect(pointInShape('triangle', 100, 100, { x: 5, y: 5 }, 0)).toBe(false)
    expect(pointInShape('triangle', 100, 100, { x: 50, y: 80 }, 0)).toBe(true)
    expect(pointInShape('rect', 100, 100, { x: 5, y: 5 }, 0)).toBe(true)
  })

  it('every kind draws a path', () => {
    for (const k of ['rect', 'ellipse', 'diamond', 'triangle', 'hexagon', 'parallelogram', 'cylinder', 'pill'] as const)
      expect(shapePath(k, 120, 80, 1)).toMatch(/^M/)
  })
})

describe('arrows', () => {
  it('elbow arrows leave and enter shapes square to their sides', () => {
    const r = resolveArrow({
      start: { x: 50, y: 25 },
      end: { x: 450, y: 325 },
      startTarget: { type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 50 } as any,
      endTarget: { type: 'shape', kind: 'rect', x: 400, y: 300, w: 100, h: 50 } as any,
      route: 'elbow',
      bend: 0,
    })
    const g = arrowGeometry({ a: r.a, b: r.b, route: 'elbow', bend: 0, axis: r.axis })
    for (let i = 1; i < g.samples.length; i++) {
      const [p, q] = [g.samples[i - 1], g.samples[i]]
      expect(Math.abs(p.x - q.x) < 1e-6 || Math.abs(p.y - q.y) < 1e-6).toBe(true)
    }
  })

  it('a bent curve passes through its offset middle', () => {
    const g = arrowGeometry({ a: { x: 0, y: 0 }, b: { x: 200, y: 0 }, route: 'curve', bend: 50, axis: 'x' })
    expect(Math.abs(g.mid.y)).toBeCloseTo(50, 0)
  })
})

describe('export', () => {
  it('tints mix a colour with white', () => {
    expect(tint('#000000', 0.5)).toBe('#808080')
    expect(tint('#ffffff')).toBe('#ffffff')
  })
})

describe('items inside items', () => {
  it('withDescendants finds children at any depth; ancestors walks back out', async () => {
    const { Board } = await import('../src/core/board')
    const b = new Board()
    const f = b.create({ type: 'frame', x: 0, y: 0, w: 100, h: 100, text: 'A', color: '#000' })
    b.defaultParent = f
    const g = b.create({ type: 'frame', x: 10, y: 10, w: 20, h: 20, text: 'B', color: '#000' })
    b.defaultParent = g
    const n = b.create({ type: 'note', x: 12, y: 12, w: 2, h: 2, text: '', color: '#fff' })
    b.defaultParent = null
    const other = b.create({ type: 'note', x: 200, y: 0, w: 2, h: 2, text: '', color: '#fff' })
    expect(b.withDescendants([f]).sort()).toEqual([f, g, n].sort())
    expect(b.ancestors(n).map((i) => i.id)).toEqual([g, f])
    expect(b.get(other)!.parentId).toBeUndefined()
  })

  it('new items are sized for the zoom they are made at', async () => {
    const { unitFor } = await import('../src/core/camera')
    expect(unitFor(1)).toBe(1)
    expect(unitFor(10)).toBe(1 / 8)
    expect(unitFor(0.2)).toBe(4)
  })
})
