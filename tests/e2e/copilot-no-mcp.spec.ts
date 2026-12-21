import { expect, test } from '@playwright/test'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

/**
 * Erik's work Copilot: the organization's policy turns MCP servers off, so the
 * Riff tools Riff hands it never start. Riff also gives it a `riff` shell
 * command; with that it can still read and change the board. Here: the built
 * Riff server, a real browser, and a stand-in Copilot that ignores MCP and can
 * only run allowed shell commands.
 */

let child: ChildProcess
let url = ''
let home = ''
let log = ''
test.beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'riff-nomcp-'))
  log = join(home, 'calls.jsonl')
  writeFileSync(join(home, 'agent.json'), JSON.stringify({ agent: 'copilot' }))
  const port = 9300 + Math.floor(Math.random() * 500)
  child = spawn('node', ['dist-server/riff.mjs', '--port', String(port)], {
    env: { ...process.env, PATH: [resolve('tests/fixtures/copilot-no-mcp'), process.env.PATH].join(delimiter), RIFF_HOME: home, RIFF_BOARDS: join(home, 'boards'), RIFF_STANDIN_LOG: log },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  url = await new Promise<string>((ok) => child.stdout!.on('data', (d) => /running at (\S+)/.test(String(d)) && ok(/running at (\S+)/.exec(String(d))![1])))
})
test.afterAll(() => child?.kill())

test('Copilot with MCP turned off draws on the board through the riff command', async ({ page }) => {
  const shot = async (n: string) => {
    if (!process.env.RIFF_SHOTS) return
    await page.waitForTimeout(900)
    await page.screenshot({ path: join(process.env.RIFF_SHOTS, n) })
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${url}/?board=platform`)
  await page.waitForSelector('body[data-ready=true]')
  await expect(page.locator('.riff-live')).toHaveAttribute('data-state', 'live')
  const before = await page.evaluate(() => (window as any).__riff.app.board.all().length)
  await page.mouse.move(640, 400)
  await page.keyboard.press('ControlOrMeta+j')
  await expect(page.getByTestId('buddy-agent')).toHaveValue('copilot')
  await page.getByTestId('buddy-input').fill('draw this out for me: Tool Gateway, Harness, Durable Execution, Agent API')
  await shot('nm-01-asked.png')
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'thinking')
  await page.waitForFunction(() => (window as any).__riff.app.buddy.state.status === 'idle', null, { timeout: 60_000 })
  const reply = await page.evaluate(() => (window as any).__riff.app.buddy.state.messages.at(-1))
  expect(reply.who).toBe('agent')
  expect(reply.text).toContain('Drew your platform')
  // No "couldn't use the tools" note: it had them, through the command.
  expect(reply.text).not.toMatch(/without Riff's board tools|turns MCP servers off/)

  // The board really changed: four boxes and three arrows, in this tab, live.
  const items = await page.evaluate(() => (window as any).__riff.app.board.all().map((i: any) => ({ type: i.type, text: i.text })))
  expect(items.length - before).toBe(7)
  expect(items.filter((i: any) => i.type === 'shape').map((i: any) => i.text)).toEqual(expect.arrayContaining(['Tool Gateway', 'Harness', 'Durable Execution', 'Agent API']))
  expect(items.filter((i: any) => i.type === 'arrow')).toHaveLength(3)
  // And it got there through the shell: riff list, get_view, apply_ops.
  const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  expect(calls.filter((c) => c.shell).map((c) => c.shell.split(' ').slice(0, 2).join(' '))).toEqual(['riff list', 'riff get_view', 'riff apply_ops'])
  await page.keyboard.press('Escape')
  await shot('nm-02-drawn.png')
  // Undo takes the agent's drawing back in one step.
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => page.evaluate(() => (window as any).__riff.app.board.all().length)).toBe(before)
})
