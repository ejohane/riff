import { describe, expect, it } from 'vitest'
import { Board, itemBox, type BoardItem } from '../src/core/board'
import { boardExtent, clipItem, windowOf } from '../src/core/nested'
import { exportSvg } from '../src/export/svg'
import { applyOps } from '../src/agent/boardTools'

const FRAME = { x: 0, y: 0, w: 400, h: 300 }

describe('a nested board keeps its size', () => {
  it('whatever is made or moved past its edge, at any depth', () => {
    const b = new Board()
    const outer = b.create({ type: 'board', ...FRAME, s: 1, text: 'Outer', color: '#0b7cff' })
    const inner = b.create({ type: 'board', parentId: outer, x: 100, y: 100, w: 200, h: 100, s: 0.5, text: 'Inner', color: '#8e4ec6' })
    const n = b.create({ type: 'note', parentId: inner, x: 300, y: -200, w: 200, h: 200, text: 'up here', color: '#fff' })
    b.update(n, { x: 1200, y: 900 })
    expect(itemBox(b.get(outer)!)).toEqual(FRAME)
    expect(itemBox(b.get(inner)!)).toEqual({ x: 100, y: 100, w: 200, h: 100 })
    expect(b.get(n)!.parentId).toBe(inner)
  })

  it('and knows how far what is on it goes; a deeper board counts as its own frame', () => {
    const b = new Board()
    const outer = b.create({ type: 'board', ...FRAME, s: 1, text: 'Outer', color: '#0b7cff' })
    const inner = b.create({ type: 'board', parentId: outer, x: 500, y: 100, w: 200, h: 100, text: 'Inner', color: '#8e4ec6' })
    b.create({ type: 'note', parentId: inner, x: 3000, y: 0, w: 200, h: 200, text: 'far', color: '#fff' })
    expect(boardExtent(b, outer)).toEqual({ x: 0, y: 0, w: 700, h: 300 })
    expect(boardExtent(b, inner)).toEqual({ x: 500, y: 0, w: 2700, h: 200 })
  })
})

describe('what of an item shows from outside', () => {
  const b = new Board()
  const nb = b.create({ type: 'board', ...FRAME, s: 1, text: 'Inner', color: '#0b7cff' })
  const w = windowOf(b.get(nb) as BoardItem)
  const shape = (x: number, y: number, rot = 0) =>
    b.get(b.create({ type: 'shape', parentId: nb, kind: 'rect', x, y, w: 100, h: 100, rot, color: '#000', fill: 'none', text: '' }))!

  it('all of it inside, none of it outside, and the part inside when it crosses the edge', () => {
    expect(clipItem(shape(100, 100), [w])).toBe('all')
    expect(clipItem(shape(500, 100), [w])).toBe('none')
    expect(clipItem(shape(350, 100), [w])).toMatchObject({ path: expect.stringMatching(/^M/) })
    // Turned 45 degrees: its box reaches the edge, the shape itself is cut in its own turned space.
    expect(clipItem(shape(350, 100, Math.PI / 4), [w])).toMatchObject({ path: expect.stringMatching(/^M.*L.*Z$/) })
    // Partly open, the window reaches further.
    expect(clipItem(shape(500, 100), [windowOf(b.get(nb) as BoardItem, 1, { x: 0, y: 0, w: 900, h: 300 })])).toBe('all')
  })

  it('image export cuts at the frame too, and is not stretched by what is past it', () => {
    const b2 = new Board()
    const n2 = b2.create({ type: 'board', ...FRAME, s: 1, text: 'Inner', color: '#0b7cff' })
    const mk = (x: number, color: string) => b2.create({ type: 'shape', parentId: n2, kind: 'rect', x, y: 100, w: 100, h: 100, color, fill: 'none', text: '' })
    mk(350, '#111111')
    mk(5000, '#222222')
    const out = exportSvg(b2, undefined, { padding: 0 })
    expect(out.width).toBe(400)
    expect(out.svg).toContain('clip-path="url(#in-')
    expect(out.svg).not.toContain('#222222')
    const whole = exportSvg(b2, undefined, { padding: 0, inside: new Set([n2]) })
    expect(whole.width).toBe(5100)
    expect(whole.svg).toContain('#222222')
  })
})

describe('the agent, while the person is inside a nested board', () => {
  const setup = () => {
    const b = new Board()
    const nb = b.create({ type: 'board', x: 1000, y: 500, w: 960, h: 600, s: 0.5, text: 'Designs', color: '#0b7cff' })
    return { b, nb }
  }

  it('puts what it makes inside that board (top-level coordinates, as the view gives them), and the board keeps its size', () => {
    const { b, nb } = setup()
    const r = applyOps(b, [{ op: 'create', ref: 'box', type: 'shape', x: 300, y: -150, w: 200, h: 80, text: 'Claude Agent' }], undefined, { inside: nb })
    const box = b.get(r.created.box)!
    expect(box.parentId).toBe(nb)
    // Where the agent said, in the coordinates of the view it was given.
    expect(box.x).toBe(300)
    expect(box.y).toBe(-150)
    expect(box.w).toBe(200)
    expect(itemBox(b.get(nb)!)).toEqual({ x: 1000, y: 500, w: 960, h: 600 })
  })

  it('parent: null still means the top level, and a named parent wins', () => {
    const { b, nb } = setup()
    const other = b.create({ type: 'board', x: 0, y: 0, w: 400, h: 300, s: 1, text: 'Other', color: '#0b7cff' })
    const r = applyOps(
      b,
      [
        { op: 'create', ref: 'top', type: 'note', parent: null, x: 0, y: 2000, text: 'top' },
        { op: 'create', ref: 'there', type: 'note', parent: other, x: 10, y: 60, text: 'there' },
      ],
      undefined,
      { inside: nb },
    )
    expect(b.get(r.created.top)!.parentId ?? null).toBeNull()
    expect(b.get(r.created.there)!.parentId).toBe(other)
  })

  it('outside any nested board nothing changes', () => {
    const { b } = setup()
    const r = applyOps(b, [{ op: 'create', ref: 'n', type: 'note', x: 0, y: 0, text: 'hi' }])
    expect(b.get(r.created.n)!.parentId ?? null).toBeNull()
  })
})
