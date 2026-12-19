import { describe, expect, it } from 'vitest'
import { Board } from '../src/core/board'
import { assetData, assetInfo, putAsset, unusedAssets, MAX_ASSET_BYTES } from '../src/core/assets'
import { linkKind, onlyUrls, resolveEmbed } from '../src/core/embeds'
import { allowsFraming, parseUnfurl } from '../src/core/unfurl'
import { fileKind, fitSize, layoutAround, mimeFor, textKind } from '../src/ingest/classify'
import { applyOps, readBoard } from '../src/agent/boardTools'
import { searchBoard } from '../src/nav/search'

describe('what a pasted file becomes', () => {
  it('sorts files by type and name', () => {
    expect(fileKind('shot.png', 'image/png', 10)).toBe('image')
    expect(fileKind('anim.gif', '', 10)).toBe('image')
    expect(fileKind('spec.pdf', 'application/pdf', 10)).toBe('pdf')
    expect(fileKind('spec.PDF', '', 10)).toBe('pdf')
    expect(fileKind('demo.mov', 'video/quicktime', 10)).toBe('media')
    expect(fileKind('talk.mp3', '', 10)).toBe('media')
    expect(fileKind('notes.md', '', 10)).toBe('text')
    expect(fileKind('notes.txt', 'text/plain', 10)).toBe('text')
    expect(fileKind('huge.txt', 'text/plain', 10_000_000)).toBe('file')
    expect(fileKind('data.csv', 'text/csv', 10)).toBe('file')
    expect(fileKind('archive.zip', 'application/zip', 10)).toBe('file')
  })

  it('guesses types the system left out', () => {
    expect(mimeFor('a.webm', '')).toBe('video/webm')
    expect(mimeFor('a.svg', '')).toBe('image/svg+xml')
    expect(mimeFor('a.bin', '')).toBe('application/octet-stream')
    expect(mimeFor('a.png', 'image/png')).toBe('image/png')
  })

  it('short text is a note, long or structured text is a document', () => {
    expect(textKind('Call Dana')).toBe('note')
    expect(textKind('line one\nline two')).toBe('note')
    expect(textKind('# Plan\n- one\n- two')).toBe('doc')
    expect(textKind('x'.repeat(400))).toBe('doc')
    expect(textKind(Array.from({ length: 8 }, (_, i) => `line ${i}`).join('\n'))).toBe('doc')
  })

  it('fits pictures without growing them', () => {
    expect(fitSize(640, 400, 960, 720)).toEqual({ w: 640, h: 400 })
    expect(fitSize(3000, 1500, 960, 720)).toEqual({ w: 960, h: 480 })
    expect(fitSize(500, 2000, 960, 720)).toEqual({ w: 180, h: 720 })
  })

  it('lays several items out in rows around the point, without overlap', () => {
    const sizes = [{ w: 100, h: 50 }, { w: 200, h: 100 }, { w: 300, h: 80 }, { w: 120, h: 120 }]
    const at = { x: 1000, y: 500 }
    const spots = layoutAround(sizes, at, 10, 450)
    const boxes = spots.map((p, i) => ({ ...p, ...sizes[i] }))
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j]
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false)
      }
    // Two rows: 100+200 fits in 450, then 300+120 does too, but not with the first row.
    expect(spots[0].y).toBe(spots[1].y)
    expect(spots[2].y).toBeGreaterThan(spots[0].y)
    // A single item is centred on the point; a very tall one starts just above it.
    expect(layoutAround([{ w: 100, h: 60 }], at, 10, 500)[0]).toEqual({ x: 950, y: 470 })
    expect(layoutAround([{ w: 100, h: 3000 }], at, 10, 500, 300)[0]).toEqual({ x: 950, y: 200 })
  })
})

describe('links', () => {
  it('embeds players and apps, makes cards of pages, pictures of picture links', () => {
    expect(linkKind('https://www.youtube.com/watch?v=abc')).toBe('embed')
    expect(linkKind('https://youtu.be/abc')).toBe('embed')
    expect(linkKind('https://www.figma.com/design/abc/Thing')).toBe('embed')
    expect(linkKind('https://vimeo.com/123456')).toBe('embed')
    expect(linkKind('https://www.loom.com/share/abc123')).toBe('embed')
    expect(linkKind('https://docs.google.com/spreadsheets/d/abc/edit#gid=0')).toBe('embed')
    expect(linkKind('https://codepen.io/someone/pen/xyz')).toBe('embed')
    expect(linkKind('https://open.spotify.com/track/abc')).toBe('embed')
    expect(linkKind('http://localhost:3000/my-app')).toBe('embed')
    expect(linkKind('https://example.com/a/b')).toBe('card')
    expect(linkKind('https://github.com/ejohane/riff')).toBe('card')
    expect(linkKind('https://cdn.example.com/x/cat.PNG?w=200')).toBe('image')
    expect(linkKind('mailto:a@b.c')).toBe(null)
  })

  it('turns share links into the address that plays inside a board', () => {
    expect(resolveEmbed('https://docs.google.com/document/d/abc/edit')!.src).toBe('https://docs.google.com/document/d/abc/preview')
    expect(resolveEmbed('https://vimeo.com/76979871')!.src).toBe('https://player.vimeo.com/video/76979871')
    expect(resolveEmbed('https://www.loom.com/share/abc')!.src).toBe('https://www.loom.com/embed/abc')
  })

  it('finds a list of links in pasted text, and nothing else', () => {
    expect(onlyUrls('https://a.com\nhttps://b.com  https://c.com')).toEqual(['https://a.com', 'https://b.com', 'https://c.com'])
    expect(onlyUrls('see https://a.com')).toBe(null)
    expect(onlyUrls('')).toBe(null)
  })

  it('reads a page’s title, summary, picture and icon', () => {
    const html = `<html><head>
      <title>Fallback &amp; title</title>
      <meta property="og:title" content="Riff &#8212; think on a board">
      <meta name="description" content="Plain description">
      <meta property="og:description" content='An infinite canvas for you &amp; your agent.'>
      <meta property="og:image" content="/social.png">
      <meta property="og:site_name" content="Riff">
      <link rel="icon" href="https://cdn.example.com/icon.svg">
    </head><body>hi</body></html>`
    expect(parseUnfurl(html, 'https://riff.example.com/page')).toEqual({
      url: 'https://riff.example.com/page',
      title: 'Riff — think on a board',
      description: 'An infinite canvas for you & your agent.',
      site: 'Riff',
      image: 'https://riff.example.com/social.png',
      icon: 'https://cdn.example.com/icon.svg',
      embeddable: true,
    })
  })

  it('falls back to <title>, the host name and /favicon.ico', () => {
    const u = parseUnfurl('<title>  Just a\n title </title>', 'https://www.example.org/x')
    expect(u.title).toBe('Just a title')
    expect(u.site).toBe('example.org')
    expect(u.icon).toBe('https://www.example.org/favicon.ico')
    expect(u.image).toBeUndefined()
    // Pictures can only come from the web.
    expect(parseUnfurl('<meta property="og:image" content="javascript:alert(1)">', 'https://a.com').image).toBeUndefined()
  })

  it('knows when a site refuses to be shown inside another page', () => {
    const h = (o: Record<string, string>) => ({ get: (k: string) => o[k] ?? null })
    expect(allowsFraming(h({}))).toBe(true)
    expect(allowsFraming(h({ 'x-frame-options': 'DENY' }))).toBe(false)
    expect(allowsFraming(h({ 'x-frame-options': 'SAMEORIGIN' }))).toBe(false)
    expect(allowsFraming(h({ 'content-security-policy': "default-src 'self'; frame-ancestors 'self'" }))).toBe(false)
    expect(allowsFraming(h({ 'content-security-policy': 'frame-ancestors *' }))).toBe(true)
    expect(allowsFraming(h({ 'content-security-policy': "script-src 'self'" }))).toBe(true)
  })
})

describe('assets: file bytes inside the board', () => {
  it('stores bytes once, by content, and they travel with the board', async () => {
    const board = new Board()
    const bytes = new Uint8Array([1, 2, 3, 4, 5])
    const a = await putAsset(board, bytes, { mime: 'image/png', name: 'a.png', width: 2, height: 3 })
    const b = await putAsset(board, bytes.slice(), { mime: 'image/png', name: 'copy.png' })
    expect(a).toBe(b)
    expect(board.doc.getMap('assets').size).toBe(1)
    expect(assetInfo(board, a)).toEqual({ mime: 'image/png', name: 'a.png', bytes: 5, width: 2, height: 3 })
    // A board saved to a file and opened again has the bytes.
    const copy = new Board()
    copy.load(board.encode())
    expect([...assetData(copy, a)!]).toEqual([1, 2, 3, 4, 5])
  })

  it('adding bytes is not an undo step, so undoing a paste keeps nothing broken', async () => {
    const board = new Board()
    const id = await putAsset(board, new Uint8Array([9, 9]), { mime: 'application/pdf', name: 'x.pdf' })
    board.create({ type: 'pdf', x: 0, y: 0, w: 100, h: 130, asset: id, name: 'x.pdf' })
    board.undo.undo()
    expect(board.size).toBe(0)
    expect(assetData(board, id)).toBeTruthy()
    board.undo.redo()
    expect(board.size).toBe(1)
    expect(unusedAssets(board)).toEqual([])
  })

  it('turns away files over the limit', async () => {
    const board = new Board()
    await expect(putAsset(board, new Uint8Array(MAX_ASSET_BYTES + 1), { mime: 'x', name: 'big.bin' })).rejects.toThrow(/too big/)
  })
})

describe('agents see pasted things', () => {
  it('read_board describes pictures, PDFs, files and links, and agents can add link cards', async () => {
    const board = new Board()
    const id = await putAsset(board, new Uint8Array([1]), { mime: 'application/pdf', name: 'spec.pdf' })
    board.create({ type: 'pdf', x: 0, y: 0, w: 612, h: 2400, asset: id, name: 'spec.pdf', pages: 3 })
    board.create({ type: 'image', x: 700, y: 0, w: 640, h: 400, asset: id, name: 'shot.png', mime: 'image/png' })
    applyOps(board, [{ op: 'create', type: 'link', x: 0, y: 3000, url: 'https://example.com/post' }])
    const read = readBoard(board, {})
    const types = read.items.map((i: any) => i.type).sort()
    expect(types).toEqual(['image', 'link', 'pdf'])
    expect(read.items.find((i: any) => i.type === 'pdf')).toMatchObject({ name: 'spec.pdf', pages: 3 })
    expect(read.items.find((i: any) => i.type === 'link')).toMatchObject({ url: 'https://example.com/post', title: 'example.com' })
  })
})

describe('search finds pasted things', () => {
  it('by file name and by a link card’s title and summary', () => {
    const board = new Board()
    board.create({ type: 'pdf', x: 0, y: 0, w: 612, h: 800, asset: 'a', name: 'Quarterly spec.pdf', pages: 3 })
    board.create({ type: 'link', x: 0, y: 900, w: 360, h: 316, url: 'https://example.com/x', title: 'Designing calm software', description: 'Tools that stay out of your way', site: 'Field Notes' })
    expect(searchBoard(board, 'quarterly').map((h) => h.type)).toEqual(['pdf'])
    expect(searchBoard(board, 'out of your way').map((h) => h.title)).toEqual(['Designing calm software'])
  })
})

