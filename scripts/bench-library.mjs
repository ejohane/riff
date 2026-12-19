// Measures the library with many boards, in a real Riff (dev server, boards in a folder):
// how fast it opens over a board, how fast every card has its picture, how fast search
// inside boards answers, and how long switching to another board takes.
//   node scripts/bench-library.mjs [boards=50] [itemsPerBoard=120]
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const N = Number(process.argv[2] ?? 50)
const ITEMS = Number(process.argv[3] ?? 120)
const home = mkdtempSync(join(tmpdir(), 'riff-bench-lib-'))
const env = { ...process.env, RIFF_BOARDS: join(home, 'boards'), RIFF_HOME: join(home, 'state'), RIFF_VITE_CACHE: join(home, 'vite') }
const PORT = 5198
const BASE = `http://localhost:${PORT}`
const server = spawn('node', ['node_modules/vite/bin/vite.js', '--port', String(PORT), '--strictPort', '--bypass-lock'], { env, stdio: 'ignore' })
const up = () => fetch(`${BASE}/riff/info`).then((r) => r.ok, () => false)
for (let i = 0; i < 100 && !(await up()); i++) await new Promise((r) => setTimeout(r, 150))
const tool = (name, args) => fetch(`${BASE}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) }).then((r) => r.json())
for (let b = 0; b < N; b++) {
  const ops = []
  for (let i = 0; i < ITEMS; i++) {
    const k = i % 3
    const x = (i % 12) * 240, y = Math.floor(i / 12) * 240
    if (k === 0) ops.push({ op: 'create', type: 'note', x, y, text: `Board ${b} note ${i}${b === Math.floor(N / 2) && i === 3 ? ' needle-in-a-haystack' : ''}` })
    else if (k === 1) ops.push({ op: 'create', type: 'shape', kind: 'rect', x, y, w: 180, h: 100, text: `step ${i}` })
    else ops.push({ op: 'create', type: 'ink', points: Array.from({ length: 30 }, (_, j) => [x + j * 6, y + 40 * Math.sin(j / 4), 0.5]) })
  }
  const r = await tool('apply_ops', { board: `Board ${String(b).padStart(2, '0')}`, ops })
  if (r.isError) throw new Error(r.content[0].text)
}
await new Promise((r) => setTimeout(r, 1500))

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } })
page.on('console', (m) => m.type() === 'log' && console.log('page:', m.text()))
await page.goto(`${BASE}/?board=Board%2000`)
await page.waitForSelector('body[data-ready=true]')
await page.waitForTimeout(500)
const runs = { open: [], firstPictures: [], allPictures: [], search: [], switch: [] }
for (let run = 0; run < 5; run++) {
  // Each run starts cold: previews are cached per page, so reload first.
  await page.reload()
  await page.waitForSelector('body[data-ready=true]')
  await page.waitForTimeout(300)
  const t = await page.evaluate(async (N) => {
    const t0 = performance.now()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true }))
    const until = (f) => new Promise((r) => { const tick = () => (f() ? r(performance.now() - t0) : requestAnimationFrame(tick)); tick() })
    const open = await until(() => document.querySelectorAll('[data-testid=board-card]').length === N)
    const firstPictures = await until(() => document.querySelectorAll('.riff-lib-thumb img').length >= Math.min(8, N))
    // Search for a word on one board only: every board has to be read.
    const input = document.querySelector('.riff-lib-search input')
    input.value = 'needle'
    const s0 = performance.now()
    input.dispatchEvent(new Event('input'))
    await new Promise((r) => { const tick = () => (document.querySelectorAll('[data-testid=board-card]').length === 1 ? r() : requestAnimationFrame(tick)); tick() })
    const search = performance.now() - s0
    input.value = ''
    input.dispatchEvent(new Event('input'))
    const allPictures = await until(() => document.querySelectorAll('.riff-lib-thumb img').length === N)
    return { open, firstPictures, allPictures, search }
  }, N)
  for (const k of Object.keys(t)) runs[k].push(t[k])
  // Switch: click a card, until the other board is on screen and taking input.
  const target = `Board ${String((run + 1) % N).padStart(2, "0")}`
  const t0 = Date.now()
  await page.click(`[data-testid=board-card][data-name="${target}"]`)
  await page.waitForURL((u) => u.searchParams.get('board') === target)
  await page.waitForSelector('body[data-ready=true]')
  runs.switch.push(Date.now() - t0)
}
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
console.log(JSON.stringify({ boards: N, itemsPerBoard: ITEMS, medianMs: Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, Math.round(med(v))])), runsMs: Object.fromEntries(Object.entries(runs).map(([k, v]) => [k, v.map(Math.round)])) }, null, 1))
await browser.close()
server.kill()
