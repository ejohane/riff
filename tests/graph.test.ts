import { describe, expect, test } from 'vitest'
import { applyOps } from '../src/agent/boardTools'
import { Board } from '../src/core/board'
import { K, fitCam, inward, outward, ringShape, ringSpots, toScreen } from '../src/graph/dive'
import { Graph, describeWalk, linksIn, type Around } from '../src/graph/graph'
// @ts-expect-error plain JS fixture
import { workspace } from './fixtures/workspace.mjs'

const make = (ops: any[]) => {
  const b = new Board()
  applyOps(b, ops)
  return b
}
const library = () => Object.entries(workspace as Record<string, any[]>).map(([name, ops]) => ({ name, board: make(ops) }))
const find = (boards: { name: string; board: Board }[], g: Graph, title: string) => {
  for (const b of boards) for (const it of b.board.all()) if (g.thing({ board: b.name, id: it.id })?.title === title) return { board: b.name, id: it.id }
  throw new Error(`no ${title}`)
}
const near = (a: Around | null) => Object.fromEntries(a!.near.map((n) => [n.thing.title, n.why.map((w) => `${w.kind} ${w.dir}${w.label ? ` ${w.label}` : ''}`)]))

describe('what connects to what', () => {
  test('arrows with their words, the board it sits on, and its name in text on other boards', () => {
    const boards = library()
    const g = new Graph().update(boards)
    const a = near(g.around(find(boards, g, 'Link service design')))
    expect(a['Share links PRD']).toEqual(['arrow out builds', 'name out'])
    expect(a['Risk: old links stay in the cache for a minute']).toEqual(['arrow in risk for'])
    expect(a['Tuesday']).toEqual(['name in'])
    expect(a['Try: name an owner for each risk in the Link service design']).toEqual(['name in'])
    expect(a['Share links']).toEqual(['on out'])
  })

  test('a thing named after a board connects to that board; two things of one name do not', () => {
    const boards = [
      { name: 'Launch', board: make([{ op: 'create', type: 'note', x: 0, y: 0, text: 'Buy cake' }]) },
      { name: 'Plan', board: make([{ op: 'create', type: 'shape', x: 0, y: 0, text: 'Launch' }, { op: 'create', type: 'board', x: 500, y: 0, w: 300, h: 300, title: 'Ideas' }]) },
      { name: 'Other', board: make([{ op: 'create', type: 'board', x: 0, y: 0, w: 300, h: 300, title: 'Ideas' }]) },
    ]
    const g = new Graph().update(boards)
    expect(near(g.around({ board: 'Launch', id: '' }))).toEqual({ 'Buy cake': ['on in'], Launch: ['name in'] })
    expect(Object.keys(near(g.around(find(boards.slice(1), g, 'Ideas'))))).toEqual(['Plan'])
  })

  test('copied item links and riff links are connections', () => {
    expect(linksIn('see [x](riff://My%20plan/abc) and http://localhost:5173/?board=Q3%20plan#item=n1')).toEqual([{ board: 'My plan', id: 'abc' }, { board: 'Q3 plan', id: 'n1' }])
  })

  test('ink, arrows and empty shapes are drawings, not things', () => {
    const board = make([{ op: 'create', type: 'shape', x: 0, y: 0 }, { op: 'create', type: 'note', x: 300, y: 0, text: 'Real' }])
    const g = new Graph().update([{ name: 'B', board }])
    expect(Object.keys(near(g.around({ board: 'B', id: '' })))).toEqual(['Real'])
  })

  test('a change shows at once, and only the changed board is read again', () => {
    const boards = library()
    const g = new Graph().update(boards)
    const before = g.size
    applyOps(boards[0].board, [{ op: 'create', type: 'note', x: 900, y: 900, text: 'New: ask about Retro 13' }])
    g.update(boards)
    expect(g.size).toEqual({ things: before.things + 1, connections: before.connections + 2 })
  })

  test('long lists come in rings that never repeat', () => {
    const board = make(Array.from({ length: 30 }, (_, i) => ({ op: 'create', type: 'note', x: i * 250, y: 0, text: `Note ${i}` })))
    const g = new Graph().update([{ name: 'B', board }])
    const seen = [0, 14, 28].flatMap((from) => g.around({ board: 'B', id: '' }, { limit: 14, from })!.near.map((n) => n.thing.id))
    expect(seen).toHaveLength(30)
    expect(new Set(seen).size).toBe(30)
  })

  test('an agent walks from step to step and gets links it can cite', () => {
    const boards = library()
    const g = new Graph().update(boards)
    const w = describeWalk(g.walk(find(boards, g, 'Got stuck: nobody owned the cache'), { steps: 2, kinds: ['arrow', 'name'] })!)
    expect(w.found.map((f: any) => [f.step, f.title])).toEqual([
      [1, 'Try: name an owner for each risk in the Link service design'],
      [2, 'Link service design'],
    ])
    expect((w.found[1] as any).cite).toMatch(/^\[Link service design\]\(riff:\/\/Share%20links\/.+\)$/)
  })

  test('reading connections changes no board', () => {
    const boards = library()
    const before = boards.map((b) => Buffer.from(b.board.encode()).toString('base64'))
    const g = new Graph().update(boards)
    g.walk({ board: 'Today', id: '' }, { steps: 4 })
    expect(boards.map((b) => Buffer.from(b.board.encode()).toString('base64'))).toEqual(before)
  })
})

describe('the endless zoom', () => {
  test('making another thing the middle moves nothing on screen, however many times', () => {
    const at = { x: 310, y: -140 }
    let c = { x: 600, y: 400, z: 1.3 }
    for (let i = 0; i < 200; i++) {
      const p = { x: 37, y: -12 }
      const seen = toScreen(c, { x: at.x + p.x * K, y: at.y + p.y * K })
      const next = inward(c, at)
      const now = toScreen(next, p)
      expect(now.x).toBeCloseTo(seen.x, 6)
      expect(now.y).toBeCloseTo(seen.y, 6)
      const back = outward(next, at)
      expect([back.x, back.y, back.z].map((v, j) => v - [c.x, c.y, c.z][j]).every((d) => Math.abs(d) < 1e-6)).toBe(true)
      // Carry on in, as a hand would: the new middle drifts to the centre at the same size.
      c = { z: 1.3, x: 640 / 1.3 + (i % 7), y: 400 / 1.3 - (i % 5) }
    }
  })

  test.each([[1280, 800], [390, 844], [844, 390], [1920, 1080]])('a full ring fits a %i by %i screen without cards touching', (w, h) => {
    const cam = fitCam(w, h)
    for (const n of [1, 5, 14]) {
      const spots = ringSpots(n, ringShape(w, h)).map((p) => toScreen(cam, p))
      const cw = 420 * K * cam.z
      const ch = 280 * K * cam.z
      spots.forEach((s, i) => {
        expect(s.x - cw / 2).toBeGreaterThanOrEqual(0)
        expect(s.x + cw / 2).toBeLessThanOrEqual(w)
        expect(s.y - ch / 2).toBeGreaterThanOrEqual(0)
        expect(s.y + ch / 2).toBeLessThanOrEqual(h)
        spots.slice(0, i).forEach((o) => expect(Math.abs(o.x - s.x) >= cw || Math.abs(o.y - s.y) >= ch).toBe(true))
      })
    }
  })
})
