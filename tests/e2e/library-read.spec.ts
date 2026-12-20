import { expect, test, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { Board } from '../../src/core/board'
import { applyOps } from '../../src/agent/boardTools'

/**
 * The agent reads every board in the library, but only changes the one you
 * are on. The built Riff server, a real browser, and the stand-in for the
 * `claude` command that Riff calls exactly as it calls the real one (it uses
 * the Riff tools through riff-mcp).
 */

interface Riff {
  url: string
  boards: string
  stop: () => void
}

/** Three boards saved before Riff starts, so none of them is open anywhere. */
const seed = (dir: string) => {
  mkdirSync(dir, { recursive: true })
  const save = (name: string, ops: any[]) => {
    const b = new Board()
    b.doc.getMap('meta').set('created', 1)
    const r = applyOps(b, ops)
    writeFileSync(join(dir, `${encodeURIComponent(name)}.riff`), b.encode())
    return r.created
  }
  return {
    research: save('Research', [
      { op: 'create', ref: 'ui', type: 'board', x: 0, y: 0, w: 1400, h: 900, title: 'User interviews' },
      { op: 'create', ref: 'n1', type: 'note', parent: '$ui', x: 60, y: 120, text: 'Price felt high for teams of 3' },
      { op: 'create', ref: 'n2', type: 'note', parent: '$ui', x: 320, y: 120, color: 'pink', text: 'Wants to annotate live pages' },
      { op: 'create', ref: 'd', type: 'doc', parent: '$ui', x: 600, y: 120, markdown: '# Interview notes\n\nFive of six people asked what we charge before anything else.' },
    ]),
    plan: save('Q3 plan', [
      { op: 'create', ref: 'p', type: 'note', x: 0, y: 0, color: 'green', text: 'Pricing: $12 per seat, annual only' },
      { op: 'create', ref: 's', type: 'shape', x: 300, y: 0, text: 'Beta invites Monday' },
    ]),
    old: save('Old notes', [{ op: 'create', ref: 'c', type: 'text', x: 0, y: 0, text: 'Hosting cost is about $40 a month' }]),
  }
}

let riff: Riff
let ids: ReturnType<typeof seed>

test.beforeAll(async () => {
  const home = mkdtempSync(join(tmpdir(), 'riff-libread-'))
  const boards = join(home, 'boards')
  ids = seed(boards)
  const port = 9500 + Math.floor(Math.random() * 400)
  const child: ChildProcess = spawn('node', ['dist-server/riff.mjs', '--port', String(port)], {
    env: { ...process.env, PATH: resolve('tests/fixtures/stand-in-claude') + delimiter + process.env.PATH, RIFF_HOME: home, RIFF_BOARDS: boards, RIFF_AGENT: 'claude', RIFF_STANDIN_PACE: '0.3' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => /running at (\S+)/.test(String(d)) && ok(/running at (\S+)/.exec(String(d))![1])))
  riff = { url, boards, stop: () => child.kill() }
})
test.afterAll(() => riff?.stop())

const tool = async (name: string, args: Record<string, unknown> = {}) => {
  const r: any = await (await fetch(`${riff.url}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })).json()
  return { error: r.isError ? (r.content[0].text as string) : null, data: r.isError ? null : JSON.parse(r.content[0].text) }
}

const open = async (page: Page, board: string) => {
  await page.goto(`${riff.url}/?board=${encodeURIComponent(board)}`)
  await page.waitForSelector('body[data-ready=true]')
  await expect(page.locator('.riff-live')).toHaveAttribute('data-state', 'live')
  // Riff hears where you look a moment after you arrive.
  await page.waitForTimeout(600)
}

const say = async (page: Page, text: string) => {
  if (!(await page.getByTestId('buddy-chat').isVisible())) {
    const p = await page.evaluate(() => (window as any).__riff.app.buddy.home as { x: number; y: number })
    await page.mouse.move(p.x, p.y, { steps: 6 })
    await page.mouse.click(p.x, p.y)
    await expect(page.getByTestId('buddy-chat')).toBeVisible()
  }
  await page.getByTestId('buddy-input').fill(text)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'thinking')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'idle', null, { timeout: 30_000 })
  return page.evaluate(() => (window as any).__riff.app.buddy.state.messages.at(-1))
}

const fileStamp = (name: string) => {
  const s = statSync(join(riff.boards, `${encodeURIComponent(name)}.riff`))
  return `${s.mtimeMs}:${s.size}`
}

test.describe.configure({ mode: 'serial' })

test('the tools read every board, change only the one you are on, and copy across', async ({ page }) => {
  await open(page, 'Today')
  const before = fileStamp('Research')

  // Search everything at once, several phrasings, in one call.
  const s = await tool('search_boards', { queries: ['pricing', 'price', 'charge', 'cost'] })
  expect(s.error).toBeNull()
  expect(s.data.boardsSearched).toBeGreaterThanOrEqual(3)
  expect(Object.keys(s.data.perBoard).sort()).toEqual(['Old notes', 'Q3 plan', 'Research'])
  const fromResearch = s.data.hits.find((h: any) => h.id === ids.research.n1)
  expect(fromResearch).toMatchObject({ board: 'Research', path: ['User interviews'], cite: `[Price felt high for teams of 3](riff://Research/${ids.research.n1})` })

  // An outline of each board, and which one you are on.
  const l = await tool('list_boards', { outline: true })
  expect(l.data.personIsOn).toBe('Today')
  const research = l.data.boards.find((b: any) => b.name === 'Research')
  expect(research).toMatchObject({ youCanChange: false, openViews: 0 })
  expect(research.outline.nestedBoards ?? research.outline.top.map((t: any) => t.title)).toBeTruthy()
  expect(research.outline.top[0].title).toBe('User interviews')
  expect(l.data.boards.find((b: any) => b.name === 'Today').youCanChange).toBe(true)

  // Read another board, any depth, by name (case doesn't matter).
  const r = await tool('read_board', { board: 'research', inside: ids.research.ui })
  expect(r.data.board).toBe('Research')
  expect(r.data.youCanChange).toBe(false)
  expect(r.data.items.map((i: any) => i.text ?? i.title).sort()).toEqual(['Interview notes', 'Price felt high for teams of 3', 'Wants to annotate live pages'])

  // Change it? No.
  const w = await tool('apply_ops', { board: 'Research', ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'sneaky' }] })
  expect(w.error).toMatch(/read only for you: the person isn't looking at it \(they are on "Today"\).*copy_items/)
  const w2 = await tool('apply_ops', { board: 'Research', ops: [{ op: 'delete', ids: [ids.research.n1] }] })
  expect(w2.error).toMatch(/read only/)

  // Reading opened nothing and wrote nothing: the file is as it was, and the server holds only the board you're on.
  await page.waitForTimeout(500)
  expect(fileStamp('Research')).toBe(before)
  const info = await (await fetch(`${riff.url}/riff/info`)).json()
  expect(info.boards.map((b: any) => b.name)).toEqual(['Today'])

  // The board you are on is yours to change.
  expect((await tool('apply_ops', { ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'mine' }] })).error).toBeNull()

  // Copy the nested board, with its notes and document, into the middle of your view.
  const c = await tool('copy_items', { from: 'Research', ids: [ids.research.ui] })
  expect(c.error).toBeNull()
  expect(c.data).toMatchObject({ board: 'Today', from: 'Research', copied: 4 })
  const copied = c.data.top[0]
  await page.waitForFunction((id) => (window as any).__riff.app.state.selection.peek().has(id), copied)
  const onPage = await page.evaluate((id) => {
    const app = (window as any).__riff.app
    const it = app.board.get(id)
    const kids = app.board.all().filter((i: any) => i.parentId === id)
    const doc = kids.find((k: any) => k.type === 'doc')
    const vp = app.camera.viewportWorld()
    const mine = app.board.all().find((i: any) => i.text === 'mine')
    const overlaps = it.x < mine.x + mine.w && it.x + it.w > mine.x && it.y < mine.y + mine.h && it.y + it.h > mine.y
    const inView = it.x >= vp.x && it.y >= vp.y && it.x + it.w <= vp.x + vp.w && it.y + it.h <= vp.y + vp.h
    return { title: it.text, kids: kids.length, doc: app.readDocMarkdown(doc.id), overlaps, inView, width: it.w / vp.w }
  }, copied)
  expect(onPage.title).toBe('User interviews')
  expect(onPage.kids).toBe(3)
  expect(onPage.doc).toContain('asked what we charge')
  // In view, beside the note you have there rather than on top of it.
  expect(onPage.inView).toBe(true)
  expect(onPage.overlaps).toBe(false)
  expect(onPage.width).toBeLessThanOrEqual(0.61)
  // One Cmd+Z takes the copy away; the original never changed.
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+z')
  await page.waitForFunction((id) => !(window as any).__riff.app.board.has(id), copied)
  expect(fileStamp('Research')).toBe(before)
})

test('answers link to items: on this board the view flies there, on another board that board opens at it', async ({ page }) => {
  await open(page, 'Today')
  const m = await say(page, 'where did we talk about pricing across my boards?')
  expect(m.who).toBe('agent')
  expect(m.text).toContain(`riff://Research/${ids.research.n1}`)
  const links = page.getByTestId('buddy-chat').locator('a.riff-ref')
  await expect(links.first()).toBeVisible()
  expect(await links.count()).toBeGreaterThanOrEqual(3)

  // A link to an item on another board: that board opens, at the item, selected, chat still open.
  await page.getByTestId('buddy-chat').locator(`a.riff-ref[data-item="${ids.research.n1}"]`).click()
  await page.waitForURL(/board=Research.*#item=/)
  await page.waitForSelector('body[data-ready=true]')
  await page.waitForFunction((id) => (window as any).__riff.app.state.selection.peek().has(id), ids.research.n1)
  expect(await page.evaluate(() => (window as any).__riff.app.state.focus.peek())).toBe(ids.research.ui)
  await expect(page.getByTestId('buddy-chat')).toBeVisible()

  // The same answer's link to something on this board: no reload, the view flies to it.
  await page.evaluate(() => ((window as any).__stay = true))
  await page.getByTestId('buddy-chat').locator(`a.riff-ref[data-item="${ids.research.d}"]`).click()
  await page.waitForFunction((id) => (window as any).__riff.app.state.selection.peek().has(id), ids.research.d)
  expect(await page.evaluate(() => (window as any).__stay)).toBe(true)

  // On this board, it can bring something over from another one.
  await open(page, 'Research')
  const m2 = await say(page, 'copy the pricing note over here')
  expect(m2.text).toMatch(/Copied \[Pricing: \$12 per seat, annual only\]\(riff:\/\/Q3%20plan\//)
  const copiedNote = await page.evaluate(() => (window as any).__riff.app.board.all().find((i: any) => i.text === 'Pricing: $12 per seat, annual only'))
  expect(copiedNote).toBeTruthy()
  // It lands where you can see it: in the view, not under the open chat.
  const clear = await page.evaluate((id) => {
    const app = (window as any).__riff.app
    const it = app.board.get(id)
    const a = app.camera.worldToScreen({ x: it.x, y: it.y })
    const b = app.camera.worldToScreen({ x: it.x + it.w, y: it.y + it.h })
    const c = document.querySelector('.riff-buddy-chat')!.getBoundingClientRect()
    return { underChat: a.x < c.right && b.x > c.left && a.y < c.bottom && b.y > c.top, onScreen: a.x >= 0 && a.y >= 0 && b.x <= innerWidth && b.y <= innerHeight }
  }, copiedNote.id)
  expect(clear).toEqual({ underChat: false, onScreen: true })
  // Even when the agent names a spot under the chat, the copy moves out to where you can see it.
  const vis = await page.evaluate(() => {
    const app = (window as any).__riff.app
    const c = document.querySelector('.riff-buddy-chat')!.getBoundingClientRect()
    return app.camera.screenToWorld({ x: c.left + c.width / 2, y: c.top + c.height / 2 })
  })
  await page.waitForTimeout(400)
  const c2 = await tool('copy_items', { from: 'Old notes', ids: [ids.old.c], at: vis })
  expect(c2.error).toBeNull()
  const clear2 = await page.evaluate((id) => {
    const app = (window as any).__riff.app
    const it = app.board.get(id)
    const a = app.camera.worldToScreen({ x: it.x, y: it.y })
    const b = app.camera.worldToScreen({ x: it.x + it.w, y: it.y + it.h })
    const c = document.querySelector('.riff-buddy-chat')!.getBoundingClientRect()
    return { underChat: a.x < c.right && b.x > c.left && a.y < c.bottom && b.y > c.top }
  }, c2.data.top[0])
  expect(clear2.underChat).toBe(false)
  // ...and the board it came from is untouched.
  const q3 = await tool('find_items', { board: 'Q3 plan', text: 'pricing' })
  expect(q3.data.count).toBe(1)
  expect(q3.data.youCanChange).toBe(false)
})
