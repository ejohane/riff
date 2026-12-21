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
const buddyHome = (page: Page) => page.evaluate(() => (window as any).__riff.app.buddy.home as { x: number; y: number })

/** Click the companion in its corner, as a person would. */
const clickBuddy = async (page: Page) => {
  const p = await buddyHome(page)
  await page.mouse.move(p.x, p.y, { steps: 6 })
  await page.mouse.click(p.x, p.y)
  await expect(page.getByTestId('buddy-chat')).toBeVisible()
}

const say = async (page: Page, text: string) => {
  await page.getByTestId('buddy-input').fill(text)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'thinking')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'idle', null, { timeout: 30_000 })
  return page.evaluate(() => (window as any).__riff.app.buddy.state.messages.at(-1))
}

test('it rests as a button bottom right, just above the map, and stays put while you work', async ({ page }) => {
  await open(page)
  await page.waitForTimeout(300)
  const geo = await page.evaluate(() => {
    const app = (window as any).__riff.app
    const map = document.querySelector('.riff-minimap')!.getBoundingClientRect()
    return { home: app.buddy.home, pos: app.buddy.pos, map: { top: map.top, right: map.right, left: map.left } }
  })
  expect(geo.pos).toEqual(geo.home)
  // Above the map, at its right edge, not on top of it.
  expect(geo.home.y + 22).toBeLessThanOrEqual(geo.map.top)
  expect(geo.home.y).toBeGreaterThan(geo.map.top - 60)
  expect(geo.home.x).toBeGreaterThan(geo.map.right - 40)
  // You move around the board: it doesn't follow, it only looks your way.
  const f0 = await page.evaluate(() => (window as any).__riff.app.buddy.frames)
  await page.mouse.move(200, 200, { steps: 8 })
  await page.mouse.move(700, 450, { steps: 8 })
  await page.waitForTimeout(300)
  expect(await buddyPos(page)).toEqual(geo.home)
  expect(await page.evaluate(() => (window as any).__riff.app.buddy.frames)).toBe(f0)
  // At rest it is a plain button with Riff's coral line: no cursor showing, nothing that reads as a face.
  const dock = page.getByTestId('buddy-hit')
  await expect(dock).toBeVisible()
  expect(await dock.evaluate((d) => getComputedStyle(d).borderRadius)).toBe('12px')
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.riff-buddy-cursor')!).opacity)).toBe('0')
  expect(await page.locator('.riff-buddy-eyes, .riff-buddy-blob').count()).toBe(0)
  // Map put away: it moves down into the corner.
  await page.evaluate(() => (window as any).__riff.app.nav.minimap.toggle(false))
  await page.waitForTimeout(100)
  const corner = await buddyPos(page)
  expect(corner.y).toBeGreaterThan(geo.home.y + 60)
  expect(page.viewportSize()!.width - corner.x).toBeLessThan(50)
  expect(page.viewportSize()!.height - corner.y).toBeLessThan(50)
  await page.evaluate(() => (window as any).__riff.app.nav.minimap.toggle(true))
  await page.waitForTimeout(100)
  expect(await buddyPos(page)).toEqual(geo.home)
})

test('on a phone it sits above the toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 })
  await open(page)
  await page.waitForTimeout(300)
  const r = await page.evaluate(() => {
    const t = document.querySelector('.riff-toolbar')!.getBoundingClientRect()
    return { home: (window as any).__riff.app.buddy.home, top: t.top }
  })
  expect(r.home.y + 17).toBeLessThanOrEqual(r.top)
  expect(r.home.x).toBeGreaterThan(330)
  // The button itself is there, not left at the top left (nothing moved after it was made).
  const b = (await page.getByTestId('buddy-hit').boundingBox())!
  expect(Math.abs(b.x + b.width / 2 - r.home.x)).toBeLessThan(1)
  expect(Math.abs(b.y + b.height / 2 - r.home.y)).toBeLessThan(1)
})

test('out working it is a coral cursor that takes no clicks, then it goes back to its button', async ({ page }) => {
  await open(page)
  const { id, at } = await page.evaluate(() => {
    const app = (window as any).__riff.app
    const at = { x: 500, y: 330 }
    const w = app.buddy.toWorld(at)
    const id = app.board.create({ type: 'shape', kind: 'rect', x: w.x - 60, y: w.y - 40, w: 120, h: 80, color: '#1d1d1f', fill: 'tint', text: 'Under' })
    // The agent points right at the middle of it and stays a moment.
    void app.buddy.act(at, 'This one', () => new Promise((r) => setTimeout(r, 800)))
    return { id, at }
  })
  await page.waitForFunction(({ x, y }) => {
    const p = (window as any).__riff.app.buddy.pos
    return Math.hypot(p.x - x, p.y - y) < 1
  }, at)
  expect(await page.evaluate(() => (window as any).__riff.app.buddy.mode)).toBe('away')
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.riff-buddy-cursor')!).opacity)).toBe('1')
  await expect(page.getByTestId('buddy-say')).toHaveText('This one')
  // Your click goes to the shape under it, not to the companion.
  await page.mouse.click(at.x, at.y)
  await expect(page.getByTestId('buddy-chat')).toBeHidden()
  expect(await page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()])).toEqual([id])
  // Done: back home, a blob again.
  await page.waitForFunction(() => (window as any).__riff.app.buddy.mode === 'home', null, { timeout: 5000 })
  expect(await buddyPos(page)).toEqual(await buddyHome(page))
})

test('it stays home over the library, and Cmd+J opens the conversation', async ({ page }) => {
  await open(page)
  const home = await buddyHome(page)
  await page.keyboard.press('ControlOrMeta+o')
  await expect(page.locator('.riff-lib')).toBeVisible()
  await page.mouse.move(640, 420, { steps: 10 })
  expect(await buddyPos(page)).toEqual(home)
  // Drawn above the library.
  const z = await page.evaluate(() => [getComputedStyle(document.querySelector('.riff-buddy')!).zIndex, getComputedStyle(document.querySelector('.riff-lib')!).zIndex])
  expect(Number(z[0])).toBeGreaterThan(Number(z[1]))
  await page.keyboard.press('ControlOrMeta+j')
  await expect(page.getByTestId('buddy-chat')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('buddy-chat')).toBeHidden()
  // The button opens the conversation, and clicking it again puts it away.
  await page.keyboard.press('Escape')
  await page.getByTestId('buddy-hit').click()
  await expect(page.getByTestId('buddy-chat')).toBeVisible()
  await page.getByTestId('buddy-hit').click()
  await expect(page.getByTestId('buddy-chat')).toBeHidden()
})

test('ask from the Cmd+K palette: the question carries over to the companion in its corner', async ({ page }) => {
  await open(page)
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByTestId('finder')).toBeVisible()
  // Empty, the palette offers it.
  await expect(page.getByTestId('finder-ask')).toContainText('Ask the agent')
  await page.getByTestId('finder-input').fill('make a flowchart of the steps')
  await expect(page.getByTestId('finder-ask')).toContainText('Ask the agent: “make a flowchart of the steps”')
  // Nothing on the board matches, so Enter asks.
  await expect(page.getByTestId('finder-ask')).toHaveClass(/active/)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('finder')).toBeHidden()
  // The words float down into it, then the conversation opens there with them in it.
  await expect(page.getByTestId('buddy-handoff')).toBeVisible()
  await expect(page.getByTestId('buddy-chat')).toBeVisible()
  await expect(page.getByTestId('buddy-handoff')).toHaveCount(0)
  await expect(page.getByTestId('buddy-log')).toContainText('make a flowchart of the steps')
  const box = await page.getByTestId('buddy-chat').boundingBox()
  const home = await buddyHome(page)
  expect(box!.x + box!.width).toBeGreaterThan(home.x)
  expect(box!.y + box!.height).toBeLessThan(home.y)
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'idle', null, { timeout: 30_000 })
  await expect(page.getByTestId('buddy-log')).toContainText('Made 5 items on the board')
  // Cmd+Enter asks even when the board has matches.
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByTestId('finder-input').fill('Idea')
  await expect(page.getByTestId('finder-ask')).not.toHaveClass(/active/)
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.getByTestId('buddy-chat')).toBeVisible()
  await expect(page.getByTestId('buddy-log')).toContainText('Idea')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'idle', null, { timeout: 30_000 })
  expect(riff.calls().filter((c) => 'said' in c).map((c) => c.said).slice(-2)).toEqual(['make a flowchart of the steps', 'Idea'])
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

test('inside a nested board, what the agent makes belongs to that board, which grows to hold it', async ({ page }) => {
  await open(page)
  const nb = await page.evaluate(() => {
    const app = (window as any).__riff.app
    return app.board.create({ type: 'board', x: 0, y: 0, w: 600, h: 380, s: 1, text: 'Agentic Platform Designs', color: '#0b7cff' }) as string
  })
  await page.evaluate((id) => (window as any).__riff.app.diveInto(id), nb)
  await page.waitForTimeout(700)
  const before = await page.evaluate((id) => ({ ...(window as any).__riff.app.board.get(id) }), nb)
  await page.mouse.move(400, 300, { steps: 4 })
  await clickBuddy(page)
  await say(page, 'make a flowchart of the steps')
  const made = await page.evaluate(() => {
    const b = (window as any).__riff.app.board
    return b.all().filter((i: any) => i.type === 'shape' || i.type === 'arrow').map((i: any) => ({ parentId: i.parentId ?? null, x: i.x, y: i.y, w: i.w, h: i.h }))
  })
  expect(made).toHaveLength(5)
  for (const m of made) expect(m.parentId).toBe(nb)
  const after = await page.evaluate((id) => ({ ...(window as any).__riff.app.board.get(id) }), nb)
  // It grew to hold them all.
  expect(after.w * after.h).toBeGreaterThan(before.w * before.h)
  for (const m of made) {
    expect(m.x).toBeGreaterThanOrEqual(after.x)
    expect(m.y).toBeGreaterThanOrEqual(after.y)
    expect(m.x + m.w).toBeLessThanOrEqual(after.x + after.w)
    expect(m.y + m.h).toBeLessThanOrEqual(after.y + after.h)
  }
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

/** Where the open conversation is, and which of Riff's bars it covers. */
const chatCovers = (page: Page) =>
  page.evaluate(() => {
    const box = (e: Element) => e.getBoundingClientRect()
    const chat = box(document.querySelector('[data-testid=buddy-chat]')!)
    const covered: string[] = []
    for (const sel of ['.riff-topbar', '.riff-boardchip', '.riff-live', '.riff-minimap', '.riff-toolbar', '.riff-buddy-dock']) {
      const e = document.querySelector(sel)
      if (!e) continue
      const b = box(e)
      if (!b.width || !b.height) continue
      if (chat.left < b.right && chat.right > b.left && chat.top < b.bottom && chat.bottom > b.top) covered.push(sel)
    }
    return { covered, top: chat.top, bottom: chat.bottom, left: chat.left, right: chat.right, height: chat.height }
  })

/** A board much taller than wide (the map grows to its tallest) and a long conversation (the chat grows to its tallest). */
const tallBoardLongChat = async (page: Page) => {
  await page.evaluate(() => {
    const app = (window as any).__riff.app
    app.board.createMany(Array.from({ length: 12 }, (_, i) => ({ type: 'note', x: 0, y: i * 400, w: 200, h: 200, text: 'Step ' + (i + 1), parent: null })))
    const bd = app.buddy
    const messages = []
    for (let i = 0; i < 8; i++) {
      messages.push({ id: 'p' + i, who: 'person', text: 'Can you tidy the steps on the left and line them up?', at: Date.now() })
      messages.push({ id: 'a' + i, who: 'agent', text: 'Done. I lined up the twelve steps in one column and spaced them evenly, then grouped the related ones.', at: Date.now() })
    }
    bd.state = { ...bd.state, messages }
    bd.render()
  })
  await page.waitForTimeout(250)
}

for (const vp of [
  { width: 1400, height: 860 },
  { width: 1280, height: 640 },
  { width: 1280, height: 560 },
  { width: 1200, height: 480 },
  { width: 390, height: 760 },
]) {
  test(`the open chat never covers the top bar, the map or the toolbar (${vp.width}x${vp.height}, tall map, long chat)`, async ({ page }) => {
    await page.setViewportSize(vp)
    await open(page)
    await page.waitForTimeout(300)
    await clickBuddy(page)
    await tallBoardLongChat(page)
    const g = await chatCovers(page)
    expect(g.covered).toEqual([])
    expect(g.top).toBeGreaterThanOrEqual(0)
    expect(g.bottom).toBeLessThanOrEqual(vp.height)
    // Still a usable conversation: the box to type in shows in full.
    const input = (await page.getByTestId('buddy-input').boundingBox())!
    expect(input.y).toBeGreaterThanOrEqual(g.top)
    expect(input.y + input.height).toBeLessThanOrEqual(g.bottom)
  })
}

test('the chat moves out of the way when the map grows while it is open', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 })
  await open(page)
  await page.waitForTimeout(300)
  await clickBuddy(page)
  const mapBefore = await page.evaluate(() => (window as any).__riff.app.nav.minimap.H)
  await tallBoardLongChat(page)
  await page.waitForTimeout(300)
  expect(await page.evaluate(() => (window as any).__riff.app.nav.minimap.H)).toBeGreaterThan(mapBefore)
  expect((await chatCovers(page)).covered).toEqual([])
})

for (const long of [false, true]) {
  test(`typing a long message keeps the box and send button on screen (${long ? 'long' : 'short'} chat)`, async ({ page }) => {
    const vp = { width: 1280, height: 720 }
    await page.setViewportSize(vp)
    await open(page)
    await page.waitForTimeout(300)
    await clickBuddy(page)
    if (long) await tallBoardLongChat(page)
    // Reading the newest message, as after a reply.
    await page.getByTestId('buddy-log').evaluate((e) => (e.scrollTop = e.scrollHeight))
    await page.waitForTimeout(300)
    const before = await chatCovers(page)
    const input = page.getByTestId('buddy-input')
    await input.click()
    for (let i = 0; i < 9; i++) {
      await page.keyboard.type('Agentic Platform: establish and integrate the shared architecture needed to build and run agents.')
      await page.keyboard.press('Shift+Enter')
    }
    await page.waitForTimeout(100)
    const g = await chatCovers(page)
    expect(g.covered).toEqual([])
    // It grew upward: the bottom stayed put, the top moved up.
    expect(Math.abs(g.bottom - before.bottom)).toBeLessThanOrEqual(1)
    expect(g.top).toBeGreaterThanOrEqual(0)
    expect(g.bottom).toBeLessThanOrEqual(vp.height)
    const box = (await input.boundingBox())!
    const send = (await page.getByTestId('buddy-send').boundingBox())!
    expect(box.height).toBeGreaterThan(100)
    for (const b of [box, send]) {
      expect(b.y).toBeGreaterThanOrEqual(g.top)
      expect(b.y + b.height).toBeLessThanOrEqual(g.bottom)
    }
    // The newest message still shows above the box.
    if (long) {
      const log = await page.getByTestId('buddy-log').evaluate((e) => e.scrollHeight - e.scrollTop - e.clientHeight)
      expect(log).toBeLessThan(2)
    }
    // Sending shrinks the box and the chat settles back.
    await page.keyboard.press('Enter')
    await page.waitForTimeout(100)
    expect((await input.boundingBox())!.height).toBeLessThan(60)
    expect((await chatCovers(page)).bottom).toBeLessThanOrEqual(vp.height)
  })
}
