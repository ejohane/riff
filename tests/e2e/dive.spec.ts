import { expect, test, type Page } from '@playwright/test'
import { addItem, camera, clearBoard, drag, freshBoard, isColor, items, nextFrames, pixel } from './helpers'

const start = async (page: Page) => {
  await freshBoard(page)
  await clearBoard(page)
}
const focus = (page: Page) => page.evaluate(() => (window as any).__riff.app.state.focus.peek())
const get = async (page: Page, id: string) => (await items(page)).find((i: any) => i.id === id)
const screenBox = (page: Page, id: string) =>
  page.evaluate((id) => {
    const a = (window as any).__riff.app
    const it = a.board.get(id)
    const p = a.camera.worldToScreen({ x: it.x, y: it.y })
    return { x: p.x, y: p.y, w: it.w * a.camera.z, h: it.h * a.camera.z }
  }, id)
const settle = (page: Page) => page.waitForTimeout(600)
const demo = async (page: Page) => {
  await page.goto(`/?demo=dive&board=dive-${Math.random().toString(36).slice(2)}`)
  await page.waitForSelector('body[data-ready=true]')
  await nextFrames(page, 3)
}
const byText = (page: Page, text: string) =>
  page.evaluate((t) => (window as any).__riff.app.board.all().find((i: any) => i.text === t)?.id as string, text)

test.describe('diving into items', () => {
  test('double-clicking a document glides in until it is a page; Escape glides back out', async ({ page }) => {
    await start(page)
    const doc = await addItem(page, { type: 'doc', x: 200, y: 200, w: 300, h: 200 })
    await nextFrames(page)
    const before = await camera(page)
    await page.mouse.dblclick(350, 300)
    await settle(page)
    expect(await focus(page)).toBe(doc)
    expect(await page.evaluate(() => (window as any).__riff.app.state.page.peek())).toBe(doc)
    const vp = page.viewportSize()!
    const b = await screenBox(page, doc)
    // Centred, with its text at reading size (110%).
    expect(Math.abs(b.x + b.w / 2 - vp.width / 2)).toBeLessThan(2)
    expect((await camera(page)).z).toBeCloseTo(1.1, 2)
    await expect(page.locator('[data-testid=crumbs]')).toBeVisible()
    // Inside, the document takes typing straight away.
    await expect(page.locator('.riff-doc.editing')).toHaveCount(1)
    // One Escape closes the page, like closing a document.
    await page.keyboard.press('Escape')
    await settle(page)
    expect(await focus(page)).toBeNull()
    expect((await camera(page)).z).toBeCloseTo(before.z, 3)
    await expect(page.locator('[data-testid=crumbs]')).toBeHidden()
  })

  test('ink drawn while inside a document belongs to it and moves with it', async ({ page }) => {
    await start(page)
    const doc = await addItem(page, { type: 'doc', x: 300, y: 200, w: 300, h: 200 })
    await nextFrames(page)
    await page.mouse.dblclick(450, 300)
    await settle(page)
    await page.locator('[data-testid=page-draw]').click() // the page's pen
    await drag(page, [{ x: 30, y: 200 }, { x: 60, y: 400 }], 8) // in the margin
    const [ink] = (await items(page)).filter((i: any) => i.type === 'ink')
    expect(ink.parentId).toBe(doc)
    await page.keyboard.press('Escape') // back to writing
    await expect(page.locator('.riff-doc.editing')).toHaveCount(1)
    await page.keyboard.press('Escape') // and out
    await settle(page)
    // Back on the board: drag the document; the margin note comes along.
    const b = await screenBox(page, doc)
    await drag(page, [{ x: b.x + b.w / 2, y: b.y + b.h / 2 }, { x: b.x + b.w / 2 + 100, y: b.y + b.h / 2 + 50 }], 6)
    const moved = await get(page, ink.id)
    const z = (await camera(page)).z
    expect(moved.x - ink.x).toBeCloseTo(100 / z, 0)
    expect(moved.y - ink.y).toBeCloseTo(50 / z, 0)
    // Deleting the document deletes its notes too; undo brings both back.
    await page.keyboard.press('Delete')
    expect(await items(page)).toHaveLength(0)
    await page.keyboard.press('ControlOrMeta+z')
    expect(await items(page)).toHaveLength(2)
  })

  test('drawing on top of an embed while inside it', async ({ page }) => {
    await start(page)
    const url = new URL('demo-site.html', page.url()).href
    const e = await addItem(page, { type: 'embed', x: 200, y: 150, w: 480, h: 300, url, title: 'Site' })
    await nextFrames(page)
    await page.mouse.dblclick(440, 300)
    await settle(page)
    expect(await focus(page)).toBe(e)
    await expect(page.locator('.riff-embed.editing iframe')).toHaveCount(1)
    await page.keyboard.press('d')
    await expect(page.locator('.riff-embed.editing')).toHaveCount(0)
    await drag(page, [{ x: 500, y: 350 }, { x: 800, y: 380 }], 8)
    const [ink] = (await items(page)).filter((i: any) => i.type === 'ink')
    expect(ink.parentId).toBe(e)
  })

  test('things made while zoomed far in are made small, so they look normal there', async ({ page }) => {
    await start(page)
    const f = await addItem(page, { type: 'board', x: 0, y: 0, w: 40, h: 25, s: 40 / 960, text: 'Tiny board', color: '#0b7cff' })
    await nextFrames(page)
    await page.evaluate((id) => (window as any).__riff.app.diveInto(id), f)
    await settle(page)
    expect((await camera(page)).z).toBeGreaterThan(20)
    await page.keyboard.press('n')
    await page.mouse.click(600, 400)
    await page.keyboard.press('Escape')
    const note = (await items(page)).find((i: any) => i.type === 'note')
    expect(note.parentId).toBe(f)
    expect(note.w).toBeLessThan(15)
    const b = await screenBox(page, note.id)
    expect(b.w).toBeGreaterThan(100)
    expect(b.w).toBeLessThan(400)
    // And the text inside is laid out at normal size, then scaled.
    const fontPx = await page.locator('.riff-note-text').evaluate((el) => el.getBoundingClientRect().height)
    expect(fontPx).toBeGreaterThan(100)
  })
})

test.describe('semantic zoom and boards inside boards', () => {
  test('far away, documents, embeds and boards are title cards; up close they open', async ({ page }) => {
    await demo(page)
    const research = await byText(page, 'Research')
    // At the start, the Research board is small, so it is a card and its contents are hidden.
    await expect(page.locator(`.riff-board.card[data-id="${research}"] .riff-cardface`)).toContainText('Research')
    const inside = await byText(page, '6 interviews done')
    await expect(page.locator(`[data-id="${inside}"]`)).toBeHidden()
    // Zoom out further: even the documents become cards with their titles.
    await page.evaluate(() => (window as any).__riff.app.camera.zoomAt({ x: 640, y: 400 }, 0.2))
    await nextFrames(page, 3)
    await expect(page.locator('.riff-doc.card .riff-cardface').first()).toContainText('Product spec')
    // Dive into Launch plan: Research opens up and shows what is inside it.
    await page.evaluate(() => (window as any).__riff.app.zoomToFit())
    await settle(page)
    const launch = await byText(page, 'Launch plan')
    await page.evaluate((id) => (window as any).__riff.app.diveInto(id), launch)
    await settle(page)
    await expect(page.locator(`.riff-board[data-id="${research}"]`)).not.toHaveClass(/card/)
    await expect(page.locator(`[data-id="${inside}"]`)).toBeVisible()
  })

  test('three boards deep, with a breadcrumb back to the top', async ({ page }) => {
    await demo(page)
    for (const name of ['Launch plan', 'Research', 'Raw data']) {
      const id = await byText(page, name)
      const b = await screenBox(page, id)
      // The title bar: the rest of each board is covered with its own items.
      await page.mouse.dblclick(b.x + b.w / 2, b.y + b.h * 0.03)
      await settle(page)
      expect(await focus(page)).toBe(id)
    }
    await expect(page.locator('[data-testid=crumbs]')).toHaveText(/Board›Launch plan›Research›Raw data/)
    const quote = await byText(page, 'P4: "Zooming in should just open it."')
    await expect(page.locator(`[data-id="${quote}"]`)).toBeVisible()
    expect((await camera(page)).z).toBeGreaterThan(10)
    await page.locator('[data-testid=crumbs] button[data-target=board]').click()
    await settle(page)
    expect(await focus(page)).toBeNull()
    expect((await camera(page)).z).toBeLessThan(1.5)
  })

  test('zooming in by hand snaps into the board under the middle of the screen; zooming out stays in it', async ({ page }) => {
    await demo(page)
    const launch = await byText(page, 'Launch plan')
    const b = await screenBox(page, launch)
    await page.mouse.move(b.x + b.w / 2, b.y + b.h / 2)
    await page.keyboard.down('Control')
    for (let i = 0; i < 30 && (await focus(page)) !== launch; i++) {
      const bb = await screenBox(page, launch)
      await page.mouse.move(bb.x + bb.w / 2, bb.y + bb.h / 2)
      await page.mouse.wheel(0, -15)
      await page.waitForTimeout(60)
      if (bb.w > 900) await page.waitForTimeout(400)
    }
    await page.keyboard.up('Control')
    await settle(page)
    expect(await focus(page)).toBe(launch)
    await page.keyboard.down('Control')
    for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 30)
    await page.keyboard.up('Control')
    await settle(page)
    expect((await camera(page)).z).toBeCloseTo(0.01, 3) // as far out as Riff goes
    expect(await focus(page)).toBe(launch)
    // The breadcrumb is the way out.
    await page.locator('[data-testid=crumbs] [data-target=board]').click()
    await settle(page)
    expect(await focus(page)).toBeNull()
  })

  test('inside a nested board it becomes the board, as a document becomes a page, at any zoom; Escape brings the board around it back', async ({ page }) => {
    await demo(page)
    const launch = await byText(page, 'Launch plan')
    const note = await byText(page, 'Zoom into any card: it opens up. Keep zooming and you are inside it.')
    const look = () =>
      page.evaluate(([b, n]) => {
        const el = document.querySelector(`[data-id="${b}"]`) as HTMLElement
        const cs = getComputedStyle(el)
        return {
          outside: Number(getComputedStyle(document.querySelector(`[data-id="${n}"]`)!).opacity),
          bar: Number(getComputedStyle(el.querySelector('.riff-board-bar')!).opacity),
          background: cs.backgroundColor,
          border: cs.borderTopColor,
        }
      }, [launch, note])
    const before = await look()
    expect(before.outside).toBe(1)
    expect(before.bar).toBe(1)
    const b = await screenBox(page, launch)
    await page.mouse.dblclick(b.x + b.w / 2, b.y + b.h * 0.03)
    await page.waitForTimeout(900)
    expect(await focus(page)).toBe(launch)
    const inside = await look()
    // The board around is gone, and so are this board's tint, edge and title bar.
    expect(inside.outside).toBe(0)
    expect(inside.bar).toBe(0)
    expect(inside.background).toMatch(/(, 0\)|\/ 0\))$|transparent/)
    expect(inside.border).toMatch(/(, 0\)|\/ 0\))$|transparent/)
    await expect(page.locator('[data-testid=crumbs]')).toHaveText(/Board›Launch plan/)
    // What is outside can't be picked, and Select all means everything on this board.
    await page.evaluate((n) => {
      const a = (window as any).__riff.app
      const it = a.board.get(n)
      ;(window as any).__hit = a.renderer.hitTest({ x: it.x + it.w / 2, y: it.y + it.h / 2 })?.id ?? null
    }, note)
    expect(await page.evaluate(() => (window as any).__hit)).toBeNull()
    await page.keyboard.press('ControlOrMeta+a')
    const sel: string[] = await page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()])
    const mine: string[] = await page.evaluate((id) => (window as any).__riff.app.board.withDescendants([id]).filter((i: string) => i !== id), launch)
    expect(sel.sort()).toEqual(mine.sort())
    await page.keyboard.press('Escape')
    // Zoomed far out, nothing of the board around it comes back.
    await page.evaluate((id) => {
      const a = (window as any).__riff.app
      const it = a.board.get(id)
      const v = a.camera.viewport.peek()
      const z = (0.1 * v.w) / it.w
      a.camera.set({ x: v.w / 2 / z - (it.x + it.w / 2), y: v.h / 2 / z - (it.y + it.h / 2), z })
    }, launch)
    await page.waitForTimeout(400)
    expect(await focus(page)).toBe(launch)
    const far = await look()
    expect(far.outside).toBe(0)
    expect(far.bar).toBe(0)
    expect(far.border).toMatch(/(, 0\)|\/ 0\))$|transparent/)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(900)
    expect(await focus(page)).toBeNull()
    const after = await look()
    expect(after.outside).toBe(1)
    expect(after.bar).toBe(1)
    expect(after.background).not.toMatch(/(, 0\)|\/ 0\))$|transparent/)
  })

  test('inside a nested board every drawing tool works, and arrows attach to what is on it, never to the board itself', async ({ page }) => {
    await start(page)
    const nb = await addItem(page, { type: 'board', x: 0, y: 0, w: 900, h: 560, s: 1, text: 'Nested', color: '#0b7cff' })
    const box = await addItem(page, { type: 'shape', parentId: nb, kind: 'rect', x: 80, y: 220, w: 200, h: 100, color: '#000', fill: 'none', text: 'A' })
    await page.evaluate(() => (window as any).__riff.app.zoomToFit())
    await settle(page)
    const b = await screenBox(page, nb)
    await page.mouse.dblclick(b.x + b.w * 0.7, b.y + b.h * 0.6)
    await page.waitForTimeout(900)
    expect(await focus(page)).toBe(nb)
    const latest = () =>
      page.evaluate(() => {
        const a = (window as any).__riff.app
        const all = a.board.all()
        return all.reduce((m: any, i: any) => (!m || i.z > m.z ? i : m), null)
      })
    const draw = async (key: string, from: [number, number], to: [number, number]) => {
      // (Escape would back out of the board: just pick the next tool.)
      await page.evaluate(() => (window as any).__riff.app.state.select([]))
      await page.keyboard.press(key)
      await drag(page, [{ x: from[0], y: from[1] }, { x: (from[0] + to[0]) / 2, y: (from[1] + to[1]) / 2 }, { x: to[0], y: to[1] }], 6)
      await nextFrames(page, 2)
      return latest()
    }
    // A free arrow: real length, bound to nothing, belongs to the board.
    const free = await draw('a', [700, 250], [900, 400])
    expect(free.type).toBe('arrow')
    expect(free.parentId).toBe(nb)
    expect(free.startBind).toBeNull()
    expect(Math.hypot(free.b.x - free.a.x, free.b.y - free.a.y)).toBeGreaterThan(100)
    // An arrow from the shape on it attaches to the shape.
    const s = await screenBox(page, box)
    const bound = await draw('a', [s.x + s.w / 2, s.y + s.h / 2], [s.x + s.w + 200, s.y - 60])
    expect(bound.startBind).toBe(box)
    expect(bound.endBind).toBeNull()
    expect(Math.hypot(bound.b.x - bound.a.x, bound.b.y - bound.a.y)).toBeGreaterThan(100)
    const line = await draw('l', [700, 500], [900, 520])
    expect(line.type).toBe('arrow')
    expect(line.startBind).toBeNull()
    expect(line.parentId).toBe(nb)
    const rect = await draw('r', [450, 450], [560, 540])
    expect(rect).toMatchObject({ type: 'shape', parentId: nb })
    const ink = await draw('d', [400, 300], [520, 360])
    expect(ink).toMatchObject({ type: 'ink', parentId: nb })
    // Brushing an empty area picks what's in it, never the board you are in.
    await page.evaluate(() => (window as any).__riff.app.state.select([]))
    await page.keyboard.press('v')
    expect(await focus(page)).toBe(nb)
    await drag(page, [{ x: 380, y: 280 }, { x: 600, y: 560 }], 8)
    const sel: string[] = await page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()])
    expect(sel).not.toContain(nb)
    expect(sel).toContain(ink.id)
    expect(await get(page, nb)).toMatchObject({ x: 0, y: 0 })
  })

  test('duplicating a board copies everything inside it', async ({ page }) => {
    await demo(page)
    const launch = await byText(page, 'Launch plan')
    const before = (await items(page)).length
    await page.evaluate((id) => (window as any).__riff.app.state.select([id]), launch)
    await page.keyboard.press('ControlOrMeta+d')
    const all = await items(page)
    const inside = all.filter((i: any) => i.parentId && !all.find((p: any) => p.id === i.parentId))
    expect(inside).toHaveLength(0)
    const copies = all.length - before
    const original = await page.evaluate((id) => (window as any).__riff.app.board.withDescendants([id]).length, launch)
    expect(copies).toBe(original)
  })
})

test.describe('expand and full screen', () => {
  test('double-clicking a note glides into it and starts typing', async ({ page }) => {
    await start(page)
    const n = await addItem(page, { type: 'note', x: 300, y: 200, w: 200, h: 200, text: 'Idea', color: '#fde68a' })
    await nextFrames(page)
    await page.mouse.dblclick(400, 300)
    await settle(page)
    expect(await focus(page)).toBe(n)
    await expect(page.locator('.riff-note.editing')).toHaveCount(1)
    await expect(page.locator('[data-testid=crumbs]')).toContainText('Idea')
  })

  test('selecting a note shows an expand button; Open glides in', async ({ page }) => {
    await start(page)
    const n = await addItem(page, { type: 'note', x: 300, y: 200, w: 200, h: 200, text: 'Idea', color: '#fde68a' })
    await addItem(page, { type: 'shape', kind: 'rect', x: 700, y: 200, w: 100, h: 80, color: '#1d1d1f' })
    await nextFrames(page)
    await expect(page.locator('[data-testid=expand]')).toBeHidden()
    await page.mouse.click(400, 300)
    const btn = page.locator('[data-testid=expand]')
    await expect(btn).toBeVisible()
    // Beside the note's top-right corner, not on top of it.
    const bb = (await btn.boundingBox())!
    expect(bb.x).toBeGreaterThan(500)
    expect(bb.y).toBeLessThan(260)
    // Shapes don't get one.
    await page.mouse.click(750, 240)
    await expect(btn).toBeHidden()
    await page.mouse.click(400, 300)
    await page.locator('[data-testid=expand-open]').click()
    await settle(page)
    expect(await focus(page)).toBe(n)
    await expect(btn).toBeHidden()
    const vp = page.viewportSize()!
    const b = await screenBox(page, n)
    expect(Math.max(b.w / vp.width, b.h / vp.height)).toBeGreaterThan(0.7)
  })

  test('full screen: the note is the whole window, the rest of the board is gone, Escape brings it back', async ({ page }) => {
    await start(page)
    const n = await addItem(page, { type: 'note', x: 300, y: 200, w: 200, h: 200, text: 'Idea', color: '#fde68a' })
    await addItem(page, { type: 'note', x: 540, y: 200, w: 200, h: 200, text: 'Other', color: '#bfdbfe' })
    await addItem(page, { type: 'shape', kind: 'rect', x: 300, y: 440, w: 100, h: 80, color: '#e5484d' })
    await nextFrames(page)
    const before = await camera(page)
    await page.mouse.click(400, 300)
    await page.locator('[data-testid=expand-fullscreen]').click()
    await settle(page)
    expect(await focus(page)).toBe(n)
    expect(await page.evaluate(() => (window as any).__riff.app.state.fullscreen.peek())).toBe(true)
    // Nothing else is drawn, and every corner of the window is the note's colour.
    await expect(page.locator('.riff-item:visible')).toHaveCount(1)
    await expect(page.locator('.riff-item.fs')).toHaveCount(1)
    const vp = page.viewportSize()!
    for (const [x, y] of [[4, 4], [vp.width - 4, vp.height / 2], [vp.width / 2, vp.height - 4], [4, vp.height - 4]])
      expect(isColor(await pixel(page, x, y), '#fde68a', 12), `pixel ${x},${y}`).toBe(true)
    // The note itself is big: comfortably readable text.
    const lineH = await page.locator('.riff-note.fs .riff-note-text').evaluate((el) => el.getBoundingClientRect().height)
    expect(lineH).toBeGreaterThan(40)
    await page.keyboard.press('Escape')
    expect(await page.evaluate(() => (window as any).__riff.app.state.fullscreen.peek())).toBe(false)
    await settle(page)
    expect(await focus(page)).toBeNull()
    expect((await camera(page)).z).toBeCloseTo(before.z, 3)
    await expect(page.locator('.riff-item:visible')).toHaveCount(3)
  })

  test('F toggles full screen for a board; the breadcrumb button leaves it; zooming out stays', async ({ page }) => {
    await start(page)
    const f = await addItem(page, { type: 'board', x: 200, y: 150, w: 480, h: 300, text: 'Plan', color: '#0b7cff' })
    await addItem(page, { type: 'shape', kind: 'rect', x: 250, y: 250, w: 80, h: 60, color: '#1d1d1f', parentId: f })
    await addItem(page, { type: 'shape', kind: 'rect', x: 800, y: 250, w: 80, h: 60, color: '#e5484d' })
    await nextFrames(page)
    await page.mouse.click(440, 170)
    await page.keyboard.press('f')
    await settle(page)
    expect(await focus(page)).toBe(f)
    await expect(page.locator('.riff-item:visible')).toHaveCount(2) // the board and its box
    // Edge to edge: the board fills the window in at least one direction, with no gap.
    const vp = page.viewportSize()!
    const b = await screenBox(page, f)
    expect(Math.max(b.w / vp.width, b.h / vp.height)).toBeGreaterThan(0.99)
    await expect(page.locator('.riff-topbar')).toBeHidden()
    await expect(page.locator('[data-testid=fs-toggle]')).toBeVisible()
    await page.locator('[data-testid=fs-toggle]').click()
    await settle(page)
    expect(await page.evaluate(() => (window as any).__riff.app.state.fullscreen.peek())).toBe(false)
    expect(await focus(page)).toBeNull()
    await expect(page.locator('.riff-item:visible')).toHaveCount(3)
    // Already inside: F goes full screen in place, F again comes back inside.
    await page.evaluate((id) => (window as any).__riff.app.diveInto(id), f)
    await settle(page)
    await page.keyboard.press('f')
    await settle(page)
    expect(await page.evaluate(() => (window as any).__riff.app.state.fullscreen.peek())).toBe(true)
    await page.keyboard.press('f')
    await settle(page)
    expect(await page.evaluate(() => (window as any).__riff.app.state.fullscreen.peek())).toBe(false)
    expect(await focus(page)).toBe(f)
    // Full screen again, then zoom far out with the wheel: still there.
    await page.keyboard.press('f')
    await settle(page)
    await page.mouse.move(vp.width / 2, vp.height / 2)
    await page.keyboard.down('Control')
    for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 30)
    await page.keyboard.up('Control')
    await nextFrames(page, 2)
    expect(await page.evaluate(() => (window as any).__riff.app.state.fullscreen.peek())).toBe(true)
    expect(await focus(page)).toBe(f)
  })

  test('right-click a note: Open and Full screen are in the menu', async ({ page }) => {
    await start(page)
    const n = await addItem(page, { type: 'note', x: 300, y: 200, w: 200, h: 200, text: 'Idea', color: '#fde68a' })
    await nextFrames(page)
    await page.mouse.click(400, 300, { button: 'right' })
    await expect(page.locator('[data-testid=menu-open]')).toBeVisible()
    await page.locator('[data-testid=menu-fullscreen]').click()
    await settle(page)
    expect(await focus(page)).toBe(n)
    expect(await page.evaluate(() => (window as any).__riff.app.state.fullscreen.peek())).toBe(true)
  })

  test('Enter on a selected note opens it', async ({ page }) => {
    await start(page)
    const n = await addItem(page, { type: 'note', x: 300, y: 200, w: 200, h: 200, text: 'Idea', color: '#fde68a' })
    await nextFrames(page)
    await page.mouse.click(400, 300)
    await page.keyboard.press('Enter')
    await settle(page)
    expect(await focus(page)).toBe(n)
    await expect(page.locator('.riff-note.editing')).toHaveCount(1)
  })
})
