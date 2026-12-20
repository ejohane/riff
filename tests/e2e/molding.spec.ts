/**
 * Molding Riff from an agent: the ~/.riff tools in riff-mcp, and comments on
 * Riff's own interface that an agent answers by changing ~/.riff.
 */
import { expect, test, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { notReloaded, open, startDev, status, type Dev } from './riffHome'

test.describe('the ~/.riff tools', () => {
  let dev: Dev
  test.beforeEach(async () => {
    dev = await startDev()
  })
  test.afterEach(async () => {
    await dev.stop()
  })

  test('an agent reads the folder, writes files, hears what Riff made of them, and can go back', async ({ page }) => {
    await open(page, dev)
    const first = await dev.tool('read_riff_folder')
    expect(first.files).toContain('README.md')
    expect((await dev.tool('read_riff_folder', { path: 'README.md' })).text).toContain('write_riff_file')

    // Only Riff's own files, and only well-formed settings.
    await expect(dev.tool('write_riff_file', { path: '../evil.js', text: 'x' })).rejects.toThrow(/Agents can write settings.json/)
    await expect(dev.tool('write_riff_file', { path: 'hosts/x.json', text: '{}' })).rejects.toThrow(/Agents can write/)
    await expect(dev.tool('read_riff_folder', { path: 'agent.json' })).rejects.toThrow(/Agents can read/)
    await expect(dev.tool('write_riff_file', { path: 'settings.json', text: '{ theme: dark' })).rejects.toThrow(/must be JSON/)
    expect(existsSync(join(dev.home, 'settings.json'))).toBe(false)

    // Settings: applied, and problems come back to the agent.
    let r = await dev.tool('write_riff_file', { path: 'settings.json', text: '{ "theme": "dark", "toolbar": "sideways" }', note: 'dark theme' })
    expect(r.riff.settingsProblems.join(' ')).toMatch(/toolbar/)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    // A compile error and a load error each come back with the reason.
    r = await dev.tool('write_riff_file', { path: 'extensions/broken.ts', text: 'export default function (riff) { riff.addCommand({ id: "x", label: "X", run() { } }' })
    expect(r.compileError).toMatch(/Expected/)
    r = await dev.tool('write_riff_file', { path: 'extensions/broken.ts', text: 'export default function (riff) { riff.nope() }' })
    expect(r.riff.extension).toMatchObject({ name: 'broken.ts', state: 'failed', error: expect.stringMatching(/nope/) })
    r = await dev.tool('write_riff_file', { path: 'extensions/broken.ts', remove: true })
    expect(r.done).toBe('removed extensions/broken.ts')

    // A command with a toolbar button, and CSS for Riff itself.
    r = await dev.tool('write_riff_file', {
      path: 'extensions/hello.js',
      text: "export default function (riff) { riff.addCommand({ id: 'hello', label: 'Say hello', button: '👋', run: () => riff.notify('Hello from a button') }) }",
      note: 'hello button',
    })
    expect(r.riff.extension).toMatchObject({ name: 'hello.js', state: 'on' })
    await page.getByTestId('your-hello').click()
    await expect(page.getByTestId('notices')).toContainText('Hello from a button')
    // The companion can run it too.
    await page.evaluate(() => document.querySelectorAll('.riff-notice').forEach((n) => n.remove()))
    expect(await dev.tool('use_app', { board: 'mold', command: 'run_command', args: { id: 'hello' } })).toMatchObject({ ran: 'hello', fromExtension: true })
    await expect(page.getByTestId('notices')).toContainText('Hello from a button')
    await expect(dev.tool('use_app', { board: 'mold', command: 'run_command', args: { id: 'nope' } })).rejects.toThrow(/No command "nope"/)
    r = await dev.tool('write_riff_file', { path: 'style.css', text: '[data-testid="tool-highlight"] { display: none }', note: 'hide the highlighter' })
    await expect(page.getByTestId('tool-highlight')).toBeHidden()

    // style.css has the last word over an extension's addStyle, also after the extension reloads.
    const color = () => page.getByTestId('tool-draw').evaluate((e) => getComputedStyle(e).getPropertyValue('--probe').trim())
    await dev.tool('write_riff_file', { path: 'style.css', text: '[data-testid="tool-highlight"] { display: none }\n[data-testid="tool-draw"] { --probe: user }' })
    await dev.tool('write_riff_file', { path: 'extensions/red.js', text: "export default function (riff) { riff.addStyle('[data-testid=\"tool-draw\"] { --probe: ext1 }') }" })
    await expect.poll(color).toBe('user')
    await dev.tool('write_riff_file', { path: 'extensions/red.js', text: "export default function (riff) { riff.addStyle('[data-testid=\"tool-draw\"] { --probe: ext2 }') }" })
    await expect.poll(() => status(page)).toEqual({ 'hello.js': 'on', 'red.js': 'on' })
    expect(await color()).toBe('user')
    await dev.tool('write_riff_file', { path: 'extensions/red.js', remove: true })
    await dev.tool('write_riff_file', { path: 'style.css', text: '[data-testid="tool-highlight"] { display: none }', note: 'hide the highlighter' })

    // Recorded with the agent's notes; going back undoes it.
    await expect.poll(async () => (await dev.tool('riff_folder_history')).history.map((h: any) => h.message).join('\n')).toContain('Agent added style.css: hide the highlighter')
    const h = (await dev.tool('riff_folder_history')).history
    const before = h.find((x: any) => x.message.startsWith('Agent added style.css'))
    const idx = h.indexOf(before)
    await dev.tool('riff_folder_history', { restore: h[idx + 1].id })
    await expect(page.getByTestId('tool-highlight')).toBeVisible()
    await expect(page.getByTestId('your-hello')).toBeVisible()
    expect(await notReloaded(page)).toBe(true)
    expect(await status(page)).toEqual({ 'hello.js': 'on' })
  })
})

// ------------------------------------------------------------ comments on Riff itself

interface Riff {
  url: string
  home: string
  calls: () => { prompt: string }[]
  stop: () => void
}

const startRiff = async (): Promise<Riff> => {
  const root = mkdtempSync(join(tmpdir(), 'riff-molding-'))
  const home = join(root, '.riff')
  const log = join(root, 'calls.jsonl')
  const port = 9100 + Math.floor(Math.random() * 800)
  const child: ChildProcess = spawn('node', ['dist-server/riff.mjs', '--port', String(port)], {
    env: {
      ...process.env,
      RIFF_HOME: home,
      RIFF_BOARDS: join(root, 'boards'),
      RIFF_AGENT: 'command',
      RIFF_AGENT_COMMAND: `node ${resolve('tests/fixtures/stand-in-molder.mjs')}`,
      RIFF_AGENT_NAME: 'Stand-in agent',
      RIFF_AGENT_TOOLS: '1',
      RIFF_STANDIN_LOG: log,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => /running at (\S+)/.test(String(d)) && ok(/running at (\S+)/.exec(String(d))![1])))
  return {
    url,
    home,
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []),
    stop: () => child.kill(),
  }
}

const ask = async (page: Page, target: string, text: string) => {
  await page.keyboard.press('c')
  const el = page.locator(target)
  await el.hover()
  await expect(page.locator('.riff-cui-hover')).toBeVisible()
  await el.click()
  await expect(page.getByTestId('comment-panel')).toContainText("Riff's")
  await page.getByTestId('comment-input').fill(text)
  await page.keyboard.press('Enter')
}
const lastReply = (page: Page) => page.locator('.riff-cmsg-agent .riff-cmsg-body').last()

test('comment on Riff itself: the agent changes ~/.riff and Riff changes in place', async ({ page }) => {
  const riff = await startRiff()
  try {
    await page.goto(`${riff.url}/?board=molding`)
    await page.waitForSelector('body[data-ready=true]')
    await page.evaluate(() => ((window as any).__noReload = true))

    // 1. Hide a button: a click on it with the comment tool comments on it instead of pressing it.
    await ask(page, '[data-testid="tool-highlight"]', 'Hide this, I never use it')
    expect(await page.evaluate(() => (window as any).__riff.app.state.tool.peek())).toBe('select')
    await expect(page.getByTestId('comment-panel')).toContainText("Riff's toolbar · Highlighter")
    await expect(lastReply(page)).toContainText('Riff applied it', { timeout: 20_000 })
    await expect(page.getByTestId('tool-highlight')).toBeHidden()
    const prompt = riff.calls()[0].prompt
    expect(prompt).toContain("comment on Riff's own interface")
    expect(prompt).toContain('selector [data-testid="tool-highlight"]')
    expect(readFileSync(join(riff.home, 'style.css'), 'utf8')).toContain('[data-testid="tool-highlight"] { display: none !important; }')
    await page.getByTestId('comment-close').click()

    // 2. Move the toolbar.
    await ask(page, '[data-testid="tool-draw"]', 'Put this toolbar on the left')
    await expect(lastReply(page)).toContainText('Moved the toolbar to the left', { timeout: 20_000 })
    await expect(page.locator('html')).toHaveAttribute('data-toolbar', 'left')
    await page.getByTestId('comment-close').click()

    // 3. A new button that does something.
    await page.evaluate(() => {
      const app = (window as any).__riff.app
      app.board.delete(app.board.ids())
      for (let i = 0; i < 5; i++) app.board.create({ type: 'note', x: 37 * i * i, y: 90 * (i % 3), w: 160, h: 160, text: `idea ${i}`, color: '#fff3a3' })
      app.zoomToFit()
    })
    await ask(page, '.riff-topbar [data-testid="zoom-fit"]', 'Add a button that tidies my notes into a grid')
    await expect(lastReply(page)).toContainText('Tidy notes', { timeout: 20_000 })
    await page.getByTestId('comment-close').click()
    await page.getByTestId('your-tidy-notes').click()
    await expect(page.getByTestId('notices')).toContainText('Tidied 5 notes')
    const xs = await page.evaluate(() => (window as any).__riff.app.board.all().filter((i: any) => i.type === 'note').map((n: any) => Math.round(n.x)))
    expect(new Set(xs).size).toBe(3)

    // Every change is in the folder's history, in the agent's words; the page never reloaded.
    const git = (await (await page.request.get(`${riff.url}/riff/home/history`)).json()).entries.map((e: any) => e.message)
    expect(git.slice(0, 3)).toEqual([
      'Agent added extensions/tidy-notes.js: toolbar button that tidies notes into a grid',
      'Agent added settings.json: toolbar on the left',
      'Agent added style.css: hide [data-testid="tool-highlight"]',
    ])
    expect(await page.evaluate(() => (window as any).__noReload)).toBe(true)

    // After a reload the hidden button's thread can still be opened and read.
    await page.reload()
    await page.waitForSelector('body[data-ready=true]')
    await page.getByTestId('comments-list').click()
    await page.getByTestId('comment-row').filter({ hasText: 'Highlighter' }).click()
    await expect(page.getByTestId('comment-panel')).toBeVisible()
    await expect(page.getByTestId('comment-panel')).toContainText('Hid it')
    await page.getByTestId('comment-close').click()

    // The comments are listed under Riff's own parts.
    await page.getByTestId('comments-list').click()
    await expect(page.getByTestId('comment-row').filter({ hasText: "Riff's toolbar · Highlighter" })).toBeVisible()
  } finally {
    riff.stop()
  }
})
