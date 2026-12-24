import { expect, test, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyOps } from '../../src/agent/boardTools'
import { Board } from '../../src/core/board'
// @ts-expect-error plain JS fixture
import { workspace } from '../fixtures/workspace.mjs'

/** One document, note or app on several boards: change it on one, it changes on all. */

let child: ChildProcess
let url = ''
let boards = ''
let home = ''
let port = 0
const serve = async () => {
  child = spawn('node', ['dist-server/riff.mjs', '--port', String(port)], { env: { ...process.env, RIFF_HOME: home, RIFF_BOARDS: boards }, stdio: ['ignore', 'pipe', 'inherit'] })
  url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))
}
const stop = () => new Promise<void>((ok) => (child.once('exit', () => ok()), child.kill()))

test.beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'riff-shared-'))
  boards = join(home, 'boards')
  port = 9600 + Math.floor(Math.random() * 190)
  mkdirSync(boards, { recursive: true })
  for (const [name, ops] of Object.entries(workspace)) {
    const b = new Board()
    applyOps(b, ops as any)
    writeFileSync(join(boards, `${encodeURIComponent(name)}.riff`), b.encode())
  }
  await serve()
})
test.afterEach(() => void child?.kill())

const open = async (page: Page, board: string) => {
  await page.goto(`${url}/?board=${encodeURIComponent(board)}`)
  await page.waitForSelector('body[data-ready=true]')
}
const tool = async (name: string, args: object) => {
  const r = await (await fetch(`${url}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })).json()
  if (r.isError) throw new Error(r.content[0].text)
  return JSON.parse(r.content[0].text)
}
/** Select an item by the start of what it says. */
const select = (page: Page, starts: string) => page.evaluate((t) => {
  const a = (window as any).__riff.app
  const it = a.board.all().find((i: any) => (i.type === 'doc' ? a.board.docContent(i.id).toString().replace(/<[^>]+>/g, '') : (i.text ?? '')).startsWith(t))
  a.state.select([it.id])
  a.zoomToFit()
  return it.id as string
}, starts)
const has = (page: Page, text: string) => page.evaluate((t) => {
  const a = (window as any).__riff.app
  return a.board.all().some((i: any) => (i.text ?? '').includes(t) || (i.type === 'doc' && a.board.docContent(i.id).toString().includes(t)))
}, text)
const putOn = async (page: Page, board: string) => {
  await page.evaluate(() => (window as any).__riff.app.nav.finder.open('place'))
  await page.getByTestId('finder-input').fill(board)
  await page.getByTestId('place-board').first().click()
  await expect(page.getByTestId('nav-toast')).toContainText(`now on ${board} too`)
}
/** Write at the end of a document, by hand. */
const write = async (page: Page, id: string, text: string) => {
  await page.evaluate((i) => (window as any).__riff.app.diveInto(i), id)
  await page.waitForFunction((i) => (window as any).__riff.app.state.editing.value === i, id)
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Enter')
  await page.keyboard.type(text)
}

test('right-click, Also put on: one document on two boards, typed in on either', async ({ context }) => {
  const a = await context.newPage()
  const b = await context.newPage()
  await open(a, 'Share links')
  await open(b, 'Roadmap')
  const prd = await select(a, 'Share links PRD')
  await a.waitForFunction(() => !(window as any).__riff.app.camera.isAnimating)
  const at = (await a.locator(`[data-id="${prd}"]`).first().boundingBox())!
  await a.mouse.click(at.x + at.width / 2, at.y + at.height / 2, { button: 'right' })
  await a.getByText('Also put on…').click()
  await a.getByTestId('finder-input').fill('road')
  await a.keyboard.press('Enter')
  await expect(a.getByTestId('nav-toast')).toHaveText('“Share links PRD” is now on Roadmap too')
  await expect.poll(() => has(b, 'Share links PRD')).toBe(true)
  await expect(b.getByTestId('shared-badge')).toHaveText('2')

  await write(a, prd, 'Written on the first board')
  await expect(b.locator('.riff-doc-body', { hasText: 'Written on the first board' })).toHaveCount(1)
  await write(b, await select(b, 'Share links PRD'), 'Written on the second board')
  await expect(a.locator('.riff-doc-body', { hasText: 'Written on the second board' })).toHaveCount(1)

  // The page loaded again, and Riff itself started again.
  await b.waitForTimeout(700)
  await stop()
  await serve()
  await b.reload()
  await b.waitForSelector('body[data-ready=true]')
  expect(await has(b, 'Written on the first board')).toBe(true)
  expect(await has(b, 'Written on the second board')).toBe(true)
  expect(readdirSync(join(boards, '.things'))).toHaveLength(1)
})

test('the badge says where else it is, goes there, and makes one separate', async ({ context }) => {
  const a = await context.newPage()
  const b = await context.newPage()
  await open(a, 'Roadmap')
  await open(b, 'Today')
  const id = await select(a, 'Pricing page')
  await putOn(a, 'Today')
  await a.evaluate(([i]) => (window as any).__riff.app.board.update(i, { text: 'Pricing page is live' }), [id])
  await expect.poll(() => has(b, 'Pricing page is live')).toBe(true)
  await b.evaluate(() => (window as any).__riff.app.zoomToFit())
  await b.getByTestId('shared-badge').click()
  await expect(b.getByTestId('shared-place')).toHaveText('Roadmap')
  await b.getByTestId('make-separate').click()
  await expect(b.getByTestId('shared-badge')).toHaveCount(0)
  await expect(a.getByTestId('shared-badge')).toHaveCount(0)
  await a.evaluate(([i]) => (window as any).__riff.app.board.update(i, { text: 'Pricing page moved' }), [id])
  await b.waitForTimeout(300)
  expect(await has(b, 'Pricing page is live')).toBe(true)
  // One undo and they are one again.
  await b.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => has(b, 'Pricing page moved')).toBe(true)
  await b.getByTestId('shared-badge').click()
  await b.getByTestId('shared-place').click()
  await b.waitForURL(/board=Roadmap/)
})

test('Cmd+K, Shift+Enter puts a thing from another board here; Cmd+Z takes it off again', async ({ page }) => {
  await open(page, 'Today')
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByTestId('finder-input').fill('Do links expire')
  const row = page.locator('[data-testid=finder-row][data-board="Share links"]')
  await expect(row).toHaveCount(1)
  await expect(row.getByTestId('put-here')).toBeVisible()
  await page.keyboard.press('Shift+Enter')
  await expect(page.getByTestId('nav-toast')).toContainText('Also here now')
  expect(await has(page, 'Do links expire')).toBe(true)
  await expect(page.getByTestId('shared-badge')).toHaveCount(1)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => has(page, 'Do links expire')).toBe(false)
  // Still where it came from.
  expect((await tool('find_items', { board: 'Share links', text: 'Do links expire' })).count).toBe(1)
})

test('the agent puts the same document here, and its edits show on both boards', async ({ context }) => {
  const a = await context.newPage()
  const b = await context.newPage()
  await open(b, 'Share links')
  await open(a, 'Today')
  const doc = (await tool('find_items', { board: 'Share links', text: 'Link service design', type: 'doc' })).items[0]
  const r = await tool('copy_items', { from: 'Share links', board: 'Today', ids: [doc.id], shared: true })
  expect(r.shared).toBe(1)
  await tool('apply_ops', { board: 'Today', ops: [{ op: 'update', id: r.top[0], appendMarkdown: 'Added by the agent' }] })
  await expect.poll(() => has(a, 'Added by the agent')).toBe(true)
  await expect.poll(() => has(b, 'Added by the agent')).toBe(true)
  // The person can take it back where they are.
  await a.evaluate(() => (window as any).__riff.app.board.undo.undo())
  await expect.poll(() => has(b, 'Added by the agent')).toBe(false)
  // Only that: putting the document here was a step of its own.
  expect(await has(a, 'Link service design')).toBe(true)
  await tool('use_app', { board: 'Today', command: 'make_separate', args: { ids: r.top } })
  await expect(b.getByTestId('shared-badge')).toHaveCount(0)
})

test('written while Riff is stopped, it reaches the other board when Riff is back', async ({ context }) => {
  const a = await context.newPage()
  const b = await context.newPage()
  await open(a, 'Roadmap')
  await open(b, 'Today')
  const id = await select(a, 'Pricing page')
  await putOn(a, 'Today')
  await stop()
  await a.evaluate(([i]) => (window as any).__riff.app.board.update(i, { text: 'Written offline' }), [id])
  await a.waitForTimeout(300)
  await serve()
  await expect.poll(() => has(b, 'Written offline'), { timeout: 20_000 }).toBe(true)
})
