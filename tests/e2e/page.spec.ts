import { expect, test, type Page } from '@playwright/test'
import { camera, clearBoard, drag, freshBoard, isColor, items, nextFrames, pixel } from './helpers'

/**
 * Opening a document makes it the experience: a page at reading size, the
 * board faded to white around it, the board's tools out of the way. Zoom out
 * and the board is there again.
 */
const settle = (page: Page) => page.waitForTimeout(650)
const pageId = (page: Page) => page.evaluate(() => (window as any).__riff.app.state.page.peek())
const focus = (page: Page) => page.evaluate(() => (window as any).__riff.app.state.focus.peek())

/** A board with a nested board, a note and a document in it, the way people build them. */
const setup = async (page: Page) => {
  await freshBoard(page)
  await clearBoard(page)
  const ids = await page.evaluate(() => {
    const app = (window as any).__riff.app
    const nb = app.board.create({ type: 'board', x: 0, y: 0, w: 960, h: 600, s: 1, text: 'New board', color: '#0b7cff' })
    const note = app.board.create({ type: 'note', parentId: nb, x: 40, y: 120, w: 200, h: 160, text: 'Ideas', color: '#ffe17a' })
    const doc = app.board.create({ type: 'doc', parentId: nb, x: 300, y: 60, w: 440, h: 480, s: 1 })
    app.camera.set(app.camera.fitState({ x: -60, y: -60, w: 1080, h: 720 }, 40, 1))
    return { nb, note, doc }
  })
  await nextFrames(page, 3)
  await page.evaluate((id) => (window as any).__riff.app.diveInto(id), ids.nb)
  await settle(page)
  return ids
}

const openDoc = async (page: Page, doc: string) => {
  await page.evaluate((id) => (window as any).__riff.app.diveInto(id), doc)
  await settle(page)
}

test.describe('a document opened as a page', () => {
  test('fills the window at reading size, with no card, no ring and no board around it', async ({ page }) => {
    const { doc, note } = await setup(page)
    await openDoc(page, doc)
    expect(await pageId(page)).toBe(doc)
    await page.keyboard.type('My Doc')
    const m = await page.evaluate((id) => {
      const app = (window as any).__riff.app
      const el = app.renderer.getElement(id) as HTMLElement
      const p = el.querySelector('.riff-doc-body p') as HTMLElement
      const r = el.getBoundingClientRect()
      return {
        text: p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight) * parseFloat(getComputedStyle(p).fontSize),
        shadow: getComputedStyle(el).boxShadow,
        radius: getComputedStyle(el).borderTopLeftRadius,
        bottom: r.bottom,
        top: r.top,
        vh: innerHeight,
      }
    }, doc)
    // 16px text at 110%: 17.6 screen pixels.
    expect(m.text).toBeGreaterThan(17)
    expect(m.text).toBeLessThan(18.2)
    expect(m.shadow).toBe('none')
    expect(m.radius).toBe('0px')
    // The page starts under the breadcrumb and reaches the bottom of the window.
    expect(m.top).toBeLessThan(80)
    expect(m.bottom).toBeGreaterThanOrEqual(m.vh - 1)
    // The note beside it and the nested board's own background are faded out.
    expect(await page.evaluate((id) => getComputedStyle((window as any).__riff.app.renderer.getElement(id)).opacity, note)).toBe('0')
    expect(isColor(await pixel(page, 40, 450), '#ffffff', 3)).toBe(true)
    expect(isColor(await pixel(page, 1380, 200), '#ffffff', 3)).toBe(true)
    // The board's tools step aside; the document's lead.
    await expect(page.locator('.riff-toolbar')).toBeHidden()
    await expect(page.locator('.riff-topbar')).toBeHidden()
    await expect(page.locator('.riff-docbar')).toBeVisible()
    await expect(page.locator('[data-testid=pagebar]')).toBeVisible()
    await expect(page.locator('[data-testid=crumbs]')).toBeVisible()
  })

  test('mark up the page with the pen; Escape goes back to writing, then closes the page', async ({ page }) => {
    const { doc } = await setup(page)
    await openDoc(page, doc)
    await page.locator('[data-testid=page-draw]').click()
    await expect(page.locator('.riff-doc.editing')).toHaveCount(0)
    await drag(page, [{ x: 600, y: 130 }, { x: 760, y: 160 }, { x: 820, y: 140 }], 8)
    const ink = (await items(page)).filter((i: any) => i.type === 'ink')
    expect(ink).toHaveLength(1)
    expect(ink[0].parentId).toBe(doc)
    // The ink shows on the page.
    await expect(page.locator(`[data-id="${ink[0].id}"]`)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.riff-doc.editing')).toHaveCount(1)
    await page.keyboard.type('still writing')
    expect(await page.locator('.riff-doc.editing .ProseMirror').innerText()).toContain('still writing')
    await page.keyboard.press('Escape')
    await settle(page)
    expect(await pageId(page)).toBeNull()
    await expect(page.locator('.riff-toolbar')).toBeVisible()
  })

  test('clicking the margin keeps you writing; the wheel scrolls the page, not the board', async ({ page }) => {
    const { doc } = await setup(page)
    await openDoc(page, doc)
    for (let i = 0; i < 60; i++) await page.keyboard.type(`Line ${i}\n`)
    await page.mouse.click(120, 400)
    await expect(page.locator('.riff-doc.editing')).toHaveCount(1)
    const cam = await camera(page)
    const body = page.locator('.riff-doc.page-doc .riff-doc-body')
    await body.evaluate((b) => (b.scrollTop = 0))
    await page.mouse.move(120, 400) // in the margin
    await page.mouse.wheel(0, 500)
    await page.waitForTimeout(100)
    expect(await body.evaluate((b) => b.scrollTop)).toBeGreaterThan(300)
    expect(await camera(page)).toEqual(cam)
  })

  test('zoom out and the board comes back around the document; zoom in and it is a page again', async ({ page }) => {
    const { doc, note } = await setup(page)
    await openDoc(page, doc)
    const noteOpacity = () => page.evaluate((id) => getComputedStyle((window as any).__riff.app.renderer.getElement(id)).opacity, note)
    await page.mouse.move(700, 250) // over the page's text
    // A pinch is ctrl+wheel; step out a little at a time.
    for (let i = 0; i < 3; i++) {
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, 8)
      await page.keyboard.up('Control')
      await page.waitForTimeout(30)
    }
    await settle(page)
    expect(await pageId(page)).toBeNull()
    expect(await focus(page)).toBe(doc) // still inside, just further back
    expect(await noteOpacity()).toBe('1')
    await expect(page.locator('.riff-toolbar')).toBeVisible()
    for (let i = 0; i < 3; i++) {
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, -8)
      await page.keyboard.up('Control')
      await page.waitForTimeout(30)
    }
    await settle(page)
    expect(await pageId(page)).toBe(doc)
    expect(await noteOpacity()).toBe('0')
    // Further out, you leave the document for the board around it.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, 30)
      await page.keyboard.up('Control')
      await page.waitForTimeout(20)
    }
    await settle(page)
    expect(await focus(page)).not.toBe(doc)
    expect(await pageId(page)).toBeNull()
    // Zooming back in over it opens it as a page again, even though it is narrower than the window.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, -30)
      await page.keyboard.up('Control')
      await page.waitForTimeout(20)
    }
    await page.waitForTimeout(400)
    await settle(page)
    expect(await focus(page)).toBe(doc)
    expect(await pageId(page)).toBe(doc)
  })

  test('on a phone the page fits the width', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    const { doc } = await setup(page)
    await openDoc(page, doc)
    const r = await page.evaluate((id) => (window as any).__riff.app.renderer.getElement(id).getBoundingClientRect().toJSON(), doc)
    expect(r.left).toBeGreaterThanOrEqual(8)
    expect(r.right).toBeLessThanOrEqual(382)
    expect(r.width).toBeGreaterThan(360)
    await ctx.close()
  })
})
