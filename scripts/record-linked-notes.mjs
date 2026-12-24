// Records linked notes: [[ in a daily note, a new document made from a link,
// following a link to another board, what links here, and an agent's note
// arriving in that list. Then measures the [[ list and the counts on a big library.
//   npm run build && node scripts/record-linked-notes.mjs [outDir] [bigBoardsDir]
// bigBoardsDir: boards made by scripts/bench-travel.ts. It runs its own Riff with its own boards folder.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { workspace } from '../tests/fixtures/workspace.mjs'

const OUT = resolve(process.argv[2] ?? 'proof/linked-notes')
const BIG = process.argv[3] && resolve(process.argv[3])
mkdirSync(`${OUT}/raw`, { recursive: true })
const children = []
process.on('exit', () => children.forEach((c) => c.kill()))
const start = async (port, home, boards) => {
  const child = spawn(process.execPath, ['dist-server/riff.mjs', '--port', String(port)], { env: { ...process.env, RIFF_HOME: home, RIFF_BOARDS: boards }, stdio: ['ignore', 'pipe', 'inherit'] })
  children.push(child)
  return new Promise((ok) => child.stdout.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))
}
const home = mkdtempSync(join(tmpdir(), 'riff-rec-links-'))
const url = await start(7794, home, join(home, 'boards'))
const tool = async (name, args) => {
  const r = await (await fetch(`${url}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })).json()
  if (r.isError) throw new Error(r.content[0].text)
  return JSON.parse(r.content[0].text)
}
const made = {}
for (const [board, ops] of Object.entries(workspace)) made[board] = (await tool('apply_ops', { board, ops })).created

const browser = await chromium.launch()
const size = { width: 1280, height: 800 }
const errors = []
const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: `${OUT}/raw`, size } })
await ctx.addInitScript(() => {
  if (window !== top) return
  addEventListener('DOMContentLoaded', () => {
    const p = Object.assign(document.createElement('div'), { id: 'ptr', innerHTML: '<svg width="20" height="22" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>' })
    p.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;pointer-events:none'
    const cap = Object.assign(document.createElement('div'), { id: 'cap', textContent: sessionStorage.getItem('cap') ?? '' })
    cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:84px;transform:translateX(-50%);background:rgba(20,20,22,.92);color:#fff;font:600 19px system-ui;padding:9px 18px;border-radius:13px;pointer-events:none;white-space:nowrap'
    document.body.append(p, cap)
  })
})
const page = await ctx.newPage()
page.on('pageerror', (e) => /ViewTransition|Transition was/.test(e.message) || errors.push(e.message))
const sleep = (ms) => page.waitForTimeout(ms)
const log = []
const say = async (t, ms = 900) => { log.push(t); await page.evaluate((t) => { sessionStorage.setItem('cap', t); document.getElementById('cap').textContent = t }, t); await sleep(ms) }
let at = [640, 420]
const move = async (x, y, n = 26) => {
  const [a, b] = at
  for (let i = 1; i <= n; i++) {
    const k = i / n, e = k * k * (3 - 2 * k)
    const p = [a + (x - a) * e, b + (y - b) * e]
    await page.mouse.move(...p)
    await page.evaluate(([x, y]) => { document.getElementById('ptr').style.transform = `translate(${x - 2}px, ${y - 2}px)` }, p)
    await sleep(14)
  }
  at = [x, y]
}
const mid = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
const click = async (loc, wait = 250) => { await move(...(await mid(loc))); await sleep(wait); await page.mouse.click(...at) }
const ready = () => page.waitForSelector('body[data-ready=true]')
const type = (t) => page.keyboard.type(t, { delay: 55 })
const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` })

await page.goto(`${url}/?board=Today`)
await ready()
await page.evaluate(() => { const a = window.__riff.app; if (a.nav.minimap.visible) a.nav.minimap.toggle(); a.zoomToFit() })
await say('A daily note, on a board called Today', 1500)
await page.evaluate((id) => window.__riff.app.diveInto(id), made.Today.d)
await page.waitForFunction((id) => window.__riff.app.state.editing.value === id, made.Today.d)
await sleep(900)
await page.keyboard.press('ControlOrMeta+End')
await page.keyboard.press('Enter')
await page.keyboard.press('Enter')
await say('Type [[ and part of a name. It looks on every board', 300)
await type('Talked through the [[link serv')
await page.getByTestId('link-to').first().waitFor()
await sleep(1500)
await shot('list')
await page.keyboard.press('Enter')
await type('with Priya. ')
await sleep(700)
await say('No note with that name yet? It gets made beside this one', 300)
await type('We need to settle the [[Expiry rules')
await page.getByTestId('link-new').waitFor()
await sleep(1300)
await page.keyboard.press('Enter')
await sleep(1600)
const link = page.locator('.riff-doc a[href^="riff:"]', { hasText: 'Link service design' })
await say('Rest on a link to see what is there', 100)
await move(...(await mid(link)))
await page.getByTestId('link-hover').waitFor()
await sleep(1700)
await say('Click, and you are in that note, on its own board', 200)
await page.mouse.click(...at)
await page.waitForURL(/Share%20links/)
await ready()
await page.getByTestId('linked-row').first().waitFor()
await sleep(1400)
await say('Beside it: what links here, from every board', 2400)
await shot('linked-from')
await say('Your agent writes a note that links to it. It shows up at once', 300)
await tool('apply_ops', { board: 'Share links', ops: [{ op: 'create', type: 'note', x: 1320, y: 60, w: 260, h: 220, color: 'green', markdown: `Viewer is done. It follows [the design](riff://Share%20links/${made['Share links'].tdd}), part 2` }] })
await page.getByTestId('linked-row').nth(1).waitFor()
await sleep(2200)
await say('Go to where it was said', 200)
await click(page.getByTestId('linked-row').filter({ hasText: 'Viewer is done' }))
await sleep(1900)
await say('Back, and back again, to the daily note', 300)
await click(page.getByTestId('nav-back'))
await sleep(1500)
await click(page.getByTestId('nav-back'))
await page.waitForURL(/Today/)
await ready()
await sleep(2000)
await ctx.close()

let big = null
if (BIG) {
  const at = await start(7795, mkdtempSync(join(tmpdir(), 'riff-rec-big-')), BIG)
  const g = await (await browser.newContext({ viewport: size })).newPage()
  await g.goto(`${at}/?board=${encodeURIComponent('Board 3')}`)
  await g.waitForSelector('body[data-ready=true]')
  const stat = (a) => { a.sort((x, y) => x - y); return { median: +a[a.length >> 1].toFixed(0), worst: +a.at(-1).toFixed(0) } }
  const get = async (path) => { const t = performance.now(); const r = await fetch(at + path, { headers: { origin: at } }); const body = await r.text(); if (!r.ok) throw new Error(`${path}: ${r.status} ${body}`); return performance.now() - t }
  const first = await get(`/riff/library/links?board=${encodeURIComponent('Board 3')}`)
  const counts = []
  for (let i = 0; i < 20; i++) counts.push(await get(`/riff/library/links?board=${encodeURIComponent('Board 3')}`))
  await g.evaluate(() => { const a = window.__riff.app; a.diveInto(a.board.all().find((i) => i.type === 'doc').id) })
  await g.waitForFunction(() => window.__riff.app.state.editing.value)
  await g.waitForTimeout(1500)
  await g.keyboard.press('ControlOrMeta+End')
  await g.keyboard.type(' [[')
  await g.getByTestId('link-menu').waitFor()
  const list = []
  for (let i = 0; i < 20; i++) {
    const n = 4 + i, q = `Doc ${i % 20} of board ${n}`
    // Typed letter by letter; timed from the last one until the exact name is first.
    await g.keyboard.type(q.slice(0, -1), { delay: 60 })
    const t = performance.now()
    await g.keyboard.type(q.at(-1))
    await g.waitForFunction((q) => document.querySelector('[data-testid="link-to"] .riff-finder-title')?.textContent === q, q)
    list.push(performance.now() - t)
    for (let k = 0; k < q.length; k++) await g.keyboard.press('Backspace')
    await g.waitForTimeout(900)
  }
  big = { library: `${readdirSync(BIG).filter((f) => f.endsWith('.riff')).length} boards of about 1,000 items`, firstCountsMs: +first.toFixed(0), countsMs: stat(counts), typedToListedMs: stat(list) }
}
await browser.close()
const report = { made: new Date().toISOString(), browser: 'headless Chromium, no GPU', agent: 'what the agent does in the recording is a direct tool call, not a signed-in agent', log, errors, big }
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2))
renameSync(`${OUT}/raw/${readdirSync(`${OUT}/raw`)[0]}`, `${OUT}/links.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/links.webm`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-movflags', '+faststart', `${OUT}/links.mp4`])
rmSync(`${OUT}/links.webm`)
console.log(JSON.stringify(report, null, 1))
process.exit(errors.length ? 1 : 0)
