import { expect, test, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyOps } from '../../src/agent/boardTools'
import { Board } from '../../src/core/board'
import { open as openMold, startDev } from './riffHome'
// @ts-expect-error plain JS fixture
import { workspace } from '../fixtures/workspace.mjs'

/** Following connections: one thing in the middle, what it connects to around it, and no last step. */

const ready = async (page: Page) => {
  await page.waitForSelector('body[data-ready=true]')
  await page.waitForFunction(() => !(window as any).__riff.app.camera.isAnimating)
}
const select = (page: Page, text: string) => page.evaluate((t) => {
  const a = (window as any).__riff.app
  a.state.selection.value = new Set([a.board.all().find((i: any) => (i.text ?? '').startsWith(t) || (i.type === 'doc' && t === 'doc')).id])
}, text)
const middle = (page: Page) => page.evaluate(() => (window as any).__riff.app.travel.focus?.thing.title ?? null)
const still = (page: Page) => page.waitForFunction(() => {
  const t = (window as any).__riff.app.travel
  return t.isOpen && !t.moving && t.focus.kids && t.focus.kids.every((k: any) => k.kids)
})
/** The ring card for a thing, as it is on screen. */
const card = (page: Page, title: string) => page.locator('.riff-travel-node[data-depth="1"]:not(.way-back) > .riff-travel-card, .riff-travel-node[data-depth="0"] > .way-back > .riff-travel-card').filter({ has: page.locator('.riff-travel-title', { hasText: new RegExp(`^${title}$`) }) }).first()
const pointAt = async (page: Page, title: string) => {
  const b = (await card(page, title).boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
}
const pinchTo = async (page: Page, title: string) => {
  await still(page)
  await pointAt(page, title)
  const from = await middle(page)
  await page.keyboard.down('Control')
  for (let i = 0; i < 60 && (await middle(page)) === from; i++) await page.mouse.wheel(0, -20)
  await page.keyboard.up('Control')
  await expect.poll(() => middle(page)).toBe(title)
  await page.waitForTimeout(260)
  await still(page)
}

let child: ChildProcess
let url = ''
let boards = ''
test.beforeAll(async () => {
  const home = mkdtempSync(join(tmpdir(), 'riff-travel-'))
  boards = join(home, 'boards')
  mkdirSync(boards, { recursive: true })
  const lib = { ...workspace, Many: Array.from({ length: 30 }, (_, i) => ({ op: 'create', type: 'note', x: (i % 6) * 250, y: Math.floor(i / 6) * 250, text: `Idea ${i}` })) }
  for (const [name, ops] of Object.entries(lib)) {
    const b = new Board()
    applyOps(b, ops as any)
    writeFileSync(join(boards, `${encodeURIComponent(name)}.riff`), b.encode())
  }
  child = spawn('node', ['dist-server/riff.mjs', '--port', String(9800 + Math.floor(Math.random() * 90))], { env: { ...process.env, RIFF_HOME: home, RIFF_BOARDS: boards }, stdio: ['ignore', 'pipe', 'inherit'] })
  url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))
})
test.afterAll(() => void child?.kill())

const open = async (page: Page, board: string, text: string) => {
  await page.goto(`${url}/?board=${encodeURIComponent(board)}`)
  await ready(page)
  await select(page, text)
  await page.keyboard.press('x')
  await still(page)
}

test('zoom from a daily note through four boards, and land on the real thing', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const files = () => Object.fromEntries(readdirSync(boards).filter((f) => f.endsWith('.riff')).map((f) => [f, readFileSync(join(boards, f)).toString('base64')]))
  const before = files()
  await open(page, 'Today', 'doc')
  expect(await middle(page)).toBe('Tuesday')
  await pinchTo(page, 'Share links PRD')
  await pinchTo(page, 'Link service design')
  await pinchTo(page, 'Read-only viewer, from the Link service design')
  await expect(page.getByTestId('travel-trail')).toHaveText('Tuesday›Share links PRD›Link service design›Read-only viewer, from the Link service design')
  await pinchTo(page, 'Doing')
  await page.getByTestId('travel-trail').getByText('Link service design', { exact: true }).click()
  await expect.poll(() => middle(page)).toBe('Link service design')
  await still(page)
  expect(files()).toEqual(before)
  await page.getByTestId('travel-open').click()
  await page.waitForURL(/board=Share%20links|board=Share\+links/)
  await ready(page)
  expect(await page.evaluate(() => { const a = (window as any).__riff.app; const id = [...a.state.selection.peek()][0] ?? a.state.focus.peek(); return a.board.get(id)?.type })).toBe('doc')
  // Loading another board is a page load; headless Chromium may skip its cross-fade and say so.
  expect(errors.filter((e) => !/ViewTransition/.test(e))).toEqual([])
})

test('nothing jumps or blinks when another thing becomes the middle', async ({ page }) => {
  await open(page, 'Today', 'doc')
  // The ring itself has finished appearing.
  await page.waitForTimeout(500)
  // Every frame of one long zoom: where the target's card is, and that it is fully drawn.
  await page.evaluate(() => {
    const t = (window as any).__riff.app.travel
    const kid = t.focus.kids.find((k: any) => k.thing.title === 'Share links PRD')
    const seen: any[] = ((window as any).__seen = [])
    const look = () => {
      const r = kid.card.getBoundingClientRect()
      let o = 1
      for (let e: any = kid.card; e && e !== t.root; e = e.parentElement) o *= Number(getComputedStyle(e).opacity)
      seen.push({ w: r.width, x: r.x + r.width / 2, y: r.y + r.height / 2, o, mid: t.focus === kid })
      if (t.isOpen) requestAnimationFrame(look)
    }
    look()
    t.goTo(kid)
  })
  await page.waitForTimeout(1000)
  const seen: { w: number; x: number; y: number; o: number; mid: boolean }[] = await page.evaluate(() => (window as any).__seen)
  expect(seen.at(-1)!.mid).toBe(true)
  expect(seen.every((s) => s.o === 1)).toBe(true)
  // It only ever grows, and never steps back the way it came.
  for (let i = 1; i < seen.length; i++) {
    expect(seen[i].w).toBeGreaterThanOrEqual(seen[i - 1].w - 0.5)
    expect(seen[i].x).toBeLessThanOrEqual(seen[i - 1].x + 1)
  }
})

test('zooming out past the start finds the board it sits on, then your board', async ({ page }) => {
  await open(page, 'Today', 'Idea')
  const z = await page.evaluate(() => (window as any).__riff.app.camera.z)
  await page.mouse.move(700, 430)
  await page.keyboard.down('Control')
  for (let i = 0; i < 40 && (await middle(page)) !== 'Today'; i++) { await page.mouse.wheel(0, 20); await page.waitForTimeout(16) }
  await still(page)
  expect(await middle(page)).toBe('Today')
  await expect(card(page, 'Tuesday')).toBeVisible()
  for (let i = 0; i < 60; i++) await page.mouse.wheel(0, 20)
  await page.keyboard.up('Control')
  await expect(page.getByTestId('travel')).toBeHidden()
  // The rest of that zoom is not spent on the board.
  expect(await page.evaluate(() => (window as any).__riff.app.camera.z)).toBeCloseTo(z, 5)
})

test('keys: arrows pick, Enter goes, Backspace returns, Escape closes, and the board stays as it was', async ({ page }) => {
  await open(page, 'Roadmap', 'Launch')
  await page.keyboard.press('ArrowRight')
  const picked = (await page.locator('.riff-travel-card.picked .riff-travel-title').textContent())!
  await page.keyboard.press('Enter')
  await expect.poll(() => middle(page)).toBe(picked)
  await still(page)
  await page.keyboard.press('Backspace')
  await expect.poll(() => middle(page)).toBe('Launch to everyone')
  await still(page)
  await page.keyboard.press('Delete')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('travel')).toBeHidden()
  expect(await page.evaluate(() => (window as any).__riff.app.board.all().filter((i: any) => i.type !== 'arrow').length)).toBe(4)
})

test('more than a ring: the rest is one press away', async ({ page }) => {
  await page.goto(`${url}/?board=Many`)
  await ready(page)
  await page.keyboard.press('x')
  await still(page)
  await expect(page.getByTestId('travel-more')).toHaveText('1 to 14 of 30 connections · Show more')
  await page.getByTestId('travel-more').click()
  await expect(page.getByTestId('travel-more')).toHaveText('15 to 28 of 30 connections · Show more')
})

test('a drawing says it has no connections; the button by a note and the menu both open it', async ({ page }) => {
  await page.goto(`${url}/?board=Today`)
  await ready(page)
  await select(page, 'Lunch')
  await page.getByTestId('expand-connections').click()
  await expect.poll(() => middle(page)).toBe('Lunch with Lee about pricing')
  await page.keyboard.press('Escape')
  await page.evaluate(() => { const a = (window as any).__riff.app; a.state.selection.value = new Set([a.board.all().find((i: any) => i.type === 'arrow').id]) })
  await page.keyboard.press('x')
  await expect(page.getByText('Drawings have no connections')).toBeVisible()
  await expect(page.getByTestId('travel')).toBeHidden()
})

test('on a phone: tap to go, and pinch', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  await page.goto(`${url}/?board=Today`)
  await ready(page)
  await page.evaluate(() => { const a = (window as any).__riff.app; void a.travel.open({ board: 'Today', id: a.board.all().find((i: any) => i.type === 'doc').id }) })
  await still(page)
  const b = (await card(page, 'Share links PRD').boundingBox())!
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2)
  await expect.poll(() => middle(page)).toBe('Share links PRD')
  await still(page)
  await page.screenshot({ path: test.info().outputPath('phone.png') })
  const cdp = await ctx.newCDPSession(page)
  const c = (await card(page, 'Link service design').boundingBox())!
  const [x, y] = [c.x + c.width / 2, c.y + c.height / 2]
  const at = (d: number) => [{ x, y: y - d }, { x, y: y + d }]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(10) })
  for (let d = 12; d < 80; d += 4) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(d) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect.poll(() => middle(page)).toBe('Link service design')
  await ctx.close()
})

test('without Riff\'s server, the boards kept in this browser are followed', async ({ page }) => {
  await page.goto('/?board=Alone&welcome=0')
  await ready(page)
  await page.evaluate(() => { const a = (window as any).__riff.app; a.travel })
  await page.keyboard.press('x')
  await expect.poll(() => middle(page)).toBe('Alone')
})

test('the agent and extensions follow the same connections', async ({ page }) => {
  test.setTimeout(90_000)
  const dev = await startDev()
  try {
    await dev.tool('apply_ops', { board: 'Notes', ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'Ask about the Launch plan' }] })
    await dev.tool('apply_ops', { board: 'mold', ops: [{ op: 'create', ref: 'd', type: 'doc', x: 0, y: 0, markdown: '# Launch plan\n\nMonday.' }, { op: 'create', ref: 'n', type: 'note', x: 700, y: 0, text: 'Cake' }, { op: 'create', type: 'arrow', from: '$n', to: '$d', text: 'needed for' }] })
    dev.write('extensions/near.ts', `export default (riff: any) => riff.addCommand({ id: 'near', label: 'Near', async run() {
      const d = riff.items().find((i: any) => i.type === 'doc')
      riff.notify('Near: ' + (await riff.connections(d.id)).map((n: any) => n.board + '/' + n.title).join(', '))
      riff.followConnections(d.id)
    } })`)
    await openMold(page, dev)
    const id = await page.evaluate(() => (window as any).__riff.app.board.all().find((i: any) => i.type === 'doc').id)
    const walk = await dev.tool('follow_connections', { board: 'mold', id })
    expect(walk.found.map((f: any) => [f.title, f.board, f.how[0]])).toEqual([['Cake', 'mold', 'arrow from it: "needed for"'], ['Ask about the Launch plan', 'Notes', 'mentioned in'], ['mold', 'mold', 'on']])
    await expect(dev.tool('follow_connections', { board: 'mold', id: 'nope' })).rejects.toThrow(/No thing with id/)

    await dev.tool('use_app', { board: 'mold', command: 'run_command', args: { id: 'near' } })
    await expect(page.getByText('Near: mold/Cake, Notes/Ask about the Launch plan, mold/mold')).toBeVisible()
    await expect.poll(() => middle(page)).toBe('Launch plan')
    await page.keyboard.press('Escape')
    await dev.tool('use_app', { board: 'mold', command: 'follow_connections', args: { id } })
    await expect.poll(() => middle(page)).toBe('Launch plan')
    expect((await dev.tool('get_screen', { board: 'mold' }))).toBeTruthy()
  } finally {
    await dev.stop()
  }
})
