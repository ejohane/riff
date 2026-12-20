import { expect, test } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

/**
 * "It's defaulted to GitHub Copilot and I can't change it." The situation on
 * Erik's Mac: Copilot is the saved pick, the installed `copilot` is too old for
 * --attachment, and the companion had no picker. Here: the built Riff server,
 * a real browser, a stand-in `claude` and a stand-in older `copilot`.
 */

let child: ChildProcess
let url = ''
let home = ''
test.beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'riff-pick-'))
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'agent.json'), JSON.stringify({ agent: 'copilot' }))
  const port = 8300 + Math.floor(Math.random() * 500)
  child = spawn('node', ['dist-server/riff.mjs', '--port', String(port)], {
    env: {
      ...process.env,
      PATH: [resolve('tests/fixtures/stand-in-claude'), resolve('tests/fixtures/old-copilot'), process.env.PATH].join(delimiter),
      RIFF_HOME: home,
      RIFF_BOARDS: join(home, 'boards'),
      RIFF_STANDIN_PACE: '0.3',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => /running at (\S+)/.test(String(d)) && ok(/running at (\S+)/.exec(String(d))![1])))
})
test.afterAll(() => child?.kill())

const say = async (page: import('@playwright/test').Page, text: string) => {
  await page.getByTestId('buddy-input').fill(text)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'thinking')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'idle', null, { timeout: 30_000 })
  return page.evaluate(() => (window as any).__riff.app.buddy.state.messages.at(-1))
}

test('switch the companion from Copilot to Claude Code, and an older Copilot still answers', async ({ page }) => {
  // For the recording: hold each step long enough to see it.
  const shot = async (n: string) => {
    if (!process.env.RIFF_SHOTS) return
    await page.waitForTimeout(1200)
    await page.screenshot({ path: join(process.env.RIFF_SHOTS, n) })
  }
  await page.goto(`${url}/?board=pick`)
  await page.waitForSelector('body[data-ready=true]')
  await expect(page.locator('.riff-live')).toHaveAttribute('data-state', 'live')
  await page.mouse.move(700, 400)
  await page.keyboard.press('ControlOrMeta+j')
  await expect(page.getByTestId('buddy-chat')).toBeVisible()

  // The companion has a picker, showing the saved pick.
  const pick = page.getByTestId('buddy-agent')
  await expect(pick).toBeVisible()
  await expect(pick).toHaveValue('copilot')
  expect(await pick.locator('option').allTextContents()).toEqual(['Claude Code', 'GitHub Copilot', 'pi (not installed)', 'An agent you have open'])
  await shot('pk-01-copilot-picked.png')

  // The older Copilot rejects --attachment; Riff asks again without it, and it answers.
  const a = await say(page, 'draw a kanban board')
  expect(a.who).toBe('agent')
  expect(a.by).toBe('GitHub Copilot')
  expect(a.text).toContain('You said "draw a kanban board"')
  expect(a.text).toContain('pointed at the picture')
  await shot('pk-02-copilot-answered.png')

  // Switch to Claude Code: the label changes at once, and it's saved.
  await pick.selectOption('claude')
  await expect(page.locator('.riff-buddy-head .who')).toContainText('Claude Code')
  await expect.poll(() => JSON.parse(readFileSync(join(home, 'agent.json'), 'utf8')).agent).toBe('claude')
  await shot('pk-03-switched.png')

  // The next message goes to Claude Code.
  const b = await say(page, 'hello there')
  expect(b.who).toBe('agent')
  expect(b.by).toBe('Claude Code')
  await shot('pk-04-claude-answered.png')

  // Another tab (or a reload) shows the same pick, and so does the comment picker.
  await page.reload()
  await page.waitForSelector('body[data-ready=true]')
  await page.keyboard.press('ControlOrMeta+j')
  await expect(page.getByTestId('buddy-agent')).toHaveValue('claude')
  await page.keyboard.press('Escape')
  await page.mouse.move(500, 300)
  await page.keyboard.press('c')
  await page.mouse.click(500, 300)
  await expect(page.getByTestId('comment-agent')).toHaveValue('claude')
  await shot('pk-05-comment-picker.png')
})
