import { expect, test, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyOps } from '../../src/agent/boardTools'
import { Board } from '../../src/core/board'
// @ts-expect-error plain JS fixture
import { workspace } from '../fixtures/workspace.mjs'

/** Notes that link to other notes on any board, and what links to them. */

let child: ChildProcess
let url = ''
test.beforeEach(async () => {
  const home = mkdtempSync(join(tmpdir(), 'riff-links-'))
  const boards = join(home, 'boards')
  mkdirSync(boards, { recursive: true })
  for (const [name, ops] of Object.entries(workspace)) {
    const b = new Board()
    applyOps(b, ops as any)
    writeFileSync(join(boards, `${encodeURIComponent(name)}.riff`), b.encode())
  }
  child = spawn('node', ['dist-server/riff.mjs', '--port', String(9100 + Math.floor(Math.random() * 190))], { env: { ...process.env, RIFF_HOME: home, RIFF_BOARDS: boards }, stdio: ['ignore', 'pipe', 'inherit'] })
  url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))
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
const idOf = (page: Page, starts: string) => page.evaluate((t) => {
  const a = (window as any).__riff.app
  return a.board.all().find((i: any) => (i.type === 'doc' ? a.readDocMarkdown(i.id).replace(/^#+ /, '') : (i.text ?? '')).startsWith(t))?.id as string
}, starts)
const markdown = (page: Page, id: string) => page.evaluate((i) => (window as any).__riff.app.readDocMarkdown(i) as string, id)
const settled = (page: Page) => page.waitForFunction(() => !(window as any).__riff.app.camera.isAnimating)
/** Open a document as a page, with the caret on a new line at its end. */
const write = async (page: Page, starts: string) => {
  const id = await idOf(page, starts)
  await page.evaluate((i) => (window as any).__riff.app.diveInto(i), id)
  await page.waitForFunction((i) => (window as any).__riff.app.state.editing.value === i, id)
  await settled(page)
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  return id
}
const edit = async (page: Page, id: string) => {
  await page.evaluate((i) => {
    const a = (window as any).__riff.app
    a.zoomToFit()
    a.state.editing.value = i
  }, id)
  await settled(page)
}

test('[[ in a document links to another board; a click goes there, the list there leads back', async ({ page }) => {
  await open(page, 'Today')
  const day = await write(page, 'Tuesday')
  await page.keyboard.type('Talked about the [[link serv')
  await expect(page.getByTestId('link-to').first()).toContainText('Link service design')
  await expect(page.getByTestId('link-to').first()).toContainText('Share links')
  await page.keyboard.press('Enter')
  await page.keyboard.type('with Priya')
  expect(await markdown(page, day)).toMatch(/Talked about the \[Link service design\]\(riff:\/\/Share%20links\/\w+\) with Priya$/)

  const link = page.locator('.riff-doc a[href^="riff:"]')
  await link.hover()
  await expect(page.getByTestId('link-hover')).toContainText('How we build what')
  await link.click()
  await page.waitForURL(/Share%20links/)
  await page.waitForSelector('body[data-ready=true]')
  // Reading went on: it opened as a page, with what links to it beside it.
  await expect.poll(() => page.evaluate(() => { const a = (window as any).__riff.app; return a.nav.app.board.get(a.state.page.value)?.type })).toBe('doc')
  const row = page.getByTestId('linked-row')
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('Talked about the Link service design with Priya')
  await expect(page.getByTestId('named-row').first()).toBeVisible()
  await page.getByTestId('nav-back').click()
  await page.waitForURL(/Today/)
  await expect.poll(() => page.evaluate(() => (window as any).__riff.app.state.page.value).catch(() => null)).toBe(day)
})

test('a name nobody has makes a document beside this one, and ]] closes it by hand', async ({ page }) => {
  await open(page, 'Today')
  const day = await write(page, 'Tuesday')
  await page.keyboard.type('Decide the [[Expiry rules]] and the [[Share links PRD]].')
  await expect.poll(() => markdown(page, day)).toMatch(/Decide the \[Expiry rules\]\(riff:\/\/Today\/\w+\) and the \[Share links PRD\]\(riff:\/\/Share%20links\/\w+\)\.$/)
  const made = await idOf(page, 'Expiry rules')
  expect(await markdown(page, made)).toBe('# Expiry rules')
  // Still writing where you were.
  expect(await page.evaluate(() => (window as any).__riff.app.state.editing.value)).toBe(day)
  // The new one doesn't sit on anything.
  expect(await page.evaluate((id) => {
    const { board } = (window as any).__riff.app
    const a = board.get(id)
    return board.all().some((b: any) => b.id !== id && b.type !== 'arrow' && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)
  }, made)).toBe(false)
})

test('sticky notes link too; the badge on a thing counts and lists what links to it', async ({ page }) => {
  await open(page, 'Share links')
  const q = await idOf(page, 'Do links expire?')
  await edit(page, q)
  await page.keyboard.type(' See [[share links p')
  await page.getByTestId('link-to').first().click()
  await page.keyboard.type('first')
  const runs = () => page.evaluate((i) => (window as any).__riff.app.board.get(i).runs, q)
  expect((await runs()).map((r: any) => [r.t, !!r.link])).toEqual([['Do links expire? Ask Priya See ', false], ['Share links PRD', true], [' first', false]])
  // Undo takes back the typing, then the link.
  await page.keyboard.press('Escape')
  const prd = await idOf(page, 'Share links PRD')
  const badge = page.locator(`[data-testid="linked-badge"][data-id="${prd}"]`)
  await expect(badge).toHaveText('1')
  await tool('apply_ops', { board: 'Share links', ops: [{ op: 'create', type: 'note', x: 1400, y: 0, markdown: `Agent: check [the PRD](riff://Share%20links/${prd})` }] })
  await expect(badge).toHaveText('2')
  await badge.click()
  await expect(page.getByTestId('linked-row')).toHaveCount(2)
  await page.getByTestId('linked-row').filter({ hasText: 'Agent' }).click()
  await expect.poll(() => page.evaluate(() => { const a = (window as any).__riff.app; return a.board.get([...a.state.selection.value][0])?.text })).toBe('Agent: check the PRD')
  await settled(page)
  // On the board, one click on a link follows it; dragging from it still moves the note.
  const link = page.locator('.riff-item a[href^="riff:"]', { hasText: 'the PRD' })
  const at = (await link.boundingBox())!
  const x = () => page.evaluate(() => (window as any).__riff.app.board.all().find((i: any) => i.text?.startsWith('Agent')).x)
  const before = await x()
  await page.mouse.move(at.x + 8, at.y + 8)
  await page.mouse.down()
  await page.mouse.move(at.x + 70, at.y + 40, { steps: 5 })
  await page.mouse.up()
  expect(await x()).not.toBe(before)
  await link.click()
  await expect.poll(() => page.evaluate(() => [...(window as any).__riff.app.state.selection.value])).toEqual([prd])
})

test('names closed by hand in a sticky note, typed without a pause', async ({ page }) => {
  await open(page, 'Today')
  const id = await idOf(page, 'Lunch with Lee')
  await edit(page, id)
  await page.keyboard.type(', [[Roadmap]] then [[Retro 13]], done')
  await expect.poll(() => page.evaluate((i) => (window as any).__riff.app.board.get(i).runs?.map((r: any) => r.link ? `<${r.t} ${r.link}>` : r.t).join(''), id)).toBe('Lunch with Lee about pricing, <Roadmap riff://Roadmap> then <Retro 13 riff://Retro%2013>, done')
})

test('Escape leaves [[ as typed, and one undo takes a link back', async ({ page }) => {
  await open(page, 'Today')
  const id = await idOf(page, 'Lunch with Lee')
  await edit(page, id)
  const text = () => page.evaluate((i) => (window as any).__riff.app.board.get(i).text, id)
  await page.keyboard.type(' [[road')
  await expect(page.getByTestId('link-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('link-menu')).toBeHidden()
  await page.keyboard.type('s')
  await expect(page.getByTestId('link-menu')).toBeHidden()
  expect(await text()).toBe('Lunch with Lee about pricing [[roads')
  for (let i = 0; i < 7; i++) await page.keyboard.press('Backspace')
  await page.keyboard.type('[[roadmap')
  await expect(page.getByTestId('link-to').first()).toContainText('Roadmap')
  await page.keyboard.press('Enter')
  expect(await text()).toBe('Lunch with Lee about pricing Roadmap ')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await text()).toBe('Lunch with Lee about pricing [[roadmap')
})

test('links hold when the board they lead to gets another name', async ({ page }) => {
  await open(page, 'Today')
  await write(page, 'Tuesday')
  await page.keyboard.type('[[link service')
  await expect(page.getByTestId('link-to').first()).toContainText('Link service design')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  const r = await page.evaluate(async () => (await fetch('/riff/library', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'rename', name: 'Share links', to: 'Sharing (2027)' }) })).json())
  expect(r.name).toBe('Sharing (2027)')
  await page.locator('.riff-doc a[href^="riff:"]').click()
  await page.waitForURL(/Sharing/)
  await page.waitForSelector('body[data-ready=true]')
  await expect(page.getByTestId('linked-row')).toContainText('Tuesday')
})

test('Cmd+K in a document links the chosen words; Link to… reaches other boards', async ({ page }) => {
  await open(page, 'Today')
  const day = await write(page, 'Tuesday')
  await page.keyboard.type('ask about cache')
  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('old links')
  await expect(page.getByTestId('link-to').first()).toContainText('Risk: old links')
  await page.keyboard.press('Enter')
  await expect.poll(() => markdown(page, day)).toMatch(/ask about \[cache\]\(riff:\/\/Share%20links\/\w+\)$/)
  await page.keyboard.press('Escape')
  await settled(page)

  const lunch = await idOf(page, 'Lunch with Lee')
  await page.evaluate((id) => {
    const a = (window as any).__riff.app
    a.state.select([id])
    a.zoomToFit()
    a.nav.pickLink()
  }, lunch)
  await page.getByTestId('finder-input').fill('lee: pricing')
  await expect(page.getByTestId('finder-row').first()).toContainText('Team status')
  await page.keyboard.press('Enter')
  const badge = page.getByTestId('link-badge')
  await expect(badge).toHaveText('Lee: pricing page')
  await badge.click()
  await page.waitForURL(/Team%20status/)
})

test('an agent asks what links to a note', async () => {
  const { created } = await tool('apply_ops', { board: 'Roadmap', ops: [{ op: 'create', ref: 'n', type: 'note', x: 0, y: 900, text: 'Decision: links expire after 30 days' }] })
  const to = `riff://Roadmap/${created.n}`
  await tool('apply_ops', { board: 'Today', ops: [{ op: 'create', type: 'doc', x: 0, y: 900, markdown: `# Wednesday\n\n- Told Sam about [the decision](${to}) at lunch` }] })
  const r = await tool('follow_connections', { board: 'Roadmap', id: created.n, kinds: ['link', 'mention'] })
  expect(r.found).toHaveLength(1)
  expect(r.found[0]).toMatchObject({ board: 'Today', title: 'Wednesday', says: 'Told Sam about the decision at lunch', how: ['mentioned in'] })
})
