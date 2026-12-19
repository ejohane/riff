import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Board } from '../src/core/board'
import { Camera, MAX_ZOOM, MIN_ZOOM } from '../src/core/camera'
import { resolveEmbed } from '../src/core/embeds'
import { SpatialIndex } from '../src/core/spatial'
import { normalizeInk } from '../src/render/ink'
import { inkHit } from '../src/render/renderer'

describe('camera', () => {
  it('round-trips screen and world coordinates', () => {
    const c = new Camera()
    c.set({ x: 120, y: -40, z: 2.5 })
    const w = c.screenToWorld({ x: 300, y: 200 })
    const s = c.worldToScreen(w)
    expect(s.x).toBeCloseTo(300)
    expect(s.y).toBeCloseTo(200)
  })

  it('keeps the point under the cursor fixed while zooming', () => {
    const c = new Camera()
    c.set({ x: 33, y: 77, z: 0.8 })
    const p = { x: 410, y: 260 }
    const before = c.screenToWorld(p)
    c.zoomAt(p, 3.2)
    const after = c.screenToWorld(p)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
    expect(c.z).toBeCloseTo(3.2)
  })

  it('clamps zoom', () => {
    const c = new Camera()
    c.zoomAt({ x: 0, y: 0 }, 1e6)
    expect(c.z).toBe(MAX_ZOOM)
    c.zoomAt({ x: 0, y: 0 }, 1e-6)
    expect(c.z).toBe(MIN_ZOOM)
  })

  it('fits a box in the viewport', () => {
    const c = new Camera()
    c.viewport.value = { w: 1000, h: 800 }
    c.set(c.fitState({ x: 5000, y: 5000, w: 2000, h: 1000 }, 0, 10))
    const vp = c.viewportWorld()
    expect(vp.x).toBeLessThanOrEqual(5000)
    expect(vp.x + vp.w).toBeGreaterThanOrEqual(7000)
    expect(c.z).toBeCloseTo(0.5)
  })
})

describe('spatial index', () => {
  it('finds exactly the items that intersect a query', () => {
    const idx = new SpatialIndex(100)
    const boxes = new Map<string, { x: number; y: number; w: number; h: number }>()
    let seed = 7
    const r = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 2 ** 32)
    for (let i = 0; i < 2000; i++) {
      const b = { x: r() * 5000 - 2500, y: r() * 5000 - 2500, w: r() * 300, h: r() * 300 }
      boxes.set('i' + i, b)
      idx.upsert('i' + i, b)
    }
    idx.upsert('huge', { x: -1e5, y: -1e5, w: 2e5, h: 2e5 })
    boxes.set('huge', { x: -1e5, y: -1e5, w: 2e5, h: 2e5 })
    for (const q of [
      { x: 0, y: 0, w: 400, h: 300 },
      { x: -3000, y: -3000, w: 6000, h: 6000 },
      { x: 1000, y: -200, w: 10, h: 10 },
    ]) {
      const expected = [...boxes].filter(([, b]) => b.x <= q.x + q.w && b.x + b.w >= q.x && b.y <= q.y + q.h && b.y + b.h >= q.y).map(([id]) => id)
      expect([...idx.query(q)].sort()).toEqual(expected.sort())
    }
  })

  it('moves and removes items', () => {
    const idx = new SpatialIndex(100)
    idx.upsert('a', { x: 0, y: 0, w: 10, h: 10 })
    idx.upsert('a', { x: 1000, y: 1000, w: 10, h: 10 })
    expect(idx.query({ x: 0, y: 0, w: 50, h: 50 }).size).toBe(0)
    expect(idx.query({ x: 990, y: 990, w: 50, h: 50 }).has('a')).toBe(true)
    idx.remove('a')
    expect(idx.query({ x: 990, y: 990, w: 50, h: 50 }).size).toBe(0)
  })
})

describe('board', () => {
  it('creates items in one stacking order', () => {
    const b = new Board()
    const a = b.create({ type: 'shape', kind: 'rect', fill: 'none', text: '', x: 0, y: 0, w: 10, h: 10, color: 'red' })
    const c = b.create({ type: 'embed', x: 0, y: 0, w: 10, h: 10, url: 'https://example.com', title: 'x' })
    const d = b.create({ type: 'ink', x: 0, y: 0, w: 10, h: 10, points: [1, 1, 0.5], color: '#000', size: 4, simulatePressure: true })
    expect(b.get(a)!.z).toBeLessThan(b.get(c)!.z)
    expect(b.get(c)!.z).toBeLessThan(b.get(d)!.z)
    b.bringToFront([a])
    expect(b.get(a)!.z).toBeGreaterThan(b.get(d)!.z)
    b.sendToBack([d])
    expect(b.get(d)!.z).toBeLessThan(b.get(c)!.z)
  })

  it('undoes and redoes edits', () => {
    const b = new Board()
    const id = b.create({ type: 'shape', kind: 'rect', fill: 'none', text: '', x: 0, y: 0, w: 10, h: 10, color: 'red' })
    b.stopCapturing()
    b.update(id, { x: 50 })
    b.stopCapturing()
    expect(b.get(id)!.x).toBe(50)
    b.undo.undo()
    expect(b.get(id)!.x).toBe(0)
    b.undo.undo()
    expect(b.has(id)).toBe(false)
    b.undo.redo()
    b.undo.redo()
    expect(b.get(id)!.x).toBe(50)
  })

  it('saves and loads the whole board, document text included', () => {
    const b = new Board()
    const id = b.create({ type: 'doc', x: 1, y: 2, w: 300, h: 200 })
    b.create({ type: 'note', x: 5, y: 5, w: 100, h: 100, text: 'hello', color: '#ff0' })
    const frag = b.docContent(id)!
    const { XmlElement, XmlText } = Y
    const p = new XmlElement('paragraph')
    p.insert(0, [new XmlText('riff text')])
    frag.insert(0, [p])
    const bytes = b.encode()
    const b2 = new Board()
    b2.load(bytes)
    expect(b2.size).toBe(2)
    expect(b2.get(id)).toMatchObject({ type: 'doc', x: 1, y: 2 })
    expect(b2.docContent(id)!.toString()).toContain('riff text')
  })

  it('reports changes with ids', () => {
    const b = new Board()
    const seen: string[] = []
    b.onChange((c) => seen.push(...[...c.added].map((x) => '+' + x), ...[...c.updated].map((x) => '~' + x), ...[...c.removed].map((x) => '-' + x)))
    const id = b.create({ type: 'shape', kind: 'rect', fill: 'none', text: '', x: 0, y: 0, w: 10, h: 10, color: 'red' })
    b.update(id, { x: 3 })
    b.delete([id])
    expect(seen).toEqual(['+' + id, '~' + id, '-' + id])
  })
})

describe('ink', () => {
  it('normalizes points relative to padded bounds', () => {
    const n = normalizeInk([10, 20, 0.5, 110, 70, 0.5], 4)
    expect(n).toMatchObject({ x: 6, y: 16, w: 108, h: 58 })
    expect(n.points.slice(0, 2)).toEqual([4, 4])
  })
  it('hit tests strokes by geometry, not bounding box', () => {
    const pts = [0, 0, 0.5, 100, 100, 0.5]
    expect(inkHit(pts, 0, 0, { x: 50, y: 52 }, 4)).toBe(true)
    expect(inkHit(pts, 0, 0, { x: 90, y: 10 }, 4)).toBe(false)
  })
})

describe('embeds', () => {
  it('recognises YouTube links in all common shapes', () => {
    for (const u of ['https://www.youtube.com/watch?v=aqz-KE-bpKQ', 'https://youtu.be/aqz-KE-bpKQ', 'https://www.youtube.com/shorts/aqz-KE-bpKQ'])
      expect(resolveEmbed(u)?.src).toBe('https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0')
  })
  it('wraps Figma links in the Figma embed', () => {
    expect(resolveEmbed('https://www.figma.com/design/abc/My-File')?.src).toMatch(/^https:\/\/www\.figma\.com\/embed\?embed_host=riff&url=/)
  })
  it('embeds other sites directly and rejects non-web links', () => {
    expect(resolveEmbed('https://example.com/page')?.kind).toBe('web')
    expect(resolveEmbed('javascript:alert(1)')).toBeNull()
  })
})
