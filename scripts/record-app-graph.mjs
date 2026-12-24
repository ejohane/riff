// Records apps that work with the board: a tracker whose cards are the notes
// around it, and a progress bar wired to it with an arrow drawn by hand.
// Then measures how fast a change reaches an app, and frame times with apps on.
//   npm run build && node scripts/record-app-graph.mjs [outDir]
// It runs its own Riff with its own boards folder.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const OUT = resolve(process.argv[2] ?? 'proof/app-graph')
mkdirSync(`${OUT}/raw`, { recursive: true })
const html = (n) => readFileSync(new URL(`../tests/fixtures/${n}-app.html`, import.meta.url), 'utf8')
const home = mkdtempSync(join(tmpdir(), 'riff-rec-apps-'))
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7793'], { env: { ...process.env, RIFF_HOME: home, RIFF_BOARDS: join(home, 'boards') }, stdio: ['ignore', 'pipe', 'inherit'] })
process.on('exit', () => server.kill())
const url = await new Promise((ok) => server.stdout.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))
const ops = async (list, board = 'Launch') => {
  const r = await (await fetch(`${url}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'apply_ops', args: { board, ops: list } }) })).json()
  if (r.isError) throw new Error(r.content[0].text)
  return JSON.parse(r.content[0].text).created
}
const NOTES = [
  ['Pricing page', 'yellow', 'To do', 'Priya'],
  ['Read-only viewer', 'blue', 'Doing', 'Sam'],
  ['Token per board', 'green', 'Done', 'Sam'],
  ['Email beta users', 'pink', 'To do', 'Lee'],
]
const ids = await ops(NOTES.map(([text, color, status, owner], i) => ({ op: 'create', ref: `n${i}`, type: 'note', x: i * 250, y: 520, w: 200, h: 170, text, color, fields: { status, owner } })))

const browser = await chromium.launch()
const size = { width: 1280, height: 800 }
const errors = []
const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: `${OUT}/raw`, size } })
await ctx.addInitScript(() => {
  if (window !== top) return
  addEventListener('DOMContentLoaded', () => {
    const p = Object.assign(document.createElement('div'), { id: 'ptr', innerHTML: '<svg width="20" height="22" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>' })
    p.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;pointer-events:none'
    const cap = Object.assign(document.createElement('div'), { id: 'cap' })
    cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:16px;transform:translateX(-50%);background:rgba(20,20,22,.92);color:#fff;font:600 19px system-ui;padding:9px 18px;border-radius:13px;pointer-events:none;white-space:nowrap'
    document.body.append(p, cap)
  })
})
const page = await ctx.newPage()
page.on('pageerror', (e) => /ViewTransition/.test(e.message) || errors.push(e.message))
const sleep = (ms) => page.waitForTimeout(ms)
const log = []
const say = async (t, ms = 900) => { log.push(t); await page.evaluate((t) => { document.getElementById('cap').textContent = t }, t); await sleep(ms) }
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
const appIn = (id) => page.frameLocator(`[data-id="${id}"] iframe`).frameLocator('iframe')
const drag = async (from, to) => { await move(...from); await sleep(200); await page.mouse.down(); await move(...to, 34); await sleep(150); await page.mouse.up() }

await page.goto(`${url}/?board=Launch`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => { const a = window.__riff.app; if (a.nav.minimap.visible) a.nav.minimap.toggle(); a.camera.set(a.camera.fitState({ x: -40, y: -90, w: 1040, h: 840 }, 20, 1)) })
await say('Four notes on a board. Each has a status and an owner', 2200)
await say('Your agent adds a tracker. Its cards are the notes', 300)
const t = (await ops([{ op: 'create', ref: 't', type: 'app', title: 'Tracker', x: 0, y: 0, w: 600, h: 420, html: html('tracker') }])).t
const tracker = appIn(t)
await tracker.locator('.card').first().waitFor()
await sleep(1800)
await say('Drag a card, and the note changes', 200)
await move(...(await mid(page.locator(`.riff-item[data-id="${t}"]`))))
await page.mouse.dblclick(...at)
await sleep(400)
await drag(await mid(tracker.locator('.card', { hasText: 'Pricing page' })), await mid(tracker.locator('[data-col="Doing"]')))
await tracker.locator('[data-col="Doing"] .card', { hasText: 'Pricing page' }).waitFor()
await sleep(1500)
await say('Add one in the tracker, and it is a note on the board', 300)
await move(...(await mid(tracker.locator('input'))))
await page.mouse.click(...at)
await page.keyboard.type('Write the help page', { delay: 60 })
await page.keyboard.press('Enter')
await tracker.locator('.card', { hasText: 'help page' }).waitFor()
await sleep(1800)
await say('A second app: progress. It knows nothing yet', 200)
await page.keyboard.press('Escape')
const p = (await ops([{ op: 'create', ref: 'p', type: 'app', title: 'Progress', x: 700, y: 230, w: 270, h: 240, html: html('progress') }])).p
await appIn(p).locator('#pct').waitFor()
await sleep(1600)
await say('Draw an arrow from the tracker, and they are connected', 300)
await page.evaluate(() => { window.__riff.app.state.tool.value = 'arrow' })
const box = async (id) => page.locator(`.riff-item[data-id="${id}"]`).boundingBox()
const a = await box(t), b = await box(p)
await drag([a.x + a.width - 4, a.y + a.height * 0.75], [b.x + b.width / 2, b.y + b.height / 2])
await appIn(p).locator('#pct', { hasText: '%' }).waitFor()
await sleep(1500)
await page.evaluate(() => { const x = window.__riff.app; x.state.tool.value = 'select'; x.state.select([]) })
await say('Finish something in the tracker…', 200)
await move(...(await mid(page.locator(`.riff-item[data-id="${t}"]`))))
await page.mouse.dblclick(...at)
await sleep(300)
await drag(await mid(tracker.locator('.card', { hasText: 'Read-only' })), await mid(tracker.locator('[data-col="Done"]')))
await sleep(1500)
await say('…or let your agent change a note. Everything follows', 500)
await ops([{ op: 'update', id: ids.n3, text: 'Email beta users: sent', fields: { status: 'Done' } }])
await sleep(2600)
await page.keyboard.press('Escape')
await sleep(300)
const saved = await page.evaluate(() => window.__riff.app.board.encode().length)
await ctx.close()

const sharp = await browser.newContext({ viewport: size, deviceScaleFactor: 2 })
const s = await sharp.newPage()
await s.goto(`${url}/?board=Launch`)
await s.waitForSelector('body[data-ready=true]')
await s.evaluate(() => { const a = window.__riff.app; if (a.nav.minimap.visible) a.nav.minimap.toggle(); a.camera.set(a.camera.fitState({ x: -40, y: -90, w: 1040, h: 840 }, 20, 1)) })
await s.frameLocator(`[data-id="${p}"] iframe`).frameLocator('iframe').locator('#pct', { hasText: '%' }).waitFor()
await s.waitForTimeout(700)
await s.screenshot({ path: `${OUT}/wired.png` })
await sharp.close()

// 1,000 notes with fields, a tracker over all of them and progress wired to it.
const many = Array.from({ length: 1000 }, (_, i) => ({ op: 'create', ...(i ? {} : { ref: 'first' }), type: 'note', x: (i % 40) * 230, y: 600 + Math.floor(i / 40) * 230, text: `Note ${i}`, fields: { status: ['To do', 'Doing', 'Done'][i % 3], owner: 'Sam' } }))
const m = await ops([...many, { op: 'create', ref: 't', type: 'app', title: 'Tracker', x: 0, y: 0, w: 600, h: 420, html: html('tracker') }, { op: 'create', ref: 'p', type: 'app', title: 'Progress', x: 700, y: 100, w: 270, h: 240, html: html('progress') }, { op: 'create', type: 'arrow', from: '$t', to: '$p' }], 'Many')
const c = await browser.newContext({ viewport: size })
const g = await c.newPage()
await g.goto(`${url}/?board=Many`)
await g.waitForSelector('body[data-ready=true]')
await g.evaluate(() => { const a = window.__riff.app; a.camera.set(a.camera.fitState({ x: -40, y: -40, w: 1240, h: 1000 }, 10, 1)) })
const count = g.frameLocator(`[data-id="${m.p}"] iframe`).frameLocator('iframe').locator('[data-count="Done"]')
await count.filter({ hasText: '333' }).waitFor()
const frame = g.frames().find((f) => f.parentFrame()?.parentFrame() && f.url() === 'about:srcdoc' && f !== g.mainFrame()) && (await (await g.locator(`[data-id="${m.p}"] iframe`).elementHandle()).contentFrame()).childFrames()[0]
const acrossMs = []
for (let i = 0; i < 20; i++) {
  const want = i % 2 ? '333' : '334'
  const seen = frame.evaluate((want) => new Promise((ok) => { const e = document.querySelector('#legend'); const o = new MutationObserver(() => { if (document.querySelector('[data-count="Done"]').textContent === want) (o.disconnect(), ok(performance.timeOrigin + performance.now())) }); o.observe(e, { childList: true, subtree: true }) }), want)
  const from = await g.evaluate(([id, s]) => { const t = performance.timeOrigin + performance.now(); window.__riff.app.board.update(id, { fields: { status: s, owner: 'Sam' } }); return t }, [m.first, i % 2 ? 'To do' : 'Done'])
  acrossMs.push((await seen) - from)
  await g.waitForTimeout(150)
}
acrossMs.sort((x, y) => x - y)
const frames = await g.evaluate(async () => {
  const a = window.__riff.app, f = []
  let l = performance.now()
  for (let i = 0; i < 180; i++) {
    const s = a.camera.state.peek()
    a.camera.set({ x: s.x + (i % 60 < 30 ? 6 : -6), y: s.y, z: s.z })
    const n = await new Promise(requestAnimationFrame)
    f.push(n - l); l = n
  }
  return f.sort((x, y) => x - y)
})
await browser.close()
const report = {
  made: new Date().toISOString(),
  browser: 'headless Chromium, no GPU',
  agent: "what the agent does in the recording is direct tool calls, not a signed-in agent; the apps are tests/fixtures/*-app.html",
  log, errors, boardBytes: saved,
  thousandNotes: { changeToWiredAppMs: { median: +acrossMs[10].toFixed(0), worst: +acrossMs.at(-1).toFixed(0) }, panFrameMs: { median: +frames[90].toFixed(1), p95: +frames[171].toFixed(1) } },
}
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2))
renameSync(`${OUT}/raw/${readdirSync(`${OUT}/raw`)[0]}`, `${OUT}/apps.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/apps.webm`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-movflags', '+faststart', `${OUT}/apps.mp4`])
rmSync(`${OUT}/apps.webm`)
console.log(JSON.stringify(report, null, 1))
process.exit(errors.length ? 1 : 0)
