import { test, expect, type Page } from '@playwright/test'
import { freshBoard, clearBoard, items, nextFrames } from './helpers'

const LONG =
  'Pricing research: talk to five customers about annual plans, check what competitors charge for teams, ' +
  'and write up what we learn before Friday so the whole group can react to it on the board.'

/** Where the note's text really is on screen, compared with the note's inside. */
const geometry = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('.riff-note') as HTMLElement
    const text = el.querySelector('.riff-note-text') as HTMLElement
    const note = el.getBoundingClientRect()
    const r = document.createRange()
    r.selectNodeContents(text)
    const rects = [...r.getClientRects()].filter((q) => q.width > 0)
    const bottom = Math.max(...rects.map((q) => q.bottom))
    const right = Math.max(...rects.map((q) => q.right))
    const lineHeight = rects.length ? rects[0].height : 0
    return { note: { top: note.top, bottom: note.bottom, left: note.left, right: note.right }, bottom, right, lines: rects.length, lineHeight, fit: el.dataset.fit || '' }
  })

const typeIntoNewNote = async (page: Page, text: string) => {
  await page.keyboard.press('n')
  await page.mouse.click(500, 400)
  await page.keyboard.type(text)
}

test.describe('sticky note text fits its note', () => {
  test('text shrinks as you type, so it never spills out', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await typeIntoNewNote(page, 'Short')
    let g = await geometry(page)
    expect(g.fit).toBe('') // short text stays full size
    const fullLine = g.lineHeight

    // Type the rest; check after every few words that nothing spills out.
    let prevLine = fullLine
    for (const word of LONG.split(' ')) {
      await page.keyboard.type(' ' + word)
      g = await geometry(page)
      expect(g.bottom).toBeLessThanOrEqual(g.note.bottom + 0.5)
      expect(g.right).toBeLessThanOrEqual(g.note.right + 0.5)
      expect(g.lineHeight).toBeLessThanOrEqual(prevLine + 0.01) // only ever shrinks while adding text
      prevLine = g.lineHeight
    }
    expect(Number(g.fit)).toBeLessThan(0.85)
    expect(g.lineHeight).toBeLessThan(fullLine * 0.85)

    // Leave editing: the stored text is everything typed, and it still fits.
    await page.keyboard.press('Escape')
    await nextFrames(page)
    const note = (await items(page)).find((i: any) => i.type === 'note')
    expect(note.text).toBe('Short ' + LONG)
    g = await geometry(page)
    expect(g.bottom).toBeLessThanOrEqual(g.note.bottom + 0.5)
  })

  test('deleting text grows it back to full size', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await typeIntoNewNote(page, LONG)
    expect(Number((await geometry(page)).fit)).toBeLessThan(1)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('Ship it')
    const g = await geometry(page)
    expect(g.fit).toBe('')
  })

  test('a long word shrinks to fit instead of breaking in the middle', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await typeIntoNewNote(page, 'Supercalifragilisticexpialidocious')
    const g = await geometry(page)
    expect(g.lines).toBe(1)
    expect(Number(g.fit)).toBeLessThan(1)
    expect(g.right).toBeLessThanOrEqual(g.note.right)
  })

  test('zooming in makes tiny note text bigger on screen and it stays sharp', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const long = Array.from({ length: 6 }, () => LONG).join(' ')
    await page.evaluate((text) => {
      const app = (window as any).__riff.app
      app.board.create({ type: 'note', x: 0, y: 0, w: 200, h: 200, text, color: '#fff3a3' })
      app.camera.set({ x: 0, y: 0, z: 1 })
    }, long)
    await nextFrames(page, 3)
    const at1 = await geometry(page)
    expect(at1.bottom).toBeLessThanOrEqual(at1.note.bottom + 0.5)
    const k = Number(at1.fit)
    expect(k).toBeLessThan(0.4)
    // Zoom so the tiny text is the size of normal text on screen.
    const z = 1 / k
    await page.evaluate((z) => (window as any).__riff.app.camera.set({ x: 0, y: 0, z }), z)
    await nextFrames(page, 3)
    const near = await geometry(page)
    expect(near.lineHeight / at1.lineHeight).toBeGreaterThan(z * 0.95)
    expect(near.lineHeight).toBeGreaterThan(20) // about 18px text, like a normal note

    // Sharp, not a blown-up bitmap: compare edge contrast with a full-size note.
    const tiny = await sharpness(page, '.riff-note')
    await clearBoard(page)
    await page.evaluate(() => {
      const app = (window as any).__riff.app
      app.board.create({ type: 'note', x: 0, y: 0, w: 2000, h: 2000, text: 'Pricing research: talk to five customers about annual plans', color: '#fff3a3' })
    })
    await nextFrames(page, 3)
    const normal = await sharpness(page, '.riff-note')
    expect(tiny).toBeGreaterThan(normal * 0.8)
  })

  test('exported pictures shrink note text the same way', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const r = await page.evaluate((text) => {
      const app = (window as any).__riff.app
      const size = (t: string) => {
        app.board.delete(app.board.ids())
        app.board.create({ type: 'note', x: 0, y: 0, w: 200, h: 200, text: t, color: '#fff3a3' })
        return Number(/font-size="([\d.]+)"/.exec(app.exportSvg('all').svg)![1])
      }
      return { short: size('Hi'), long: size(text) }
    }, LONG)
    expect(r.short).toBe(18)
    expect(r.long).toBeLessThan(15)
  })
})

/** Mean absolute horizontal gradient over the text pixels: higher is crisper. */
const sharpness = async (page: Page, sel: string) => {
  const box = await page.evaluate((sel) => {
    const t = document.querySelector(sel + ' .riff-note-text') as HTMLElement
    const r = t.getBoundingClientRect()
    const vw = innerWidth
    const vh = innerHeight
    return { x: Math.max(0, r.left) + 20, y: Math.max(0, r.top) + 20, width: Math.min(400, vw - r.left - 40), height: Math.min(200, vh - r.top - 40) }
  }, sel)
  const png = await page.screenshot({ clip: box })
  return page.evaluate(async (b64) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + b64
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    let sum = 0
    let n = 0
    for (let y = 0; y < c.height; y++)
      for (let x = 1; x < c.width; x++) {
        const i = (y * c.width + x) * 4
        const g = Math.abs(d[i] - d[i - 4])
        if (g > 8) {
          sum += g
          n++
        }
      }
    return n ? sum / n : 0
  }, png.toString('base64'))
}
