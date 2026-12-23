import { expect, test, type Page } from '@playwright/test'
import { addItem, clearBoard, drag, freshBoard, nextFrames } from './helpers'

/** A nested board keeps the size it has on its parent; inside, everything on it shows. */

const NB = { x: 100, y: 100, w: 500, h: 320 }
const setup = async (page: Page) => {
  await freshBoard(page)
  await clearBoard(page)
  const nb = await addItem(page, { type: 'board', ...NB, s: 1, text: 'Plan', color: '#0b7cff' })
  const beside = await addItem(page, { type: 'note', x: 640, y: 150, w: 200, h: 200, text: 'Neighbour', color: '#fff3a3' })
  const shape = (x: number, y: number) => addItem(page, { type: 'shape', parentId: nb, kind: 'rect', x, y, w: 160, h: 90, color: '#000', fill: 'solid', text: '' })
  const crossing = await shape(520, 200)
  const far = await shape(1500, 900)
  await addItem(page, { type: 'shape', x: 1100, y: 600, kind: 'rect', w: 60, h: 60, color: '#000', fill: 'none', text: '' })
  await nextFrames(page, 3)
  return { nb, beside, crossing, far }
}
const app = <T,>(page: Page, fn: (a: any, arg: any) => T, arg?: unknown) => page.evaluate(([f, x]) => new Function('a', 'x', `return (${f})(a, x)`)((window as any).__riff.app, x), [fn.toString(), arg] as const) as Promise<T>
const focus = (page: Page) => app(page, (a) => a.state.focus.peek())
const box = (page: Page, id: string) => app(page, (a, id) => { const { x, y, w, h } = a.board.get(id); return { x, y, w, h } }, id)
const hit = (page: Page, x: number, y: number) => app(page, (a, p) => a.renderer.hitTest(p)?.id ?? null, { x, y })
const el = (page: Page, id: string) => page.locator(`.riff-item[data-id="${id}"]`)
const clip = (page: Page, id: string) => el(page, id).evaluate((e) => getComputedStyle(e).clipPath)

test('from outside only what is in its frame shows; going in shows all of it; leaving puts it back', async ({ page }) => {
  const { nb, beside, crossing, far } = await setup(page)
  expect(await clip(page, crossing)).toContain('path(')
  expect(await app(page, (a, id) => a.renderer.hidden(id), far)).toBe(true)
  // Past the edge it is not there to be clicked: the neighbour under it is.
  expect(await hit(page, 660, 240)).toBe(beside)
  expect(await hit(page, 560, 240)).toBe(crossing)
  // Zoom to fit on the root board isn't stretched by what is out of sight.
  expect((await app(page, (a) => a.renderer.contentBounds())).w).toBe(1060)

  await page.mouse.dblclick(300, 300)
  await page.waitForTimeout(900)
  expect(await focus(page)).toBe(nb)
  expect(await clip(page, crossing)).toBe('none')
  // The whole thing is on screen, the far shape included.
  await expect(el(page, far)).toBeInViewport({ ratio: 0.99 })
  await expect(el(page, crossing)).toBeInViewport({ ratio: 0.99 })

  // Draw even further out: the board doesn't change.
  await page.keyboard.press('r')
  // Zoomed out a little, still inside: nothing on it is cut off.
  await app(page, (a) => { const v = a.camera.viewport.peek(); a.camera.zoomAt({ x: v.w / 2, y: v.h / 2 }, a.camera.z * 0.7) })
  await page.waitForTimeout(400)
  expect(await focus(page)).toBe(nb)
  expect(await clip(page, crossing)).toBe('none')
  expect(await app(page, (a, id) => a.renderer.hidden(id), far)).toBe(false)
  await drag(page, [{ x: 100, y: 200 }, { x: 160, y: 260 }])
  await nextFrames(page, 2)
  expect(await box(page, nb)).toEqual(NB)
  expect(await app(page, (a, nb) => a.board.all().filter((i: any) => i.parentId === nb).length, nb)).toBe(3)

  await app(page, (a) => a.state.select([]))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(900)
  expect(await focus(page)).toBeNull()
  expect(await clip(page, crossing)).toContain('path(')
  expect(await app(page, (a, id) => a.renderer.hidden(id), far)).toBe(true)
  expect(await box(page, nb)).toEqual(NB)
})

test('zooming inside it never leaves it, and never opens what is on the board around it', async ({ page }) => {
  const { nb, beside, far } = await setup(page)
  await app(page, (a, id) => a.diveInto(id), nb)
  await page.waitForTimeout(700)
  const wheel = async (dy: number, times: number) => {
    await page.keyboard.down('Control')
    for (let i = 0; i < times; i++) await page.mouse.wheel(0, dy)
    await page.keyboard.up('Control')
    await page.waitForTimeout(500)
  }
  await page.mouse.move(640, 400)
  await wheel(30, 20)
  expect(await app(page, (a) => a.camera.z)).toBeCloseTo(0.01, 3)
  expect(await focus(page)).toBe(nb)
  expect(await app(page, (a, id) => a.renderer.hidden(id), far)).toBe(false)
  // Zoom in on empty space, where a note sits on the board around it: nothing there to snap into.
  await app(page, (a) => { const v = a.camera.viewport.peek(); a.camera.set({ x: v.w / 2 / 0.5 - 740, y: v.h / 2 / 0.5 - 250, z: 0.5 }) })
  const v = page.viewportSize()!
  await page.mouse.move(v.width / 2, v.height / 2)
  await wheel(-30, 8)
  expect(await app(page, (a) => a.camera.z)).toBeGreaterThan(5)
  expect(await focus(page)).toBe(nb)
  await expect(el(page, beside)).toHaveCSS('opacity', '0')
  // What you draw out here belongs to it.
  await page.keyboard.press('r')
  await drag(page, [{ x: 300, y: 300 }, { x: 420, y: 400 }])
  await nextFrames(page, 2)
  expect(await app(page, (a, nb) => a.board.all().filter((i: any) => i.parentId === nb).length, nb)).toBe(3)
  // Escape is the way out (the first one drops the selection).
  await app(page, (a) => a.state.select([]))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(900)
  expect(await focus(page)).toBeNull()
  await expect(el(page, beside)).toHaveCSS('opacity', '1')
})

test('zooming out of a document on it lands on it, not on the board around it', async ({ page }) => {
  const { nb, beside } = await setup(page)
  const doc = await addItem(page, { type: 'doc', parentId: nb, x: 150, y: 150, w: 300, h: 200 })
  await app(page, (a, id) => a.diveInto(id), nb)
  await page.waitForTimeout(700)
  await app(page, (a, id) => a.diveInto(id), doc)
  await page.waitForTimeout(700)
  expect(await focus(page)).toBe(doc)
  await page.keyboard.down('Control')
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, 8)
    // Part way out, only the board it sits on comes back.
    await page.waitForTimeout(300)
    await expect(el(page, beside)).toHaveCSS('opacity', '0')
  }
  for (let i = 0; i < 15; i++) await page.mouse.wheel(0, 30)
  await page.keyboard.up('Control')
  await page.waitForTimeout(500)
  expect(await focus(page)).toBe(nb)
  await expect(el(page, beside)).toHaveCSS('opacity', '0')
})

test('a board nested deeper, past the edge of its parent, still opens', async ({ page }) => {
  const { nb } = await setup(page)
  const inner = await addItem(page, { type: 'board', parentId: nb, x: 3000, y: 100, w: 2000, h: 1300, s: 1, text: 'Deep', color: '#8e4ec6' })
  const note = await addItem(page, { type: 'note', parentId: inner, x: 3200, y: 300, w: 200, h: 200, text: 'deep note', color: '#fff' })
  await app(page, (a, id) => a.nav.goToItem(id), note)
  await page.waitForTimeout(1500)
  expect(await focus(page)).toBe(inner)
  await expect(el(page, note)).toBeInViewport({ ratio: 0.99 })
  // Out one level at a time.
  await app(page, (a) => a.exitFocus())
  await page.waitForTimeout(800)
  expect(await focus(page)).toBe(nb)
  await expect(el(page, inner)).toBeInViewport({ ratio: 0.99 })
})

test('dragging something out of it from outside puts it on the board around it; undo puts it back', async ({ page }) => {
  const { nb } = await setup(page)
  const s = await addItem(page, { type: 'shape', parentId: nb, kind: 'rect', x: 200, y: 200, w: 100, h: 80, color: '#e5484d', fill: 'solid', text: '' })
  await nextFrames(page, 2)
  await page.mouse.move(250, 240)
  await page.mouse.down()
  await page.mouse.move(250, 560, { steps: 6 })
  // In hand it shows whole, past the board's edge.
  expect(await clip(page, s)).toBe('none')
  await expect(el(page, s)).toBeVisible()
  await page.mouse.up()
  await nextFrames(page, 2)
  expect((await app(page, (a, id) => a.board.get(id).parentId, s)) ?? null).toBeNull()
  await expect(el(page, s)).toBeVisible()
  await page.keyboard.press('ControlOrMeta+z')
  await nextFrames(page, 2)
  expect(await app(page, (a, id) => { const i = a.board.get(id); return [i.parentId, i.x, i.y] }, s)).toEqual([nb, 200, 200])
  // Within it, it stays its own.
  await page.mouse.move(250, 240)
  await page.mouse.down()
  await page.mouse.move(300, 300, { steps: 6 })
  await page.mouse.up()
  expect(await app(page, (a, id) => a.board.get(id).parentId, s)).toBe(nb)
})
