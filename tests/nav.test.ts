import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Board } from '../src/core/board'
import { seedDive } from '../src/seed'
import { Bookmarks, BOOKMARK_LINK } from '../src/nav/bookmarks'
import { flight } from '../src/nav/flight'
import { docPlainText, itemTitle, queryTerms, searchBoard } from '../src/nav/search'
import { searchNearby, searchOtherBoards } from '../src/nav/everywhere'
import { markdownToNodes } from '../src/agent/docText'

const diveBoard = () => {
  const b = new Board()
  seedDive(b, 'https://example.com/')
  return b
}

describe('search', () => {
  it('finds an item three boards deep and names the boards it is inside', () => {
    const b = diveBoard()
    const [hit] = searchBoard(b, 'turtles')
    expect(hit.title).toBe('Turtles all the way down')
    expect(hit.type).toBe('shape')
    expect(hit.path).toEqual(['Launch plan', 'Research', 'Raw data'])
    expect(hit.titleMarks).toEqual([[0, 7]])
  })

  it('searches the text inside documents and shows the line that matched', () => {
    const b = diveBoard()
    const hits = searchBoard(b, 'annotate live page')
    expect(hits).toHaveLength(1)
    expect(hits[0].type).toBe('doc')
    expect(hits[0].title).toBe('Interview notes')
    expect(hits[0].snippet).toContain('annotate a live page')
    expect(hits[0].path).toEqual(['Launch plan', 'Research'])
  })

  it('needs every word, in any order, any case', () => {
    const b = diveBoard()
    expect(searchBoard(b, 'FIGMA draw').map((h) => h.title)).toEqual(['P1: "I want to draw on the Figma file itself."'])
    expect(searchBoard(b, 'figma nonsense')).toEqual([])
  })

  it('keeps a quoted phrase together', () => {
    expect(queryTerms('"launch plan" risks')).toEqual(['launch plan', 'risks'])
    const b = diveBoard()
    expect(searchBoard(b, '"plan research"')).toEqual([])
    expect(searchBoard(b, '"launch plan"')[0].title).toBe('Launch plan')
  })

  it('ranks a title match above a body match, and boards first among equals', () => {
    const b = new Board()
    const inBody = b.create({ type: 'note', x: 0, y: 0, w: 100, h: 100, color: '#fff', text: 'Notes\nwe should research pricing' })
    const board = b.create({ type: 'board', x: 0, y: 200, w: 100, h: 100, color: '#000', text: 'Research' })
    const shape = b.create({ type: 'shape', kind: 'rect', x: 0, y: 400, w: 100, h: 100, color: '#000', fill: 'none', text: 'Research' })
    expect(searchBoard(b, 'research').map((h) => h.id)).toEqual([board, shape, inBody])
  })

  it('skips ink, and finds embeds by title or address', () => {
    const b = new Board()
    b.create({ type: 'ink', x: 0, y: 0, w: 1, h: 1, points: [0, 0, 0.5], color: '#000', size: 4, simulatePressure: true })
    const e = b.create({ type: 'embed', x: 0, y: 0, w: 100, h: 100, url: 'https://www.figma.com/file/abc', title: 'Checkout design' })
    expect(searchBoard(b, 'figma.com')[0].id).toBe(e)
    expect(searchBoard(b, 'checkout')[0].id).toBe(e)
    expect(searchBoard(b, 'ink')).toEqual([])
  })

  it('reads any document structure as lines of text', () => {
    const d = new Y.Doc()
    const f = d.getXmlFragment('x')
    f.insert(0, markdownToNodes('# Plan\n\n- one\n- two\n\nA paragraph'))
    expect(docPlainText(f).split('\n')).toEqual(['Plan', 'one', 'two', 'A paragraph'])
  })

  it('searches 5,000 items in a few milliseconds', () => {
    const b = new Board()
    b.transact(() => {
      for (let i = 0; i < 5000; i++) b.create({ type: 'note', x: i, y: 0, w: 10, h: 10, color: '#fff', text: `Note number ${i} about topic ${i % 97}` })
    })
    searchBoard(b, 'topic 42')
    const t0 = performance.now()
    const hits = searchBoard(b, 'topic 42')
    const ms = performance.now() - t0
    expect(hits.length).toBeGreaterThan(0)
    console.log(`search over 5,000 items: ${ms.toFixed(1)} ms`)
    expect(ms).toBeLessThan(100)
  })
})

describe('search from where you are outwards', () => {
  const note = (b: Board, text: string, x: number, parentId?: string) => b.create({ type: 'note', x, y: 0, w: 100, h: 100, color: '#fff', text, ...(parentId ? { parentId } : {}) })
  const nested = (b: Board, text: string, x: number, parentId?: string) => b.create({ type: 'board', x, y: 0, w: 1000, h: 800, color: '#000', text, ...(parentId ? { parentId } : {}) })

  it('puts what you are inside first, then the board around it, then the rest, even over better matches', () => {
    const b = new Board()
    const outer = nested(b, 'Outer', 0)
    const inner = nested(b, 'Inner', 100, outer)
    const far = note(b, 'pricing', 5000)
    const mid = note(b, 'our pricing', 700, outer)
    const near = note(b, 'Notes\nsome pricing ideas', 200, inner)
    const r = searchNearby(b, 'pricing', { focus: inner, x: 0, y: 0 })
    expect(r.inside.map((h) => h.id)).toEqual([near])
    expect(r.rest.map((h) => h.id)).toEqual([mid, far])
    const top = searchNearby(b, 'pricing', { focus: null, x: 0, y: 0 })
    expect(top.inside).toEqual([])
    expect(top.rest.map((h) => h.id)).toEqual([far, mid, near])
  })

  it('between equal matches, the one closest to what is on screen comes first', () => {
    const b = new Board()
    const left = note(b, 'pricing', 0)
    const right = note(b, 'pricing', 9000)
    expect(searchNearby(b, 'pricing', { focus: null, x: 9000, y: 0 }).rest.map((h) => h.id)).toEqual([right, left])
    expect(searchNearby(b, 'pricing', { focus: null, x: 0, y: 0 }).rest.map((h) => h.id)).toEqual([left, right])
  })

  it('finds other boards by name and by what is on them, the latest first among equals', () => {
    const old = new Board()
    const a = note(old, 'pricing', 0)
    const recent = new Board()
    const c = note(recent, 'pricing', 0)
    const hits = searchOtherBoards([{ name: 'Old', board: old, modified: 1 }, { name: 'Recent', board: recent, modified: 2 }, { name: 'Pricing', board: new Board(), modified: 0 }], 'pricing')
    expect(hits.map((h) => [h.board, h.id])).toEqual([['Pricing', ''], ['Recent', c], ['Old', a]])
    expect(searchOtherBoards([{ name: 'Old', board: old, modified: 1 }], '')).toEqual([])
  })
})

describe('bookmarks', () => {
  it('are kept in the board document, so they save and sync with it', () => {
    const b = new Board()
    const bm = new Bookmarks(b.doc)
    const a = bm.add({ name: 'Research', focus: null, view: { x: 1, y: 2, w: 300, h: 200 } })
    bm.add({ name: bm.uniqueName('Research'), focus: 'x', view: { x: 0, y: 0, w: 10, h: 10 } })
    expect(bm.list().map((x) => x.name)).toEqual(['Research', 'Research 2'])
    bm.rename(a.id, 'Pricing corner')
    const copy = new Board()
    copy.load(b.encode())
    const bm2 = new Bookmarks(copy.doc)
    expect(bm2.list().map((x) => x.name)).toEqual(['Pricing corner', 'Research 2'])
    expect(bm2.get(a.id)!.view).toEqual({ x: 1, y: 2, w: 300, h: 200 })
    bm2.remove(a.id)
    expect(bm2.list()).toHaveLength(1)
  })
})

describe('links', () => {
  it('are a field on the item that survives save and load', () => {
    const b = diveBoard()
    const raw = b.all().find((i) => i.type === 'board' && i.text === 'Raw data')!
    const note = b.all().find((i) => i.type === 'note' && !i.parentId)!
    b.update(note.id, { link: raw.id })
    const copy = new Board()
    copy.load(b.encode())
    expect(copy.get(note.id)!.link).toBe(raw.id)
    expect(itemTitle(copy, copy.get(copy.get(note.id)!.link!)!)).toBe('Raw data')
    b.update(note.id, { link: BOOKMARK_LINK + 'abc' })
    expect(b.get(note.id)!.link).toBe('bookmark:abc')
  })

  it('can be undone', () => {
    const b = new Board()
    const n = b.create({ type: 'note', x: 0, y: 0, w: 10, h: 10, color: '#fff', text: 'a' })
    b.stopCapturing()
    b.update(n, { link: 'somewhere' })
    b.undo.undo()
    expect(b.get(n)!.link).toBeUndefined()
  })
})

describe('flight', () => {
  it('starts and ends exactly at the two views', () => {
    const f = flight({ cx: 0, cy: 0, w: 1000 }, { cx: 5000, cy: 3000, w: 20 })
    const a = f.at(0)
    const b = f.at(1)
    expect(a.cx).toBeCloseTo(0)
    expect(a.w).toBeCloseTo(1000)
    expect(b).toEqual({ cx: 5000, cy: 3000, w: 20 })
  })

  it('pulls back on a long trip, so you can see where you are going', () => {
    const f = flight({ cx: 0, cy: 0, w: 1000 }, { cx: 20000, cy: 0, w: 1000 })
    const widest = Math.max(...Array.from({ length: 21 }, (_, i) => f.at(i / 20).w))
    expect(widest).toBeGreaterThan(5000)
  })

  it('only zooms when the centre does not move', () => {
    const f = flight({ cx: 10, cy: 10, w: 1000 }, { cx: 10, cy: 10, w: 10 })
    expect(f.at(0.5).cx).toBe(10)
    expect(f.at(0.5).w).toBeCloseTo(100, 0)
  })
})
