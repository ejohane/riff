import { expect, test, type Page } from '@playwright/test'
import { addItem, clearBoard, freshBoard, nextFrames } from './helpers'

/**
 * Renaming from the breadcrumb: inside a document or a nested board, its name
 * at the top is a title you click and type over.
 */

const dive = async (page: Page, id: string) => {
  await page.evaluate((id) => (window as any).__riff.app.diveInto(id), id)
  await page.waitForTimeout(600)
}
const get = (page: Page, id: string) => page.evaluate((id) => (window as any).__riff.app.board.get(id), id)
const crumbs = (page: Page) => page.getByTestId('crumbs')

test.describe('rename from the breadcrumb', () => {
  test('an untitled document gets a name, which shows everywhere it goes by', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const id = await addItem(page, { type: 'doc', x: 200, y: 60, w: 640, h: 680 })
    await nextFrames(page)
    await dive(page, id)
    await expect(crumbs(page)).toHaveText(/Board›Untitled document/)
    await page.getByTestId('crumb-name').click()
    const input = page.getByTestId('crumb-name-input')
    await expect(input).toBeFocused()
    await page.keyboard.type('Launch notes')
    await page.keyboard.press('Enter')
    await expect(crumbs(page)).toHaveText(/Board›Launch notes/)
    expect((await get(page, id)).title).toBe('Launch notes')
    // Typing in the field never reached the board: no tool shortcuts fired, nothing was added.
    expect(await page.evaluate(() => (window as any).__riff.app.board.all().length)).toBe(1)
    // Undo puts the old name back.
    await page.evaluate(() => (window as any).__riff.app.undo())
    await expect(crumbs(page)).toHaveText(/Board›Untitled document/)
  })

  test('a document with text keeps its text; clearing the name goes back to its first line', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const id = await addItem(page, { type: 'doc', x: 200, y: 60, w: 640, h: 680 })
    await page.evaluate((id) => {
      const app = (window as any).__riff.app
      app.state.select([id])
      app.state.editing.value = id
    }, id)
    await expect(page.locator('.riff-doc .ProseMirror')).toBeFocused()
    await page.keyboard.type('Meeting with design')
    await page.evaluate(() => ((window as any).__riff.app.state.editing.value = null))
    await dive(page, id)
    await expect(crumbs(page)).toHaveText(/Board›Meeting with design/)
    await page.getByTestId('crumb-name').click()
    await expect(page.getByTestId('crumb-name-input')).toHaveValue('')
    await expect(page.getByTestId('crumb-name-input')).toHaveAttribute('placeholder', 'Meeting with design')
    await page.keyboard.type('Design sync')
    await page.keyboard.press('Enter')
    await expect(crumbs(page)).toHaveText(/Board›Design sync/)
    expect(await page.evaluate((id) => (window as any).__riff.app.readDocMarkdown(id), id)).toContain('Meeting with design')
    await page.getByTestId('crumb-name').click()
    await page.keyboard.press('Backspace')
    await page.keyboard.press('Enter')
    await expect(crumbs(page)).toHaveText(/Board›Meeting with design/)
  })

  test('a nested board renames from the breadcrumb; Esc cancels; clicking away keeps it', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const outer = await addItem(page, { type: 'board', x: 0, y: 0, w: 1200, h: 800, text: 'Launch plan', color: '#2563eb' })
    const inner = await addItem(page, { type: 'board', x: 100, y: 100, w: 500, h: 300, text: 'Research', color: '#e5484d', parentId: outer })
    await nextFrames(page)
    await dive(page, outer)
    await dive(page, inner)
    await expect(crumbs(page)).toHaveText(/Board›Launch plan›Research/)
    // Esc leaves the name alone.
    await page.getByTestId('crumb-name').click()
    await expect(page.getByTestId('crumb-name-input')).toHaveValue('Research')
    await page.keyboard.type('Nope')
    await page.keyboard.press('Escape')
    await expect(crumbs(page)).toHaveText(/Board›Launch plan›Research/)
    expect((await get(page, inner)).text).toBe('Research')
    // Still inside: Esc in the field didn't back out of the board.
    expect(await page.evaluate(() => (window as any).__riff.app.state.focus.peek())).toBe(inner)
    // Clicking away keeps it.
    await page.getByTestId('crumb-name').click()
    await page.keyboard.type('User interviews')
    await page.mouse.click(700, 500)
    await expect(crumbs(page)).toHaveText(/Board›Launch plan›User interviews/)
    expect((await get(page, inner)).text).toBe('User interviews')
    // The board's own title bar shows it too.
    await expect(page.locator(`[data-id="${inner}"] .riff-board-title`).first()).toHaveText('User interviews')
    // Parents in the path still take you back out.
    await page.locator(`[data-testid=crumbs] button[data-target="${outer}"]`).click()
    await page.waitForTimeout(600)
    expect(await page.evaluate(() => (window as any).__riff.app.state.focus.peek())).toBe(outer)
    await page.getByTestId('crumb-name').click()
    await page.keyboard.type('Launch')
    await page.keyboard.press('Enter')
    await expect(crumbs(page)).toHaveText(/Board›Launch/)
  })

  test('the field stays put while someone else changes the board', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const id = await addItem(page, { type: 'board', x: 0, y: 0, w: 1200, h: 800, text: 'Plan', color: '#2563eb' })
    await nextFrames(page)
    await dive(page, id)
    await page.getByTestId('crumb-name').click()
    await page.keyboard.type('Roadmap')
    await addItem(page, { type: 'note', x: 2000, y: 2000, w: 200, h: 200, text: 'from the agent', color: '#ffd84d' })
    await expect(page.getByTestId('crumb-name-input')).toBeFocused()
    await expect(page.getByTestId('crumb-name-input')).toHaveValue('Roadmap')
    await page.keyboard.press('Enter')
    await expect(crumbs(page)).toHaveText(/Board›Roadmap/)
  })
})
