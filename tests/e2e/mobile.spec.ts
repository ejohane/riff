import { devices, expect, test, type Page } from '@playwright/test'
import { freshBoard, items, nextFrames } from './helpers'

/**
 * Riff on a phone: a touch screen, no keyboard, and (opened from the phone at
 * the computer's address over Wi-Fi or Tailscale) a plain-http page, where
 * the browser takes away crypto.subtle and navigator.clipboard.
 *
 * Chromium stands in for Safari here: same sizes, touch and no hover.
 */
const { defaultBrowserType: _phoneBrowser, ...iPhone } = devices['iPhone 15 Pro']
const { defaultBrowserType: _sideBrowser, ...iPhoneSide } = devices['iPhone 15 Pro landscape']
const { defaultBrowserType: _padBrowser, ...iPad } = devices['iPad Pro 11']

/** What a plain-http page gets: no crypto.subtle, no async clipboard. */
const plainHttp = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(globalThis.crypto, 'subtle', { value: undefined, configurable: true })
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  })

const box = async (page: Page, sel: string) => (await page.locator(sel).first().boundingBox())!
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** Hold a finger still on the board, the way a person asks for the menu. */
const longPress = async (page: Page, x: number, y: number) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await page.waitForTimeout(750)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

test.describe('on a phone', () => {
  test.use(iPhone)

  test('the tool bar fits the screen, every button is thumb-sized, and the rest wait behind +', async ({ page }) => {
    await freshBoard(page)
    const bar = page.locator('.riff-toolbar')
    const fits = await bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    expect(fits).toBe(true)
    const sizes = await bar.locator('.riff-btn:visible').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()).map((r) => [r.width, r.height]))
    expect(sizes.length).toBe(8)
    for (const [w, h] of sizes) {
      expect(w).toBeGreaterThanOrEqual(38)
      expect(h).toBeGreaterThanOrEqual(44)
    }
    await page.getByTestId('tool-tray').tap()
    const tray = page.getByTestId('tool-tray-panel')
    await expect(tray).toBeVisible()
    await expect(tray.locator('.riff-btn')).toHaveCount(8)
    await expect(tray).toContainText('Eraser')
    await tray.getByTestId('tool-eraser').tap()
    await expect(tray).toBeHidden()
    expect(await page.evaluate(() => (window as any).__riff.app.state.tool.peek())).toBe('eraser')
    // + shows that a tool from behind it is the one in use.
    await expect(page.getByTestId('tool-tray')).toHaveClass(/active/)
  })

  test('the top bar keeps undo, redo, search, comments and More, clear of the board name', async ({ page }) => {
    await freshBoard(page)
    const top = page.locator('.riff-topbar')
    const shown = await top.locator('.riff-btn:visible').evaluateAll((bs) => bs.map((b) => b.getAttribute('data-testid')))
    expect(shown).toEqual(['comments-list', 'nav-search', 'undo', 'redo', 'more'])
    expect(overlaps(await box(page, '.riff-topbar'), await box(page, '.riff-boardchip'))).toBe(false)
    expect((await box(page, '.riff-topbar')).x + (await box(page, '.riff-topbar')).width).toBeLessThanOrEqual(393)
  })

  test('More opens as a sheet along the bottom, with no keyboard shortcuts in it', async ({ page }) => {
    await freshBoard(page)
    await page.getByTestId('more').tap()
    const menu = page.locator('.riff-menu')
    await expect(menu).toBeVisible()
    const r = await box(page, '.riff-menu')
    const vp = page.viewportSize()!
    expect(r.x).toBe(8)
    expect(r.width).toBe(vp.width - 16)
    expect(r.y + r.height).toBeGreaterThan(vp.height - 60)
    await expect(menu.getByTestId('menu-zoom-fit')).toBeVisible()
    await expect(menu.getByTestId('menu-shortcuts')).toHaveCount(0)
    await expect(menu.getByTestId('menu-minimap')).toHaveCount(0)
    await expect(menu.locator('kbd:visible')).toHaveCount(0)
  })

  test('a new document opens as a page as wide as the phone, and is still on screen after closing it', async ({ page }) => {
    await freshBoard(page)
    await page.getByTestId('tool-tray').tap()
    await page.getByTestId('add-doc').tap()
    await expect.poll(() => page.evaluate(() => (window as any).__riff.app.state.page.peek())).toBeTruthy()
    await page.waitForTimeout(600)
    await page.keyboard.type('Notes from my phone')
    const id = await page.evaluate(() => (window as any).__riff.app.state.page.peek())
    const sel = `[data-id="${id}"]`
    const doc = await box(page, sel)
    expect(doc.x).toBeGreaterThanOrEqual(0)
    expect(doc.x + doc.width).toBeLessThanOrEqual(393)
    expect(doc.width).toBeGreaterThan(393 * 0.85)
    // Text at reading size: at least the 15px a document is written at.
    const px = await page.locator(`${sel} .ProseMirror p`).first().evaluate((p) => parseFloat(getComputedStyle(p).fontSize) * p.getBoundingClientRect().height / (p as HTMLElement).offsetHeight)
    expect(px).toBeGreaterThanOrEqual(15)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(600)
    const after = await box(page, sel)
    expect(after.x).toBeGreaterThanOrEqual(0)
    expect(after.x + after.width).toBeLessThanOrEqual(393)
  })

  test('on plain http (no crypto.subtle) a photo still goes on the board, sized to the screen', async ({ page }) => {
    await plainHttp(page)
    await freshBoard(page)
    expect(await page.evaluate(() => !!crypto.subtle)).toBe(false)
    await page.getByTestId('tool-tray').tap()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('add-files').tap()])
    await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1PX, 'base64') })
    await expect.poll(async () => (await items(page)).filter((i: any) => i.type === 'image').length).toBe(1)
    // The same id the platform's SHA-256 gives, so a picture is still stored once whichever device added it.
    const { createHash } = await import('node:crypto')
    const want = createHash('sha256').update(Buffer.from(PNG_1PX, 'base64')).digest('hex').slice(0, 32)
    expect((await items(page)).find((i: any) => i.type === 'image').asset).toBe(want)
  })

  test('copy and paste with no keyboard: hold a finger down for the menu', async ({ page }) => {
    await plainHttp(page)
    await freshBoard(page)
    await page.evaluate(() => {
      const app = (window as any).__riff.app
      app.board.delete(app.board.ids())
      app.camera.set({ x: 0, y: 0, z: 1 })
      app.board.create({ type: 'note', x: 100, y: 200, w: 180, h: 140, text: 'Copy me' })
    })
    await nextFrames(page)
    await longPress(page, 190, 270)
    await expect(page.getByTestId('menu-copy')).toBeVisible()
    await page.getByTestId('menu-copy').tap()
    await page.touchscreen.tap(40, 480)
    await longPress(page, 200, 480)
    await expect(page.getByTestId('menu-paste')).toBeVisible()
    await page.getByTestId('menu-paste').tap()
    await expect.poll(async () => (await items(page)).filter((i: any) => i.type === 'note' && i.text === 'Copy me').length).toBe(2)
  })

  test('typing fields are 16px, so Safari does not zoom the page when they get focus', async ({ page }) => {
    await freshBoard(page)
    await page.getByTestId('buddy-hit').tap()
    const size = await page.locator('.riff-buddy-chat textarea, .riff-buddy-chat input').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize))
    expect(size).toBeGreaterThanOrEqual(16)
  })
})

test.describe('on a phone on its side', () => {
  test.use(iPhoneSide)
  test('the top bar is compact, clear of the board name, and the map steps aside', async ({ page }) => {
    await freshBoard(page)
    expect(overlaps(await box(page, '.riff-topbar'), await box(page, '.riff-boardchip'))).toBe(false)
    await expect(page.locator('.riff-minimap')).toBeHidden()
  })
})

test.describe('on an iPad', () => {
  test.use(iPad)
  test('the top bar is clear of the board name and the map is clear of the tool bar', async ({ page }) => {
    await freshBoard(page)
    expect(overlaps(await box(page, '.riff-topbar'), await box(page, '.riff-boardchip'))).toBe(false)
    const map = page.locator('.riff-minimap')
    if (await map.isVisible()) expect(overlaps(await box(page, '.riff-minimap'), await box(page, '.riff-toolbar'))).toBe(false)
  })
})

test.describe('comment tool on a phone', () => {
  test.use(iPhone)
  test('with no keyboard, tapping another tool leaves the comment tool', async ({ page }) => {
    await freshBoard(page)
    await page.getByTestId('tool-comment').tap()
    await page.getByTestId('tool-draw').tap()
    expect(await page.evaluate(() => (window as any).__riff.app.state.tool.peek())).toBe('draw')
    await expect(page.locator('.riff-cpanel:visible')).toHaveCount(0)
  })
})
