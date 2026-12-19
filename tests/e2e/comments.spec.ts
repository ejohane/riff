import { expect, test, type Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { drag } from './helpers'

/**
 * Comments end to end: the built Riff server, a real browser, and an agent
 * started by the server for each question. The agent here is the stand-in in
 * tests/fixtures (no signed-in Claude Code in CI); it answers from the prompt
 * and picture Riff gives it, so the test sees exactly what arrived.
 */

interface Riff {
  url: string
  home: string
  calls: () => { prompt: string; image: string; resume: string }[]
  stop: () => void
}

const startRiff = async (extraEnv: Record<string, string> = {}): Promise<Riff> => {
  const home = mkdtempSync(join(tmpdir(), 'riff-comments-'))
  const port = 8100 + Math.floor(Math.random() * 800)
  const log = join(home, 'calls.jsonl')
  const child: ChildProcess = spawn('node', ['dist-server/riff.mjs', '--port', String(port)], {
    env: {
      ...process.env,
      RIFF_HOME: home,
      RIFF_BOARDS: join(home, 'boards'),
      RIFF_AGENT: 'command',
      RIFF_AGENT_COMMAND: `node ${resolve('tests/fixtures/stand-in-agent.mjs')}`,
      RIFF_AGENT_NAME: 'Stand-in agent',
      RIFF_AGENT_RESUMES: '1',
      RIFF_STANDIN_LOG: log,
      RIFF_STANDIN_DELAY: '700',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => /running at (\S+)/.test(String(d)) && ok(/running at (\S+)/.exec(String(d))![1])))
  return {
    url,
    home,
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

const open = async (page: Page, riff: Riff, board = 'c' + Math.random().toString(36).slice(2, 8)) => {
  await page.goto(`${riff.url}/?board=${board}`)
  await page.waitForSelector('body[data-ready=true]')
  await expect(page.locator('.riff-live')).toHaveText('Live')
  return board
}

const flowchart = (page: Page) =>
  page.evaluate(() => {
    const app = (window as any).__riff.app
    app.board.delete(app.board.ids())
    const a = app.board.create({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 200, h: 100, color: '#1d1d1f', fill: 'none', text: 'Sign up' })
    const b = app.board.create({ type: 'shape', kind: 'rect', x: 320, y: 0, w: 200, h: 100, color: '#1d1d1f', fill: 'none', text: 'Verified?' })
    app.board.create({ type: 'arrow', start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, startBind: a, endBind: b, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, startHead: 'none', endHead: 'arrow', color: '#1d1d1f', size: 2.5, text: '', x: 0, y: 0, w: 1, h: 1 })
    app.camera.set(app.camera.fitState({ x: -150, y: -200, w: 1000, h: 600 }, 40, 1))
    return { a, b }
  })

const toScreen = (page: Page, x: number, y: number) => page.evaluate(([x, y]) => (window as any).__riff.app.camera.worldToScreen({ x, y }), [x, y])
const bg = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).backgroundColor)

test('comment on an item, the agent answers in the thread, and the conversation carries on', async ({ page }) => {
  const riff = await startRiff()
  try {
    await open(page, riff)
    const ids = await flowchart(page)
    await page.getByTestId('tool-comment').click()
    const p = await toScreen(page, 420, 50)
    await page.mouse.click(p.x, p.y)
    await page.getByTestId('comment-input').fill('Is this step clear?')
    await page.keyboard.press('Enter')

    // The pin turns coral while the agent works, and the thread says so.
    const pin = page.getByTestId('comment-pin')
    await expect(pin).toHaveAttribute('data-state', /waiting|thinking/)
    expect(await bg(page, '[data-testid=comment-pin]')).toMatch(/255, (106|165)/)
    await expect(page.locator('.riff-cstatus')).toContainText('Stand-in agent is looking at this area')

    // The answer lands in the same thread.
    const reply = page.locator('.riff-cmsg-agent')
    await expect(reply).toHaveCount(1, { timeout: 15000 })
    await expect(reply).toContainText('You asked: "Is this step clear?"')
    await expect(reply).toContainText('About: Verified?')
    await expect(reply).toContainText('Nearby: arrow, Sign up')
    await expect(reply).toContainText(/I got a \d+×\d+ picture of the area/)
    await expect(pin).toHaveAttribute('data-state', 'agent')

    // What the agent was given: the comment, a picture, the item in full.
    const first = riff.calls()[0]
    expect(first.prompt).toContain('pinned on this item')
    expect(first.prompt).toContain('"text":"Verified?"')
    expect(first.image).toMatch(/area\.png$/)

    // A follow-up carries the conversation on: only the new message and what changed.
    await page.evaluate((id) => (window as any).__riff.app.board.update(id, { text: 'Email verified?' }), ids.b)
    await page.getByTestId('comment-input').fill('I renamed it, better?')
    await page.keyboard.press('Enter')
    await expect(reply).toHaveCount(2, { timeout: 15000 })
    await expect(reply.nth(1)).toContainText('Follow-up received: "I renamed it, better?". Some items changed')
    const second = riff.calls()[1]
    expect(second.resume).toBeTruthy()
    expect(second.prompt).toContain('Email verified?')
    expect(second.prompt).not.toContain('Is this step clear?')

    // The pin moves with its item, and everything is still there after a reload.
    await page.keyboard.press('Escape')
    await page.evaluate((id) => (window as any).__riff.app.board.update(id, { x: 420, y: 160 }), ids.b)
    await page.waitForTimeout(100)
    const box = await pin.boundingBox() // not open, so not scaled
    const expected = await toScreen(page, 520, 210)
    expect(Math.abs(box!.x - expected.x)).toBeLessThan(4)
    await page.reload()
    await page.waitForSelector('body[data-ready=true]')
    await page.getByTestId('comment-pin').click()
    await expect(page.locator('.riff-cmsg')).toHaveCount(4)
  } finally {
    riff.stop()
  }
})

test('comment on an area inside a nested board: context stops at that board', async ({ page }) => {
  const riff = await startRiff()
  try {
    await open(page, riff)
    const ids = await page.evaluate(() => {
      const app = (window as any).__riff.app
      app.board.delete(app.board.ids())
      const inner = app.board.create({ type: 'board', x: 0, y: 0, w: 1600, h: 1000, text: 'Research', color: '#8e4ec6' })
      app.board.create({ type: 'shape', kind: 'rect', x: 2000, y: 0, w: 200, h: 100, color: '#1d1d1f', fill: 'none', text: 'Outside' })
      app.board.defaultParent = inner
      app.board.create({ type: 'note', x: 100, y: 100, w: 200, h: 200, s: 1, text: 'Users hate passwords', color: '#fff3a3' })
      app.board.create({ type: 'note', x: 340, y: 100, w: 200, h: 200, s: 1, text: 'Magic links convert', color: '#c9f2d6' })
      app.board.create({ type: 'note', x: 1200, y: 700, w: 200, h: 200, s: 1, text: 'Pricing later', color: '#cfe4ff' })
      app.board.defaultParent = null
      app.diveInto(inner)
      return { inner }
    })
    await page.waitForTimeout(600)
    await page.keyboard.press('c')
    const a = await toScreen(page, 80, 80)
    const b = await toScreen(page, 560, 320)
    await drag(page, [a, b])
    await expect(page.locator('.riff-carea')).toBeVisible()
    await page.getByTestId('comment-input').fill('What do these two say together?')
    await page.getByTestId('comment-send').click()
    await expect(page.locator('.riff-cmsg-agent')).toHaveCount(1, { timeout: 15000 })
    await expect(page.locator('.riff-cmsg-agent')).toContainText('About: Users hate passwords, Magic links convert')
    const prompt = riff.calls()[0].prompt
    expect(prompt).toContain('inside "Research"')
    expect(prompt).toContain('Pricing later')
    expect(prompt).not.toContain('Outside')
    const t = await page.evaluate(() => (window as any).__riff.app.comments.store.all()[0])
    expect(t.parentId).toBe(ids.inner)
    expect(t.anchor).toBe('region')

    // Zoomed all the way out the nested board is tiny: its comments hide until you get close.
    await page.keyboard.press('Escape')
    await page.evaluate(() => {
      const app = (window as any).__riff.app
      app.setFocus(null)
      app.camera.set(app.camera.fitState({ x: -20000, y: -20000, w: 40000, h: 40000 }, 0, 1))
    })
    await expect(page.getByTestId('comment-pin')).toBeHidden()
    // The list finds it and takes you there.
    await expect(page.locator('.riff-ccount')).toHaveText('1')
    await page.getByTestId('comments-list').click()
    await page.getByTestId('comment-row').click()
    await expect(page.getByTestId('comment-pin')).toBeVisible({ timeout: 5000 })
    await expect(page.getByTestId('comment-panel')).toContainText('What do these two say together?')
    expect(await page.evaluate(() => (window as any).__riff.app.state.focus.peek())).toBe(ids.inner)
  } finally {
    riff.stop()
  }
})

test('an agent you already have open answers through the Riff tools', async ({ page }) => {
  const riff = await startRiff()
  const transport = new StdioClientTransport({ command: 'node', args: ['dist-server/riff-mcp.mjs'], env: { ...(process.env as Record<string, string>), RIFF_HOME: riff.home }, stderr: 'pipe' })
  const client = new Client({ name: 'riff-test', version: '1.0.0' })
  try {
    const board = await open(page, riff)
    await flowchart(page)
    // Pick "An agent you have open": Riff starts nothing, the comment waits.
    await page.keyboard.press('c')
    const p = await toScreen(page, 100, 50)
    await page.mouse.click(p.x, p.y)
    await page.getByTestId('comment-agent').selectOption('none')
    await page.getByTestId('comment-input').fill('Can my agent see this?')
    await page.keyboard.press('Enter')
    await expect(page.locator('.riff-cstatus')).toContainText('Waiting for your agent')
    await page.waitForTimeout(1200)
    expect(riff.calls()).toHaveLength(0)

    await client.connect(transport)
    const call = async (name: string, args: Record<string, unknown>) => JSON.parse(((await client.callTool({ name, arguments: args })) as any).content[0].text)
    const list = await call('list_comments', { board, include: 'waiting' })
    expect(list.count).toBe(1)
    const c = list.comments[0]
    expect(c.messages[0].text).toBe('Can my agent see this?')
    expect(c.where).toContain('Sign up')
    expect(c.target[0].text).toBe('Sign up')
    await call('reply_comment', { board, id: c.id, text: 'Yes: **Sign up** leads to Verified?', by: 'Claude Code' })
    await expect(page.locator('.riff-cmsg-agent')).toContainText('Sign up leads to Verified?')
    await expect(page.locator('.riff-cmsg-agent strong')).toHaveText('Sign up')
    await expect(page.locator('.riff-cmsg-agent b')).toHaveText('Claude Code')
  } finally {
    await client.close().catch(() => {})
    riff.stop()
  }
})
