import { expect, test, type Page } from '@playwright/test'
import { clearBoard, drag, freshBoard, isColor, items, nextFrames, pixel } from './helpers'

const BLUE = '#0b7cff'
const RED = '#e5484d'

const start = async (page: Page) => {
  await freshBoard(page)
  await clearBoard(page)
}
const byType = async (page: Page, type: string) => (await items(page)).filter((i: any) => i.type === type)
const selection = (page: Page) => page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()])

/** Draw a shape of `kind` by dragging from a to b with the shape tool. */
const drawShape = async (page: Page, key: string, a: { x: number; y: number }, b: { x: number; y: number }) => {
  await page.keyboard.press(key)
  await drag(page, [a, b])
}

test.describe('shapes', () => {
  test('R, O and G draw a box, an ellipse and a diamond by dragging', async ({ page }) => {
    await start(page)
    await drawShape(page, 'r', { x: 100, y: 100 }, { x: 260, y: 200 })
    await drawShape(page, 'o', { x: 320, y: 100 }, { x: 480, y: 200 })
    await drawShape(page, 'g', { x: 540, y: 100 }, { x: 700, y: 220 })
    const shapes = await byType(page, 'shape')
    expect(shapes.map((s: any) => s.kind)).toEqual(['rect', 'ellipse', 'diamond'])
    expect(shapes[0]).toMatchObject({ x: 100, y: 100, w: 160, h: 100 })
    await expect(page.locator('.riff-shape[data-kind=rect] path.outline')).toHaveCount(1)
    await expect(page.locator('.riff-shape[data-kind=ellipse] path.outline')).toHaveCount(1)
    await expect(page.locator('.riff-shape[data-kind=diamond] path.outline')).toHaveCount(1)
    // After drawing, the tool goes back to select and the new shape is selected.
    expect(await selection(page)).toEqual([shapes[2].id])
  })

  test('Shift draws a perfect square; a single click drops a default-size shape', async ({ page }) => {
    await start(page)
    await page.keyboard.press('r')
    await page.mouse.move(100, 100)
    await page.keyboard.down('Shift')
    await drag(page, [{ x: 100, y: 100 }, { x: 300, y: 160 }])
    await page.keyboard.up('Shift')
    await page.keyboard.press('o')
    await page.mouse.click(600, 400)
    const [sq, ell] = await byType(page, 'shape')
    expect(sq.w).toBe(sq.h)
    expect(ell.kind).toBe('ellipse')
    expect(ell.x + ell.w / 2).toBeCloseTo(600, 0)
  })

  test('double-click a shape to type a label inside it', async ({ page }) => {
    await start(page)
    await drawShape(page, 'r', { x: 200, y: 200 }, { x: 400, y: 300 })
    await page.mouse.dblclick(300, 250)
    await page.keyboard.type('Start')
    await page.keyboard.press('Escape')
    expect((await byType(page, 'shape'))[0].text).toBe('Start')
    await expect(page.locator('.riff-shape .riff-label')).toHaveText('Start')
  })

  test('colour and fill apply to the selection and show on screen', async ({ page }) => {
    await start(page)
    await drawShape(page, 'r', { x: 200, y: 200 }, { x: 400, y: 320 })
    await page.locator(`.riff-swatch[data-color="${BLUE}"]`).click()
    await page.locator('[data-testid=fill-solid]').click()
    const s = (await byType(page, 'shape'))[0]
    expect(s).toMatchObject({ color: BLUE, fill: 'solid' })
    expect(isColor(await pixel(page, 300, 260), BLUE)).toBe(true)
    await page.locator('[data-testid=kind-picker]').click()
    await page.locator('[data-testid=kind-ellipse]').click()
    expect((await byType(page, 'shape'))[0].kind).toBe('ellipse')
    // Corner of the box is now outside the ellipse, so it shows the empty board.
    expect(isColor(await pixel(page, 205, 205), BLUE)).toBe(false)
  })
})

test.describe('arrows and lines', () => {
  test('an arrow drawn between two shapes attaches to both and follows them', async ({ page }) => {
    await start(page)
    await drawShape(page, 'r', { x: 100, y: 200 }, { x: 260, y: 300 })
    await drawShape(page, 'r', { x: 600, y: 200 }, { x: 760, y: 300 })
    const [a, b] = await byType(page, 'shape')
    await page.keyboard.press('a')
    await drag(page, [{ x: 180, y: 250 }, { x: 680, y: 250 }], 10)
    let arrow = (await byType(page, 'arrow'))[0]
    expect(arrow).toMatchObject({ startBind: a.id, endBind: b.id, endHead: 'arrow' })
    // The visible ends sit just outside each box's edge, not at the centres.
    expect(arrow.a.x).toBeGreaterThan(260)
    expect(arrow.a.x).toBeLessThan(275)
    expect(arrow.b.x).toBeLessThan(600)
    expect(arrow.b.x).toBeGreaterThan(585)
    // Move the second box down: the arrow follows.
    await page.mouse.click(1000, 600)
    await drag(page, [{ x: 700, y: 250 }, { x: 700, y: 500 }])
    arrow = (await byType(page, 'arrow'))[0]
    expect(arrow.endBind).toBe(b.id)
    expect(arrow.b.y).toBeGreaterThan(400)
    // Undo the move: the box and the arrow go back together.
    await page.keyboard.press('ControlOrMeta+z')
    arrow = (await byType(page, 'arrow'))[0]
    expect(arrow.b.y).toBeCloseTo(250, 0)
  })

  test('arrows clip to ellipse and diamond outlines', async ({ page }) => {
    await start(page)
    await drawShape(page, 'o', { x: 100, y: 200 }, { x: 300, y: 300 })
    await drawShape(page, 'g', { x: 600, y: 150 }, { x: 800, y: 350 })
    await page.keyboard.press('a')
    await drag(page, [{ x: 200, y: 250 }, { x: 700, y: 250 }], 10)
    const ar = (await byType(page, 'arrow'))[0]
    expect(ar.a.x).toBeCloseTo(306, 0) // ellipse right edge (300) + gap
    expect(ar.b.x).toBeCloseTo(594, 0) // diamond left tip (600) - gap
  })

  test('dragging an arrow end handle re-attaches it to another shape', async ({ page }) => {
    await start(page)
    for (const x of [100, 500, 900]) await drawShape(page, 'r', { x, y: 200 }, { x: x + 120, y: 300 })
    const shapes = await byType(page, 'shape')
    await page.keyboard.press('a')
    await drag(page, [{ x: 160, y: 250 }, { x: 560, y: 250 }], 10)
    const ar = (await byType(page, 'arrow'))[0]
    expect(ar.endBind).toBe(shapes[1].id)
    const handle = page.locator('.riff-handle[data-handle=end]')
    await expect(handle).toBeVisible()
    const hb = (await handle.boundingBox())!
    await drag(page, [{ x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 }, { x: 960, y: 260 }], 10)
    expect((await byType(page, 'arrow'))[0].endBind).toBe(shapes[2].id)
  })

  test('deleting a shape leaves its arrow in place, unattached', async ({ page }) => {
    await start(page)
    await drawShape(page, 'r', { x: 100, y: 200 }, { x: 260, y: 300 })
    await drawShape(page, 'r', { x: 600, y: 200 }, { x: 760, y: 300 })
    await page.keyboard.press('a')
    await drag(page, [{ x: 180, y: 250 }, { x: 680, y: 250 }], 10)
    const before = (await byType(page, 'arrow'))[0]
    await page.mouse.click(700, 220)
    await page.keyboard.press('Delete')
    const after = (await byType(page, 'arrow'))[0]
    expect(after.endBind).toBeNull()
    expect(after.b).toEqual(before.b)
  })

  test('the line tool draws a line with no arrowheads; Shift snaps to 15 degrees', async ({ page }) => {
    await start(page)
    await page.keyboard.press('l')
    await page.mouse.move(200, 200)
    await page.keyboard.down('Shift')
    await drag(page, [{ x: 200, y: 200 }, { x: 500, y: 215 }], 10)
    await page.keyboard.up('Shift')
    const l = (await byType(page, 'arrow'))[0]
    expect(l).toMatchObject({ startHead: 'none', endHead: 'none', startBind: null, endBind: null })
    expect(l.b.y).toBeCloseTo(200, 0)
  })

  test('double-click an arrow to label it', async ({ page }) => {
    await start(page)
    await page.keyboard.press('a')
    await drag(page, [{ x: 200, y: 300 }, { x: 600, y: 300 }], 10)
    await page.mouse.dblclick(400, 300)
    await page.keyboard.type('yes')
    await page.keyboard.press('Escape')
    expect((await byType(page, 'arrow'))[0].text).toBe('yes')
    await expect(page.locator('.riff-arrow-label')).toHaveText('yes')
  })

  test('arrows are drawn in the chosen colour', async ({ page }) => {
    await start(page)
    await page.keyboard.press('a')
    await page.locator(`.riff-swatch[data-color="${RED}"]`).click()
    await drag(page, [{ x: 200, y: 300 }, { x: 600, y: 300 }], 10)
    expect((await byType(page, 'arrow'))[0].color).toBe(RED)
    expect(isColor(await pixel(page, 300, 300), RED)).toBe(true)
  })
})

test.describe('text', () => {
  test('T then click places text; it grows as you type', async ({ page }) => {
    await start(page)
    await page.keyboard.press('t')
    await page.mouse.click(300, 300)
    await page.keyboard.type('Quarterly plan')
    await nextFrames(page)
    await page.keyboard.press('Escape')
    const t = (await byType(page, 'text'))[0]
    expect(t.text).toBe('Quarterly plan')
    expect(t.w).toBeGreaterThan(120)
    await expect(page.locator('.riff-text-body')).toHaveText('Quarterly plan')
  })

  test('double-click on an empty spot starts text; leaving it empty removes it', async ({ page }) => {
    await start(page)
    await page.mouse.dblclick(400, 400)
    await expect(page.locator('.riff-text.editing')).toHaveCount(1)
    await page.keyboard.press('Escape')
    expect(await byType(page, 'text')).toHaveLength(0)
  })
})

test.describe('copy, paste, duplicate', () => {
  test('Cmd+D duplicates shapes and the arrows between them, still connected', async ({ page }) => {
    await start(page)
    await drawShape(page, 'r', { x: 100, y: 100 }, { x: 220, y: 180 })
    await drawShape(page, 'r', { x: 400, y: 100 }, { x: 520, y: 180 })
    await page.keyboard.press('a')
    await drag(page, [{ x: 160, y: 140 }, { x: 460, y: 140 }], 10)
    await drag(page, [{ x: 60, y: 60 }, { x: 600, y: 240 }]) // brush-select all three
    expect(await selection(page)).toHaveLength(3)
    await page.keyboard.press('ControlOrMeta+d')
    const shapes = await byType(page, 'shape')
    const arrows = await byType(page, 'arrow')
    expect(shapes).toHaveLength(4)
    expect(arrows).toHaveLength(2)
    const copy = arrows.find((a: any) => !shapes.slice(0, 2).some((s: any) => s.id === a.startBind))
    const copiedShapeIds = shapes.slice(2).map((s: any) => s.id)
    expect(copiedShapeIds).toContain(copy.startBind)
    expect(copiedShapeIds).toContain(copy.endBind)
  })

  test('Cmd+C and Cmd+V paste a copy where the pointer is', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await start(page)
    await drawShape(page, 'g', { x: 200, y: 200 }, { x: 320, y: 300 })
    await page.keyboard.press('ControlOrMeta+c')
    await page.waitForTimeout(100)
    await page.mouse.move(700, 450)
    await page.keyboard.press('ControlOrMeta+v')
    await expect.poll(async () => (await byType(page, 'shape')).length).toBe(2)
    const shapes = await byType(page, 'shape')
    expect(shapes[1]).toMatchObject({ kind: 'diamond', w: shapes[0].w, h: shapes[0].h })
    expect(shapes[1].x + shapes[1].w / 2).toBeCloseTo(700, 0)
    expect(shapes[1].y + shapes[1].h / 2).toBeCloseTo(450, 0)
  })

  test('pasted pen drawings and connected shapes keep their arrangement, centred on the pointer, zoomed and panned too', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await start(page)
    await drawShape(page, 'r', { x: 100, y: 100 }, { x: 200, y: 160 })
    await drawShape(page, 'r', { x: 300, y: 100 }, { x: 400, y: 160 })
    await page.keyboard.press('a')
    await drag(page, [{ x: 150, y: 130 }, { x: 350, y: 130 }], 10)
    await page.keyboard.press('d')
    await drag(page, [{ x: 120, y: 220 }, { x: 200, y: 280 }, { x: 320, y: 220 }], 8)
    await page.keyboard.press('v')
    const before = await items(page)
    expect(before.map((i: any) => i.type).sort()).toEqual(['arrow', 'ink', 'shape', 'shape'])
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ControlOrMeta+c')
    await page.waitForTimeout(100)
    await page.evaluate(() => (window as any).__riff.app.camera.set({ x: 500, y: 300, z: 0.5 }))
    await page.mouse.move(640, 420)
    await page.keyboard.press('ControlOrMeta+v')
    await expect.poll(async () => (await items(page)).length).toBe(8)
    const all = await items(page)
    const old = new Set(before.map((i: any) => i.id))
    const added = all.filter((i: any) => !old.has(i.id))
    const box = (l: any[]) => ({ x: Math.min(...l.map((i) => i.x)), y: Math.min(...l.map((i) => i.y)), r: Math.max(...l.map((i) => i.x + i.w)), b: Math.max(...l.map((i) => i.y + i.h)) })
    const a = box(before)
    const b = box(added)
    expect(b.r - b.x).toBeCloseTo(a.r - a.x, 0)
    expect(b.b - b.y).toBeCloseTo(a.b - a.y, 0)
    const mid = await page.evaluate((c) => (window as any).__riff.app.camera.worldToScreen(c), { x: (b.x + b.r) / 2, y: (b.y + b.b) / 2 })
    expect(mid.x).toBeCloseTo(640, 0)
    expect(mid.y).toBeCloseTo(420, 0)
    // The originals stay put and the copied arrow joins the copied shapes.
    for (const i of before) expect(all.find((n: any) => n.id === i.id)).toEqual(i)
    const ids = added.map((i: any) => i.id)
    const arrow = added.find((i: any) => i.type === 'arrow')
    expect(ids).toContain(arrow.startBind)
    expect(ids).toContain(arrow.endBind)
  })
})

test('a whole flowchart survives a reload', async ({ page }) => {
  await start(page)
  await drawShape(page, 'o', { x: 100, y: 300 }, { x: 240, y: 380 })
  await drawShape(page, 'g', { x: 400, y: 270 }, { x: 560, y: 410 })
  await page.keyboard.press('a')
  await drag(page, [{ x: 170, y: 340 }, { x: 480, y: 340 }], 10)
  await page.keyboard.press('t')
  await page.mouse.click(120, 200)
  await page.keyboard.type('Signup flow')
  await page.keyboard.press('Escape')
  const before = await items(page)
  await page.waitForTimeout(300)
  await page.reload()
  await page.waitForSelector('body[data-ready=true]')
  const after = await items(page)
  expect(after).toHaveLength(before.length)
  for (const b of before) expect(after.find((a: any) => a.id === b.id)).toEqual(b)
})

test('picking a colour for the next shape does not recolour the last one', async ({ page }) => {
  await start(page)
  await drawShape(page, 'r', { x: 200, y: 200 }, { x: 300, y: 300 })
  await page.keyboard.press('a')
  await page.locator(`.riff-swatch[data-color="${RED}"]`).click()
  expect((await byType(page, 'shape'))[0].color).toBe('#1d1d1f')
})
