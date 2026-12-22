import { expect, test, type Page } from '@playwright/test'
import { addItem, clearBoard, drag, freshBoard, items, nextFrames } from './helpers'

const start = async (page: Page) => {
  await freshBoard(page)
  await clearBoard(page)
}
const box = (x: number, y: number, w = 160, h = 100, extra: Record<string, unknown> = {}) =>
  ({ type: 'shape', kind: 'rect', x, y, w, h, color: '#1d1d1f', fill: 'none', text: '', ...extra })
const arrows = async (page: Page) => (await items(page)).filter((i: any) => i.type === 'arrow')
const handle = async (page: Page, id: string) => {
  const b = (await page.locator(`.riff-handle[data-handle=${id}]`).boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const pick = (page: Page, id: string) => page.locator(`[data-testid=${id}]`).click()

test('the item under the arrow tool lights up before anything is pressed', async ({ page }) => {
  await start(page)
  await addItem(page, box(200, 200))
  await page.keyboard.press('a')
  await page.mouse.move(280, 250)
  await expect(page.locator('.attach-item')).toHaveCount(1)
  // Near the edge it is a spot on the edge instead, sticking to the side's middle.
  await page.mouse.move(366, 254)
  await expect(page.locator('.attach-item')).toHaveCount(0)
  await expect(page.locator('.attach-dot')).toHaveAttribute('data-side', '1')
  await expect(page.locator('.attach-side')).toHaveCount(4)
  await page.keyboard.down('ControlOrMeta')
  await page.mouse.move(365, 254)
  await expect(page.locator('.attach-dot')).toHaveCount(0)
  await page.keyboard.up('ControlOrMeta')
  await page.mouse.move(700, 600)
  await expect(page.locator('.attach-edge')).toHaveCount(0)
})

test('dropping an end just short of a box attaches it, right where it was dropped', async ({ page }) => {
  await start(page)
  const a = await addItem(page, box(100, 200))
  const b = await addItem(page, box(600, 200))
  await page.keyboard.press('a')
  await drag(page, [{ x: 180, y: 250 }, { x: 592, y: 220 }], 10)
  const [ar] = await arrows(page)
  expect(ar).toMatchObject({ startBind: a, endBind: b, startAt: null, endAt: { edge: true } })
  expect(ar.b.x).toBeCloseTo(594, 0)
  expect(ar.b.y).toBeCloseTo(220, 0)
  // Both ends read as attached.
  await expect(page.locator('.riff-arrow-handle.attached')).toHaveCount(2)
  await expect(page.locator('polygon.attached')).toHaveCount(2)
})

test('click one box, then the other', async ({ page }) => {
  await start(page)
  const a = await addItem(page, box(100, 200))
  const b = await addItem(page, box(600, 400))
  await page.keyboard.press('a')
  await page.mouse.click(180, 250)
  await page.mouse.move(400, 300, { steps: 5 })
  expect(await arrows(page)).toHaveLength(1)
  await page.waitForTimeout(600) // a pause is still one undo step
  await page.mouse.move(680, 450, { steps: 5 })
  await page.mouse.click(680, 450)
  expect((await arrows(page))[0]).toMatchObject({ startBind: a, endBind: b })
  expect(await page.evaluate(() => (window as any).__riff.app.state.tool.peek())).toBe('select')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await arrows(page)).toHaveLength(0)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  expect(await arrows(page)).toHaveLength(1)
})

test('Esc drops an unfinished arrow without a trace', async ({ page }) => {
  await start(page)
  await page.keyboard.press('r')
  await drag(page, [{ x: 100, y: 200 }, { x: 260, y: 300 }])
  await page.keyboard.press('a')
  await page.mouse.click(180, 250)
  await page.mouse.move(500, 400, { steps: 5 })
  await page.keyboard.press('Escape')
  expect(await items(page)).toHaveLength(1)
  await expect(page.locator('.attach-dot, .attach-item, .attach-edge')).toHaveCount(0)
  // Undo goes to what came before the arrow.
  await page.keyboard.press('ControlOrMeta+z')
  expect(await items(page)).toHaveLength(0)
})

test('Alt reaches a spot inside an item; an arrow within one item stays within it', async ({ page }) => {
  await start(page)
  const big = await addItem(page, box(500, 150, 500, 400))
  await page.keyboard.press('a')
  await page.keyboard.down('Alt')
  await drag(page, [{ x: 150, y: 300 }, { x: 620, y: 260 }], 10)
  await page.keyboard.up('Alt')
  let ar = (await arrows(page))[0]
  expect(ar.endBind).toBe(big)
  expect(ar.b.x).toBeCloseTo(620, 0)
  expect(ar.b.y).toBeCloseTo(260, 0)
  await page.keyboard.press('a')
  await drag(page, [{ x: 650, y: 400 }, { x: 850, y: 450 }], 10)
  ar = (await arrows(page))[1]
  expect(ar).toMatchObject({ startBind: big, endBind: big })
  expect(ar.a.x).toBeCloseTo(650, 0)
  expect(ar.b.x).toBeCloseTo(850, 0)
})

test('a box drawn around others does not get in the way of them', async ({ page }) => {
  await start(page)
  const a = await addItem(page, box(200, 250))
  const b = await addItem(page, box(600, 250))
  const around = await addItem(page, box(100, 100, 800, 450))
  await page.keyboard.press('a')
  await drag(page, [{ x: 280, y: 300 }, { x: 680, y: 300 }], 10)
  expect((await arrows(page))[0]).toMatchObject({ startBind: a, endBind: b })
  // From the empty part of the outer box to a box in it: starts where it was pressed.
  await page.keyboard.press('a')
  await drag(page, [{ x: 480, y: 480 }, { x: 680, y: 310 }], 10)
  const ar = (await arrows(page))[1]
  expect(ar).toMatchObject({ startBind: around, endBind: b })
  expect(ar.a.x).toBeCloseTo(480, 0)
  expect(ar.a.y).toBeCloseTo(480, 0)
})

test('pulling on an attached arrow bends it and never lets go of the boxes', async ({ page }) => {
  await start(page)
  const a = await addItem(page, box(100, 200))
  const b = await addItem(page, box(700, 200))
  await page.keyboard.press('a')
  await drag(page, [{ x: 180, y: 250 }, { x: 780, y: 250 }], 10)
  await page.mouse.click(500, 600)
  await drag(page, [{ x: 400, y: 250 }, { x: 400, y: 350 }], 8)
  let ar = (await arrows(page))[0]
  expect(ar).toMatchObject({ startBind: a, endBind: b, route: 'curve' })
  expect(Math.abs(ar.bend)).toBeCloseTo(100, -1)
  // Nudging keeps it attached too.
  await page.keyboard.press('ArrowDown')
  ar = (await arrows(page))[0]
  expect(ar).toMatchObject({ startBind: a, endBind: b })
})

test('elbows go from the side you pick to the side you pick, around the boxes', async ({ page }) => {
  await start(page)
  await addItem(page, box(200, 200))
  await addItem(page, box(600, 200))
  await page.keyboard.press('a')
  await pick(page, 'route-elbow')
  await drag(page, [{ x: 280, y: 196 }, { x: 680, y: 304 }], 10)
  const [ar] = await arrows(page)
  expect(ar.startAt).toMatchObject({ x: 0.5, y: 0, edge: true })
  expect(ar.endAt).toMatchObject({ x: 0.5, y: 1, edge: true })
  expect(ar.path.pts.length).toBeGreaterThanOrEqual(4)
  // Its middle segment can be dragged sideways.
  const mid = await handle(page, 'mid')
  await drag(page, [mid, { x: mid.x - 50, y: mid.y }], 6)
  expect((await arrows(page))[0].path.bend).toBeCloseTo(-50, 0)
})

test('a curve is a curve as soon as it is drawn', async ({ page }) => {
  await start(page)
  await page.keyboard.press('a')
  await pick(page, 'route-curve')
  await drag(page, [{ x: 200, y: 400 }, { x: 600, y: 400 }], 6)
  expect((await arrows(page))[0].bend).toBeLessThan(-40)
  await nextFrames(page)
  await expect(page.locator('.riff-arrow path').first()).toHaveAttribute('d', /Q/)
})
