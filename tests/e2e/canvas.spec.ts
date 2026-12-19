import { expect, test } from '@playwright/test'
import { addItem, camera, clearBoard, drag, embedUrl, expectFrameAdvancing, freshBoard, isColor, items, nextFrames, pixel } from './helpers'

const RED = '#e5484d'

test.describe('opening a board', () => {
  test('the welcome board opens with a document, a video, a note and ink', async ({ page }) => {
    await freshBoard(page)
    const all = await items(page)
    expect(all.map((i: any) => i.type).sort()).toEqual(['doc', 'embed', 'ink', 'ink', 'ink', 'note'])
    await expect(page.locator('.riff-doc h2')).toHaveText('Welcome to Riff')
    await expect(page.locator('.riff-note-text')).toContainText('Press D and draw')
  })

  test('opens and is interactive in under a second', async ({ page }) => {
    await freshBoard(page)
    const ms = await page.evaluate(() => (window as any).__riff.app.openMs)
    expect(ms).toBeGreaterThan(0)
    expect(ms).toBeLessThan(1000)
  })
})

test.describe('camera', () => {
  test('two-finger scroll pans and items move exactly with it', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const id = await addItem(page, { type: 'shape', kind: 'rect', fill: 'none', text: '', x: 400, y: 300, w: 100, h: 80, color: '#0b7cff' })
    await nextFrames(page)
    const el = page.locator(`[data-id="${id}"]`)
    const before = (await el.boundingBox())!
    await page.mouse.move(700, 430)
    await page.mouse.wheel(120, 80)
    await nextFrames(page)
    const after = (await el.boundingBox())!
    expect(after.x).toBeCloseTo(before.x - 120, 0)
    expect(after.y).toBeCloseTo(before.y - 80, 0)
  })

  test('pinch zoom keeps the point under the fingers fixed', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const id = await addItem(page, { type: 'shape', kind: 'rect', fill: 'none', text: '', x: 600, y: 400, w: 100, h: 100, color: '#0b7cff' })
    await nextFrames(page)
    // Trackpad pinch arrives as wheel events with ctrlKey.
    await page.mouse.move(650, 450)
    await page.keyboard.down('Control')
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -20)
    await page.keyboard.up('Control')
    await nextFrames(page)
    const cam = await camera(page)
    expect(cam.z).toBeGreaterThan(2)
    const box = (await page.locator(`[data-id="${id}"]`).boundingBox())!
    // The rect's centre was under the cursor, so it still is.
    expect(box.x + box.width / 2).toBeCloseTo(650, -1)
    expect(box.y + box.height / 2).toBeCloseTo(450, -1)
    expect(box.width).toBeCloseTo(100 * cam.z, 0)
  })

  test('hand tool and space-drag pan', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await page.keyboard.press('h')
    await drag(page, [{ x: 500, y: 400 }, { x: 600, y: 450 }])
    let cam = await camera(page)
    expect(cam.x).toBeCloseTo(100, 0)
    expect(cam.y).toBeCloseTo(50, 0)
    await page.keyboard.press('v')
    await page.keyboard.down('Space')
    await drag(page, [{ x: 500, y: 400 }, { x: 450, y: 400 }])
    await page.keyboard.up('Space')
    cam = await camera(page)
    expect(cam.x).toBeCloseTo(50, 0)
  })

  test('only items near the screen are in the page, the rest are culled', async ({ page }) => {
    await page.goto('/?bench=1000&embeds=10&board=cull-' + Date.now())
    await page.waitForSelector('body[data-ready=true]')
    const s = await page.evaluate(() => (window as any).__riff.app.renderer.stats)
    expect(s.items).toBe(1000)
    expect(s.mounted).toBeLessThan(400)
    expect(await page.locator('.riff-item').count()).toBe(s.mounted)
  })
})

test.describe('ink', () => {
  test('drawing with the mouse creates a stroke where the pointer went', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await page.keyboard.press('d')
    await drag(page, [{ x: 300, y: 300 }, { x: 500, y: 320 }, { x: 600, y: 450 }])
    const ink = (await items(page)).filter((i: any) => i.type === 'ink')
    expect(ink).toHaveLength(1)
    expect(ink[0].x).toBeLessThan(300)
    expect(ink[0].x + ink[0].w).toBeGreaterThan(600)
    expect(isColor(await pixel(page, 400, 310), '#1d1d1f')).toBe(true)
  })

  test('ink sits on top of a live, playing embed and a document', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await addItem(page, { type: 'embed', x: 200, y: 150, w: 480, h: 300, url: embedUrl(page), title: 'Live' })
    await addItem(page, { type: 'doc', x: 720, y: 150, w: 400, h: 300 })
    await nextFrames(page, 4)
    await expect(page.locator('.riff-embed iframe')).toHaveCount(1)
    await expectFrameAdvancing(page, 'bench-embed')
    await page.keyboard.press('d')
    await page.locator('.riff-swatch').nth(1).click()
    // One stroke across the embed, the gap, and the document.
    await drag(page, [{ x: 250, y: 300 }, { x: 600, y: 300 }, { x: 900, y: 300 }, { x: 1050, y: 300 }], 8)
    await nextFrames(page)
    // Pixels on the stroke are red over the video and over the document.
    expect(isColor(await pixel(page, 420, 300), RED)).toBe(true)
    expect(isColor(await pixel(page, 960, 300), RED)).toBe(true)
    const all = await items(page)
    const ink = all.find((i: any) => i.type === 'ink')
    for (const other of all.filter((i: any) => i.type !== 'ink')) expect(ink.z).toBeGreaterThan(other.z)
    // ...and the video keeps playing underneath.
    await expectFrameAdvancing(page, 'bench-embed')
  })

  test('pen input records real pressure', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await page.keyboard.press('d')
    const cdp = await page.context().newCDPSession(page)
    const send = (type: string, x: number, y: number, force: number) =>
      cdp.send('Input.dispatchMouseEvent', { type: type as any, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force })
    await send('mousePressed', 300, 300, 0.2)
    for (let i = 1; i <= 20; i++) await send('mouseMoved', 300 + i * 15, 300, 0.2 + i * 0.035)
    await send('mouseReleased', 600, 300, 0)
    const ink = (await items(page)).find((i: any) => i.type === 'ink')
    expect(ink.simulatePressure).toBe(false)
    const pressures = ink.points.filter((_: number, i: number) => i % 3 === 2)
    expect(Math.max(...pressures) - Math.min(...pressures)).toBeGreaterThan(0.4)
    expect(await page.evaluate(() => (window as any).__riff.app.state.penSeen.peek())).toBe(true)
  })

  test('the eraser removes strokes it touches and nothing else', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await addItem(page, { type: 'shape', kind: 'rect', fill: 'none', text: '', x: 380, y: 250, w: 60, h: 200, color: '#0b7cff' })
    await page.keyboard.press('d')
    await drag(page, [{ x: 300, y: 300 }, { x: 600, y: 300 }])
    await drag(page, [{ x: 300, y: 400 }, { x: 600, y: 400 }])
    await page.keyboard.press('e')
    await drag(page, [{ x: 500, y: 280 }, { x: 500, y: 320 }])
    const all = await items(page)
    expect(all.filter((i: any) => i.type === 'ink')).toHaveLength(1)
    expect(all.filter((i: any) => i.type === 'shape')).toHaveLength(1)
  })
})

test.describe('embeds', () => {
  test('drags over an embed move it instead of being swallowed by the page inside', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const id = await addItem(page, { type: 'embed', x: 200, y: 150, w: 480, h: 300, url: embedUrl(page, 'demo-site.html'), title: 'Site' })
    await nextFrames(page, 4)
    await drag(page, [{ x: 400, y: 300 }, { x: 500, y: 350 }])
    const e = (await items(page)).find((i: any) => i.id === id)
    expect(e.x).toBeCloseTo(300, 0)
    expect(e.y).toBeCloseTo(200, 0)
  })

  test('double-click lets you use the page inside; clicking the canvas gives control back', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await addItem(page, { type: 'embed', x: 200, y: 150, w: 640, h: 400, url: embedUrl(page, 'demo-site.html'), title: 'Site' })
    await nextFrames(page, 4)
    const frame = page.frameLocator('.riff-embed iframe')
    await expect(frame.locator('#b')).toBeVisible()
    // Not focused yet: a click lands on the canvas, not the button.
    const btn = (await frame.locator('#b').boundingBox())!
    await page.mouse.click(btn.x + 10, btn.y + 10)
    await expect(frame.locator('#count')).toHaveText('0')
    await page.mouse.dblclick(btn.x + 10, btn.y + 10)
    await expect(page.locator('.riff-embed.editing')).toHaveCount(1)
    // Double-click glides into the embed, so the button moves; find it again once settled.
    await page.waitForTimeout(600)
    const n = Number(await frame.locator('#count').textContent())
    const btn2 = (await frame.locator('#b').boundingBox())!
    await page.mouse.click(btn2.x + 10, btn2.y + 10)
    await expect(frame.locator('#count')).toHaveText(String(n + 1))
    // Keys typed inside another site go to that site, so a click outside it is the way back.
    const vp = page.viewportSize()!
    await page.mouse.click(vp.width - 12, vp.height / 2)
    await expect(page.locator('.riff-embed.editing')).toHaveCount(0)
  })

  test('pasting a link embeds it; YouTube links become the YouTube player', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await freshBoard(page)
    await clearBoard(page)
    await page.evaluate(() => navigator.clipboard.writeText('https://youtu.be/aqz-KE-bpKQ'))
    await page.keyboard.press('ControlOrMeta+v')
    const e = (await items(page)).find((i: any) => i.type === 'embed')
    expect(e.url).toBe('https://youtu.be/aqz-KE-bpKQ')
    await expect(page.locator('.riff-embed iframe')).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0')
  })

  test('embeds go to sleep when zoomed far out and wake up when zoomed back in', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await addItem(page, { type: 'embed', x: 200, y: 150, w: 480, h: 300, url: embedUrl(page), title: 'Live' })
    await nextFrames(page, 4)
    await expect(page.locator('.riff-embed iframe')).toHaveCount(1)
    await page.evaluate(() => (window as any).__riff.app.camera.zoomAt({ x: 400, y: 300 }, 0.2))
    await nextFrames(page, 3)
    await expect(page.locator('.riff-embed iframe')).toHaveCount(0)
    // That far out it is a title card.
    await expect(page.locator('.riff-embed.card .riff-cardface')).toContainText('Live')
    await page.evaluate(() => (window as any).__riff.app.camera.zoomAt({ x: 400, y: 300 }, 1))
    await nextFrames(page, 3)
    await expect(page.locator('.riff-embed iframe')).toHaveCount(1)
  })

  test('no more than 12 embeds are live at once', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await page.evaluate((url) => {
      const app = (window as any).__riff.app
      for (let i = 0; i < 20; i++) app.board.create({ type: 'embed', x: (i % 5) * 270, y: Math.floor(i / 5) * 200, w: 260, h: 190, url: url + '?i=' + i, title: 'e' + i })
    }, embedUrl(page))
    await nextFrames(page, 4)
    await expect(page.locator('.riff-embed iframe')).toHaveCount(12)
  })
})

test.describe('documents and notes', () => {
  test('double-click a document to write in it', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const id = await addItem(page, { type: 'doc', x: 300, y: 200, w: 420, h: 300 })
    await nextFrames(page, 3)
    await page.mouse.dblclick(500, 300)
    await expect(page.locator('.riff-doc.editing')).toHaveCount(1)
    await expect(page.locator('.riff-doc .ProseMirror')).toBeFocused()
    await page.keyboard.type('Riffing on the checkout flow')
    await expect(page.locator('.riff-doc .ProseMirror')).toContainText('Riffing on the checkout flow')
    const text = await page.evaluate((id) => (window as any).__riff.app.board.docContent(id).toString(), id)
    expect(text).toContain('Riffing on the checkout flow')
  })

  test('the note tool places a sticky note ready for typing', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await page.keyboard.press('n')
    await page.mouse.click(500, 400)
    await page.keyboard.type('Ship it')
    await page.keyboard.press('Escape')
    const note = (await items(page)).find((i: any) => i.type === 'note')
    expect(note.text).toBe('Ship it')
  })
})

test.describe('editing', () => {
  test('click selects, drag moves, brush selects many, Delete removes', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const a = await addItem(page, { type: 'shape', kind: 'rect', fill: 'none', text: '', x: 200, y: 200, w: 100, h: 100, color: '#0b7cff' })
    const b = await addItem(page, { type: 'shape', kind: 'rect', fill: 'none', text: '', x: 400, y: 200, w: 100, h: 100, color: '#0b7cff' })
    await nextFrames(page)
    await page.mouse.click(250, 250)
    expect(await page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()])).toEqual([a])
    await expect(page.locator('.riff-overlay-svg .sel')).toHaveCount(1)
    await drag(page, [{ x: 250, y: 250 }, { x: 300, y: 260 }])
    expect((await items(page)).find((i: any) => i.id === a).x).toBeCloseTo(250, 0)
    await drag(page, [{ x: 150, y: 150 }, { x: 600, y: 400 }])
    expect((await page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()])).sort()).toEqual([a, b].sort())
    await page.keyboard.press('Delete')
    expect(await items(page)).toHaveLength(0)
  })

  test('the corner handle resizes', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const id = await addItem(page, { type: 'shape', kind: 'rect', fill: 'none', text: '', x: 200, y: 200, w: 100, h: 100, color: '#0b7cff' })
    await nextFrames(page)
    await page.mouse.click(250, 250)
    await drag(page, [{ x: 300, y: 300 }, { x: 400, y: 350 }])
    const r = (await items(page)).find((i: any) => i.id === id)
    expect(r.w).toBeCloseTo(200, 0)
    expect(r.h).toBeCloseTo(150, 0)
  })

  test('undo and redo cover drawing, moving and deleting', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    await page.keyboard.press('d')
    await drag(page, [{ x: 300, y: 300 }, { x: 500, y: 300 }])
    expect(await items(page)).toHaveLength(1)
    await page.keyboard.press('ControlOrMeta+z')
    expect(await items(page)).toHaveLength(0)
    await page.keyboard.press('ControlOrMeta+Shift+z')
    expect(await items(page)).toHaveLength(1)
    await page.keyboard.press('v')
    await drag(page, [{ x: 400, y: 300 }, { x: 400, y: 500 }])
    const moved = (await items(page))[0]
    await page.keyboard.press('ControlOrMeta+z')
    expect((await items(page))[0].y).toBeCloseTo(moved.y - 200, 0)
    await page.keyboard.press('ControlOrMeta+y')
    expect((await items(page))[0].y).toBeCloseTo(moved.y, 0)
  })

  test('] and [ change stacking order, so ink can go under or over an embed', async ({ page }) => {
    await freshBoard(page)
    await clearBoard(page)
    const e = await addItem(page, { type: 'embed', x: 200, y: 150, w: 480, h: 300, url: embedUrl(page, 'demo-site.html'), title: 'Site' })
    await page.keyboard.press('d')
    await page.locator('.riff-swatch').nth(1).click()
    await drag(page, [{ x: 300, y: 350 }, { x: 600, y: 350 }])
    expect(isColor(await pixel(page, 450, 350), RED)).toBe(true)
    await page.keyboard.press('v')
    await page.mouse.click(450, 350)
    await page.keyboard.press('[')
    await nextFrames(page)
    expect(isColor(await pixel(page, 450, 350), RED)).toBe(false)
    await page.mouse.click(250, 200)
    expect(await page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()])).toEqual([e])
  })
})

test.describe('local-first saving', () => {
  test('everything survives a reload: ink, notes, document text, positions', async ({ page }) => {
    const name = await freshBoard(page)
    await clearBoard(page)
    const doc = await addItem(page, { type: 'doc', x: 300, y: 200, w: 420, h: 300 })
    await nextFrames(page, 3)
    await page.mouse.dblclick(500, 300)
    await expect(page.locator('.riff-doc .ProseMirror')).toBeFocused()
    await page.keyboard.type('Saved locally')
    await page.keyboard.press('Escape')
    await page.keyboard.press('d')
    await drag(page, [{ x: 100, y: 600 }, { x: 400, y: 650 }])
    const before = await items(page)
    await page.waitForTimeout(300)
    await page.reload()
    await page.waitForSelector('body[data-ready=true]')
    const after = await items(page)
    expect(after.length).toBe(before.length)
    for (const b of before) expect(after.find((a: any) => a.id === b.id)).toMatchObject({ x: b.x, y: b.y, w: b.w, h: b.h, z: b.z })
    await expect(page.locator(`[data-id="${doc}"] .ProseMirror`)).toContainText('Saved locally')
    expect(name).toMatch(/^test-/)
  })

  test('save to a .riff file and open it again', async ({ page }) => {
    await freshBoard(page)
    const bytes: number[] = await page.evaluate(() => Array.from((window as any).__riff.app.board.encode()))
    await freshBoard(page)
    await clearBoard(page)
    await page.evaluate(async (bytes) => {
      const f = new File([new Uint8Array(bytes)], 'board.riff')
      await (window as any).__riff.app.openFile(f)
    }, bytes)
    const all = await items(page)
    expect(all).toHaveLength(6)
    await expect(page.locator('.riff-doc h2')).toHaveText('Welcome to Riff')
  })
})

test.describe('touch', () => {
  test('two-finger pinch zooms and pans on a touch screen', async ({ browser }) => {
    const ctx = await browser.newContext({ hasTouch: true, viewport: { width: 1000, height: 800 } })
    const page = await ctx.newPage()
    await freshBoard(page)
    await clearBoard(page)
    const cdp = await ctx.newCDPSession(page)
    const touch = (type: string, pts: { x: number; y: number }[]) =>
      cdp.send('Input.dispatchTouchEvent', { type: type as any, touchPoints: pts.map((p, i) => ({ ...p, id: i })) })
    await touch('touchStart', [{ x: 400, y: 400 }, { x: 600, y: 400 }])
    for (let i = 1; i <= 10; i++) await touch('touchMove', [{ x: 400 - i * 10, y: 400 }, { x: 600 + i * 10, y: 400 }])
    await touch('touchEnd', [])
    const cam = await camera(page)
    expect(cam.z).toBeCloseTo(2, 1)
    await ctx.close()
  })
})
