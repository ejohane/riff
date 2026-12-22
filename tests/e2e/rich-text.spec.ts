import { expect, test, type Page } from '@playwright/test'
import { addItem, clearBoard, drag, freshBoard, items, nextFrames } from './helpers'

const start = async (page: Page) => {
  const name = await freshBoard(page)
  await clearBoard(page)
  return name
}
const item = async (page: Page, id: string) => (await items(page)).find((i: any) => i.id === id)
const byType = async (page: Page, type: string) => (await items(page)).filter((i: any) => i.type === type)
/** Wait until the caret is in the item being edited. */
const typing = (page: Page) => page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable === true)
const shiftLeft = async (page: Page, n: number) => {
  for (let i = 0; i < n; i++) await page.keyboard.press('Shift+ArrowLeft')
}

test.describe('rich text on the board', () => {
  test('select words in a text item and bold them with Cmd+B; it survives a reload', async ({ page }) => {
    const name = await start(page)
    await page.keyboard.press('t')
    await page.mouse.click(300, 300)
    await typing(page)
    await page.keyboard.type('Ship it Friday')
    await shiftLeft(page, 6)
    await page.keyboard.press('ControlOrMeta+b')
    await expect(page.locator('.riff-text-body strong')).toHaveText('Friday')
    await page.keyboard.press('Escape')
    const t = (await byType(page, 'text'))[0]
    expect(t.text).toBe('Ship it Friday')
    expect(t.runs).toEqual([{ t: 'Ship it ' }, { t: 'Friday', b: true }])
    // Bold is wider: the text item grew to fit it.
    const w = await page.locator('.riff-text-body').evaluate((el) => el.getBoundingClientRect().width)
    expect(t.w).toBeGreaterThanOrEqual(Math.floor(w) - 1)

    await page.goto(`/?board=${name}`)
    await page.waitForSelector('body[data-ready=true]')
    await expect(page.locator('.riff-text-body strong')).toHaveText('Friday')
  })

  test('marks picked with nothing selected apply to what you type next', async ({ page }) => {
    await start(page)
    await page.keyboard.press('n')
    await page.mouse.click(400, 300)
    await typing(page)
    await page.keyboard.type('Hello ')
    await page.keyboard.press('ControlOrMeta+i')
    await page.keyboard.type('world')
    await page.keyboard.press('ControlOrMeta+i')
    await page.keyboard.type('!')
    await page.keyboard.press('Escape')
    const n = (await byType(page, 'note'))[0]
    expect(n.text).toBe('Hello world!')
    expect(n.runs).toEqual([{ t: 'Hello ' }, { t: 'world', i: true }, { t: '!' }])
    await expect(page.locator('.riff-note-text em')).toHaveText('world')
  })

  test('typing on after bold words stays bold, Enter makes a new line, paste is plain', async ({ page }) => {
    await start(page)
    await page.keyboard.press('n')
    await page.mouse.click(400, 300)
    await typing(page)
    await page.keyboard.type('Plan')
    await shiftLeft(page, 4)
    await page.keyboard.press('ControlOrMeta+b')
    await page.keyboard.press('End')
    await page.keyboard.type('ned')
    await page.keyboard.press('Enter')
    await page.keyboard.type('next')
    await page.evaluate(() => {
      const dt = new DataTransfer()
      dt.setData('text/plain', ' week')
      dt.setData('text/html', '<h1 style="color:red">week</h1>')
      document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    })
    await page.keyboard.press('Escape')
    const n = (await byType(page, 'note'))[0]
    expect(n.text).toBe('Planned\nnext week')
    expect(n.runs).toEqual([{ t: 'Planned', b: true }, { t: '\nnext week' }])
  })

  test('the format buttons work on selected words while typing, and keep you typing', async ({ page }) => {
    await start(page)
    const id = await addItem(page, { type: 'shape', kind: 'rect', x: 300, y: 200, w: 320, h: 140, color: '#1d1d1f', fill: 'none', text: 'Risky launch date', fontSize: 18, align: 'middle' })
    await nextFrames(page)
    await page.mouse.dblclick(460, 270)
    await expect(page.locator('.riff-shape.editing')).toHaveCount(1)
    await page.keyboard.press('End')
    await shiftLeft(page, 11)
    await expect(page.locator('[data-testid=format-hl]')).toBeVisible()
    await page.locator('[data-testid=format-hl]').click()
    await page.locator('[data-testid=format-u]').click()
    await expect(page.locator('[data-testid=format-hl]')).toHaveClass(/active/)
    // Still typing in the label, with the words still selected.
    expect(await page.evaluate(() => (document.activeElement as HTMLElement).isContentEditable)).toBe(true)
    expect(await page.evaluate(() => getSelection()!.toString())).toBe('launch date')
    await page.keyboard.press('Escape')
    expect((await item(page, id)).runs).toEqual([{ t: 'Risky ' }, { t: 'launch date', u: true, hl: true }])
    await expect(page.locator('.riff-shape u mark')).toHaveText('launch date')
  })

  test('with items selected, Cmd+B and the buttons format all their text; again turns it off', async ({ page }) => {
    await start(page)
    const a = await addItem(page, { type: 'shape', kind: 'rect', x: 200, y: 200, w: 200, h: 100, color: '#1d1d1f', fill: 'none', text: 'Idea', fontSize: 18, align: 'middle' })
    const b = await addItem(page, { type: 'note', x: 500, y: 200, w: 200, h: 200, text: 'Owner: Erik', color: '#fff3a3' })
    const c = await addItem(page, { type: 'text', x: 200, y: 450, w: 80, h: 31, text: 'Title text', color: '#1d1d1f', fontSize: 24, align: 'start' })
    await page.evaluate((ids) => (window as any).__riff.app.state.select(ids), [a, b, c])
    await nextFrames(page)
    await page.keyboard.press('ControlOrMeta+b')
    expect((await item(page, a)).runs).toEqual([{ t: 'Idea', b: true }])
    expect((await item(page, b)).runs).toEqual([{ t: 'Owner: Erik', b: true }])
    await expect(page.locator('[data-testid=format-b]')).toHaveClass(/active/)
    await page.locator('[data-testid=format-s]').click()
    expect((await item(page, a)).runs).toEqual([{ t: 'Idea', b: true, s: true }])
    await page.keyboard.press('ControlOrMeta+b')
    await page.keyboard.press('Shift+ControlOrMeta+s')
    expect((await item(page, a)).runs ?? null).toBeNull()
    // Each was one undo step, even where a text item refit its size.
    await nextFrames(page)
    await page.keyboard.press('ControlOrMeta+z')
    expect((await item(page, a)).runs).toEqual([{ t: 'Idea', s: true }])
    expect((await item(page, c)).runs).toEqual([{ t: 'Title text', s: true }])
    await nextFrames(page)
    await page.keyboard.press('ControlOrMeta+z')
    expect((await item(page, c)).runs).toEqual([{ t: 'Title text', b: true, s: true }])
  })

  test('Cmd+Z while typing undoes formatting too', async ({ page }) => {
    await start(page)
    await page.keyboard.press('t')
    await page.mouse.click(300, 300)
    await typing(page)
    await page.keyboard.type('Keep calm')
    await page.waitForTimeout(600)
    await shiftLeft(page, 4)
    await page.keyboard.press('ControlOrMeta+b')
    await expect(page.locator('.riff-text-body strong')).toHaveText('calm')
    await page.keyboard.press('ControlOrMeta+z')
    await expect(page.locator('.riff-text-body strong')).toHaveCount(0)
    await expect(page.locator('.riff-text-body')).toHaveText('Keep calm')
    await page.keyboard.press('Escape')
    expect((await byType(page, 'text'))[0].text).toBe('Keep calm')
  })

  test('arrow labels take formatting, and the PNG export keeps it', async ({ page }) => {
    await start(page)
    await page.keyboard.press('a')
    await drag(page, [{ x: 200, y: 300 }, { x: 600, y: 300 }], 10)
    const id = (await byType(page, 'arrow'))[0].id
    await page.evaluate((id) => {
      const app = (window as any).__riff.app
      app.board.update(id, { text: 'only if approved', runs: [{ t: 'only if ' }, { t: 'approved', b: true, i: true }] })
    }, id)
    await expect(page.locator('.riff-arrow-label strong em')).toHaveText('approved')
    const svg: string = await page.evaluate(() => (window as any).__riff.app.exportSvg('all').svg)
    expect(svg).toContain('<tspan font-weight="700" font-style="italic">approved</tspan>')
  })

  test('words and lines in one box can have their own size and colour', async ({ page }) => {
    await start(page)
    await page.keyboard.press('t')
    await page.mouse.click(300, 300)
    await typing(page)
    await page.keyboard.type('Launch')
    await page.keyboard.press('Enter')
    await page.keyboard.type('owner Erik')
    const h0 = (await byType(page, 'text'))[0].h
    // The first line big, from the size buttons.
    await page.keyboard.press('ControlOrMeta+Home')
    await page.keyboard.press('Shift+End')
    await page.locator('[data-testid=text-XL]').click()
    await expect(page.locator('.riff-text-body span[data-size=XL]')).toHaveText('Launch')
    await expect(page.locator('[data-testid=text-XL]')).toHaveClass(/active/)
    // One word red, from the colour swatches, and still typing.
    await page.keyboard.press('ControlOrMeta+End')
    await shiftLeft(page, 4)
    await page.locator('.riff-swatch[data-color="#e5484d"]').click()
    expect(await page.evaluate(() => (document.activeElement as HTMLElement).isContentEditable)).toBe(true)
    await page.keyboard.press('Escape')
    const t = (await byType(page, 'text'))[0]
    expect(t.runs).toEqual([{ t: 'Launch', size: 'XL' }, { t: '\nowner ' }, { t: 'Erik', color: '#e5484d' }])
    // The box grew to fit the bigger line.
    expect(t.h).toBeGreaterThan(h0 * 1.3)
    const big = await page.locator('span[data-size=XL]').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    const small = await page.locator('span[data-color]').evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    expect(big / small).toBeCloseTo(2, 1)
    // The PNG export draws them the same way.
    const svg: string = await page.evaluate(() => (window as any).__riff.app.exportSvg('all').svg)
    expect(svg).toContain('font-size="48">Launch</tspan>')
    expect(svg).toContain('fill="#e5484d">Erik</tspan>')
  })

  test('Shift+Cmd+. and , step the size; a size picked with nothing selected applies to what you type next', async ({ page }) => {
    await start(page)
    await page.keyboard.press('n')
    await page.mouse.click(400, 300)
    await typing(page)
    await page.keyboard.type('Big idea')
    await shiftLeft(page, 8)
    await page.keyboard.press('Shift+ControlOrMeta+Period')
    await page.keyboard.press('Shift+ControlOrMeta+Period')
    await page.keyboard.press('ControlOrMeta+End')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Shift+ControlOrMeta+Comma')
    await page.keyboard.press('Shift+ControlOrMeta+Comma')
    await page.keyboard.press('Shift+ControlOrMeta+Comma')
    await page.keyboard.type('fine print')
    await page.keyboard.press('Escape')
    const n = (await byType(page, 'note'))[0]
    expect(n.runs).toEqual([{ t: 'Big idea', size: 'XL' }, { t: '\n' }, { t: 'fine print', size: 'S' }])
  })

  test('a new colour for the whole item replaces colours on some of its words', async ({ page }) => {
    await start(page)
    const id = await addItem(page, { type: 'text', x: 200, y: 200, w: 200, h: 31, text: 'red word', runs: [{ t: 'red', color: '#e5484d' }, { t: ' word' }], color: '#1d1d1f', fontSize: 24, align: 'start' })
    await page.evaluate((id) => (window as any).__riff.app.state.select([id]), id)
    await nextFrames(page)
    await page.locator('.riff-swatch[data-color="#0b7cff"]').click()
    const t = await item(page, id)
    expect(t.color).toBe('#0b7cff')
    expect(t.runs ?? null).toBeNull()
  })
})
