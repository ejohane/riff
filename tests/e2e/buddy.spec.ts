import { expect, test, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

/**
 * Your companion end to end: the built Riff server, a real browser, and the
 * agent Riff starts when you talk to it. The agent is a stand-in for the
 * `claude` command (no signed-in Claude Code in CI) that Riff calls exactly as
 * it calls the real one; it uses the Riff tools through riff-mcp, so these
 * tests see the whole path: what you said and saw goes in, the agent uses the
 * app, the companion shows it, the answer comes back.
 */

interface Riff {
  url: string
  calls: () => any[]
  stop: () => void
}

const startRiff = async (): Promise<Riff> => {
  const home = mkdtempSync(join(tmpdir(), 'riff-buddy-'))
  const port = 8900 + Math.floor(Math.random() * 600)
  const log = join(home, 'calls.jsonl')
  const child: ChildProcess = spawn('node', ['dist-server/riff.mjs', '--port', String(port)], {
    env: {
      ...process.env,
      PATH: resolve('tests/fixtures/stand-in-claude') + delimiter + process.env.PATH,
      RIFF_HOME: home,
      RIFF_BOARDS: join(home, 'boards'),
      RIFF_AGENT: 'claude',
      RIFF_STANDIN_LOG: log,
      RIFF_STANDIN_PACE: '0.3',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => /running at (\S+)/.test(String(d)) && ok(/running at (\S+)/.exec(String(d))![1])))
  return {
    url,
    calls: () => {
      try {
        return readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
      } catch {
        return []
      }
    },
    stop: () => child.kill(),
  }
}

let riff: Riff
test.beforeAll(async () => {
  riff = await startRiff()
})
test.afterAll(() => riff?.stop())

const open = async (page: Page, board = 'b' + Math.random().toString(36).slice(2, 8)) => {
  await page.goto(`${riff.url}/?board=${board}`)
  await page.waitForSelector('body[data-ready=true]')
  await expect(page.locator('.riff-live')).toHaveAttribute('data-state', 'live')
  return board
}

const buddyPos = (page: Page) => page.evaluate(() => (window as any).__riff.app.buddy.pos as { x: number; y: number })

/** Walk up to the companion and click it, as a person would. */
const clickBuddy = async (page: Page) => {
  // Let it catch up first, as you would wait for it.
  await page.waitForTimeout(400)
  const p = await buddyPos(page)
  await page.mouse.move(p.x + 3, p.y + 6, { steps: 6 })
  // Come to rest on it, then click.
  await page.waitForTimeout(200)
  await page.mouse.click(p.x + 3, p.y + 6)
  await expect(page.getByTestId('buddy-chat')).toBeVisible()
}

const say = async (page: Page, text: string) => {
  await page.getByTestId('buddy-input').fill(text)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'thinking')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'idle', null, { timeout: 30_000 })
  return page.evaluate(() => (window as any).__riff.app.buddy.state.messages.at(-1))
}

test('the companion follows the pointer and waits when you come to it', async ({ page }) => {
  await open(page)
  await page.mouse.move(1100, 200)
  await page.waitForTimeout(400)
  await page.mouse.move(700, 450, { steps: 12 })
  await page.waitForTimeout(500)
  const p = await buddyPos(page)
  // It rests just below and to the right of the pointer.
  expect(Math.abs(p.x - 720)).toBeLessThan(4)
  expect(Math.abs(p.y - 472)).toBeLessThan(4)
  // Heading towards it, it holds still so you can reach it.
  await page.mouse.move(p.x - 1, p.y + 2, { steps: 10 })
  const q = await buddyPos(page)
  expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeLessThan(2)
  // And once it has caught up, nothing runs: no frames while you are still.
  const f0 = await page.evaluate(() => (window as any).__riff.app.buddy.frames)
  await page.waitForTimeout(400)
  expect(await page.evaluate(() => (window as any).__riff.app.buddy.frames)).toBe(f0)
})

test('it never steals a click: passing over it clicks what is underneath', async ({ page }) => {
  await open(page)
  await page.mouse.move(1100, 200)
  await page.waitForTimeout(300)
  await page.mouse.move(600, 360, { steps: 8 })
  await page.waitForTimeout(500)
  const p = await buddyPos(page)
  // A shape right where it rests.
  const id = await page.evaluate(({ x, y }) => {
    const app = (window as any).__riff.app
    const w = app.buddy.toWorld({ x, y })
    return app.board.create({ type: 'shape', kind: 'rect', x: w.x - 60, y: w.y - 40, w: 120, h: 80, color: '#1d1d1f', fill: 'tint', text: 'Under' })
  }, p)
  // Straight onto it and click at once, as you would click the shape.
  await page.mouse.move(p.x + 2, p.y + 4, { steps: 2 })
  await page.mouse.down()
  await page.mouse.up()
  await expect(page.getByTestId('buddy-chat')).toBeHidden()
  expect(await page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()])).toEqual([id])
})

test('it comes along into the library, and Cmd+J opens the conversation', async ({ page }) => {
  await open(page)
  await page.keyboard.press('ControlOrMeta+o')
  await expect(page.locator('.riff-lib')).toBeVisible()
  // Moving away from where it is (it trails behind), so it follows rather than waits.
  await page.mouse.move(1000, 200)
  await page.waitForTimeout(400)
  await page.mouse.move(640, 420, { steps: 10 })
  await page.waitForTimeout(400)
  const p = await buddyPos(page)
  expect(Math.hypot(p.x - 660, p.y - 442)).toBeLessThan(4)
  // Drawn above the library.
  const z = await page.evaluate(() => [getComputedStyle(document.querySelector('.riff-buddy')!).zIndex, getComputedStyle(document.querySelector('.riff-lib')!).zIndex])
  expect(Number(z[0])).toBeGreaterThan(Number(z[1]))
  await page.keyboard.press('ControlOrMeta+j')
  await expect(page.getByTestId('buddy-chat')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('buddy-chat')).toBeHidden()
})

test('ask about what you point at: the agent gets your view and picture, and points back', async ({ page }) => {
  await open(page)
  const note = await page.evaluate(() => {
    const app = (window as any).__riff.app
    const it = app.board.all().find((i: any) => i.type === 'note')
    // An arrow with no label at all (older files, other tools) must not stop the picture.
    app.board.create({ type: 'arrow', start: { x: it.x - 200, y: it.y }, end: { x: it.x - 20, y: it.y }, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, startHead: 'none', endHead: 'arrow', color: '#1d1d1f', size: 2.5, x: 0, y: 0, w: 1, h: 1 })
    return { id: it.id, at: app.buddy.toClient({ x: it.x + it.w / 2, y: it.y + it.h / 2 }) }
  })
  await page.mouse.move(note.at.x, note.at.y, { steps: 8 })
  await page.waitForTimeout(300)
  await clickBuddy(page)
  const reply = await say(page, 'what is this?')
  expect(reply.who).toBe('agent')
  expect(reply.text).toContain('note')
  const [asked, done] = riff.calls().slice(-2)
  // What it was told: what you said, the pointer over the note, and a picture of your view.
  expect(asked.said).toBe('what is this?')
  expect(asked.prompt).toContain(`over note`)
  expect(asked.prompt).toContain(note.id)
  expect(asked.image).toBeTruthy()
  expect(done.calls.map((c: any) => c.name)).toEqual(['get_screen', 'point_at'])
  // The conversation shows what it did.
  await expect(page.getByTestId('buddy-log')).toContainText('Pointed: This one')
})

test('it uses the app like you do: picks the pen and draws a circle with the pointer', async ({ page }) => {
  await open(page)
  const note = await page.evaluate(() => {
    const app = (window as any).__riff.app
    const it = app.board.all().find((i: any) => i.type === 'note')
    return app.buddy.toClient({ x: it.x + it.w / 2, y: it.y + it.h / 2 })
  })
  await page.mouse.move(note.x, note.y, { steps: 8 })
  await page.waitForTimeout(300)
  const inkBefore = await page.evaluate(() => (window as any).__riff.app.board.all().filter((i: any) => i.type === 'ink').length)
  // Watch the companion's path while it draws.
  await page.evaluate(() => {
    const w = window as any
    w.__trail = []
    const tick = () => {
      w.__trail.push({ ...w.__riff.app.buddy.pos })
      if (w.__trail.length < 2000) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  await clickBuddy(page)
  const reply = await say(page, 'circle this')
  expect(reply.text).toContain('Circled')
  const after = await page.evaluate(() => {
    const app = (window as any).__riff.app
    return { ink: app.board.all().filter((i: any) => i.type === 'ink'), tool: app.state.tool.peek() }
  })
  expect(after.ink.length).toBe(inkBefore + 1)
  expect(after.ink.at(-1).color).toBe('#e5484d')
  expect(after.tool).toBe('select')
  // Using the board took the keyboard; once it is done, you can keep typing to it.
  await expect(page.getByTestId('buddy-input')).toBeFocused()
  const calls = riff.calls().at(-1).calls.filter((c: any) => c.name === 'use_app').map((c: any) => c.args.command)
  expect(calls).toEqual(['set_tool', 'style', 'pointer', 'set_tool'])
  // The cursor travelled the circle: it was far from where it started, on both sides of the note.
  const trail: { x: number; y: number }[] = await page.evaluate(() => (window as any).__trail)
  const xs = trail.map((p) => p.x)
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(150)
  // One undo takes the drawing back.
  await page.keyboard.press('ControlOrMeta+z')
  expect(await page.evaluate(() => (window as any).__riff.app.board.all().filter((i: any) => i.type === 'ink').length)).toBe(inkBefore)
})

test('board changes by the agent: the companion goes to show them', async ({ page }) => {
  await open(page)
  await page.mouse.move(150, 650, { steps: 5 })
  await clickBuddy(page)
  const before = await page.evaluate(() => (window as any).__riff.app.board.size)
  const reply = await say(page, 'make a flowchart of the steps')
  expect(reply.text).toContain('Idea')
  expect(await page.evaluate(() => (window as any).__riff.app.board.size)).toBe(before + 5)
  await expect(page.getByTestId('buddy-log')).toContainText('Made 5 items on the board')
})

test('it can open the library and dive into a board for you', async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const app = (window as any).__riff.app
    app.board.create({ type: 'board', x: 900, y: 600, w: 600, h: 400, text: 'Research', color: '#8e4ec6' })
  })
  await page.mouse.move(400, 300, { steps: 4 })
  await clickBuddy(page)
  // Watch the library open and close.
  await page.evaluate(() => {
    const w = window as any
    w.__libSeen = false
    const t = setInterval(() => {
      if (w.__riff.app.library?.isOpen) w.__libSeen = true
    }, 30)
    setTimeout(() => clearInterval(t), 20000)
  })
  const r1 = await say(page, 'show me my boards in the library')
  expect(r1.text).toMatch(/You have \d+ boards?/)
  expect(await page.evaluate(() => (window as any).__libSeen)).toBe(true)
  expect(await page.evaluate(() => (window as any).__riff.app.library.isOpen)).toBe(false)
  const r2 = await say(page, 'take me into Research')
  expect(r2.text).toContain('Research')
  const focus = await page.evaluate(() => {
    const app = (window as any).__riff.app
    const f = app.state.focus.peek()
    return f ? app.board.get(f).text : null
  })
  expect(focus).toBe('Research')
})

test('the conversation is yours: it carries on in another board, and follow-ups resume the agent', async ({ page }) => {
  await open(page, 'first')
  await page.mouse.move(400, 300, { steps: 4 })
  await clickBuddy(page)
  await say(page, 'hello there')
  await open(page, 'second')
  await page.mouse.move(400, 300, { steps: 4 })
  await clickBuddy(page)
  await expect(page.getByTestId('buddy-log')).toContainText('hello there')
  await say(page, 'and now?')
  const last = riff.calls().filter((c) => 'prompt' in c).at(-1)
  expect(last.resume).toBeTruthy()
  expect(last.prompt).toContain('on the board "second"')
  // New chat starts over.
  await page.getByText('New chat').click()
  await expect(page.getByTestId('buddy-log')).not.toContainText('hello there')
})

test('hide sends it away; the dot or Cmd+J brings it back', async ({ page }) => {
  await open(page)
  await page.mouse.move(400, 300, { steps: 4 })
  await clickBuddy(page)
  const shown = () => page.evaluate(() => !document.querySelector<HTMLElement>('[data-testid=buddy]')!.hidden)
  await page.getByText('Hide', { exact: true }).click()
  expect(await shown()).toBe(false)
  await expect(page.getByTestId('buddy-call')).toBeVisible()
  await page.reload()
  await page.waitForSelector('body[data-ready=true]')
  expect(await shown()).toBe(false)
  await page.getByTestId('buddy-call').click()
  expect(await shown()).toBe(true)
  await expect(page.getByTestId('buddy-call')).toBeHidden()
  // Cmd+J also brings it back, with the conversation open.
  await clickBuddy(page)
  await page.getByText('Hide', { exact: true }).click()
  await page.keyboard.press('ControlOrMeta+j')
  expect(await shown()).toBe(true)
  await expect(page.getByTestId('buddy-chat')).toBeVisible()
})

test('every command the agent can run works in the tab', async ({ page }) => {
  await open(page)
  const results = await page.evaluate(async () => {
    const app = (window as any).__riff.app
    const c = app.commands
    const a = app.board.create({ type: 'shape', kind: 'rect', x: 100, y: 500, w: 160, h: 90, color: '#1d1d1f', fill: 'none', text: 'A' })
    const b = app.board.create({ type: 'shape', kind: 'rect', x: 400, y: 560, w: 160, h: 90, color: '#1d1d1f', fill: 'none', text: 'B' })
    const inner = app.board.create({ type: 'board', x: 700, y: 500, w: 600, h: 400, text: 'Inner', color: '#0b7cff' })
    const doc = app.board.all().find((i: any) => i.type === 'doc')
    const steps: [string, Record<string, unknown>][] = [
      ['zoom_to_fit', {}], ['zoom_in', {}], ['zoom_out', {}], ['reset_zoom', {}],
      ['select', { ids: [a, b] }], ['zoom_to_selection', {}], ['align', { to: 'top' }], ['distribute', { axis: 'x' }],
      ['style', { color: 'blue', fill: 'tint', dash: 'dashed' }], ['group', {}], ['ungroup', {}], ['lock', {}], ['unlock_all', {}],
      ['bring_to_front', {}], ['send_to_back', {}], ['duplicate', {}], ['delete_selection', {}], ['undo', {}], ['redo', {}],
      ['select_all', {}], ['select', { ids: [] }],
      ['go_to', { ids: [a] }], ['back', {}],
      ['dive', { id: inner }], ['exit', {}], ['dive', { id: inner }], ['exit_to', { id: null }],
      ['fullscreen', { id: inner }], ['exit_fullscreen', {}],
      ['dive', { id: doc.id }], ['type_text', { text: ' Typed by the companion.' }], ['keys', { combo: 'Escape' }],
      ['set_tool', { tool: 'note' }], ['set_tool', { tool: 'select' }],
      ['add_board', {}], ['add_doc', {}], ['keys', { combo: 'Escape' }], ['add_embed', { url: location.origin + '/bench-embed.html' }],
      ['toggle_grid', {}], ['toggle_grid', {}], ['toggle_map', {}], ['toggle_map', {}],
      ['search', { query: 'Inner' }], ['close_search', {}],
      ['bookmark', { name: 'Here' }], ['go_to_bookmark', { name: 'Here' }],
      ['select', { ids: [a] }], ['comment', {}], ['keys', { combo: 'Escape' }],
      ['open_library', {}], ['close_library', {}],
      ['shortcuts', {}], ['shortcuts', {}],
      ['keys', { combo: 'shift+1' }],
      ['pointer', { action: 'click', on: a }], ['pointer', { action: 'right_click', on: a }], ['keys', { combo: 'Escape' }],
    ]
    const out: Record<string, string> = {}
    for (const [name, args] of steps) {
      try {
        await c.run(name, args)
        out[name] = out[name] ?? 'ok'
      } catch (e) {
        out[name] = 'FAILED: ' + (e as Error).message
      }
    }
    const typed = app.readDocMarkdown(doc.id).includes('Typed by the companion')
    return { out, typed, focus: app.state.focus.peek(), selected: [...app.state.selection.peek()] }
  })
  for (const [name, r] of Object.entries(results.out)) expect(r, name).toBe('ok')
  expect(results.typed).toBe(true)
  expect(results.selected).toBeTruthy()
  // The library commands, by name: make, rename, delete.
  const lib = await page.evaluate(async () => {
    const c = (window as any).__riff.app.commands
    const made = await c.run('new_board', { name: 'From the companion' })
    const renamed = await c.run('rename_board', { name: 'From the companion', to: 'Renamed by the companion' })
    const names1 = (await (await fetch('/riff/library')).json()).boards.map((b: any) => b.name)
    await c.run('delete_board', { name: 'Renamed by the companion' })
    const names2 = (await (await fetch('/riff/library')).json()).boards.map((b: any) => b.name)
    return { made: made.name, renamed: renamed.name, names1, names2 }
  })
  expect(lib.made).toBe('From the companion')
  expect(lib.names1).toContain('Renamed by the companion')
  expect(lib.names2).not.toContain('Renamed by the companion')
})

test('keys reach the board while you are typing to the companion', async ({ page }) => {
  await open(page)
  await page.mouse.move(400, 300, { steps: 4 })
  await clickBuddy(page)
  await expect(page.getByTestId('buddy-input')).toBeFocused()
  await page.evaluate(() => (window as any).__riff.app.commands.run('keys', { combo: 'r' }))
  expect(await page.evaluate(() => (window as any).__riff.app.state.tool.peek())).toBe('shape')
  await expect(page.getByTestId('buddy-input')).toBeFocused()
})

test('renaming the open board, and deleting another, answer and keep Undo', async ({ page }) => {
  const name = await open(page)
  await page.evaluate(() => fetch('/riff/library', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'create', name: 'Spare' }) }))
  const r = await page.evaluate((n) => (window as any).__riff.app.commands.run('rename_board', { name: n, to: n + ' renamed' }), name)
  expect(r.ok).toBe(true)
  await page.waitForURL((u) => u.searchParams.get('board') === name + ' renamed')
  const d = await page.evaluate(() => (window as any).__riff.app.commands.run('delete_board', { name: 'Spare' }))
  expect(d.deleted).toBe('Spare')
  await expect(page.locator('.riff-lib-toast')).toContainText('Deleted “Spare”')
  await expect(page.locator('.riff-lib-toast button', { hasText: 'Undo' })).toBeVisible()
})

test('a board that could not be deleted is reported as a failure', async ({ page }) => {
  await open(page)
  await page.evaluate(() => fetch('/riff/library', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'create', name: 'Stuck' }) }))
  // Riff's server refuses the delete.
  await page.route('**/riff/library', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'The disk said no.' }) }) : route.continue(),
  )
  const r = await page.evaluate(() =>
    (window as any).__riff.app.commands.run('delete_board', { name: 'Stuck' }).then(
      () => 'ok',
      (e: Error) => e.message,
    ),
  )
  expect(r).toContain("Couldn't delete")
})
