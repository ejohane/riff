import type { Board, NewItem } from './core/board'
import { seedDocContent } from './render/items/doc'
import { NOTE_COLORS } from './tools/tools'
import { INK_COLORS } from './core/state'
import { normalizeInk } from './render/ink'

/** Deterministic random numbers so benchmark boards are identical every run. */
export const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}

const scribble = (r: () => number, cx: number, cy: number, size: number) => {
  const pts: number[] = []
  let x = cx,
    y = cy,
    a = r() * Math.PI * 2
  const n = 20 + Math.floor(r() * 60)
  for (let i = 0; i < n; i++) {
    a += (r() - 0.5) * 0.9
    x += Math.cos(a) * size * 0.08
    y += Math.sin(a) * size * 0.08
    pts.push(x, y, 0.3 + r() * 0.5)
  }
  return pts
}

export const inkFrom = (abs: number[], color: string, size = 6): NewItem => ({
  type: 'ink',
  ...normalizeInk(abs, size),
  color,
  size,
  simulatePressure: false,
})

export const DOC_TEXT = [
  'Riff is an infinite canvas where everything is a real web element in one stacking order.',
  'That is why ink can sit on top of a live video, a website or this document.',
  'Double-click this card to edit it. The text is stored in the board itself and saves with it.',
]

/**
 * A benchmark board: `n` items spread over a large area, a mix of ink,
 * shapes, notes and documents, plus `embeds` live embeds near the middle.
 */
export const seedBench = (board: Board, n: number, embeds: number, embedUrl: string) => {
  const r = rng(42)
  const side = Math.sqrt(n) * 220
  const items: NewItem[] = []
  const docs = Math.min(10, Math.floor(n / 100))
  for (let i = 0; i < n - embeds - docs; i++) {
    const x = r() * side - side / 2
    const y = r() * side - side / 2
    const k = r()
    if (k < 0.6) items.push(inkFrom(scribble(r, x, y, 160), INK_COLORS[Math.floor(r() * INK_COLORS.length)], 4 + r() * 6))
    else if (k < 0.8) items.push({ type: 'shape', kind: (['rect', 'ellipse', 'diamond'] as const)[Math.floor(r() * 3)], x, y, w: 60 + r() * 160, h: 50 + r() * 120, color: INK_COLORS[Math.floor(r() * INK_COLORS.length)], fill: 'tint', text: '' })
    else items.push({ type: 'note', x, y, w: 180, h: 180, text: `Note ${i}\nSome thoughts to riff on.`, color: NOTE_COLORS[i % NOTE_COLORS.length] })
  }
  const ids = board.createMany(items)
  void ids
  board.transact(() => {
    for (let i = 0; i < docs; i++) {
      const id = board.create({ type: 'doc', x: r() * side - side / 2, y: r() * side - side / 2, w: 420, h: 300 })
      seedDocContent(board.docContent(id)!, `Document ${i + 1}`, DOC_TEXT)
    }
    // Embeds in a ring around the centre so ~all are on screen at the default zoom.
    for (let i = 0; i < embeds; i++) {
      const a = (i / Math.max(1, embeds)) * Math.PI * 2
      board.create({ type: 'embed', x: Math.cos(a) * 700 - 240, y: Math.sin(a) * 450 - 135, w: 480, h: 270, url: embedUrl + (embedUrl.includes('?') ? '&' : '?') + 'i=' + i, title: `Live embed ${i + 1}` })
    }
  })
}

/** The first-run board: a document, a YouTube video, a note, and ink drawn over all three. */
export const seedWelcome = (board: Board) => {
  board.transact(() => {
    const doc = board.create({ type: 'doc', x: -560, y: -220, w: 440, h: 320 })
    seedDocContent(board.docContent(doc)!, 'Welcome to Riff', DOC_TEXT)
    board.create({ type: 'embed', x: -60, y: -220, w: 560, h: 315 + 28, url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', title: 'Big Buck Bunny (YouTube)' })
    board.create({ type: 'note', x: 560, y: -200, w: 220, h: 220, text: 'Press D and draw anywhere, even over the video.\n\nDouble-click the video to play it.', color: NOTE_COLORS[0] })
    // A circle and an arrow drawn over the video and the document.
    const circle: number[] = []
    for (let i = 0; i <= 64; i++) {
      const a = (i / 64) * Math.PI * 2.1
      circle.push(220 + Math.cos(a) * 210, -40 + Math.sin(a) * 120, 0.5)
    }
    board.create(inkFrom(circle, '#e5484d', 8))
    const arrow = [-150, 40, 0.5, -60, 10, 0.5, 20, -20, 0.5]
    board.create(inkFrom(arrow, '#e5484d', 8))
    board.create(inkFrom([0, -40, 0.5, 20, -20, 0.5, -10, 5, 0.5], '#e5484d', 8))
  })
}

/**
 * The zoom demo: a document, a website and a board on the top level. The
 * board holds a smaller board, which holds a smaller one again, each with
 * its own notes, documents and ink. Opened with `?demo=dive`.
 */
export const seedDive = (board: Board, siteUrl: string) => {
  board.transact(() => {
    const doc = board.create({ type: 'doc', x: -760, y: -260, w: 440, h: 320 })
    seedDocContent(board.docContent(doc)!, 'Product spec', [
      'Double-click this document to dive in. Then type, or press D and write in the margin.',
      'Your notes belong to the document: move it and they come along.',
    ])
    // A note written in the spec's margin belongs to the spec.
    board.create({ ...inkFrom([-300, -230, 0.5, -270, -250, 0.5, -240, -232, 0.5, -210, -252, 0.5], '#e5484d', 5), parentId: doc })
    board.create({ type: 'text', parentId: doc, x: -305, y: -215, w: 140, h: 22, text: 'ask design!', color: '#e5484d', fontSize: 17 })
    board.create({ type: 'embed', x: -240, y: -260, w: 520, h: 330, url: siteUrl, title: 'Prototype site' })
    board.create({ type: 'note', x: -240, y: 110, w: 200, h: 200, text: 'Zoom into any card: it opens up. Keep zooming and you are inside it.', color: NOTE_COLORS[0] })

    // Level 1: a board on the board.
    const L1 = board.create({ type: 'board', x: 340, y: -260, w: 600, h: 400, s: 0.625, text: 'Launch plan', color: '#0b7cff' })
    const k1 = 0.625
    const at1 = (x: number, y: number) => ({ x: 340 + x * k1, y: -260 + y * k1 })
    const d1 = board.create({ type: 'doc', parentId: L1, ...at1(40, 80), w: 300 * k1, h: 220 * k1, s: k1 * 0.68 })
    seedDocContent(board.docContent(d1)!, 'Launch checklist', ['Beta invites go out Monday.', 'Pricing page reviewed by Friday.'])
    board.create({ type: 'note', parentId: L1, ...at1(380, 80), w: 140 * k1, h: 140 * k1, s: k1 * 0.7, text: 'Ship date: March 3', color: NOTE_COLORS[2] })
    board.create({ type: 'note', parentId: L1, ...at1(380, 250), w: 140 * k1, h: 140 * k1, s: k1 * 0.7, text: 'Risks: pricing, onboarding', color: NOTE_COLORS[1] })

    // Level 2: a board inside that board.
    const L2box = { ...at1(560, 80), w: 330 * k1, h: 210 * k1 }
    const k2 = L2box.w / 960
    const L2 = board.create({ type: 'board', parentId: L1, ...L2box, s: k2, text: 'Research', color: '#8e4ec6' })
    const at2 = (x: number, y: number) => ({ x: L2box.x + x * k2, y: L2box.y + y * k2 })
    const d2 = board.create({ type: 'doc', parentId: L2, ...at2(40, 80), w: 440 * k2, h: 320 * k2, s: k2 })
    seedDocContent(board.docContent(d2)!, 'Interview notes', ['Five of six people wanted to annotate a live page.', 'Nobody wanted another app to switch to.'])
    board.create({ type: 'note', parentId: L2, ...at2(520, 80), w: 180 * k2, h: 180 * k2, s: k2 * 0.9, text: '6 interviews done', color: NOTE_COLORS[3] })

    // Level 3: and another one inside that.
    const L3box = { ...at2(520, 300), w: 380 * k2, h: 250 * k2 }
    const k3 = L3box.w / 960
    const L3 = board.create({ type: 'board', parentId: L2, ...L3box, s: k3, text: 'Raw data', color: '#2fa84f' })
    const at3 = (x: number, y: number) => ({ x: L3box.x + x * k3, y: L3box.y + y * k3 })
    board.create({ type: 'note', parentId: L3, ...at3(60, 90), w: 220 * k3, h: 220 * k3, s: k3, text: 'P1: "I want to draw on the Figma file itself."', color: NOTE_COLORS[0] })
    board.create({ type: 'note', parentId: L3, ...at3(320, 90), w: 220 * k3, h: 220 * k3, s: k3, text: 'P4: "Zooming in should just open it."', color: NOTE_COLORS[0] })
    const p = at3(600, 140)
    board.create({ type: 'shape', parentId: L3, kind: 'ellipse', x: p.x, y: p.y, w: 260 * k3, h: 140 * k3, color: '#2fa84f', fill: 'tint', text: 'Turtles all the way down', size: 2.5 * k3, fontSize: 22 * k3 })
  })
}
