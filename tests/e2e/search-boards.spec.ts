import { expect, test, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyOps } from '../../src/agent/boardTools'
import { Board } from '../../src/core/board'

/** Cmd+K finds things on every board, from any board, nearest first. */

const rows = (page: Page) => page.getByTestId('finder-row')
const ready = async (page: Page) => {
  await page.waitForSelector('body[data-ready=true]')
  await page.waitForFunction(() => !(window as any).__riff.app.camera.isAnimating)
}
const selected = (page: Page) => page.evaluate(() => [...(window as any).__riff.app.state.selection.peek()].map((id: any) => (window as any).__riff.app.board.get(id).text))
const boardName = (page: Page) => page.evaluate(() => (window as any).__riff.app.boardName as string)
const camera = (page: Page) => page.evaluate(() => ({ ...(window as any).__riff.app.camera.state.peek() }))
const focusTitle = (page: Page) => page.evaluate(() => { const a = (window as any).__riff.app; const f = a.state.focus.peek(); return f ? a.board.get(f).text : null })

test.describe('boards shared by Riff', () => {
  let child: ChildProcess
  let url = ''
  test.beforeAll(async () => {
    const home = mkdtempSync(join(tmpdir(), 'riff-search-'))
    const boards = join(home, 'boards')
    mkdirSync(boards, { recursive: true })
    const save = (name: string, ops: any[]) => {
      const b = new Board()
      applyOps(b, ops)
      writeFileSync(join(boards, `${encodeURIComponent(name)}.riff`), b.encode())
    }
    save('Research', [
      { op: 'create', ref: 'ui', type: 'board', x: 0, y: 0, w: 1400, h: 900, title: 'User interviews' },
      { op: 'create', type: 'note', parent: '$ui', x: 60, y: 120, text: 'Price felt high for teams of 3' },
    ])
    save('Today', [
      { op: 'create', ref: 'w', type: 'board', x: 0, y: 0, w: 1400, h: 900, title: 'Work' },
      { op: 'create', type: 'note', parent: '$w', x: 60, y: 120, text: 'Ask Sam about the price' },
      { op: 'create', type: 'note', x: 1700, y: 0, text: 'Price' },
    ])
    save('Busy', Array.from({ length: 12 }, (_, i) => ({ op: 'create', type: 'note', x: i * 220, y: 0, text: `Price idea ${i}` })))
    child = spawn('node', ['dist-server/riff.mjs', '--port', String(9900 + Math.floor(Math.random() * 90))], { env: { ...process.env, RIFF_HOME: home, RIFF_BOARDS: boards }, stdio: ['ignore', 'pipe', 'inherit'] })
    url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))
  })
  test.afterAll(() => void child?.kill())

  test('a note on another board: find it, go to it, come back to where you were', async ({ page }) => {
    await page.goto(`${url}/?board=Today`)
    await ready(page)
    await page.evaluate(() => { const c = (window as any).__riff.app.camera; c.set({ ...c.state.peek(), x: 123, z: 0.7 }) })
    const before = await camera(page)
    await page.keyboard.press('Control+k')
    await expect(page.getByTestId('finder-input')).toHaveAttribute('placeholder', 'Search this board and your 2 other boards')
    // Typed and entered at once, before the other boards have answered: it waits for them.
    await page.evaluate(() => {
      const i = document.querySelector<HTMLInputElement>('[data-testid=finder-input]')!
      i.value = 'felt high'
      i.dispatchEvent(new Event('input'))
      i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    await page.waitForURL(/board=Research#item=/)
    await ready(page)
    expect(await selected(page)).toEqual(['Price felt high for teams of 3'])
    expect(await focusTitle(page)).toBe('User interviews')

    await expect(page.getByTestId('nav-back')).toContainText('Back to Today')
    await page.getByTestId('nav-back').click()
    await page.waitForURL(/board=Today/)
    await ready(page)
    expect(await boardName(page)).toBe('Today')
    const after = await camera(page)
    expect(after.x).toBeCloseTo(before.x, 2)
    expect(after.z).toBeCloseTo(before.z, 4)
  })

  test('nearest first: what you are inside, the rest of the board, then other boards', async ({ page }) => {
    await page.goto(`${url}/?board=Today`)
    await ready(page)
    await page.evaluate(() => { const a = (window as any).__riff.app; a.nav.goToItem(a.board.all().find((i: any) => i.text === 'Work').id) })
    await ready(page)
    await page.keyboard.press('Control+k')
    await page.keyboard.type('price')
    await expect(page.locator('.riff-finder-section')).toHaveText(['In Work · 1', 'Elsewhere on this board · 1', 'On your other boards', 'Ask'])
    await expect(rows(page).nth(0)).toContainText('Ask Sam about the price')
    await expect(rows(page).nth(1)).toContainText('Price')
    await expect(rows(page).nth(1)).not.toHaveAttribute('data-board')
    await expect(page.locator('[data-testid=finder-row][data-board=Research] .riff-finder-path')).toHaveText('Note · in Research › User interviews')
  })

  test('many matches here never hide the other boards, and a board is found by its name', async ({ page }) => {
    await page.goto(`${url}/?board=Busy`)
    await ready(page)
    await page.keyboard.press('Control+k')
    await page.keyboard.type('price')
    await expect(page.locator('[data-board=Today]').first()).toBeAttached()
    await expect(page.locator('[data-kind=item]:not([data-board])')).toHaveCount(8)
    await page.getByTestId('finder-more').click()
    await expect(page.locator('[data-kind=item]:not([data-board])')).toHaveCount(12)
    await page.keyboard.press('Control+a')
    await page.keyboard.type('today')
    await expect(rows(page).first()).toContainText('Board · in your library')
    await page.keyboard.press('Enter')
    await page.waitForURL(/board=Today$/)
  })
})

test('boards kept only in the browser are searched too', async ({ page }) => {
  const make = async (name: string, text: string) => {
    await page.goto(`/?board=${name}`)
    await ready(page)
    await page.evaluate((text) => (window as any).__riff.app.board.create({ type: 'note', x: 0, y: 0, w: 200, h: 200, text, color: '#fff3a3' }), text)
    await page.waitForTimeout(300)
  }
  await make('one', 'zebra crossing')
  await make('two', 'nothing much')
  await page.keyboard.press('Control+k')
  await page.keyboard.type('zebra')
  await expect(rows(page).first()).toContainText('Note · in one')
  await page.keyboard.press('Enter')
  await page.waitForURL(/board=one#item=/)
  await ready(page)
  expect(await selected(page)).toEqual(['zebra crossing'])
})
