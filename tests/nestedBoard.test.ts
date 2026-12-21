import { describe, expect, it } from 'vitest'
import { Board, itemBox } from '../src/core/board'
import { applyOps } from '../src/agent/boardTools'

const contains = (o: { x: number; y: number; w: number; h: number }, i: { x: number; y: number; w: number; h: number }) =>
  i.x >= o.x && i.y >= o.y && i.x + i.w <= o.x + o.w && i.y + i.h <= o.y + o.h

describe('a nested board holds what belongs to it', () => {
  it('grows when something is made past its edge, in the same undo step', () => {
    const b = new Board()
    const nb = b.create({ type: 'board', x: 0, y: 0, w: 400, h: 300, s: 1, text: 'Inner', color: '#0b7cff' })
    b.stopCapturing()
    const n = b.create({ type: 'note', parentId: nb, x: 300, y: -200, w: 200, h: 200, text: 'up here', color: '#fff' })
    const box = itemBox(b.get(nb)!)
    expect(contains(box, itemBox(b.get(n)!))).toBe(true)
    // Room for the title bar above it.
    expect(box.y).toBeLessThanOrEqual(-200 - 56)
    b.undo.undo()
    expect(b.get(n)).toBeUndefined()
    expect(itemBox(b.get(nb)!)).toEqual({ x: 0, y: 0, w: 400, h: 300 })
  })

  it('grows when something inside is moved past its edge, and every board around it grows too', () => {
    const b = new Board()
    const outer = b.create({ type: 'board', x: 0, y: 0, w: 1000, h: 800, s: 1, text: 'Outer', color: '#0b7cff' })
    const inner = b.create({ type: 'board', parentId: outer, x: 100, y: 100, w: 400, h: 300, s: 0.5, text: 'Inner', color: '#8e4ec6' })
    const s = b.create({ type: 'shape', parentId: inner, kind: 'rect', x: 150, y: 150, w: 50, h: 50, color: '#000', fill: 'none', text: '' })
    b.update(s, { x: 1200, y: 900 })
    const sh = itemBox(b.get(s)!)
    expect(contains(itemBox(b.get(inner)!), sh)).toBe(true)
    expect(contains(itemBox(b.get(outer)!), itemBox(b.get(inner)!))).toBe(true)
  })

  it('leaves top-level items and items already inside alone', () => {
    const b = new Board()
    const nb = b.create({ type: 'board', x: 0, y: 0, w: 400, h: 300, s: 1, text: 'Inner', color: '#0b7cff' })
    b.create({ type: 'note', x: 900, y: 900, w: 100, h: 100, text: 'outside', color: '#fff' })
    b.create({ type: 'note', parentId: nb, x: 100, y: 100, w: 100, h: 100, text: 'inside', color: '#fff' })
    expect(itemBox(b.get(nb)!)).toEqual({ x: 0, y: 0, w: 400, h: 300 })
  })
})

describe('the agent, while the person is inside a nested board', () => {
  const setup = () => {
    const b = new Board()
    const nb = b.create({ type: 'board', x: 1000, y: 500, w: 960, h: 600, s: 0.5, text: 'Designs', color: '#0b7cff' })
    return { b, nb }
  }

  it('puts what it makes inside that board (top-level coordinates, as the view gives them), and the board grows to hold it', () => {
    const { b, nb } = setup()
    const r = applyOps(b, [{ op: 'create', ref: 'box', type: 'shape', x: 300, y: -150, w: 200, h: 80, text: 'Claude Agent' }], undefined, { inside: nb })
    const box = b.get(r.created.box)!
    expect(box.parentId).toBe(nb)
    // Where the agent said, in the coordinates of the view it was given.
    expect(box.x).toBe(300)
    expect(box.y).toBe(-150)
    expect(box.w).toBe(200)
    expect(contains(itemBox(b.get(nb)!), itemBox(box))).toBe(true)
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
