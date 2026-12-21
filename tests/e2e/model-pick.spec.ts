import { expect, test, type Page } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

/**
 * "Let me change the model for the agentic integrations." The built Riff server,
 * a real browser, and stand-ins for `claude`, `copilot` and `pi` that answer with
 * the model they were started with, so the answer itself shows what Riff passed.
 */

let child: ChildProcess
let url = ''
let home = ''
let log = ''
test.beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'riff-model-'))
  log = join(home, 'calls.jsonl')
  writeFileSync(join(home, 'agent.json'), JSON.stringify({ agent: 'claude' }))
  const port = 8800 + Math.floor(Math.random() * 500)
  child = spawn('node', ['dist-server/riff.mjs', '--port', String(port)], {
    env: {
      ...process.env,
      PATH: [resolve('tests/fixtures/stand-in-claude'), resolve('tests/fixtures/stand-in-copilot'), resolve('tests/fixtures/stand-in-pi'), process.env.PATH].join(delimiter),
      RIFF_HOME: home,
      RIFF_BOARDS: join(home, 'boards'),
      RIFF_STANDIN_PACE: '0.3',
      RIFF_STANDIN_LOG: log,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => /running at (\S+)/.test(String(d)) && ok(/running at (\S+)/.exec(String(d))![1])))
})
test.afterAll(() => child?.kill())

const say = async (page: Page, text: string) => {
  await page.getByTestId('buddy-input').fill(text)
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'thinking')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'idle', null, { timeout: 30_000 })
  return page.evaluate(() => (window as any).__riff.app.buddy.state.messages.at(-1))
}
const saved = () => JSON.parse(readFileSync(join(home, 'agent.json'), 'utf8'))
const calls = () =>
  readFileSync(log, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
    .filter((c) => 'model' in c)

test('pick the model each agent uses, from the agent chat and from a comment', async ({ page }) => {
  const shot = async (n: string) => {
    if (!process.env.RIFF_SHOTS) return
    await page.waitForTimeout(900)
    await page.screenshot({ path: join(process.env.RIFF_SHOTS, n) })
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${url}/?board=models`)
  await page.waitForSelector('body[data-ready=true]')
  await expect(page.locator('.riff-live')).toHaveAttribute('data-state', 'live')
  await page.mouse.move(700, 400)
  await page.keyboard.press('ControlOrMeta+j')
  await expect(page.getByTestId('buddy-chat')).toBeVisible()

  // Next to the agent: its model, on the agent's default to start with.
  const agent = page.getByTestId('buddy-agent')
  const model = page.getByTestId('buddy-model')
  await expect(agent).toHaveValue('claude')
  await expect(model).toBeVisible()
  await expect(model).toHaveValue('')
  expect(await model.locator('option').allTextContents()).toEqual(['Default model', 'Fable (latest)', 'Opus (latest)', 'Sonnet (latest)', 'Haiku (latest)', 'Other model…'])
  const a = await say(page, 'which model are you?')
  expect(a.text).toContain('Claude Code picks by default')
  expect(calls().at(-1).model).toBeNull()
  await shot('md-01-default.png')

  // Pick Opus: saved, shown on the answer, and passed to Claude Code as --model.
  await model.selectOption('opus')
  await expect.poll(() => saved().models?.claude).toBe('opus')
  const b = await say(page, 'which model are you now?')
  expect(b.text).toContain('**opus**')
  expect(b.by).toBe('Claude Code · opus')
  expect(calls().at(-1).model).toBe('opus')
  await shot('md-02-opus.png')

  // Copilot: the menu lists what its own command line says it accepts.
  await agent.selectOption('copilot')
  await expect(model.locator('option')).toHaveCount(9)
  expect(await model.locator('option').allTextContents()).toEqual(['Default model', 'Auto (Copilot picks)', 'claude-sonnet-5.5', 'claude-opus-5.5', 'claude-haiku-5.5', 'gpt-6.3-astra', 'gpt-5.6-sol', 'gemini-4-neon', 'Other model…'])
  await model.selectOption('gpt-6.3-astra')
  await expect.poll(() => saved().models?.copilot).toBe('gpt-6.3-astra')
  const c = await say(page, 'hello copilot')
  expect(c.text).toContain('**gpt-6.3-astra**')
  expect(c.by).toBe('GitHub Copilot · gpt-6.3-astra')
  expect(b.text).not.toContain('without Riff')
  expect(calls().at(-1)).toMatchObject({ agent: 'copilot', model: 'gpt-6.3-astra' })
  await shot('md-03-copilot.png')

  // pi: its models grouped by provider, and any other name can be typed in.
  await agent.selectOption('pi')
  await expect(model.locator('optgroup')).toHaveCount(3)
  expect(await model.locator('optgroup').evaluateAll((g) => g.map((x) => (x as HTMLOptGroupElement).label))).toEqual(['anthropic', 'github-copilot', 'openai'])
  await model.selectOption({ label: 'Other model…' })
  const other = page.getByTestId('buddy-model-other')
  await expect(other).toBeFocused()
  await other.fill('anthropic/claude-opus-5-5:high')
  await shot('md-04-type-one.png')
  await other.press('Enter')
  await expect.poll(() => saved().models?.pi).toBe('anthropic/claude-opus-5-5:high')
  await expect(model).toBeVisible()
  await expect(model).toHaveValue('anthropic/claude-opus-5-5:high')
  const d = await say(page, 'hello pi')
  expect(d.text).toContain('**anthropic/claude-opus-5-5:high**')
  expect(calls().at(-1)).toMatchObject({ agent: 'pi', model: 'anthropic/claude-opus-5-5:high' })
  await shot('md-05-pi.png')

  // Every agent keeps its own model: back on Claude Code it's still Opus.
  await agent.selectOption('claude')
  await expect(model).toHaveValue('opus')
  expect(saved()).toEqual({ agent: 'claude', models: { claude: 'opus', copilot: 'gpt-6.3-astra', pi: 'anthropic/claude-opus-5-5:high' } })

  // After a reload, a comment shows the same picks, and changing it there changes it everywhere.
  await page.reload()
  await page.waitForSelector('body[data-ready=true]')
  await page.mouse.move(500, 300)
  await page.keyboard.press('c')
  await page.mouse.click(500, 300)
  await expect(page.getByTestId('comment-agent')).toHaveValue('claude')
  const cm = page.getByTestId('comment-model')
  await expect(cm).toHaveValue('opus')
  await cm.selectOption('haiku')
  await expect.poll(() => saved().models?.claude).toBe('haiku')
  await page.getByTestId('comment-input').fill('which model answers comments?')
  await page.keyboard.press('Enter')
  await expect(page.locator('.riff-cmsg-agent')).toContainText('answering with the model haiku', { timeout: 30_000 })
  await expect(page.locator('.riff-cmsg-agent b').first()).toHaveText('Claude Code · haiku')
  expect(calls().at(-1).model).toBe('haiku')
  await shot('md-06-comment.png')

  // Back to the default: the flag is left out again.
  await cm.selectOption('')
  await expect.poll(() => saved().models?.claude).toBeUndefined()
  await page.keyboard.press('Escape')
  await page.keyboard.press('ControlOrMeta+j')
  await expect(page.getByTestId('buddy-model')).toHaveValue('')
  const e = await say(page, 'which model now?')
  expect(e.text).toContain('Claude Code picks by default')
  await shot('md-07-back-to-default.png')
})
