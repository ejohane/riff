/**
 * Riff molded from ~/.riff: settings and extensions as files, applied live,
 * with safe mode, automatic switch-off and a history. Each test runs its own
 * dev server with its own ~/.riff (RIFF_HOME) and boards folder.
 */
import { expect, test, type Page } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const startDev = async () => {
  const root = mkdtempSync(join(tmpdir(), 'riff-mold-'))
  const home = join(root, 'riff-home')
  const env = { ...(process.env as Record<string, string>), RIFF_HOME: home, RIFF_BOARDS: join(root, 'boards'), RIFF_VITE_CACHE: join(root, 'vite') }
  const port = 20000 + Math.floor(Math.random() * 20000)
  const proc = spawn('node', ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort', '--bypass-lock'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const s of [proc.stdout, proc.stderr]) s.on('data', (d) => (output += d))
  const url = `http://localhost:${port}`
  const up = () => fetch(`${url}/riff/info`).then((r) => r.ok, () => false)
  for (let i = 0; !(await up()); i++) {
    if (i < 100 && proc.exitCode === null) await new Promise((r) => setTimeout(r, 100))
    else throw (proc.kill(), new Error(`The dev server did not start (exit code ${proc.exitCode}):\n${output}`))
  }
  const write = (file: string, text: string) => {
    mkdirSync(join(home, file, '..'), { recursive: true })
    writeFileSync(join(home, file), text)
  }
  return { url, home, write, stop: () => new Promise<void>((r) => (proc.exitCode !== null || proc.signalCode ? r() : (proc.once('exit', () => r()), proc.kill()))) }
}
type Dev = Awaited<ReturnType<typeof startDev>>

const open = async (page: Page, dev: Dev, query = '') => {
  await page.goto(`${dev.url}/?board=mold${query}`)
  await page.waitForFunction(() => document.body.dataset.ready === 'true')
  // Marks this page: if Riff reloaded it, the mark would be gone.
  await page.evaluate(() => ((window as any).__noReload = true))
}
const status = (page: Page) => page.evaluate(() => Object.fromEntries([...(window as any).__riff.app.mold.status.values()].map((s: any) => [s.name, s.state])))
const notReloaded = (page: Page) => page.evaluate(() => (window as any).__noReload === true)
const addNotes = (page: Page, n: number) =>
  page.evaluate((n) => {
    const app = (window as any).__riff.app
    for (let i = 0; i < n; i++) app.board.create({ type: 'note', x: 40 * i, y: 30 * i, w: 200, h: 200, text: `note ${i}`, color: '#fff3a3' })
  }, n)
const notePositions = (page: Page) =>
  page.evaluate(() =>
    (window as any).__riff.app.board
      .all()
      .filter((i: any) => i.type === 'note' && i.text.startsWith('note '))
      .sort((a: any, b: any) => a.text.localeCompare(b.text))
      .map((i: any) => [i.x, i.y]),
  )

const GRID = (label = 'Lay out notes in a grid') => `export default function (riff: any) {
  riff.addCommand({
    id: 'grid-notes',
    label: '${label}',
    keys: 'Mod+Shift+K',
    run() {
      const notes = riff.items().filter((i: any) => i.type === 'note' && i.text.startsWith('note ')).sort((a: any, b: any) => a.text.localeCompare(b.text))
      notes.forEach((n: any, i: number) => riff.update(n.id, { x: (i % 2) * 300, y: Math.floor(i / 2) * 300 }))
      riff.notify('Laid out ' + notes.length + ' notes')
    },
  })
}
`

let dev: Dev
test.beforeEach(async () => {
  dev = await startDev()
})
test.afterEach(async () => {
  await dev.stop()
})

test('settings.json applies the moment it is saved: theme, toolbar side, colours, defaults', async ({ page }) => {
  await open(page, dev)
  const html = page.locator('html')
  await expect(html).not.toHaveAttribute('data-theme', 'dark')
  const barBox = async () => (await page.locator('.riff-toolbar').boundingBox())!

  expect((await barBox()).y).toBeGreaterThan(600)
  dev.write('settings.json', JSON.stringify({ theme: 'dark', toolbar: 'left', colors: { accent: '#ff6b4a' }, defaults: { color: '#2fa84f', shape: 'ellipse' } }))
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(html).toHaveAttribute('data-toolbar', 'left')
  await expect.poll(async () => (await barBox()).x).toBeLessThan(30)
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())).toBe('#ff6b4a')
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(22, 22, 24)')
  expect(await page.evaluate(() => [(window as any).__riff.app.state.color.peek(), (window as any).__riff.app.state.shapeKind.peek()])).toEqual(['#2fa84f', 'ellipse'])
  await expect(page.getByTestId('notice-info').filter({ hasText: 'Settings updated' })).toBeVisible()

  // A mistake is named, and the rest still applies.
  dev.write('settings.json', JSON.stringify({ theme: 'light', toolbar: 'sideways' }))
  await expect(page.getByTestId('notice-warn')).toContainText('toolbar should be one of "bottom", "top", "left", "right", not "sideways"')
  await expect(html).not.toHaveAttribute('data-theme', 'dark')
  // Removing the file puts everything back.
  dev.write('settings.json', '')
  await expect(html).not.toHaveAttribute('data-toolbar')
  await expect(page.getByTestId('notice-warn')).toHaveCount(0)
  expect(await notReloaded(page)).toBe(true)
})

test('an extension adds a command: in the menu, on its key, in search and the shortcut sheet, reloaded live', async ({ page }) => {
  await open(page, dev)
  await addNotes(page, 4)
  const before = await notePositions(page)
  dev.write('extensions/grid.ts', GRID())
  await expect.poll(() => status(page)).toEqual({ 'grid.ts': 'on' })
  await expect(page.getByTestId('notice-info').filter({ hasText: 'Loaded grid.ts' })).toBeVisible()

  // Its key.
  await page.locator('.riff-viewport').click({ position: { x: 1300, y: 120 } })
  await page.keyboard.press('ControlOrMeta+Shift+K')
  await expect.poll(() => notePositions(page)).toEqual([
    [0, 0],
    [300, 0],
    [0, 300],
    [300, 300],
  ])
  await expect(page.getByTestId('notice-info').filter({ hasText: 'Laid out 4 notes' })).toBeVisible()
  // One undo step takes the whole command back.
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => notePositions(page)).toEqual(before)

  // The right-click menu.
  await page.locator('.riff-viewport').click({ button: 'right', position: { x: 1300, y: 120 } })
  await expect(page.getByTestId('menu-ext-grid-notes')).toContainText('Lay out notes in a grid')
  await page.getByTestId('menu-ext-grid-notes').click()
  await expect.poll(() => notePositions(page)).not.toEqual(before)
  await page.keyboard.press('ControlOrMeta+z')

  // Search.
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByTestId('finder-input').fill('lay out')
  await expect(page.getByTestId('finder-command')).toContainText('Lay out notes in a grid')
  await page.keyboard.press('Escape')

  // The file changes: the new label is there, no reload.
  dev.write('extensions/grid.ts', GRID('Tidy notes into a grid'))
  await expect(page.getByTestId('notice-info').filter({ hasText: 'Reloaded grid.ts' })).toBeVisible()
  await page.locator('.riff-viewport').click({ button: 'right', position: { x: 1300, y: 120 } })
  await expect(page.getByTestId('menu-ext-grid-notes')).toContainText('Tidy notes into a grid')
  await page.keyboard.press('Escape')

  // The shortcut sheet lists it under yours.
  await page.keyboard.press('?')
  await expect(page.getByTestId('shortcuts-yours')).toContainText('Tidy notes into a grid')
  await page.keyboard.press('Escape')

  // settings.json can rebind it, and bind built-in commands and tools.
  dev.write('settings.json', JSON.stringify({ shortcuts: { 'Alt+G': 'grid-notes', 'Mod+Shift+X': 'tool:eraser' } }))
  await expect(page.getByTestId('notice-info').filter({ hasText: 'Settings updated' })).toBeVisible()
  await page.keyboard.press('Alt+g')
  await expect.poll(() => notePositions(page)).not.toEqual(before)
  await page.keyboard.press('ControlOrMeta+Shift+x')
  expect(await page.evaluate(() => (window as any).__riff.app.state.tool.peek())).toBe('eraser')

  // Switched off in settings.json: the command goes away.
  dev.write('settings.json', JSON.stringify({ disabled: ['grid.ts'] }))
  await expect.poll(() => status(page)).toEqual({ 'grid.ts': 'off' })
  await page.locator('.riff-viewport').click({ button: 'right', position: { x: 1300, y: 120 } })
  await expect(page.locator('.riff-menu')).toBeVisible()
  await expect(page.getByTestId('menu-ext-grid-notes')).toHaveCount(0)
  expect(await notReloaded(page)).toBe(true)
})

test('a broken extension is switched off and named; the others keep working; fixing the file brings it back', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await open(page, dev)
  dev.write('extensions/grid.ts', GRID())
  dev.write('extensions/broken.js', `export default function (riff) { riff.addCommand({ id: 'half', label: 'Half done', run() {} }); throw new Error('boom on purpose') }`)
  dev.write('extensions/typo.ts', `export default function (riff: any) {\n  riff.addCommand({ id: 'typo', label: 'Typo' \n}`)
  await expect.poll(() => status(page)).toEqual({ 'broken.js': 'failed', 'grid.ts': 'on', 'typo.ts': 'failed' })
  await expect(page.getByTestId('notice-error').filter({ hasText: 'broken.js failed and is switched off: boom on purpose' })).toBeVisible()
  await expect(page.getByTestId('notice-error').filter({ hasText: /typo.ts failed and is switched off: .*line 3/ })).toBeVisible()
  // Nothing from the broken one is left behind.
  await page.locator('.riff-viewport').click({ button: 'right', position: { x: 1300, y: 120 } })
  await expect(page.getByTestId('menu-ext-grid-notes')).toBeVisible()
  await expect(page.getByTestId('menu-ext-half')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // An error later on, from a timer: the extension that threw it is switched off.
  dev.write('extensions/broken.js', `export default function (riff) { setTimeout(() => { throw new Error('late boom') }, 50) }`)
  await expect(page.getByTestId('notice-error').filter({ hasText: 'broken.js failed and is switched off: late boom' })).toBeVisible()
  expect(await status(page)).toMatchObject({ 'broken.js': 'failed' })

  // A fix brings it back.
  dev.write('extensions/typo.ts', `export default function (riff: any) {\n  riff.addCommand({ id: 'typo', label: 'Typo fixed', run() {} })\n}`)
  await expect.poll(() => status(page)).toMatchObject({ 'typo.ts': 'on', 'grid.ts': 'on' })
  await expect(page.getByTestId('notice-error').filter({ hasText: 'typo.ts' })).toHaveCount(0)
  // Deleting the broken file clears its notice too.
  rmSync(join(dev.home, 'extensions', 'broken.js'))
  await expect(page.getByTestId('notice-error').filter({ hasText: 'broken.js' })).toHaveCount(0)
  expect(await status(page)).toEqual({ 'grid.ts': 'on', 'typo.ts': 'on' })
  expect(await notReloaded(page)).toBe(true)
  expect(errors.filter((e) => !/late boom/.test(e))).toEqual([])
})

test('safe mode opens Riff with the folder switched off', async ({ page }) => {
  dev.write('settings.json', JSON.stringify({ theme: 'dark' }))
  dev.write('extensions/grid.ts', GRID())
  await open(page, dev)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect.poll(() => status(page)).toEqual({ 'grid.ts': 'on' })

  await open(page, dev, '&safe')
  await expect(page.getByTestId('notice-warn')).toContainText('Safe mode')
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark')
  expect(await status(page)).toEqual({})
  await page.locator('.riff-viewport').click({ button: 'right', position: { x: 1300, y: 120 } })
  await expect(page.getByTestId('menu-ext-grid-notes')).toHaveCount(0)
  await page.keyboard.press('Escape')

  await page.getByTestId('notice-warn').getByText('Turn them back on').click()
  await page.waitForFunction(() => document.body.dataset.ready === 'true')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

test('the history lists every change and goes back to any of them', async ({ page }) => {
  await open(page, dev)
  dev.write('settings.json', JSON.stringify({ theme: 'dark' }))
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.waitForTimeout(1000)
  dev.write('extensions/grid.ts', GRID())
  await expect.poll(() => status(page)).toEqual({ 'grid.ts': 'on' })
  await page.waitForTimeout(1000)

  await page.locator('.riff-viewport').click({ button: 'right', position: { x: 1300, y: 120 } })
  await page.getByTestId('menu-settings-history').click()
  const rows = page.getByTestId('history-row')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('Added extensions/grid.ts')
  await expect(rows.nth(1)).toContainText('Added settings.json')

  // Back to before any settings: light again, and the extension is gone.
  await rows.nth(2).getByTestId('history-restore').click()
  await expect(rows.nth(0)).toContainText('Went back to “Added .gitignore, added README.md”')
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark')
  await expect.poll(() => status(page)).toEqual({})
  expect(existsSync(join(dev.home, 'extensions', 'grid.ts'))).toBe(false)

  // And back again: going back is itself undoable.
  await rows.nth(1).getByTestId('history-restore').click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect.poll(() => status(page)).toEqual({ 'grid.ts': 'on' })
  expect(await notReloaded(page)).toBe(true)
})
