import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Board, type ArrowItem } from '../src/core/board'
import { applyOps, findItems, readBoard } from '../src/agent/boardTools'
import { docMarkdown } from '../src/agent/docText'

describe('agent board tools', () => {
  it('builds a flowchart in one call, with arrows bound to shapes', () => {
    const b = new Board()
    const r = applyOps(b, [
      { op: 'create', ref: 'a', type: 'shape', x: 0, y: 0, text: 'Idea' },
      { op: 'create', ref: 'b', type: 'shape', kind: 'diamond', x: 300, y: 0, text: 'Good?' },
      { op: 'create', ref: 'ab', type: 'arrow', from: '$a', to: '$b', text: 'test it' },
    ])
    expect(Object.keys(r.created)).toEqual(['a', 'b', 'ab'])
    const ar = b.get(r.created.ab) as ArrowItem
    expect(ar.startBind).toBe(r.created.a)
    expect(ar.endBind).toBe(r.created.b)
    // Clipped to the outlines: starts at the box's right edge, not its centre.
    expect(ar.a.x).toBeGreaterThanOrEqual(160)
    expect(ar.a.x).toBeLessThan(175)
    const read = readBoard(b)
    expect(read.count).toBe(3)
    const arrow = read.items.find((i) => i.type === 'arrow')!
    expect(arrow.from).toBe(r.created.a)
  })

  it('arrows follow when the agent moves a shape', () => {
    const b = new Board()
    const r = applyOps(b, [
      { op: 'create', ref: 'a', type: 'shape', x: 0, y: 0 },
      { op: 'create', ref: 'b', type: 'shape', x: 400, y: 0 },
      { op: 'create', ref: 'l', type: 'arrow', from: '$a', to: '$b' },
    ])
    applyOps(b, [{ op: 'move', ids: [r.created.b], dx: 0, dy: 300 }])
    const ar = b.get(r.created.l) as ArrowItem
    expect(ar.b.y).toBeGreaterThan(250)
  })

  it('checks everything first, so a bad op changes nothing', () => {
    const b = new Board()
    expect(() =>
      applyOps(b, [
        { op: 'create', type: 'shape', x: 0, y: 0 },
        { op: 'update', id: 'missing', text: 'x' },
      ]),
    ).toThrow(/ops\[1\].*not found/)
    expect(b.size).toBe(0)
  })

  it('reads and writes document text as markdown', () => {
    const b = new Board()
    const r = applyOps(b, [{ op: 'create', ref: 'd', type: 'doc', x: 0, y: 0, markdown: '# Plan\n\nShip it.\n\n- one\n- two' }])
    expect(docMarkdown(b.docContent(r.created.d))).toBe('# Plan\n\nShip it.\n\n- one\n- two')
    applyOps(b, [{ op: 'update', id: r.created.d, appendMarkdown: '1. three' }])
    expect(readBoard(b).items[0].markdown).toContain('1. three')
    expect(findItems(b, { text: 'ship it' }).count).toBe(1)
  })

  it('uses local coordinates inside nested boards', () => {
    const b = new Board()
    const outer = b.create({ type: 'board', x: 1000, y: 1000, w: 480, h: 300, s: 0.5, text: 'Outer', color: '#0b7cff' })
    const r = applyOps(b, [{ op: 'create', ref: 'n', type: 'note', parent: outer, x: 100, y: 40, text: 'inside' }])
    const n = b.get(r.created.n)!
    expect(n.x).toBe(1050)
    expect(n.w).toBe(100)
    const inner = readBoard(b, { inside: outer })
    expect(inner.items[0]).toMatchObject({ x: 100, y: 40, w: 200, h: 200, text: 'inside' })
    expect(readBoard(b).items.map((i) => i.id)).toEqual([outer])
  })

  it('survives a round trip through the binary file format', () => {
    const b = new Board()
    applyOps(b, [{ op: 'create', type: 'ink', points: [[0, 0], [10, 10], [20, 0]], color: 'red' }])
    const c = new Board(new Y.Doc())
    c.load(b.encode())
    expect(readBoard(c).items[0]).toMatchObject({ type: 'ink', color: '#e5484d', points: 3 })
  })
})
