import { expect, test, type Page } from '@playwright/test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { request } from 'node:http'
import { join } from 'node:path'

/**
 * The library: a screen with all your boards. Create, rename, search, recent,
 * delete with undo, and switch between boards, both in a plain browser copy of
 * Riff (boards in IndexedDB) and in a Riff that keeps boards in a folder.
 */

const ready = (page: Page) => page.waitForSelector('body[data-ready=true]')
const libraryReady = (page: Page) => page.waitForSelector('.riff-lib[data-loaded=true]:not([hidden])')
const cardNames = (page: Page) => page.locator('[data-testid=board-card] .riff-lib-name').allTextContents()
const card = (page: Page, name: string) => page.locator(`[data-testid=board-card][data-name="${name}"]`)
const boardName = (page: Page) => page.evaluate(() => new URLSearchParams(location.search).get('board'))
const texts = (page: Page) => page.evaluate(() => (window as any).__riff.app.board.all().map((i: any) => i.text).filter(Boolean).sort())
const addNote = (page: Page, text: string) =>
  page.evaluate((text) => (window as any).__riff.app.board.create({ type: 'note', x: 0, y: 0, w: 200, h: 200, text, color: '#fff3a3' }), text)

/** From a board: open the library and make another board. */
const newBoardFrom = async (page: Page, name: string) => {
  await page.getByTestId('board-library').click()
  await libraryReady(page)
  await newBoard(page, name)
}

/** Make a board from the library's New board button and land on it. */
const newBoard = async (page: Page, name: string) => {
  await page.getByTestId('new-board').click()
  const input = page.locator('.riff-lib-rename')
  await expect(input).toBeFocused()
  await input.fill(name)
  await input.press('Enter')
  await page.waitForURL((u) => u.searchParams.get('board') === name)
  await ready(page)
}

test.describe('library in the browser', () => {
  test('make boards, switch between them, and find them again by name or by what is on them', async ({ page }) => {
    await page.goto('/?library')
    await libraryReady(page)
    await expect(page.locator('.riff-lib-empty')).toContainText('No boards yet')

    // New board: named, opened at once, and empty (no welcome items).
    await newBoard(page, 'Launch plan')
    expect(await texts(page)).toEqual([])
    await expect(page.getByTestId('board-chip')).toHaveText('Launch plan')
    await addNote(page, 'Pricing page copy')

    // The board button opens the library over the board; make a second board from there.
    await page.getByTestId('board-library').click()
    await libraryReady(page)
    await newBoard(page, 'Research notes')
    await addNote(page, 'Five of eight people keep a paper notebook')

    // Cmd+O opens it from the keyboard. Most recent first, the open board marked.
    await page.keyboard.press('ControlOrMeta+o')
    await libraryReady(page)
    await expect.poll(() => cardNames(page)).toEqual(['Research notes', 'Launch plan'])
    await expect(card(page, 'Research notes').locator('.riff-lib-here')).toHaveText('Open here')
    await expect(card(page, 'Launch plan').locator('.riff-lib-meta')).toContainText('1 item')
    await expect(card(page, 'Launch plan').locator('.riff-lib-thumb img')).toBeVisible()

    // Switch by clicking a card: the other board, with its own content.
    await card(page, 'Launch plan').click()
    await page.waitForURL((u) => u.searchParams.get('board') === 'Launch plan')
    await ready(page)
    expect(await texts(page)).toEqual(['Pricing page copy'])

    // Search by what is on a board, not just its name, then Enter opens the match.
    await page.keyboard.press('ControlOrMeta+o')
    await libraryReady(page)
    await page.keyboard.type('notebook')
    await expect.poll(() => cardNames(page)).toEqual(['Research notes'])
    await expect(card(page, 'Research notes').locator('.riff-lib-snip')).toContainText('paper notebook')
    await page.keyboard.press('Enter')
    await page.waitForURL((u) => u.searchParams.get('board') === 'Research notes')
    await ready(page)
    expect(await texts(page)).toEqual(['Five of eight people keep a paper notebook'])

    // Search by name; nothing matches, so Enter makes a board with that name.
    await page.keyboard.press('ControlOrMeta+o')
    await libraryReady(page)
    await page.keyboard.type('launch')
    await expect.poll(() => cardNames(page)).toEqual(['Launch plan'])
    await page.locator('.riff-lib-search input').fill('Offsite')
    await expect(page.getByTestId('create-from-search')).toContainText('Create “Offsite”')
    await page.keyboard.press('Enter')
    await page.waitForURL((u) => u.searchParams.get('board') === 'Offsite')
    await ready(page)

    // Like switching apps: the board you were on before is highlighted, so Cmd+O, Enter goes back.
    await page.keyboard.press('ControlOrMeta+o')
    await libraryReady(page)
    await expect.poll(() => cardNames(page)).toEqual(['Offsite', 'Research notes', 'Launch plan'])
    await expect(page.locator('.riff-lib-card.active')).toHaveAttribute('data-name', 'Research notes')
    // Arrow keys move through the cards; Esc goes back to the board without switching.
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('.riff-lib-card.active')).toHaveAttribute('data-name', 'Launch plan')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect(page.locator('.riff-lib-card.active')).toHaveAttribute('data-name', 'Offsite')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('library')).toBeHidden()
    expect(await boardName(page)).toBe('Offsite')

    await page.keyboard.press('ControlOrMeta+o')
    await libraryReady(page)
    await page.keyboard.press('Enter')
    await page.waitForURL((u) => u.searchParams.get('board') === 'Research notes')
    await ready(page)

    // `/` goes back to the board you used last.
    await page.goto('/?board=Launch%20plan')
    await ready(page)
    await page.goto('/')
    await ready(page)
    expect(await boardName(page)).toBe('Launch plan')
    expect(await texts(page)).toEqual(['Pricing page copy'])
  })

  test('rename keeps the content and the old name is gone; names must be unique', async ({ page }) => {
    await page.goto('/?library')
    await libraryReady(page)
    await newBoard(page, 'Sketches')
    await addNote(page, 'wave idea')
    await page.keyboard.press('ControlOrMeta+o')
    await libraryReady(page)
    await newBoard(page, 'Roadmap')
    await page.keyboard.press('ControlOrMeta+o')
    await libraryReady(page)

    // Rename in place: F2 on the highlighted card (or Rename in its menu).
    await page.keyboard.type('sketches')
    await expect(page.locator('.riff-lib-card.active')).toHaveAttribute('data-name', 'Sketches')
    await page.keyboard.press('F2')
    const input = page.locator('.riff-lib-rename')
    await input.fill('roadmap')
    await input.press('Enter')
    await expect(page.locator('.riff-lib-error')).toHaveText('There is already a board called "roadmap".')
    await input.fill('Logo sketches')
    await input.press('Enter')
    await page.locator('.riff-lib-search input').fill('')
    await expect.poll(() => cardNames(page)).toContain('Logo sketches')
    expect(await cardNames(page)).not.toContain('Sketches')
    await expect(page.locator('.riff-lib-toast')).toContainText('Renamed to “Logo sketches”')

    await card(page, 'Logo sketches').click()
    await page.waitForURL((u) => u.searchParams.get('board') === 'Logo sketches')
    await ready(page)
    expect(await texts(page)).toEqual(['wave idea'])

    // The board you are on, renamed from its own menu: the tab follows the new name.
    await page.keyboard.press('ControlOrMeta+o')
    await libraryReady(page)
    await card(page, 'Logo sketches').locator('.riff-lib-more').click()
    await page.locator('.riff-lib-menu button', { hasText: 'Rename' }).click()
    await page.locator('.riff-lib-rename').fill('Logo')
    await page.locator('.riff-lib-rename').press('Enter')
    await expect.poll(() => cardNames(page)).toEqual(['Logo', 'Roadmap'])
    await page.keyboard.press('Escape')
    await page.waitForURL((u) => u.searchParams.get('board') === 'Logo')
    await ready(page)
    expect(await texts(page)).toEqual(['wave idea'])
    await expect(page.getByTestId('board-chip')).toHaveText('Logo')

    // The old name is really gone: opening it gives a new, separate board.
    const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort())
    expect(dbs).toContain('riff:Logo')
    expect(dbs).not.toContain('riff:Sketches')
    expect(dbs).not.toContain('riff:Logo sketches')
  })

  test('click the board title to rename it in place: same tab, same view, nothing reloads', async ({ page }) => {
    await page.goto('/?library')
    await libraryReady(page)
    await newBoard(page, 'Untitled')
    await newBoardFrom(page, 'Taken name')
    await newBoardFrom(page, 'Untitled 2')
    await addNote(page, 'keep me')
    await page.evaluate(() => {
      ;(window as any).__sameTab = true
      ;(window as any).__riff.app.camera.set({ x: 123, y: -45, z: 1.5 })
    })
    const title = page.getByTestId('board-title')
    await expect(title).toHaveText('Untitled 2')

    // Click the title: it becomes a field with the whole name selected, ready to type over.
    await title.click()
    const input = page.getByTestId('board-title-input')
    await expect(input).toBeFocused()
    expect(await input.evaluate((e: HTMLInputElement) => [e.selectionStart, e.selectionEnd])).toEqual([0, 'Untitled 2'.length])

    // Esc puts the old name back.
    await page.keyboard.type('Nope')
    await page.keyboard.press('Escape')
    await expect(title).toHaveText('Untitled 2')
    expect(await boardName(page)).toBe('Untitled 2')

    // A name that's taken says why and keeps you editing.
    await title.click()
    await page.keyboard.type('Taken name')
    await page.keyboard.press('Enter')
    await expect(page.locator('.riff-boardchip-error')).toHaveText('There is already a board called "Taken name".')
    await expect(input).toBeFocused()

    // Typing shortcuts in the field types letters, not tools (N would be a note, C a comment).
    await page.keyboard.type('Customer interviews')
    await page.keyboard.press('Enter')
    await expect(title).toHaveText('Customer interviews')
    await page.waitForURL((u) => u.searchParams.get('board') === 'Customer interviews')
    expect(await page.evaluate(() => (window as any).__sameTab)).toBe(true)
    expect(await page.evaluate(() => ({ ...(window as any).__riff.app.camera.state.peek() }))).toEqual({ x: 123, y: -45, z: 1.5 })
    expect(await page.evaluate(() => (window as any).__riff.app.state.tool.value)).toBe('select')
    expect(await texts(page)).toEqual(['keep me'])
    // Focus is back on the board, so shortcuts work straight away.
    expect(await page.evaluate(() => document.activeElement?.className)).toContain('riff-viewport')

    // Edits after the rename are saved under the new name; the old name is gone.
    await addNote(page, 'after rename')
    await page.waitForTimeout(300)
    await page.reload()
    await ready(page)
    expect(await texts(page)).toEqual(['after rename', 'keep me'])
    await expect(page.getByTestId('board-title')).toHaveText('Customer interviews')
    const dbs = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort())
    expect(dbs).toContain('riff:Customer interviews')
    expect(dbs).not.toContain('riff:Untitled 2')
    await page.getByTestId('board-library').click()
    await libraryReady(page)
    await expect.poll(() => cardNames(page)).toEqual(['Customer interviews', 'Taken name', 'Untitled'])
    await expect(card(page, 'Customer interviews').locator('.riff-lib-here')).toHaveText('Open here')
  })

  test('delete asks nothing, and Undo brings the board back with its content', async ({ page }) => {
    await page.goto('/?library')
    await libraryReady(page)
    await newBoard(page, 'Keep')
    await page.keyboard.press('ControlOrMeta+o')
    await libraryReady(page)
    await newBoard(page, 'Scratch')
    await addNote(page, 'scratch note')
    await page.goto('/?board=Keep')
    await ready(page)
    await page.keyboard.press('ControlOrMeta+o')
    await libraryReady(page)

    await card(page, 'Scratch').click({ button: 'right' })
    await page.locator('.riff-lib-menu button', { hasText: 'Delete' }).click()
    await expect.poll(() => cardNames(page)).toEqual(['Keep'])
    await expect(page.locator('.riff-lib-toast')).toContainText('Deleted “Scratch”')
    await page.locator('.riff-lib-toast button', { hasText: 'Undo' }).click()
    await expect.poll(() => cardNames(page)).toEqual(expect.arrayContaining(['Keep', 'Scratch']))
    await card(page, 'Scratch').click()
    await ready(page)
    expect(await texts(page)).toEqual(['scratch note'])
  })

  test('a board deleted in one tab closes in the other tab showing it', async ({ page, context }) => {
    await page.goto('/?library')
    await libraryReady(page)
    await newBoard(page, 'Shared')
    const other = await context.newPage()
    await other.goto('/?board=Shared')
    await ready(other)
    await page.goto('/?library')
    await libraryReady(page)
    await card(page, 'Shared').locator('.riff-lib-more').click()
    await page.locator('.riff-lib-menu button', { hasText: 'Delete' }).click()
    await other.waitForURL((u) => u.searchParams.has('library'))
    await libraryReady(other)
    expect(await cardNames(other)).toEqual([])
  })
})

// ------------------------------------------------------------------ a Riff that keeps boards in a folder

const newHome = () => {
  const home = mkdtempSync(join(tmpdir(), 'riff-library-'))
  return { ...(process.env as Record<string, string>), RIFF_HOME: join(home, 'state'), RIFF_BOARDS: join(home, 'boards'), RIFF_VITE_CACHE: join(home, 'vite') }
}

const startDev = async (env: ReturnType<typeof newHome>) => {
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
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await (await fetch(`${url}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })).json()
    if (r.isError) throw new Error(r.content[0].text)
    return JSON.parse(r.content[0].text)
  }
  return { url, tool, stop: () => new Promise<void>((r) => (proc.exitCode !== null || proc.signalCode ? r() : (proc.once('exit', () => r()), proc.kill()))) }
}

test.describe('library in a Riff that shares its boards', () => {
  test('the library is the boards folder: agent boards show up, and create, rename and delete change the files', async ({ page, context }) => {
    const env = newHome()
    const dir = env.RIFF_BOARDS
    const dev = await startDev(env)
    const files = () => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.riff')).sort() : [])
    try {
      // An agent makes a board; it is in the library with a picture of what is on it.
      await dev.tool('apply_ops', { board: 'Agent plan', ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'made by the agent' }] })
      await expect.poll(files).toEqual(['Agent%20plan.riff'])
      await page.goto(`${dev.url}/?library`)
      await libraryReady(page)
      expect(await cardNames(page)).toEqual(['Agent plan'])
      await expect(card(page, 'Agent plan').locator('.riff-lib-thumb img')).toBeVisible()

      // New board: a file in the folder.
      await newBoard(page, 'Q1 roadmap')
      await expect(page.locator('.riff-live')).toHaveText(/Live/)
      expect(files()).toEqual(['Agent%20plan.riff', 'Q1%20roadmap.riff'])
      await addNote(page, 'January')
      await expect.poll(async () => (await dev.tool('read_board', { board: 'Q1 roadmap' })).items.map((i: any) => i.text)).toEqual(['January'])

      // A second tab has the agent's board open. Renaming it here moves that tab with it.
      const other = await context.newPage()
      await other.goto(`${dev.url}/?board=Agent%20plan`)
      await ready(other)
      await expect(other.locator('.riff-live')).toHaveText(/Live/)
      await page.keyboard.press('ControlOrMeta+o')
      await libraryReady(page)
      await card(page, 'Agent plan').click({ button: 'right' })
      await page.locator('.riff-lib-menu button', { hasText: 'Rename' }).click()
      await page.locator('.riff-lib-rename').fill('Launch plan')
      await page.locator('.riff-lib-rename').press('Enter')
      await expect.poll(files).toEqual(['Launch%20plan.riff', 'Q1%20roadmap.riff'])
      await other.waitForURL((u) => u.searchParams.get('board') === 'Launch plan')
      await ready(other)
      await expect(other.locator('.riff-live')).toHaveText(/Live/)
      expect(await texts(other)).toEqual(['made by the agent'])
      // Agents see the new name too, and the old one stays gone.
      await other.waitForTimeout(600)
      expect((await dev.tool('list_boards')).boards.map((b: any) => b.name).sort()).toEqual(['Launch plan', 'Q1 roadmap'])
      expect(files()).toEqual(['Launch%20plan.riff', 'Q1%20roadmap.riff'])

      // Delete moves the file to the trash; the tab showing it leaves; Undo puts it back.
      await card(page, 'Launch plan').locator('.riff-lib-more').click()
      await page.locator('.riff-lib-menu button', { hasText: 'Delete' }).click()
      await expect.poll(files).toEqual(['Q1%20roadmap.riff'])
      expect(readdirSync(join(dir, '.trash'))).toHaveLength(1)
      await other.waitForURL((u) => u.searchParams.has('library'))
      await page.locator('.riff-lib-toast button', { hasText: 'Undo' }).click()
      await expect.poll(files).toEqual(['Launch%20plan.riff', 'Q1%20roadmap.riff'])
      await expect.poll(() => cardNames(page)).toEqual(expect.arrayContaining(['Launch plan', 'Q1 roadmap']))
      await card(page, 'Launch plan').click()
      await ready(page)
      expect(await texts(page)).toEqual(['made by the agent'])
    } finally {
      await dev.stop()
    }
  })

  test('renaming from the board title renames the file and the tab stays live under the new name', async ({ page, context }) => {
    const env = newHome()
    const dir = env.RIFF_BOARDS
    const dev = await startDev(env)
    const files = () => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.riff')).sort() : [])
    try {
      await dev.tool('apply_ops', { board: 'Untitled', ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'first' }] })
      await page.goto(`${dev.url}/?board=Untitled`)
      await ready(page)
      await expect(page.locator('.riff-live')).toHaveText(/Live/)
      const other = await context.newPage()
      await other.goto(`${dev.url}/?board=Untitled`)
      await ready(other)
      await page.evaluate(() => ((window as any).__sameTab = true))

      await page.getByTestId('board-title').click()
      await page.keyboard.type('Pricing workshop')
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('board-title')).toHaveText('Pricing workshop')
      await expect.poll(files).toEqual(['Pricing%20workshop.riff'])
      await page.waitForURL((u) => u.searchParams.get('board') === 'Pricing workshop')
      expect(await page.evaluate(() => (window as any).__sameTab)).toBe(true)
      // Never shown as offline: it reconnects under the new name straight away.
      await expect(page.locator('.riff-live')).toHaveText(/Live/)

      // Both ways still live: an agent's edit arrives, and the person's edit reaches the file.
      await dev.tool('apply_ops', { board: 'Pricing workshop', ops: [{ op: 'create', type: 'note', x: 300, y: 0, text: 'from the agent' }] })
      await expect.poll(() => texts(page)).toEqual(['first', 'from the agent'])
      await addNote(page, 'from the person')
      await expect.poll(async () => (await dev.tool('read_board', { board: 'Pricing workshop' })).items.map((i: any) => i.text).sort()).toEqual(['first', 'from the agent', 'from the person'])
      expect((await dev.tool('list_boards')).boards.map((b: any) => b.name)).toEqual(['Pricing workshop'])

      // The other tab on the same board follows it to the new name.
      await other.waitForURL((u) => u.searchParams.get('board') === 'Pricing workshop')
      await ready(other)
      await expect(other.getByTestId('board-title')).toHaveText('Pricing workshop')
      await expect.poll(() => texts(other)).toEqual(['first', 'from the agent', 'from the person'])
    } finally {
      await dev.stop()
    }
  })

  test('other websites cannot use the library', async () => {
    const env = newHome()
    const dev = await startDev(env)
    try {
      const evil = await fetch(`${dev.url}/riff/library`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ op: 'create', name: 'x' }) })
      expect(evil.status).toBe(403)
      const crossSite = await fetch(`${dev.url}/riff/library`, { headers: { 'sec-fetch-site': 'cross-site' } })
      expect(crossSite.status).toBe(403)
      // A page on another name that points at this computer (DNS rebinding).
      const rebound = await new Promise<number>((resolve, reject) =>
        request(`${dev.url}/riff/library`, { headers: { host: 'attacker.example' } }, (r) => (r.resume(), resolve(r.statusCode!))).on('error', reject).end(),
      )
      expect(rebound).toBe(403)
      const sneaky = await fetch(`${dev.url}/riff/library`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'create', name: 'a/../../escape' }) })
      expect(sneaky.status).toBe(200)
      expect(readdirSync(env.RIFF_BOARDS)).toEqual(['a%2F..%2F..%2Fescape.riff'])
    } finally {
      await dev.stop()
    }
  })
})
