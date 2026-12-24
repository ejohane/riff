import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { open, startDev, type Dev } from './riffHome'

/** Apps that show and change what is on the board, and hand things to each other along arrows. */

const html = (name: string) => readFileSync(new URL(`../fixtures/${name}-app.html`, import.meta.url), 'utf8')
let dev: Dev
test.beforeEach(async () => void (dev = await startDev()))
test.afterEach(() => dev.stop())

const appIn = (page: Page, id: string) => page.frameLocator(`[data-id="${id}"] iframe`).frameLocator('iframe')
const ops = async (list: object[], board = 'mold') => (await dev.tool('apply_ops', { board, ops: list })).created
const note = (ref: string, x: number, text: string, status: string, owner: string) => ({ op: 'create', ref, type: 'note', x, y: 700, text, fields: { status, owner } })
const fieldsOf = async (id: string) => (await dev.tool('read_board', { board: 'mold' })).items.find((i: any) => i.id === id).fields
const start = async (page: Page) => {
  await open(page, dev)
  await page.evaluate(() => (window as any).__riff.app.board.delete((window as any).__riff.app.board.ids()))
}
const see = (page: Page) => page.evaluate(() => (window as any).__riff.app.zoomToFit())

test('a tracker shows the notes themselves; a filter and a progress bar are wired to it', async ({ page }) => {
  await start(page)
  const id = await ops([
    note('a', 0, 'Pricing page', 'To do', 'Priya'),
    note('b', 260, 'Read-only viewer', 'Doing', 'Sam'),
    note('c', 520, 'Token per board', 'Done', 'Sam'),
    { op: 'create', ref: 't', type: 'app', title: 'Tracker', x: 0, y: 0, w: 620, h: 420, html: html('tracker') },
    { op: 'create', ref: 'f', type: 'app', title: 'Whose', x: 760, y: 0, w: 300, h: 180, html: html('filter') },
    { op: 'create', ref: 'p', type: 'app', title: 'Progress', x: 760, y: 260, w: 300, h: 220, html: html('progress') },
    { op: 'create', type: 'arrow', from: '$t', to: '$f' },
    { op: 'create', type: 'arrow', from: '$f', to: '$p' },
  ])
  await see(page)
  const tracker = appIn(page, id.t)
  const progress = appIn(page, id.p)
  await expect(tracker.locator('[data-col="To do"] .card')).toHaveText([/Pricing page/])
  await expect(progress.locator('#pct')).toHaveText('33%')
  await expect(page.locator(`[data-testid=fields][data-id="${id.a}"]`)).toHaveText('To doPriya')

  // Used where it is: the view doesn't move, and the notes stay in sight.
  const cam = () => page.evaluate(() => ({ ...(window as any).__riff.app.camera.state.value }))
  await page.waitForFunction(() => !(window as any).__riff.app.camera.isAnimating)
  const before = await cam()
  // Drag a card: the note itself changes, and everything downstream.
  await page.locator(`.riff-item[data-id="${id.t}"]`).dblclick({ force: true })
  expect(await cam()).toEqual(before)
  await tracker.locator('.card', { hasText: 'Pricing page' }).dragTo(tracker.locator('[data-col="Done"]'))
  await expect(page.locator(`[data-testid=fields][data-id="${id.a}"]`)).toHaveText('DonePriya')
  await expect(progress.locator('#pct')).toHaveText('67%')
  expect(await fieldsOf(id.a)).toEqual({ status: 'Done', owner: 'Priya' })

  // A card added in the tracker is a note on the board.
  await tracker.locator('input').fill('Write the help page')
  await tracker.locator('input').press('Enter')
  await expect(tracker.locator('[data-col="To do"] .card')).toHaveText([/Write the help page/])
  expect((await dev.tool('find_items', { board: 'mold', text: 'Write the help page', type: 'note' })).items[0].fields).toEqual({ status: 'To do' })
  await expect(progress.locator('#pct')).toHaveText('50%')

  // One undo each, without the apps' own output counting as steps.
  await page.evaluate(() => (window as any).__riff.app.undo())
  await expect(tracker.locator('[data-col="To do"] .card')).toHaveCount(0)
  await page.evaluate(() => (window as any).__riff.app.undo())
  await expect(tracker.locator('[data-col="To do"] .card')).toHaveText([/Pricing page/])

  // The agent changes a note; the person changes its words: both show in the tracker.
  await ops([{ op: 'update', id: id.b, fields: { status: 'Done' }, text: 'Read-only viewer v2' }])
  await expect(tracker.locator('[data-col="Done"] .card')).toHaveText([/Read-only viewer v2/, /Token per board/])

  // The app in the middle passes on only its part.
  await page.evaluate((i) => { const a = (window as any).__riff.app; a.state.editing.value = i }, id.f)
  await appIn(page, id.f).getByRole('button', { name: 'Priya' }).click()
  await expect(progress.locator('#pct')).toHaveText('0%')

  // Take the wire away and nothing comes through.
  await page.evaluate((p) => { const b = (window as any).__riff.app.board; b.delete(b.all().filter((i: any) => i.type === 'arrow' && i.endBind === p).map((i: any) => i.id)) }, id.p)
  await expect(progress.locator('#pct')).toHaveText('–')
})

test('other boards only once the person allows it, and only to read', async ({ page }) => {
  await start(page)
  const far = await dev.tool('apply_ops', { board: 'mold', ops: [{ op: 'create', ref: 'x', type: 'note', x: 0, y: 700, text: 'Here', fields: { status: 'Doing' } }] })
  // Another board: made as its own file through the library, then written while it is open.
  const other = await page.context().newPage()
  await other.goto(`${dev.url}/?board=Elsewhere`)
  await other.waitForSelector('body[data-ready=true]')
  const there = await ops([{ op: 'create', ref: 'e', type: 'note', x: 0, y: 0, text: 'Far away', fields: { status: 'Doing' } }], 'Elsewhere')
  const body = `<ul id="l"></ul><p id="e"></p><script>
    riff.things({ fields: { status: true }, boards: 'all' }, (list, { allBoards }) => {
      document.getElementById('l').innerHTML = list.map((t) => '<li>' + t.title + ' / ' + t.board + '</li>').join('')
      window.list = list; window.all = allBoards
    })
    window.change = (id) => riff.update(id, { text: 'Changed' }).then(() => 'changed', (e) => e.message)
  </script>`
  const id = await ops([{ op: 'create', ref: 'a', type: 'app', title: 'Everything', x: 0, y: 0, w: 400, h: 300, html: body }])
  await see(page)
  const app = appIn(page, id.a)
  await expect(app.locator('li')).toHaveText(['Here / mold'])
  await page.getByTestId('app-allow').click()
  await expect(app.locator('li')).toHaveText(['Here / mold', 'Far away / Elsewhere'])
  await expect(page.getByTestId('app-allow')).toHaveCount(0)
  // Live from there too.
  await other.evaluate((i) => (window as any).__riff.app.board.update(i, { text: 'Far away, changed' }), there.e)
  await expect(app.locator('li')).toHaveText(['Here / mold', 'Far away, changed / Elsewhere'])
  expect(await app.locator('body').evaluate((_, i) => (window as any).change(i), there.e)).toContain('not on this board')
  expect(await app.locator('body').evaluate((_, i) => (window as any).change(i), far.created.x)).toBe('changed')
  // Remembered.
  await page.reload()
  await page.waitForSelector('body[data-ready=true]')
  await see(page)
  await expect(app.locator('li')).toHaveCount(2)
  await expect(page.getByTestId('app-allow')).toHaveCount(0)
})

test('two apps wired in a circle settle down, and a mistake shows on the app', async ({ page }) => {
  await start(page)
  const plus = `<b id="n"></b><script>let n = 0; riff.onInputs((i) => { const v = Number(i[0]?.output ?? 0); n = v + 1; document.getElementById('n').textContent = n; riff.output(n) })</script>`
  const id = await ops([
    { op: 'create', ref: 'a', type: 'app', title: 'A', x: 0, y: 0, w: 300, h: 200, html: plus },
    { op: 'create', ref: 'b', type: 'app', title: 'B', x: 500, y: 0, w: 300, h: 200, html: plus },
    { op: 'create', type: 'arrow', from: '$a', to: '$b' },
    { op: 'create', type: 'arrow', from: '$b', to: '$a' },
    { op: 'create', ref: 'c', type: 'app', title: 'C', x: 1000, y: 0, w: 300, h: 200, html: '<script>riff.things({ nope: 1 }, () => {})</script>' },
  ])
  await see(page)
  await expect(page.locator(`[data-id="${id.c}"] .riff-app-bar`)).toHaveAttribute('data-error', /nope/)
  const n = async () => Number(await appIn(page, id.a).locator('#n').textContent())
  await expect.poll(n).toBeGreaterThan(1)
  const from = await n()
  await page.waitForTimeout(1000)
  expect((await n()) - from).toBeLessThan(25)
  // Nothing of it is in the person's way: one undo takes back the apps, not one of a thousand outputs.
  await page.evaluate(() => (window as any).__riff.app.undo())
  expect(await page.evaluate((i) => (window as any).__riff.app.board.has(i), id.a)).toBe(false)
})
