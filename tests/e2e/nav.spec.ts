import { expect, test, type Page } from '@playwright/test'
import { camera, nextFrames } from './helpers'

/** The dive demo: a board with Launch plan › Research › Raw data nested inside it. */
const demo = async (page: Page, name = `nav-${Math.random().toString(36).slice(2)}`, hash = '') => {
  await page.goto(`/?demo=dive&board=${name}${hash}`)
  await page.waitForSelector('body[data-ready=true]')
  await nextFrames(page, 3)
  return name
}
const focusTitle = (page: Page) =>
  page.evaluate(() => {
    const a = (window as any).__riff.app
    const f = a.state.focus.peek()
    return f ? a.board.get(f).text ?? a.board.get(f).type : null
  })
const selectedTexts = (page: Page) =>
  page.evaluate(() => {
    const a = (window as any).__riff.app
    return [...a.state.selection.peek()].map((id: string) => a.board.get(id).text)
  })
const byText = (page: Page, text: string) =>
  page.evaluate((t) => (window as any).__riff.app.board.all().find((i: any) => i.text === t)?.id as string, text)
/** Wait for a camera flight to finish. */
const landed = (page: Page) =>
  page.waitForFunction(() => !(window as any).__riff.app.camera.isAnimating, null, { timeout: 5000 }).then(() => nextFrames(page, 2))
/** Is the item fully on screen and drawn in full (not as a title card)? */
const fullyVisible = (page: Page, id: string) =>
  page.evaluate((id) => {
    const a = (window as any).__riff.app
    const it = a.board.get(id)
    const p = a.camera.worldToScreen({ x: it.x, y: it.y })
    const q = a.camera.worldToScreen({ x: it.x + it.w, y: it.y + it.h })
    const { w, h } = a.camera.viewport.peek()
    return p.x >= 0 && p.y >= 0 && q.x <= w && q.y <= h && q.x - p.x > 60 && !a.renderer.isCard(it)
  }, id)

test.describe('search', () => {
  test('finds a note three boards deep and flies there, then Alt+← flies back', async ({ page }) => {
    await demo(page)
    const before = await camera(page)
    await page.keyboard.press('Control+k')
    await expect(page.locator('[data-testid=finder]')).toBeVisible()
    await page.keyboard.type('zooming in should')
    const row = page.locator('[data-testid=finder-row]').first()
    await expect(row).toContainText('P4: "Zooming in should just open it."')
    await expect(row.locator('[data-testid=finder-path]')).toHaveText('Note · in Board › Launch plan › Research › Raw data')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-testid=finder]')).toBeHidden()
    await landed(page)
    expect(await focusTitle(page)).toBe('Raw data')
    expect(await selectedTexts(page)).toEqual(['P4: "Zooming in should just open it."'])
    expect(await fullyVisible(page, await byText(page, 'P4: "Zooming in should just open it."'))).toBe(true)
    await expect(page.locator('[data-testid=crumbs]')).toContainText('Launch plan›Research›Raw data')
    await expect(page.locator('[data-testid=nav-back]')).toContainText('Back to Board')

    await page.keyboard.press('Escape') // let go of the selection first
    await page.keyboard.press('Alt+ArrowLeft')
    await landed(page)
    expect(await focusTitle(page)).toBeNull()
    const after = await camera(page)
    expect(after.z).toBeCloseTo(before.z, 4)
    expect(after.x).toBeCloseTo(before.x, 2)
    expect(after.y).toBeCloseTo(before.y, 2)
  })

  test('searches inside documents and shows the line that matched', async ({ page }) => {
    await demo(page)
    await page.keyboard.press('/')
    await page.keyboard.type('annotate live page')
    const row = page.locator('[data-testid=finder-row]').first()
    await expect(row).toContainText('Interview notes')
    await expect(row).toContainText('Five of six people wanted to annotate a live page.')
    await expect(row.locator('mark')).toHaveText(['annotate', 'live', 'page'])
    await page.keyboard.press('Enter')
    await landed(page)
    expect(await focusTitle(page)).toBe('Research')
    const doc = await page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()][0] as string)
    expect(await fullyVisible(page, doc)).toBe(true)
  })

  test('going to a board lands inside it', async ({ page }) => {
    await demo(page)
    await page.locator('[data-testid=nav-search]').click()
    await page.keyboard.type('research')
    await expect(page.locator('[data-testid=finder-row]').first()).toContainText('Research')
    await page.keyboard.press('Enter')
    await landed(page)
    expect(await focusTitle(page)).toBe('Research')
    const vp = page.viewportSize()!
    const fill = await page.evaluate(([w, h]) => {
      const a = (window as any).__riff.app
      const it = a.board.get(a.state.focus.peek())
      return Math.max((it.w * a.camera.z) / w, (it.h * a.camera.z) / h)
    }, [vp.width, vp.height])
    expect(fill).toBeGreaterThan(0.8)
  })

  test('arrow keys choose, typing never reaches the board, Escape closes', async ({ page }) => {
    await demo(page)
    await page.keyboard.press('Control+k')
    await page.keyboard.type('note d')
    expect(await page.evaluate(() => (window as any).__riff.app.state.tool.peek())).toBe('select')
    await page.keyboard.press('Control+a')
    await page.keyboard.type('p')
    const rows = page.locator('[data-testid=finder-row]')
    expect(await rows.count()).toBeGreaterThan(2)
    await expect(rows.nth(0)).toHaveClass(/active/)
    await page.keyboard.press('ArrowDown')
    await expect(rows.nth(1)).toHaveClass(/active/)
    await page.keyboard.press('Control+a')
    await page.keyboard.type('xyzzy')
    await expect(page.locator('[data-testid=finder-empty]')).toContainText('Nothing on any of your boards matches “xyzzy”')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-testid=finder]')).toBeHidden()
  })
})

test.describe('bookmarks', () => {
  test('B bookmarks the view, Alt+1 flies back to it, and it is still there after a reload', async ({ page }) => {
    const name = await demo(page)
    // Go somewhere deep, and bookmark it.
    await page.keyboard.press('Control+k')
    await page.keyboard.type('research')
    await page.keyboard.press('Enter')
    await landed(page)
    const saved = await camera(page)
    await page.keyboard.press('b')
    const rename = page.locator('[data-testid=bookmark-rename]')
    await expect(rename).toBeFocused()
    await expect(rename).toHaveValue('Research')
    await rename.fill('Interviews')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-testid=finder-row][data-kind=bookmark]')).toContainText('Interviews')
    await page.keyboard.press('Escape')

    // Back out to the root board, then press Alt+1. (Plain 1 is the Select tool.)
    await page.locator('[data-testid=crumbs] button[data-target=board]').click()
    await landed(page)
    expect(await focusTitle(page)).toBeNull()
    await page.keyboard.press('Alt+1')
    await landed(page)
    expect(await focusTitle(page)).toBe('Research')
    const back = await camera(page)
    expect(back.z).toBeCloseTo(saved.z, 3)

    // It lives in the board: reload and it's still there.
    await page.goto(`/?board=${name}`)
    await page.waitForSelector('body[data-ready=true]')
    await page.locator('[data-testid=nav-bookmarks]').click()
    const row = page.locator('[data-testid=finder-row][data-kind=bookmark]')
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('Interviews')
    await expect(row).toContainText('Bookmark · Board › Launch plan › Research')
    await row.click()
    await landed(page)
    expect(await focusTitle(page)).toBe('Research')
  })

  test('bookmarks can be renamed and deleted', async ({ page }) => {
    await demo(page)
    await page.keyboard.press('b')
    await page.keyboard.press('Enter')
    await page.locator('[data-testid=finder-row][data-kind=bookmark]').hover()
    await page.locator('[data-testid=bookmark-rename-btn]').click()
    await page.locator('[data-testid=bookmark-rename]').fill('Overview')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-testid=finder-row][data-kind=bookmark]')).toContainText('Overview')
    await page.locator('[data-testid=finder-row][data-kind=bookmark]').hover()
    await page.locator('[data-testid=bookmark-delete]').click()
    await expect(page.locator('[data-testid=finder-row][data-kind=bookmark]')).toHaveCount(0)
    expect(await page.evaluate(() => (window as any).__riff.app.nav.bookmarks.list().length)).toBe(0)
  })
})

test.describe('links', () => {
  const selectTopNote = async (page: Page) => {
    const id = await page.evaluate(() => (window as any).__riff.app.board.all().find((i: any) => i.type === 'note' && !i.parentId).id as string)
    const p = await page.evaluate((id) => {
      const a = (window as any).__riff.app
      const it = a.board.get(id)
      return a.camera.worldToScreen({ x: it.x + it.w / 2, y: it.y + it.h * 0.8 })
    }, id)
    await page.mouse.click(p.x, p.y)
    return { id, p }
  }

  test('link a note to a nested board, follow the badge there, and undo the link', async ({ page }) => {
    await demo(page)
    const { id, p } = await selectTopNote(page)
    await page.mouse.click(p.x, p.y, { button: 'right' })
    await page.locator('[data-testid=menu-link]').click()
    await expect(page.locator('.riff-finder-heading')).toContainText('Link “Zoom into any card')
    await page.keyboard.type('raw data')
    await page.keyboard.press('Enter')
    expect(await page.evaluate((id) => (window as any).__riff.app.board.get(id).link, id)).toBe(await byText(page, 'Raw data'))
    const badge = page.locator(`[data-testid=link-badge][data-id="${id}"]`)
    await expect(badge).toBeVisible()
    await expect(badge).toHaveText('Raw data')

    await badge.click()
    await landed(page)
    expect(await focusTitle(page)).toBe('Raw data')
    await page.keyboard.press('Alt+ArrowLeft')
    await landed(page)
    expect(await focusTitle(page)).toBeNull()

    await page.keyboard.press('Control+z')
    await nextFrames(page, 3)
    expect(await page.evaluate((id) => (window as any).__riff.app.board.get(id).link ?? null, id)).toBeNull()
    await expect(badge).toHaveCount(0)
  })

  test('link to a bookmark; a deleted target shows on the badge', async ({ page }) => {
    await demo(page)
    await page.evaluate(() => (window as any).__riff.app.nav.addBookmark('Spec corner'))
    const { id, p } = await selectTopNote(page)
    await page.mouse.click(p.x, p.y, { button: 'right' })
    await page.locator('[data-testid=menu-link]').click()
    await page.locator('[data-testid=finder-row][data-kind=bookmark]').click()
    const badge = page.locator(`[data-testid=link-badge][data-id="${id}"]`)
    await expect(badge).toHaveText('Spec corner')
    await page.evaluate(() => {
      const nav = (window as any).__riff.app.nav
      nav.bookmarks.remove(nav.bookmarks.list()[0].id)
    })
    await expect(badge).toHaveText('Deleted bookmark')
    await expect(badge).toHaveClass(/missing/)
  })

  test('a link to an item opens the board right at it', async ({ page, context }) => {
    const name = await demo(page)
    const id = await byText(page, 'Ship date: March 3')
    const url = await page.evaluate((id) => (window as any).__riff.app.nav.itemUrl(id), id)
    expect(url).toContain(`#item=${id}`)
    const other = await context.newPage()
    await other.goto(url)
    await other.waitForSelector('body[data-ready=true]')
    await landed(other)
    expect(await focusTitle(other)).toBe('Launch plan')
    expect(await selectedTexts(other)).toEqual(['Ship date: March 3'])
    expect(await fullyVisible(other, id)).toBe(true)
    expect(name).toBeTruthy()
  })
})

test.describe('minimap', () => {
  const mini = (page: Page) => page.locator('[data-testid=minimap] canvas')
  /** World point under a spot on the minimap. */
  const miniToWorld = (page: Page, fx: number, fy: number) =>
    page.evaluate(([fx, fy]) => {
      const m = (window as any).__riff.app.nav.minimap
      const s = m.scope
      return { x: (fx * 216 - s.ox) / s.k, y: (fy * m.H - s.oy) / s.k }
    }, [fx, fy])
  const centre = (page: Page) => page.evaluate(() => (window as any).__riff.app.viewportCenter())

  test('shows the board, follows the camera, and clicking it goes there', async ({ page }) => {
    await demo(page)
    await expect(page.locator('[data-testid=minimap]')).toBeVisible()
    await expect(page.locator('[data-testid=minimap]')).toContainText('Board')
    // Zoom in so the frame is small, then click the far right of the map.
    await page.evaluate(() => {
      const a = (window as any).__riff.app
      a.camera.set({ ...a.camera.state.peek(), z: 2 })
    })
    await nextFrames(page, 3)
    const box = (await mini(page).boundingBox())!
    const target = await miniToWorld(page, 0.85, 0.5)
    await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.5)
    await landed(page)
    const c = await centre(page)
    expect(Math.abs(c.x - target.x)).toBeLessThan(2)
    expect(Math.abs(c.y - target.y)).toBeLessThan(2)

    // Drag the frame: the board pans with it.
    const r = await page.evaluate(() => (window as any).__riff.app.nav.minimap.viewRect())
    const start = { x: box.x + r.x + r.w / 2, y: box.y + r.y + r.h / 2 }
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x - 60, start.y + 10, { steps: 6 })
    await page.mouse.up()
    await nextFrames(page, 2)
    const c2 = await centre(page)
    const k = await page.evaluate(() => (window as any).__riff.app.nav.minimap.scope.k)
    expect(c2.x - c.x).toBeCloseTo(-60 / k, 0)
    expect(c2.y - c.y).toBeCloseTo(10 / k, 0)
  })

  test('draws the items: a sticky note shows in its colour', async ({ page }) => {
    await demo(page)
    const pt = await page.evaluate(() => {
      const a = (window as any).__riff.app
      const n = a.board.all().find((i: any) => i.type === 'note' && !i.parentId)
      const s = a.nav.minimap.scope
      return { x: (n.x + n.w / 2) * s.k + s.ox, y: (n.y + n.h / 2) * s.k + s.oy, color: n.color }
    })
    const box = (await mini(page).boundingBox())!
    const shot = await page.screenshot({ clip: { x: box.x + pt.x, y: box.y + pt.y, width: 1, height: 1 } })
    const { PNG } = await import('pngjs')
    const px = PNG.sync.read(shot).data
    const n = parseInt(pt.color.slice(1), 16)
    const want = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    // The note is inside the on-screen frame, so it is undimmed.
    want.forEach((v, i) => expect(Math.abs(v - px[i])).toBeLessThan(30))
  })

  test('inside a nested board it maps that board; M hides it; full screen hides it', async ({ page }) => {
    await demo(page)
    await page.evaluate(() => {
      const a = (window as any).__riff.app
      a.nav.goToItem(a.board.all().find((i: any) => i.text === 'Research').id)
    })
    await landed(page)
    await expect(page.locator('[data-testid=minimap]')).toContainText('Research')
    expect(await page.evaluate(() => (window as any).__riff.app.nav.minimap.stats.items)).toBe(6)
    await page.keyboard.press('m')
    await expect(page.locator('[data-testid=minimap]')).toBeHidden()
    await page.keyboard.press('m')
    await expect(page.locator('[data-testid=minimap]')).toBeVisible()
    await page.keyboard.press('f')
    await expect(page.locator('[data-testid=minimap]')).toBeHidden()
  })
})
