import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clearBoard, freshBoard, items, nextFrames } from './helpers'

/**
 * Paste and drop anything onto a board. Files reach the page the way the
 * browser delivers them: real clipboard pastes (Ctrl+V after writing the
 * system clipboard) where Chromium allows it, and DataTransfer drop events
 * carrying real file bytes for drags from the desktop.
 */

const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url))
const fixture = (name: string) => readFileSync(join(FIXTURES, name))

type FileSpec = { name: string; type: string; b64: string }
const spec = (name: string, type: string): FileSpec => ({ name, type, b64: fixture(name).toString('base64') })

/** Drop files (and/or text) on the board at a screen point, through the same events a desktop drag sends. */
const drop = async (page: Page, at: { x: number; y: number }, files: FileSpec[], data: Record<string, string> = {}) => {
  await page.evaluate(({ at, files, data }) => {
    const dt = new DataTransfer()
    for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: f.type }))
    for (const [k, v] of Object.entries(data)) dt.setData(k, v)
    const root = document.querySelector('.riff-viewport')!
    const opts = { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, dataTransfer: dt }
    root.dispatchEvent(new DragEvent('dragenter', opts))
    root.dispatchEvent(new DragEvent('dragover', opts))
    root.dispatchEvent(new DragEvent('drop', opts))
  }, { at, files, data })
  await settle(page)
}

/** Paste with a clipboard holding these types, through a paste event like the browser fires for Ctrl+V. */
const pasteEvent = async (page: Page, data: Record<string, string>, files: FileSpec[] = []) => {
  await page.evaluate(({ data, files }) => {
    const dt = new DataTransfer()
    for (const f of files) dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: f.type }))
    for (const [k, v] of Object.entries(data)) dt.setData(k, v)
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, { data, files })
  await settle(page)
}

const settle = async (page: Page) => {
  await page.evaluate(() => (window as any).__riff.app.ingest.pending)
  await nextFrames(page, 3)
}

const app = (page: Page, fn: string) => page.evaluate(fn)

test.beforeEach(async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await freshBoard(page)
  await clearBoard(page)
})

test('a real Ctrl+V of a copied picture adds it where the pointer is', async ({ page }) => {
  // Put a PNG on the system clipboard, the way a screenshot tool does.
  await page.evaluate(async (b64) => {
    const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' })
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
  }, fixture('screenshot.png').toString('base64'))
  await page.mouse.move(500, 400)
  await page.keyboard.press('Control+V')
  await settle(page)
  const all = await items(page)
  expect(all).toHaveLength(1)
  const img = all[0]
  expect(img.type).toBe('image')
  expect(img.mime).toBe('image/png')
  // 640x400 picture, shown at its size, centred on the pointer (camera at 0,0 zoom 1).
  expect(img.w).toBeCloseTo(640, 0)
  expect(img.h).toBeCloseTo(400, 0)
  expect(img.x + img.w / 2).toBeCloseTo(500, 0)
  expect(img.y + img.h / 2).toBeCloseTo(400, 0)
  // The bytes are on the board and the picture is drawn.
  const shown = await page.locator(`[data-id="${img.id}"] img`).evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)
  expect(shown).toBe(640)
  // (Chromium re-encodes clipboard pictures, so the bytes differ from the file; the picture is the same size.)
  const stored = await page.evaluate((id) => { const m = (window as any).__riff.app.board.doc.getMap('assets').get(id); return { bytes: m.get('data').length, w: m.get('width'), mime: m.get('mime') } }, img.asset)
  expect(stored.bytes).toBeGreaterThan(1000)
  expect(stored).toMatchObject({ w: 640, mime: 'image/png' })
  // One undo step takes it away.
  await page.keyboard.press('Control+Z')
  await nextFrames(page)
  expect(await items(page)).toHaveLength(0)
})

test('dropping several files lays them out where they were dropped', async ({ page }) => {
  await drop(page, { x: 700, y: 430 }, [spec('photo.png', 'image/png'), spec('spec.pdf', 'application/pdf'), spec('clip.webm', 'video/webm'), spec('scores.csv', 'text/csv'), spec('notes.md', '')])
  const all = (await items(page)).sort((a: any, b: any) => a.z - b.z)
  expect(all.map((i: any) => i.type)).toEqual(['image', 'pdf', 'media', 'file', 'doc'])
  // The drop hint is gone once dropped.
  await expect(page.locator('.riff-dropzone')).toBeHidden()
  const selected = await app(page, '[...window.__riff.app.state.selection.peek()].length')
  expect(selected).toBe(5)
  // Nothing overlaps.
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i], b = all[j]
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
      expect(overlap, `${a.type} and ${b.type} overlap`).toBe(false)
    }
  // Grouped around the drop point.
  const minX = Math.min(...all.map((i: any) => i.x)), maxX = Math.max(...all.map((i: any) => i.x + i.w))
  expect((minX + maxX) / 2).toBeCloseTo(700, -1)
  // Each kind shows its content.
  const pdf = all.find((i: any) => i.type === 'pdf')
  expect(pdf.pages).toBe(3)
  await expect(page.locator(`[data-id="${pdf.id}"] .riff-pdf-page`)).toHaveCount(3)
  await expect(page.locator(`[data-id="${pdf.id}"] .riff-pdf-page.drawn`).first()).toBeVisible()
  await page.evaluate(() => (window as any).__riff.app.zoomToFit())
  await page.waitForTimeout(600)
  const media = all.find((i: any) => i.type === 'media')
  expect(Math.round((media.w / media.h) * 9)).toBe(16)
  await expect.poll(() => page.locator(`[data-id="${media.id}"] video`).evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1)
  const file = all.find((i: any) => i.type === 'file')
  await expect(page.locator(`[data-id="${file.id}"] .riff-file-name`)).toHaveText('scores.csv')
  await expect(page.locator(`[data-id="${file.id}"] .riff-file-badge`)).toHaveText('CSV')
  const doc = all.find((i: any) => i.type === 'doc')
  await expect(page.locator(`[data-id="${doc.id}"] h1, [data-id="${doc.id}"] h2`).first()).toHaveText('Launch checklist')
  await expect(page.locator(`[data-id="${doc.id}"] li`)).toHaveCount(5)
})

test('the PDF draws every page, sharper as you zoom in', async ({ page }) => {
  await drop(page, { x: 700, y: 430 }, [spec('spec.pdf', 'application/pdf')])
  const [pdf] = await items(page)
  // Fit the whole PDF: three pages stacked.
  await page.evaluate((id) => (window as any).__riff.app.state.select([id]), pdf.id)
  await page.keyboard.press('Shift+2')
  await page.waitForTimeout(800)
  const pages = page.locator(`[data-id="${pdf.id}"] .riff-pdf-page`)
  await expect(page.locator(`[data-id="${pdf.id}"] .riff-pdf-page.drawn`)).toHaveCount(3)
  const before = await pages.nth(1).locator('canvas').evaluate((c: HTMLCanvasElement) => c.width)
  // Zoom right into page 2.
  await page.evaluate(({ id }) => {
    const app = (window as any).__riff.app
    const it = app.board.get(id)
    app.state.select([])
    app.camera.set(app.camera.fitState({ x: it.x, y: it.y + it.h * 0.45, w: it.w, h: 40 }, 0, 40))
  }, { id: pdf.id })
  await expect.poll(() => pages.nth(1).locator('canvas').evaluate((c: HTMLCanvasElement) => c.width), { timeout: 5000 }).toBeGreaterThan(before)
})

test('links: players embed, pages become cards, picture links become pictures', async ({ page }) => {
  await page.mouse.move(400, 300)
  await pasteEvent(page, { 'text/plain': 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' })
  await page.mouse.move(1000, 250)
  await pasteEvent(page, { 'text/plain': 'https://example.com/some/article' })
  await page.mouse.move(400, 650)
  await pasteEvent(page, { 'text/plain': 'https://upload.example.org/cat.png' })
  await page.mouse.move(1000, 650)
  await pasteEvent(page, { 'text/plain': 'https://docs.google.com/document/d/abc123/edit' })
  const all = (await items(page)).sort((a: any, b: any) => a.z - b.z)
  expect(all.map((i: any) => i.type)).toEqual(['embed', 'link', 'image', 'embed'])
  const card = all[1]
  // Without a Riff server (this static build) the card shows the site's name.
  await expect.poll(async () => (await items(page)).find((i: any) => i.id === card.id).site).toBe('example.com')
  await expect(page.locator(`[data-id="${card.id}"] .riff-link-title`)).toHaveText('example.com')
  expect(all[2].src).toBe('https://upload.example.org/cat.png')
  expect(all[3].url).toContain('docs.google.com')
  // Card <-> live page, in place, from the menu.
  await page.evaluate((id) => (window as any).__riff.app.state.select([id]), card.id)
  const el = await page.locator(`[data-id="${card.id}"]`).boundingBox()
  await page.mouse.click(el!.x + el!.width / 2, el!.y + el!.height / 2, { button: 'right' })
  await page.getByTestId('menu-as-embed').click()
  const after = await items(page)
  const embed = after.find((i: any) => i.type === 'embed' && i.url === 'https://example.com/some/article')
  expect(embed).toBeTruthy()
  expect(embed.x).toBeCloseTo(card.x, 3)
  expect(after.some((i: any) => i.id === card.id)).toBe(false)
  await page.keyboard.press('Control+Z')
  await nextFrames(page)
  expect((await items(page)).some((i: any) => i.id === card.id)).toBe(true)
})

test('several links at once become several items', async ({ page }) => {
  await pasteEvent(page, { 'text/plain': 'https://a.example.com/one\nhttps://b.example.com/two\nhttps://figma.com/design/xyz/Thing' })
  const all = await items(page)
  expect(all.map((i: any) => i.type).sort()).toEqual(['embed', 'link', 'link'])
})

test('text: short becomes a note, long or rich text becomes a document', async ({ page }) => {
  await pasteEvent(page, { 'text/plain': 'Call Dana about the launch' })
  let all = await items(page)
  expect(all).toHaveLength(1)
  expect(all[0].type).toBe('note')
  expect(all[0].text).toBe('Call Dana about the launch')

  const html = '<meta charset="utf-8"><h1>Q3 plan</h1><p>We ship <b>three</b> things.</p><ul><li>Library</li><li>Paste anything</li></ul><ol><li>First</li><li>Second</li></ol><script>alert(1)</script>'
  await pasteEvent(page, { 'text/html': html, 'text/plain': 'Q3 plan\nWe ship three things.\nLibrary\nPaste anything\nFirst\nSecond' })
  all = await items(page)
  const doc = all.find((i: any) => i.type === 'doc')
  expect(doc).toBeTruthy()
  const md = await page.evaluate((id) => (window as any).__riff.boardTools?.docMarkdown?.(id) ?? document.querySelector(`[data-id="${id}"] .ProseMirror`)?.innerHTML, doc.id)
  expect(md).toContain('Q3 plan')
  await expect(page.locator(`[data-id="${doc.id}"] li`)).toHaveCount(4)
  await expect(page.locator(`[data-id="${doc.id}"] ol li`)).toHaveCount(2)
  expect(md).not.toContain('alert')

  const long = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of a long paste that goes on.`).join('\n')
  await pasteEvent(page, { 'text/plain': long })
  all = await items(page)
  expect(all.filter((i: any) => i.type === 'doc')).toHaveLength(2)
})

test('typing in a note keeps pasted text in the note', async ({ page }) => {
  const id = await page.evaluate(() => (window as any).__riff.app.board.create({ type: 'note', x: 100, y: 100, w: 220, h: 220, text: '', color: '#ffd43b' }))
  await page.evaluate((id) => ((window as any).__riff.app.state.editing.value = id), id)
  await page.evaluate(() => navigator.clipboard.writeText('hello from the clipboard'))
  await page.keyboard.press('Control+V')
  await settle(page)
  const all = await items(page)
  expect(all).toHaveLength(1)
  expect(all[0].text).toContain('hello from the clipboard')
})

test('while dived into a board, what you drop belongs to it and is sized for the zoom', async ({ page }) => {
  const board = await page.evaluate(() => (window as any).__riff.app.board.create({ type: 'board', x: 0, y: 0, w: 960, h: 600, text: 'Research', color: '#0b7cff' }))
  await page.evaluate((id) => (window as any).__riff.app.diveInto(id), board)
  await page.waitForTimeout(600)
  // Zoom deep inside the board.
  await page.evaluate(() => {
    const app = (window as any).__riff.app
    app.camera.set({ x: -100, y: -100, z: 8 })
  })
  await nextFrames(page)
  await drop(page, { x: 700, y: 430 }, [spec('screenshot.png', 'image/png')])
  const img = (await items(page)).find((i: any) => i.type === 'image')
  expect(img.parentId).toBe(board)
  // At 8x, a 640px picture is 80 board units wide, so it looks 640px wide on screen.
  expect(img.w).toBeCloseTo(80, 3)
  // The drop hint named where it lands.
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['x'], 'x.txt', { type: 'text/plain' }))
    document.querySelector('.riff-viewport')!.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
  })
  await expect(page.locator('.riff-dropzone')).toBeVisible()
  await expect(page.locator('.riff-dropzone')).toHaveText('Drop to add to Research')
})

test('pictures and files survive a reload and copy into another board', async ({ page }) => {
  const name = new URL(page.url()).searchParams.get('board')!
  await drop(page, { x: 600, y: 400 }, [spec('photo.png', 'image/png'), spec('spec.pdf', 'application/pdf')])
  await page.waitForTimeout(500)
  await page.reload()
  await page.waitForSelector('body[data-ready=true]')
  await settle(page)
  const all = await items(page)
  expect(all.map((i: any) => i.type).sort()).toEqual(['image', 'pdf'])
  const img = all.find((i: any) => i.type === 'image')
  await expect.poll(() => page.locator(`[data-id="${img.id}"] img`).evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1200)
  // Copy both, open a different board, paste: the bytes come along.
  await page.evaluate(() => (window as any).__riff.app.state.select((window as any).__riff.app.board.ids()))
  await page.keyboard.press('Control+C')
  await page.waitForTimeout(200)
  await page.goto(`/?board=${name}-other`)
  await page.waitForSelector('body[data-ready=true]')
  await clearBoard(page)
  await page.keyboard.press('Control+V')
  await settle(page)
  const copied = await items(page)
  expect(copied.map((i: any) => i.type).sort()).toEqual(['image', 'pdf'])
  const cimg = copied.find((i: any) => i.type === 'image')
  await expect.poll(() => page.locator(`[data-id="${cimg.id}"] img`).evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1200)
  const cpdf = copied.find((i: any) => i.type === 'pdf')
  await expect(page.locator(`[data-id="${cpdf.id}"] .riff-pdf-page.drawn`).first()).toBeVisible()
})

test('the toolbar file picker adds files too', async ({ page }) => {
  await page.getByTestId('add-files-input').setInputFiles([join(FIXTURES, 'photo.png'), join(FIXTURES, 'clip.webm')])
  await settle(page)
  const all = await items(page)
  expect(all.map((i: any) => i.type).sort()).toEqual(['image', 'media'])
})

test('a video plays once you dive into it', async ({ page }) => {
  await drop(page, { x: 600, y: 400 }, [spec('clip.webm', 'video/webm')])
  const [v] = await items(page)
  const el = page.locator(`[data-id="${v.id}"]`)
  const b = (await el.boundingBox())!
  await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2)
  await page.waitForTimeout(600)
  expect(await page.evaluate(() => (window as any).__riff.app.state.focus.peek())).toBe(v.id)
  await page.locator(`[data-id="${v.id}"] video`).evaluate((video: HTMLVideoElement) => { video.muted = true; return video.play() })
  await page.waitForTimeout(700)
  const t = await page.locator(`[data-id="${v.id}"] video`).evaluate((video: HTMLVideoElement) => video.currentTime)
  expect(t).toBeGreaterThan(0.3)
})

test('a file that is too big is turned away with a message', async ({ page }) => {
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.items.add(new File([new Uint8Array(51 * 1024 * 1024)], 'huge.bin'))
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await settle(page)
  expect(await items(page)).toHaveLength(0)
  await expect(page.locator('.riff-toast')).toContainText('huge.bin is too big')
})

test('exporting a board with a picture includes the picture', async ({ page }) => {
  await drop(page, { x: 600, y: 400 }, [spec('screenshot.png', 'image/png'), spec('spec.pdf', 'application/pdf')])
  const svg = await page.evaluate(() => (window as any).__riff.app.exportSvg('all').svg as string)
  expect(svg).toContain('data:image/png;base64,')
  expect(svg).toContain('spec.pdf')
})
