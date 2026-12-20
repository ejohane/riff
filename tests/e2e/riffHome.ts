/** A dev server with its own ~/.riff (RIFF_HOME) and boards folder, for the tests of the ~/.riff folder. */
import type { Page } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const startDev = async () => {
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
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await (await fetch(`${url}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })).json()
    if (r.isError) throw new Error(r.content[0].text)
    return r.content[0].type === 'text' ? JSON.parse(r.content[0].text) : r.content
  }
  return { url, home, write, tool, stop: () => new Promise<void>((r) => (proc.exitCode !== null || proc.signalCode ? r() : (proc.once('exit', () => r()), proc.kill()))) }
}
export type Dev = Awaited<ReturnType<typeof startDev>>

export const open = async (page: Page, dev: Dev, query = '') => {
  await page.goto(`${dev.url}/?board=mold${query}`)
  await page.waitForFunction(() => document.body.dataset.ready === 'true')
  // Marks this page: if Riff reloaded it, the mark would be gone.
  await page.evaluate(() => ((window as any).__noReload = true))
}
export const status = (page: Page) => page.evaluate(() => Object.fromEntries([...(window as any).__riff.app.mold.status.values()].map((s: any) => [s.name, s.state])))
export const notReloaded = (page: Page) => page.evaluate(() => (window as any).__noReload === true)
export const addNotes = (page: Page, n: number) =>
  page.evaluate((n) => {
    const app = (window as any).__riff.app
    for (let i = 0; i < n; i++) app.board.create({ type: 'note', x: 40 * i, y: 30 * i, w: 200, h: 200, text: `note ${i}`, color: '#fff3a3' })
  }, n)
export const notePositions = (page: Page) =>
  page.evaluate(() =>
    (window as any).__riff.app.board
      .all()
      .filter((i: any) => i.type === 'note' && i.text.startsWith('note '))
      .sort((a: any, b: any) => a.text.localeCompare(b.text))
      .map((i: any) => [i.x, i.y]),
  )

