import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { addItem, camera, clearBoard, drag, freshBoard, isColor, items, nextFrames, pixel } from './helpers'

const RED = '#e5484d'

const start = async (page: Page) => {
  await freshBoard(page)
  await clearBoard(page)
}
const byType = async (page: Page, type: string) => (await items(page)).filter((i: any) => i.type === type)
const get = async (page: Page, id: string) => (await items(page)).find((i: any) => i.id === id)
const selection = (page: Page) => page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()])
const select = async (page: Page, ids: string[]) => {
  await page.evaluate((ids) => (window as any).__riff.app.state.select(ids), ids)
  await nextFrames(page)
}
const box = (x: number, y: number, w = 120, h = 80, extra: Record<string, unknown> = {}) =>
  ({ type: 'shape', kind: 'rect', x, y, w, h, color: '#1d1d1f', fill: 'none', text: '', ...extra })
const handle = async (page: Page, id: string) => {
  const l = page.locator(`.riff-handle[data-handle=${id}]`)
  await expect(l).toBeVisible()
  const b = (await l.boundingBox())!
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const click = (page: Page, testid: string) => page.locator(`[data-testid=${testid}]`).click()

test.describe('line styles', () => {
  test('stroke size and dashes apply to the selected shape and to the next one', async ({ page }) => {
    await start(page)
    await page.keyboard.press('r')
    await drag(page, [{ x: 100, y: 100 }, { x: 300, y: 220 }])
    await click(page, 'stroke-XL')
    await click(page, 'dash-dashed')
    const [s] = await byType(page, 'shape')
    expect(s).toMatchObject({ size: 7, dash: 'dashed' })
    const outline = page.locator('.riff-shape path.outline')
    await expect(outline).toHaveAttribute('stroke-width', '7')
    await expect(outline).toHaveAttribute('stroke-dasharray', /\d/)
    // The choice sticks for the next shape.
    await page.keyboard.press('o')
    await drag(page, [{ x: 400, y: 100 }, { x: 560, y: 220 }])
    expect((await byType(page, 'shape'))[1]).toMatchObject({ size: 7, dash: 'dashed', kind: 'ellipse' })
  })

  test('dotted arrows and lines', async ({ page }) => {
    await start(page)
    await page.keyboard.press('a')
    await click(page, 'dash-dotted')
    await drag(page, [{ x: 100, y: 300 }, { x: 500, y: 300 }])
    expect((await byType(page, 'arrow'))[0].dash).toBe('dotted')
    await expect(page.locator('.riff-arrow path').first()).toHaveAttribute('stroke-dasharray', /^0 /)
  })
})

test.describe('shapes and arrowheads', () => {
  test('the shape picker draws every kind, and clicks only hit the real outline', async ({ page }) => {
    await start(page)
    const kinds = ['pill', 'triangle', 'hexagon', 'parallelogram', 'cylinder']
    for (const [i, k] of kinds.entries()) {
      await page.keyboard.press('r')
      await click(page, 'kind-picker')
      await click(page, `kind-${k}`)
      await drag(page, [{ x: 60 + i * 180, y: 100 }, { x: 200 + i * 180, y: 220 }])
    }
    expect((await byType(page, 'shape')).map((s: any) => s.kind)).toEqual(kinds)
    for (const k of kinds) await expect(page.locator(`.riff-shape[data-kind=${k}] path.outline`)).toHaveCount(1)
    // The triangle's top-left corner is empty canvas, its middle is the shape.
    await page.mouse.click(1000, 600)
    await page.mouse.click(250, 108)
    expect(await selection(page)).toEqual([])
    await page.mouse.click(310, 190)
    expect((await get(page, (await selection(page))[0])).kind).toBe('triangle')
  })

  test('arrowheads can be chosen for each end', async ({ page }) => {
    await start(page)
    await page.keyboard.press('a')
    await drag(page, [{ x: 100, y: 300 }, { x: 500, y: 300 }])
    await click(page, 'start-head-picker')
    await click(page, 'start-head-dot')
    await click(page, 'end-head-picker')
    await click(page, 'end-head-diamond')
    expect((await byType(page, 'arrow'))[0]).toMatchObject({ startHead: 'dot', endHead: 'diamond' })
    await expect(page.locator('.riff-arrow circle')).toHaveCount(1)
    await expect(page.locator('.riff-arrow polygon')).toHaveCount(1)
  })
})

test.describe('elbow and curved arrows', () => {
  test('an elbow arrow between two shapes uses only straight-across and straight-down segments', async ({ page }) => {
    await start(page)
    const a = await addItem(page, box(100, 100))
    const b = await addItem(page, box(500, 400))
    await page.keyboard.press('a')
    await click(page, 'route-elbow')
    await drag(page, [{ x: 160, y: 140 }, { x: 560, y: 440 }], 8)
    const [ar] = await byType(page, 'arrow')
    expect(ar).toMatchObject({ route: 'elbow', startBind: a, endBind: b })
    const d = await page.locator('.riff-arrow path').first().getAttribute('d')
    const pts = [...d!.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((m) => [+m[1], +m[2]])
    expect(pts.length).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1]
      const [x1, y1] = pts[i]
      expect(Math.abs(x1 - x0) < 0.01 || Math.abs(y1 - y0) < 0.01).toBe(true)
    }
    // Moving a shape keeps it an elbow, still attached.
    await select(page, [b])
    await drag(page, [{ x: 560, y: 440 }, { x: 760, y: 240 }], 6)
    const moved = (await byType(page, 'arrow'))[0]
    expect(moved.endBind).toBe(b)
    expect(moved.b.x).toBeGreaterThan(ar.b.x + 100)
  })

  test('dragging the middle handle bends an arrow into a curve', async ({ page }) => {
    await start(page)
    await page.keyboard.press('a')
    await click(page, 'route-curve')
    await drag(page, [{ x: 200, y: 400 }, { x: 600, y: 400 }])
    const mid = await handle(page, 'mid')
    expect(mid.x).toBeCloseTo(400, -1)
    await drag(page, [mid, { x: mid.x, y: mid.y - 120 }], 6)
    const [ar] = await byType(page, 'arrow')
    expect(Math.abs(ar.bend)).toBeGreaterThan(50)
    await expect(page.locator('.riff-arrow path').first()).toHaveAttribute('d', /[QC]/)
    // The curve's top is now well above the straight line.
    expect(ar.y).toBeLessThan(340)
  })
})

test.describe('text', () => {
  test('text size and alignment apply to shape labels and text', async ({ page }) => {
    await start(page)
    const s = await addItem(page, box(100, 100, 300, 160, { text: 'Hello' }))
    await select(page, [s])
    await click(page, 'text-XL')
    await click(page, 'align-start')
    expect(await get(page, s)).toMatchObject({ fontSize: 34, align: 'start' })
    const label = page.locator('.riff-shape .riff-label')
    await expect(label).toHaveCSS('font-size', '34px')
    await expect(label).toHaveCSS('text-align', 'left')
  })

  test('long labels wrap inside their shape', async ({ page }) => {
    await start(page)
    await addItem(page, box(100, 100, 160, 160, { text: 'This is a long label that has to wrap' }))
    await nextFrames(page)
    const lb = (await page.locator('.riff-shape .riff-label').boundingBox())!
    expect(lb.width).toBeLessThanOrEqual(160)
    expect(lb.height).toBeGreaterThan(18 * 1.3 * 2)
  })

  test('dragging a text box side makes it wrap at that width', async ({ page }) => {
    await start(page)
    const t = await addItem(page, { type: 'text', x: 100, y: 100, w: 10, h: 10, text: 'one two three four five six seven', color: '#1d1d1f', fontSize: 24 })
    await nextFrames(page, 3)
    const before = await get(page, t)
    await select(page, [t])
    const e = await handle(page, 'e')
    await drag(page, [e, { x: e.x - before.w / 2, y: e.y }], 6)
    await nextFrames(page, 3)
    const after = await get(page, t)
    expect(after.wrap).toBe(true)
    expect(after.w).toBeLessThan(before.w * 0.6)
    expect(after.h).toBeGreaterThan(before.h * 1.5)
  })
})

test.describe('snapping and grid', () => {
  test('dragging near another shape snaps to its edge and shows a guide', async ({ page }) => {
    await start(page)
    await addItem(page, box(100, 100, 120, 80))
    const b = await addItem(page, box(400, 300, 120, 80))
    await nextFrames(page)
    await page.mouse.move(460, 340)
    await page.mouse.down()
    // Left edge lands 4px off the other's left edge: inside the snap distance.
    await page.mouse.move(400, 340, { steps: 4 })
    await page.mouse.move(164, 340, { steps: 8 })
    await nextFrames(page)
    await expect(page.locator('.riff-overlay-svg .guide').first()).toBeAttached()
    await page.mouse.up()
    expect((await get(page, b)).x).toBe(100)
    await expect(page.locator('.riff-overlay-svg .guide')).toHaveCount(0)
  })

  test('holding Cmd/Ctrl turns snapping off', async ({ page }) => {
    await start(page)
    await addItem(page, box(100, 100, 120, 80))
    const b = await addItem(page, box(400, 300, 120, 80))
    await nextFrames(page)
    await page.keyboard.down('Control')
    await drag(page, [{ x: 460, y: 340 }, { x: 164, y: 340 }], 8)
    await page.keyboard.up('Control')
    expect((await get(page, b)).x).toBe(104)
  })

  test("Cmd+' shows the grid, and moves snap to it", async ({ page }) => {
    await start(page)
    await page.keyboard.press("ControlOrMeta+'")
    await expect(page.locator('.riff-grid')).toBeVisible()
    const b = await addItem(page, box(203, 207, 100, 60))
    await nextFrames(page)
    await drag(page, [{ x: 250, y: 240 }, { x: 333, y: 297 }], 6)
    const it = await get(page, b)
    expect(it.x % 20).toBe(0)
    expect(it.y % 20).toBe(0)
    await page.keyboard.press("ControlOrMeta+'")
    await expect(page.locator('.riff-grid')).toBeHidden()
  })

  test('Shift while dragging locks to one axis', async ({ page }) => {
    await start(page)
    const b = await addItem(page, box(300, 300))
    await nextFrames(page)
    await page.mouse.move(360, 340)
    await page.mouse.down()
    await page.keyboard.down('Shift')
    await page.mouse.move(560, 370, { steps: 8 })
    await page.mouse.up()
    await page.keyboard.up('Shift')
    expect(await get(page, b)).toMatchObject({ x: 500, y: 300 })
  })

  test('arrow keys nudge the selection', async ({ page }) => {
    await start(page)
    const b = await addItem(page, box(300, 300))
    await select(page, [b])
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Shift+ArrowDown')
    expect(await get(page, b)).toMatchObject({ x: 301, y: 310 })
  })
})

test.describe('rotate and resize', () => {
  test('the rotate handle turns a shape; Shift snaps to 15°; arrows stay attached', async ({ page }) => {
    await start(page)
    const s = await addItem(page, box(300, 300, 200, 100))
    const t = await addItem(page, box(800, 320, 100, 60))
    await page.evaluate(([s, t]) => {
      const app = (window as any).__riff.app
      app.board.create({ type: 'arrow', start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, startBind: s, endBind: t, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, startHead: 'none', endHead: 'arrow', color: '#1d1d1f', size: 2.5, text: '', x: 0, y: 0, w: 1, h: 1 })
    }, [s, t])
    await select(page, [s])
    const r = await handle(page, 'rot')
    // Centre is (400, 350); drag the handle round to the right of it.
    await page.keyboard.down('Shift')
    await drag(page, [r, { x: 520, y: 340 }], 10)
    await page.keyboard.up('Shift')
    const it = await get(page, s)
    const deg = (it.rot * 180) / Math.PI
    expect(Math.round(deg) % 15).toBe(0)
    expect(deg).toBeGreaterThan(60)
    expect(deg).toBeLessThan(100)
    await expect(page.locator(`.riff-shape`).first()).toHaveCSS('transform', /matrix/)
    // A rotated shape is still hit where it really is: its old corner is now empty.
    await page.mouse.click(1000, 700)
    await page.mouse.click(305, 305)
    expect(await selection(page)).toEqual([])
    const [ar] = await byType(page, 'arrow')
    expect(ar.startBind).toBe(s)
  })

  test('corner resize; Shift keeps proportions; Alt resizes from the centre', async ({ page }) => {
    await start(page)
    const s = await addItem(page, box(200, 200, 200, 100))
    await select(page, [s])
    let se = await handle(page, 'se')
    await page.keyboard.down('Shift')
    await drag(page, [se, { x: 600, y: 320 }], 6)
    await page.keyboard.up('Shift')
    let it = await get(page, s)
    expect(it.w / it.h).toBeCloseTo(2, 1)
    expect(it.w).toBeGreaterThan(300)
    se = await handle(page, 'se')
    const c = { x: it.x + it.w / 2, y: it.y + it.h / 2 }
    await page.keyboard.down('Alt')
    await drag(page, [se, { x: se.x + 50, y: se.y + 50 }], 6)
    await page.keyboard.up('Alt')
    it = await get(page, s)
    expect(it.x + it.w / 2).toBeCloseTo(c.x, 0)
    expect(it.y + it.h / 2).toBeCloseTo(c.y, 0)
  })

  test('resizing several items scales them all together, ink included', async ({ page }) => {
    await start(page)
    const a = await addItem(page, box(100, 100, 100, 100))
    const b = await addItem(page, box(300, 100, 100, 100))
    await page.keyboard.press('d')
    await drag(page, [{ x: 100, y: 300 }, { x: 400, y: 320 }], 8)
    const [ink] = await byType(page, 'ink')
    await page.keyboard.press('v')
    await select(page, [a, b, ink.id])
    const se = await handle(page, 'se')
    const nw = await handle(page, 'nw')
    await drag(page, [se, { x: nw.x + (se.x - nw.x) * 2, y: nw.y + (se.y - nw.y) * 2 }], 8)
    const [A, B, I] = [await get(page, a), await get(page, b), await get(page, ink.id)]
    expect(A.w).toBeGreaterThan(180)
    expect(B.w).toBeCloseTo(A.w, 3)
    // The gap between the two boxes scales with them.
    expect(B.x - (A.x + A.w)).toBeCloseTo((100 * A.w) / 100, -1)
    expect(I.w).toBeGreaterThan(ink.w * 1.8)
  })
})

test.describe('arrange', () => {
  test('align left and distribute evenly', async ({ page }) => {
    await start(page)
    const a = await addItem(page, box(100, 100, 100, 50))
    const b = await addItem(page, box(180, 250, 60, 50))
    const c = await addItem(page, box(140, 600, 80, 50))
    await select(page, [a, b, c])
    await click(page, 'align-left')
    expect((await items(page)).map((i: any) => i.x)).toEqual([100, 100, 100])
    await click(page, 'dist-y')
    const ys = (await items(page)).map((i: any) => i.y)
    expect(ys[1] - (ys[0] + 50)).toBeCloseTo(ys[2] - (ys[1] + 50), 3)
    // Keyboard: Alt+D aligns right.
    await page.keyboard.press('Alt+KeyD')
    const xs = (await items(page)).map((i: any) => i.x + i.w)
    expect(new Set(xs).size).toBe(1)
  })

  test('Cmd+G groups: clicking one selects all, they move together; Shift+Cmd+G ungroups', async ({ page }) => {
    await start(page)
    const a = await addItem(page, box(100, 100))
    const b = await addItem(page, box(300, 100))
    await select(page, [a, b])
    await page.keyboard.press('ControlOrMeta+g')
    await page.mouse.click(700, 600)
    await page.mouse.click(150, 130)
    expect((await selection(page)).sort()).toEqual([a, b].sort())
    await drag(page, [{ x: 150, y: 130 }, { x: 150, y: 330 }], 6)
    expect((await get(page, b)).y).toBe(300)
    await page.keyboard.press('ControlOrMeta+Shift+g')
    await page.mouse.click(700, 600)
    await page.mouse.click(150, 330)
    expect(await selection(page)).toEqual([a])
  })

  test('locked items cannot be selected or dragged until unlocked', async ({ page }) => {
    await start(page)
    const a = await addItem(page, box(200, 200, 200, 150))
    await select(page, [a])
    await page.keyboard.press('ControlOrMeta+Shift+l')
    expect((await get(page, a)).locked).toBe(true)
    await page.mouse.click(300, 270)
    expect(await selection(page)).toEqual([])
    await drag(page, [{ x: 300, y: 270 }, { x: 500, y: 470 }], 6)
    expect((await get(page, a)).x).toBe(200)
    // Right-click still finds it, and the menu unlocks it.
    await page.mouse.click(300, 270, { button: 'right' })
    await click(page, 'menu-lock')
    expect((await get(page, a)).locked).toBe(false)
  })

  test('bring to front and send to back from the panel', async ({ page }) => {
    await start(page)
    const a = await addItem(page, box(200, 200, 200, 150, { fill: 'solid', color: RED }))
    const b = await addItem(page, box(250, 250, 200, 150, { fill: 'solid', color: '#0b7cff' }))
    await nextFrames(page)
    expect(isColor(await pixel(page, 300, 300), '#0b7cff')).toBe(true)
    await select(page, [a])
    await click(page, 'front')
    await nextFrames(page)
    expect(isColor(await pixel(page, 300, 300), RED)).toBe(true)
    await click(page, 'back')
    await nextFrames(page)
    expect(isColor(await pixel(page, 300, 300), '#0b7cff')).toBe(true)
    void b
  })
})

test.describe('highlighter and eraser', () => {
  test('Shift+D highlights: a wide, see-through stroke', async ({ page }) => {
    await start(page)
    await addItem(page, { type: 'text', x: 200, y: 280, w: 300, h: 40, text: 'Important words', color: '#1d1d1f', fontSize: 32 })
    await page.keyboard.press('Shift+D')
    await page.locator('.riff-swatch[data-color="#f5a524"]').click()
    await drag(page, [{ x: 200, y: 300 }, { x: 480, y: 300 }], 10)
    const [ink] = await byType(page, 'ink')
    expect(ink.highlight).toBe(true)
    expect(ink.size).toBeGreaterThan(15)
    await expect(page.locator('.riff-ink.highlight')).toHaveCSS('opacity', '0.4')
  })
})

test.describe('view', () => {
  test('Shift+2 zooms to the selection', async ({ page }) => {
    await start(page)
    await addItem(page, box(0, 0, 100, 100))
    const far = await addItem(page, box(3000, 2000, 100, 50))
    await select(page, [far])
    await page.keyboard.press('Shift+Digit2')
    await page.waitForTimeout(400)
    const cam = await camera(page)
    expect(cam.z).toBeGreaterThan(1.5)
    const vp = page.viewportSize()!
    expect((3050 + cam.x) * cam.z).toBeCloseTo(vp.width / 2, -1)
  })

  test('hovering a shape outlines it', async ({ page }) => {
    await start(page)
    await addItem(page, box(200, 200))
    await nextFrames(page)
    await page.mouse.move(260, 240)
    await expect(page.locator('.riff-overlay-svg .hover')).toHaveCount(1)
    await page.mouse.move(700, 600)
    await expect(page.locator('.riff-overlay-svg .hover')).toHaveCount(0)
  })
})

test.describe('menus', () => {
  test('right-click a shape for its menu; Delete removes it', async ({ page }) => {
    await start(page)
    await addItem(page, box(200, 200))
    await nextFrames(page)
    await page.mouse.click(260, 240, { button: 'right' })
    await expect(page.locator('.riff-menu')).toBeVisible()
    await expect(page.locator('[data-testid=menu-duplicate]')).toBeVisible()
    await click(page, 'menu-delete')
    expect(await items(page)).toHaveLength(0)
    await expect(page.locator('.riff-menu')).toBeHidden()
  })

  test('? opens the shortcuts sheet, Escape closes it', async ({ page }) => {
    await start(page)
    await page.keyboard.press('Shift+Slash')
    await expect(page.locator('[data-testid=shortcuts]')).toBeVisible()
    await expect(page.locator('.riff-sheet')).toContainText('Distribute')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-testid=shortcuts]')).toBeHidden()
  })
})

test.describe('export', () => {
  test('export as PNG downloads a real image of the board', async ({ page }) => {
    await start(page)
    await addItem(page, box(0, 0, 200, 100, { fill: 'solid', color: RED, text: 'Hi' }))
    await addItem(page, box(300, 0, 100, 100, { kind: 'ellipse' }))
    await nextFrames(page)
    const dl = page.waitForEvent('download')
    await click(page, 'export-png')
    const file = await (await dl).path()
    const png = PNG.sync.read(readFileSync(file))
    // 400 x 100 world units plus 32 padding a side, at 2x.
    expect(png.width).toBe((400 + 64) * 2)
    expect(png.height).toBe((100 + 64) * 2)
    const at = (x: number, y: number) => {
      const i = (y * png.width + x) * 4
      return [png.data[i], png.data[i + 1], png.data[i + 2]]
    }
    expect(isColor(at(64 + 20, 64 + 20), RED)).toBe(true)
  })

  test('SVG export of the selection contains just those items', async ({ page }) => {
    await start(page)
    const a = await addItem(page, box(0, 0, 200, 100, { text: 'Keep me' }))
    await addItem(page, box(600, 0, 100, 100, { text: 'Not me' }))
    await select(page, [a])
    const svg: string = await page.evaluate(() => (window as any).__riff.app.exportSvg().svg)
    expect(svg).toContain('Keep me')
    expect(svg).not.toContain('Not me')
    expect(svg).toMatch(/^<svg[^>]+width="264"/)
  })
})

test.describe('touch feel', () => {
  const touchPage = async (browser: any) => {
    const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 1000, height: 800 } })
    const page = await ctx.newPage()
    await freshBoard(page)
    await clearBoard(page)
    const cdp = await ctx.newCDPSession(page)
    const touch = (type: string, pts: { x: number; y: number }[]) =>
      cdp.send('Input.dispatchTouchEvent', { type: type as any, touchPoints: pts.map((p, i) => ({ ...p, id: i })) })
    return { ctx, page, touch }
  }

  test('a two-finger tap undoes', async ({ browser }) => {
    const { ctx, page, touch } = await touchPage(browser)
    await addItem(page, box(200, 200))
    await page.evaluate(() => (window as any).__riff.app.board.stopCapturing())
    expect(await items(page)).toHaveLength(1)
    await touch('touchStart', [{ x: 500, y: 500 }, { x: 600, y: 500 }])
    await touch('touchEnd', [])
    await expect.poll(async () => (await items(page)).length).toBe(0)
    await ctx.close()
  })

  test('a flicked two-finger pan keeps gliding after the fingers lift', async ({ browser }) => {
    const { ctx, page, touch } = await touchPage(browser)
    await touch('touchStart', [{ x: 400, y: 400 }, { x: 500, y: 400 }])
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', [{ x: 400 - i * 25, y: 400 }, { x: 500 - i * 25, y: 400 }])
      await page.waitForTimeout(8)
    }
    await touch('touchEnd', [])
    const atLift = (await camera(page)).x
    await page.waitForTimeout(300)
    const later = (await camera(page)).x
    expect(later).toBeLessThan(atLift - 20)
    await ctx.close()
  })

  test('a long press opens the menu', async ({ browser }) => {
    const { ctx, page, touch } = await touchPage(browser)
    await addItem(page, box(200, 200))
    await nextFrames(page)
    await touch('touchStart', [{ x: 260, y: 240 }])
    await page.waitForTimeout(700)
    await touch('touchEnd', [])
    await expect(page.locator('.riff-menu')).toBeVisible()
    await expect(page.locator('[data-testid=menu-delete]')).toBeVisible()
    await ctx.close()
  })
})
