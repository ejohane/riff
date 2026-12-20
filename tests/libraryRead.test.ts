import { describe, expect, it } from 'vitest'
import { Board, type ArrowItem, type ShapeItem, type NoteItem } from '../src/core/board'
import { applyOps } from '../src/agent/boardTools'
import { docMarkdown, setDocMarkdown } from '../src/agent/docText'
import { copyItems } from '../src/agent/copyItems'
import { itemLink, outlineBoard, parseItemLink, searchLibrary } from '../src/agent/libraryTools'
import { assetData, assetMap, putAsset } from '../src/core/assets'

const plan = () => {
  const b = new Board()
  const r = applyOps(b, [
    { op: 'create', ref: 'q', type: 'board', x: 0, y: 0, w: 1200, h: 800, title: 'Q3 launch' },
    { op: 'create', ref: 'n', type: 'note', parent: '$q', x: 40, y: 80, text: 'Pricing: $12 per seat, annual only' },
    { op: 'create', ref: 'd', type: 'doc', parent: '$q', x: 400, y: 80, markdown: '# Launch memo\n\nWhat we charge stays the same for **existing** customers.\n\n- [ ] email beta list' },
    { op: 'create', ref: 'a', type: 'shape', x: 1400, y: 0, text: 'Idea' },
    { op: 'create', ref: 'b', type: 'shape', x: 1800, y: 0, text: 'Test it' },
    { op: 'create', ref: 'ab', type: 'arrow', from: '$a', to: '$b' },
  ] as any)
  return { b, ids: r.created }
}

describe('reading every board', () => {
  it('finds things on every board with several phrasings, best first, with a link to paste', () => {
    const p = plan()
    const other = new Board()
    applyOps(other, [{ op: 'create', type: 'note', x: 0, y: 0, text: 'Competitor price list' }] as any)
    const empty = new Board()
    const r = searchLibrary(
      [
        { name: 'Q3 plan', board: p.b, modified: 2, openViews: 0 },
        { name: 'Research', board: other, modified: 1, openViews: 0 },
        { name: 'Empty', board: empty, modified: 3, openViews: 1 },
      ],
      { queries: ['pricing', 'price', 'per seat', 'what we charge'] },
    )
    expect(r.boardsSearched).toBe(3)
    expect(r.hits.map((h) => [h.board, h.title.slice(0, 12)])).toEqual([
      ['Q3 plan', 'Pricing: $12'],
      ['Q3 plan', 'Launch memo'],
      ['Research', 'Competitor p'],
    ])
    // Found by two phrasings, so it leads.
    expect(r.hits[0].matched).toEqual(['pricing', 'per seat'])
    expect(r.hits[0].path).toEqual(['Q3 launch'])
    expect(r.hits[0].cite).toBe(`[Pricing: $12 per seat, annual only](riff://Q3%20plan/${p.ids.n})`)
    expect(r.perBoard).toEqual({ 'Q3 plan': 2, Research: 1 })
    // Only some boards, only one type.
    expect(searchLibrary([{ name: 'Q3 plan', board: p.b, modified: 0, openViews: 0 }, { name: 'Research', board: other, modified: 0, openViews: 0 }], { queries: ['price'], boards: ['research'] }).count).toBe(1)
    expect(searchLibrary([{ name: 'Q3 plan', board: p.b, modified: 0, openViews: 0 }], { queries: ['charge'], type: 'note' }).count).toBe(0)
    expect(() => searchLibrary([], { queries: ['  '] })).toThrow(/at least one query/)
  })

  it('outlines a board: counts, titled things, nested boards', () => {
    const o = outlineBoard(plan().b)
    expect(o.items).toBe(6)
    expect(o.counts).toEqual({ board: 1, note: 1, doc: 1, shape: 2, arrow: 1 })
    expect(o.top.map((t) => t.title)).toEqual(['Q3 launch', 'Idea', 'Test it'])
  })

  it('links to items survive names with spaces and slashes, encoded or not', () => {
    expect(parseItemLink(itemLink('Q3 / plan', 'abc'))).toEqual({ board: 'Q3 / plan', id: 'abc' })
    expect(parseItemLink('riff://Q3 plan/abc')).toEqual({ board: 'Q3 plan', id: 'abc' })
    expect(parseItemLink(itemLink('Research'))).toEqual({ board: 'Research', id: null })
    expect(parseItemLink('https://example.com')).toBeNull()
  })
})

describe('copying items between boards', () => {
  it('brings a nested board with its note and document text, and leaves the source alone', () => {
    const p = plan()
    const before = p.b.encode()
    const dst = new Board()
    const r = copyItems(p.b, dst, [p.ids.q], { center: { x: 5000, y: 5000 } })
    expect(Object.keys(r.created)).toHaveLength(3)
    expect(r.top).toHaveLength(1)
    const q = dst.get(r.top[0])!
    expect(q).toMatchObject({ type: 'board', text: 'Q3 launch', x: 4400, y: 4600, w: 1200, h: 800 })
    const kids = dst.all().filter((i) => i.parentId === q.id)
    expect(kids.map((k) => k.type).sort()).toEqual(['doc', 'note'])
    const doc = kids.find((k) => k.type === 'doc')!
    expect(docMarkdown(dst.docContent(doc.id))).toBe(docMarkdown(p.b.docContent(p.ids.d)))
    expect(docMarkdown(dst.docContent(doc.id))).toContain('**existing**')
    // New ids; the source is byte for byte what it was.
    expect(dst.has(p.ids.q)).toBe(false)
    expect(Buffer.from(p.b.encode()).equals(Buffer.from(before))).toBe(true)
    // Editing the copy doesn't touch the original.
    setDocMarkdown(dst.docContent(doc.id)!, 'changed')
    expect(docMarkdown(p.b.docContent(p.ids.d))).toContain('Launch memo')
  })

  it('keeps arrows on shapes that come along, and loosens ends whose shape stays behind', () => {
    const p = plan()
    const dst = new Board()
    const both = copyItems(p.b, dst, [p.ids.a, p.ids.b, p.ids.ab])
    const ar = dst.get(both.created[p.ids.ab]) as ArrowItem
    expect(ar.startBind).toBe(both.created[p.ids.a])
    expect(ar.endBind).toBe(both.created[p.ids.b])
    const dst2 = new Board()
    const one = copyItems(p.b, dst2, [p.ids.a, p.ids.ab])
    const ar2 = dst2.get(one.created[p.ids.ab]) as ArrowItem
    expect(ar2.startBind).toBe(one.created[p.ids.a])
    expect(ar2.endBind).toBeNull()
    const orig = p.b.get(p.ids.ab) as ArrowItem
    expect(ar2.b.x).toBeCloseTo(orig.b.x, 0)
  })

  it('carries picture bytes, keeps groups as new groups, drops links that would lead nowhere', async () => {
    const src = new Board()
    const asset = await putAsset(src, new Uint8Array([1, 2, 3, 4]), { mime: 'image/png', name: 'dot.png' })
    const img = src.create({ type: 'image', x: 0, y: 0, w: 100, h: 100, asset, name: 'dot.png', mime: 'image/png', groupId: 'g1' } as any)
    const note = src.create({ type: 'note', x: 120, y: 0, w: 100, h: 100, text: 'see picture', color: '#fff3a3', groupId: 'g1', link: img } as any)
    const far = src.create({ type: 'note', x: 900, y: 0, w: 100, h: 100, text: 'elsewhere', color: '#fff3a3', link: 'gone' } as any)
    const dst = new Board()
    const r = copyItems(src, dst, [img, note, far])
    expect(assetData(dst, asset)).toEqual(new Uint8Array([1, 2, 3, 4]))
    expect(assetMap(dst).size).toBe(1)
    const ci = dst.get(r.created[img])!
    const cn = dst.get(r.created[note]) as NoteItem
    expect(ci.groupId).toBe(cn.groupId)
    expect(ci.groupId).not.toBe('g1')
    expect(cn.link).toBe(ci.id)
    expect(dst.get(r.created[far])!.link).toBeNull()
  })

  it('sizes copies for where they land: into a nested board, and to read well in the view', () => {
    const p = plan()
    const dst = new Board()
    const inner = dst.create({ type: 'board', x: 0, y: 0, w: 100, h: 80, s: 0.1, text: 'Small', color: '#888' } as any)
    const r = copyItems(p.b, dst, [p.ids.a], { parent: inner, center: { x: 50, y: 40 } })
    const s = dst.get(r.top[0]) as ShapeItem
    expect(r.scale).toBe(0.1)
    expect(s.parentId).toBe(inner)
    expect(s.w).toBeCloseTo((p.b.get(p.ids.a) as ShapeItem).w * 0.1)
    expect(s.fontSize).toBeCloseTo(1.8)
    // A whole board copied into a small view shrinks to fit about 60% of it.
    const r2 = copyItems(p.b, new Board(), [p.ids.q], { center: { x: 0, y: 0 }, fit: { w: 1000, h: 1000 } })
    expect(r2.scale).toBe(0.5)
    expect(() => copyItems(p.b, dst, ['nope'])).toThrow(/No item/)
  })
})

describe('where copies land', () => {
  it('next to your work, not on top of it', () => {
    const src = new Board()
    const n = src.create({ type: 'note', x: 0, y: 0, w: 200, h: 200, text: 'from elsewhere', color: '#fff3a3' } as any)
    const dst = new Board()
    const mine = dst.create({ type: 'shape', kind: 'rect', x: -150, y: -60, w: 300, h: 120, text: 'mine', color: '#000', fill: 'none' } as any)
    const r = copyItems(src, dst, [n], { center: { x: 0, y: 0 }, avoid: [dst.get(mine)!].map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h })) })
    const c = dst.get(r.top[0])!
    const m = dst.get(mine)!
    const overlap = c.x < m.x + m.w && c.x + c.w > m.x && c.y < m.y + m.h && c.y + c.h > m.y
    expect(overlap).toBe(false)
    // Still near the middle of the view.
    expect(Math.hypot(c.x + c.w / 2, c.y + c.h / 2)).toBeLessThan(400)
  })
})
