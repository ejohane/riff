import { expect, test, type Page } from '@playwright/test'
import { addItem, camera, clearBoard, drag, freshBoard, items } from './helpers'

const ORDER = ['select', 'hand', 'draw', 'highlight', 'eraser', 'shape', 'arrow', 'line', 'text', 'note']
const tool = (page: Page) => page.evaluate(() => (window as any).__riff.app.state.tool.peek())

test('1 to 9 and 0 pick the tools in toolbar order, each showing its number', async ({ page }) => {
  await freshBoard(page)
  await clearBoard(page)
  const onBar = await page.locator('.riff-toolbar .riff-btn:has(.riff-tool-num)').evaluateAll((bs) => bs.map((b) => [(b as HTMLElement).dataset.testid, b.querySelector('.riff-tool-num')!.textContent]))
  expect(onBar).toEqual(ORDER.map((t, i) => [`tool-${t}`, String((i + 1) % 10)]))
  for (const [i, t] of ORDER.entries()) {
    await page.keyboard.press(t === 'select' ? '2' : '1')
    await page.keyboard.press(String((i + 1) % 10))
    expect(await tool(page)).toBe(t)
    await expect(page.getByTestId(`tool-${t}`)).toHaveClass(/active/)
  }
  // Another shape changes the button's icon, not its number.
  await page.keyboard.press('g')
  await expect(page.getByTestId('tool-shape').locator('.riff-tool-num')).toHaveText('6')
  await page.keyboard.press('r')
  // And the tool really works: 6, drag, a shape.
  await page.keyboard.press('6')
  await drag(page, [{ x: 300, y: 250 }, { x: 460, y: 350 }])
  expect((await items(page)).map((i: any) => i.type)).toEqual(['shape'])
})

test('numbers typed into a note stay text, and Shift+1 still zooms to fit', async ({ page }) => {
  await freshBoard(page)
  await clearBoard(page)
  await page.keyboard.press('0')
  await page.mouse.click(500, 300)
  await page.keyboard.type('123')
  expect((await items(page))[0].text).toBe('123')
  await page.keyboard.press('Escape')
  await addItem(page, { type: 'shape', kind: 'rect', x: 4000, y: 3000, w: 200, h: 100, color: '#1d1d1f', fill: 'none', text: '' })
  await page.keyboard.press('3')
  const before = await camera(page)
  await page.keyboard.press('Shift+Digit1')
  await expect.poll(async () => (await camera(page)).z).toBeLessThan(before.z)
  expect(await tool(page)).toBe('draw')
})

test('with a bookmark on the board, 1 still picks Select; Alt+1 is the bookmark', async ({ page }) => {
  await freshBoard(page)
  await clearBoard(page)
  const home = await camera(page)
  await page.keyboard.press('b')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('finder')).toBeHidden()
  await page.evaluate(() => (window as any).__riff.app.camera.set({ x: 900, y: 700, z: 0.5 }))
  const away = await camera(page)
  await page.keyboard.press('5')
  await page.keyboard.press('1')
  expect(await tool(page)).toBe('select')
  await page.waitForTimeout(300)
  expect(await camera(page)).toEqual(away)
  await page.keyboard.press('Alt+1')
  await expect.poll(async () => (await camera(page)).z).toBeCloseTo(home.z, 2)
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('no numbers on the buttons', async ({ page }) => {
    await freshBoard(page)
    await expect(page.locator('.riff-tool-num').first()).toBeHidden()
    await expect(page.locator('.riff-tool-num:visible')).toHaveCount(0)
  })
})
