// Records Cmd+K finding things on every board, nearest first: from another
// board you find a note, go to it, and come back.
//   node scripts/record-search-boards.mjs [outDir]
// It starts its own dev server (what `npm run dev` runs) with its own boards folder.
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const OUT = resolve(process.argv[2] ?? 'proof/search-boards')
mkdirSync(`${OUT}/raw`, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'riff-rec-search-'))
const BASE = 'http://localhost:7798'
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '7798', '--strictPort'], {
  env: { ...process.env, RIFF_HOME: home, RIFF_BOARDS: join(home, 'boards'), RIFF_VITE_CACHE: join(home, 'vite') },
  stdio: 'ignore',
})
process.on('exit', () => server.kill())
for (let i = 0; i < 100 && !(await fetch(`${BASE}/riff/info`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100))
const make = async (board, ops) => {
  const r = await (await fetch(`${BASE}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'apply_ops', args: { board, ops } }) })).json()
  if (r.isError) throw new Error(r.content[0].text)
}
await make('Research', [
  { op: 'create', ref: 'ui', type: 'board', x: 0, y: 0, w: 1400, h: 800, title: 'User interviews', color: '#8e4ec6' },
  { op: 'create', type: 'note', parent: '$ui', x: 80, y: 140, text: 'Pricing felt high for teams of 3', color: 'pink' },
  { op: 'create', type: 'note', parent: '$ui', x: 360, y: 140, text: 'Wants to annotate live pages' },
])
await make('Q3 plan', [
  { op: 'create', type: 'doc', x: 0, y: 0, w: 520, h: 420, markdown: '# Launch checklist\n\nAgree the pricing page copy with design before the beta.' },
  { op: 'create', type: 'shape', x: 640, y: 40, text: 'Beta invites Monday' },
])
await make('Today', [
  { op: 'create', ref: 'w', type: 'board', x: 0, y: 0, w: 1300, h: 760, title: 'Work', color: '#0b7cff' },
  { op: 'create', type: 'note', parent: '$w', x: 80, y: 140, text: 'Ask Sam about pricing', color: 'green' },
  { op: 'create', type: 'note', parent: '$w', x: 360, y: 140, text: 'Book the room' },
  { op: 'create', type: 'note', x: 1450, y: 0, text: 'Pricing', color: 'blue' },
])
const browser = await chromium.launch()
const size = { width: 1280, height: 800 }
const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: `${OUT}/raw`, size } })
const page = await ctx.newPage()
const ready = async () => { await page.waitForSelector('body[data-ready=true]'); await page.waitForFunction(() => !window.__riff.app.camera.isAnimating); await page.waitForTimeout(900) }
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/sb-${String(++n).padStart(2, '0')}-${name}.png` })
await page.goto(`${BASE}/?board=Today`)
await ready()
await page.evaluate(() => { const a = window.__riff.app; a.nav.goToItem(a.board.all().find((i) => i.text === 'Work').id) })
await ready()
await page.keyboard.press('Control+k')
await page.waitForTimeout(900)
await page.keyboard.type('pricing', { delay: 90 })
await page.locator('[data-board=Research]').waitFor()
await page.waitForTimeout(1500)
await shot('nearest-first')
await page.keyboard.press('Control+a')
await page.keyboard.type('felt high', { delay: 90 })
await page.waitForTimeout(1000)
await shot('note-on-another-board')
await page.keyboard.press('Enter')
await page.waitForURL(/board=Research/)
await ready()
await shot('landed-on-it')
await page.waitForTimeout(900)
await page.getByTestId('nav-back').click()
await page.waitForURL(/board=Today/)
await ready()
await shot('back-again')
await page.waitForTimeout(700)

// How long an answer takes with a big library: 40 boards of 1,000 notes.
await ctx.close()
for (let b = 0; b < 40; b++) await make(`Big ${b}`, Array.from({ length: 1000 }, (_, i) => ({ op: 'create', type: 'note', x: (i % 40) * 220, y: Math.floor(i / 40) * 220, text: `Note ${i} on board ${b} about topic ${i % 97}` })))
await new Promise((r) => setTimeout(r, 1500))
const page2 = await browser.newPage()
await page2.goto(`${BASE}/?board=Today`)
await page2.waitForSelector('body[data-ready=true]')
const ms = await page2.evaluate(async () => {
  const out = []
  for (const q of ['', 'topic', 'topic 4', 'topic 42', 'topic 42 board 7']) { const t = performance.now(); const r = await window.__riff.app.boards.search(q, 'Today'); out.push({ q, boards: r.boards, hits: r.hits.length, ms: Math.round(performance.now() - t) }) }
  return out
})
writeFileSync(`${OUT}/timing.json`, JSON.stringify(ms, null, 2))
console.log(ms)
await browser.close()
for (const f of readdirSync(`${OUT}/raw`)) renameSync(`${OUT}/raw/${f}`, `${OUT}/search-boards.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
process.exit(0)
