import { expect, test, type Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Agents connect to the Riff the person already has running (`npm run dev`), each test in its own home. */

const newHome = () => {
  const home = mkdtempSync(join(tmpdir(), 'riff-connect-'))
  return { ...(process.env as Record<string, string>), RIFF_HOME: join(home, 'state'), RIFF_BOARDS: join(home, 'boards'), RIFF_VITE_CACHE: join(home, 'vite') }
}
type Env = ReturnType<typeof newHome>
const randomPort = () => 20000 + Math.floor(Math.random() * 20000)

const startDev = async (env: Env) => {
  const port = randomPort()
  const proc = spawn('node', ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort', '--bypass-lock'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => (output += d))
  const url = `http://localhost:${port}`
  const up = () => fetch(`${url}/riff/info`).then((r) => r.ok, () => false)
  for (let i = 0; !(await up()); i++) {
    if (i < 100 && proc.exitCode === null) await new Promise((r) => setTimeout(r, 100))
    else throw (proc.kill(), new Error(`The dev server did not start (exit code ${proc.exitCode}):\n${output}`))
  }
  return { url, port, stop: () => new Promise<void>((r) => (proc.exitCode !== null || proc.signalCode ? r() : (proc.once('exit', () => r()), proc.kill()))) }
}

const startAgent = async (env: Env, args: string[] = []) => {
  const client = new Client({ name: 'riff-test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command: 'node', args: ['dist-server/riff-mcp.mjs', '--port', String(randomPort()), ...args], env, stderr: 'ignore' }))
  const call = async (name: string, input: Record<string, unknown> = {}) => {
    const r: any = await client.callTool({ name, arguments: input })
    if (r.isError) throw new Error(r.content[0].text)
    return JSON.parse(r.content.find((c: any) => c.type === 'text').text)
  }
  return { call, note: (text: string) => call('apply_ops', { ops: [{ op: 'create', type: 'note', x: 0, y: 0, text }] }), close: () => client.close() }
}
const ready = (page: Page) => page.waitForSelector('body[data-ready=true]')
const texts = (page: Page) => page.evaluate(() => (window as any).__riff.app.board.all().map((i: any) => i.text).filter(Boolean).sort())
const live = (page: Page) => expect(page.locator('.riff-live')).toHaveText(/Live|Agent/, { timeout: 15000 })

test('an agent works on the board already open in the dev server, including one made before boards were shared', async ({ page }) => {
  const env = newHome()
  const dev = await startDev(env)
  const agent = await startAgent(env)
  try {
    // A board from before: kept in the browser only.
    await page.route(dev.url + '/', async (route) => {
      const r = await route.fetch()
      await route.fulfill({ response: r, body: (await r.text()).replace(/<meta name="riff-host"[^>]*>/, '') })
    })
    await page.goto(dev.url)
    await ready(page)
    await expect(page.locator('.riff-live')).toHaveCount(0)
    await page.evaluate(() => {
      const { board } = (window as any).__riff.app
      board.delete(board.ids())
      board.create({ type: 'note', x: 0, y: 0, w: 200, h: 200, text: 'my old note', color: '#fff3a3' })
    })
    await page.waitForTimeout(500)
    await page.unroute(dev.url + '/')

    // The same address, now shared: the board is still there and the agent sees it.
    await page.reload()
    await ready(page)
    await live(page)
    expect(await texts(page)).toEqual(['my old note'])
    await expect.poll(async () => (await agent.call('read_board')).items.map((i: any) => i.text)).toEqual(['my old note'])
    const open = await agent.call('open_board')
    expect(open).toMatchObject({ board: 'default', openViews: 1 })
    expect(open.url).toContain(dev.url)

    await agent.note('from the agent')
    await expect.poll(() => texts(page)).toEqual(['from the agent', 'my old note'])
    await page.evaluate(() => (window as any).__riff.app.state.select([(window as any).__riff.app.board.all().find((i: any) => i.text === 'my old note').id]))
    await expect.poll(async () => (await agent.call('get_view')).selection.map((s: any) => s.text)).toEqual(['my old note'])
  } finally {
    await agent.close()
    await dev.stop()
  }
})

test('two agents on one board both keep their changes, with and without Riff running', async ({ page }) => {
  const env = newHome()
  const a = await startAgent(env)
  const b = await startAgent(env)
  let dev: Awaited<ReturnType<typeof startDev>> | undefined
  try {
    await a.note('a1')
    await b.note('b1')
    await expect.poll(async () => (await a.call('read_board')).count).toBe(2)

    // The person starts Riff themselves: both agents move over to it.
    dev = await startDev(env)
    await page.goto(dev.url)
    await ready(page)
    await live(page)
    await Promise.all([a.note('a2'), b.note('b2')])
    expect((await a.call('open_board')).url).toContain(dev.url)
    await expect.poll(() => texts(page)).toEqual(['a1', 'a2', 'b1', 'b2'])

    // Riff stops; the agents carry on, and the tab catches up when it is back.
    await dev.stop()
    await a.note('a3')
    expect((await b.call('find_items', { text: 'a3' })).count).toBe(1)
  } finally {
    await a.close()
    await b.close()
    await dev?.stop().catch(() => {})
  }
})

test('the agent follows the board the person is using, and can read another but not change it', async ({ page }) => {
  const env = newHome()
  const dev = await startDev(env)
  const agent = await startAgent(env)
  try {
    // Nobody is looking at any board yet: the agent may work on the one it names.
    await agent.call('apply_ops', { board: 'other', ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'x' }] })
    await page.goto(`${dev.url}/?board=plans/2027&live=1`)
    await ready(page)
    await live(page)
    await expect.poll(async () => (await agent.call('read_board')).board).toBe('plans/2027')
    // Now the person is on plans/2027: the other board can be read, not changed.
    expect((await agent.call('read_board', { board: 'other' })).items.map((i: any) => i.text)).toEqual(['x'])
    await expect(agent.call('apply_ops', { board: 'other', ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'y' }] })).rejects.toThrow(/read only for you/)
    await expect(agent.call('read_board', { board: 'nowhere' })).rejects.toThrow(/no board called "nowhere"/)
    expect(await texts(page)).toEqual([])
    expect((await agent.call('list_boards')).boards.map((b: any) => b.name).sort()).toEqual(['other', 'plans/2027'])
  } finally {
    await agent.close()
    await dev.stop()
  }
})

test('websites cannot reach the boards', async () => {
  const env = newHome()
  const dev = await startDev(env)
  const ask = (path: string, headers: Record<string, string>) =>
    new Promise<number>((res) => {
      const r = request({ host: 'localhost', port: dev.port, path, headers }, (m) => (m.resume(), res(m.statusCode!)))
      r.on('upgrade', (_m, s) => (s.destroy(), res(101)))
      r.on('error', () => res(0))
      r.end()
    })
  const ws = { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' }
  try {
    expect(await ask('/riff/info', {})).toBe(200)
    expect(await ask('/riff/info', { origin: 'https://evil.example' })).toBe(403)
    expect(await ask('/riff/info', { host: 'evil.example' })).toBe(403)
    expect(await ask('/riff/sync', { ...ws, origin: dev.url })).toBe(101)
    expect(await ask('/riff/sync', { ...ws, origin: 'https://evil.example' })).toBe(0)
    expect(await ask('/riff/sync', { ...ws, host: 'evil.example', origin: 'http://evil.example' })).toBe(0)
  } finally {
    await dev.stop()
  }
})
