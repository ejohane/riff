// Records following connections: from a daily note, zooming through a PRD, a
// design doc, a sprint and a roadmap on other boards, back out, and onto the
// real thing. Then measures frame times of the same moves.
//   npm run build && node scripts/record-travel.mjs [outDir] [bigBoardsDir]
// It runs its own Riff with its own boards folder. bigBoardsDir (made by
// scripts/bench-travel.ts) adds frame times on a big library.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { workspace } from '../tests/fixtures/workspace.mjs'

const OUT = resolve(process.argv[2] ?? 'proof/graph')
const big = process.argv[3]
mkdirSync(`${OUT}/raw`, { recursive: true })
const servers = []
process.on('exit', () => servers.forEach((s) => s.kill()))
const riff = async (port, from) => {
  const home = mkdtempSync(join(tmpdir(), 'riff-rec-travel-'))
  const boards = join(home, 'boards')
  if (from) cpSync(from, boards, { recursive: true })
  const s = spawn(process.execPath, ['dist-server/riff.mjs', '--port', String(port)], { env: { ...process.env, RIFF_HOME: home, RIFF_BOARDS: boards }, stdio: ['ignore', 'pipe', 'inherit'] })
  servers.push(s)
  const url = await new Promise((ok) => s.stdout.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))
  const tool = async (name, args = {}) => {
    const r = await (await fetch(`${url}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })).json()
    if (r.isError) throw new Error(r.content[0].text)
    return JSON.parse(r.content[0].text)
  }
  return { url, tool, boards }
}
const hashes = (dir) => Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.riff')).sort().map((f) => [decodeURIComponent(f), createHash('sha256').update(readFileSync(join(dir, f))).digest('hex').slice(0, 16)]))
const ready = (page) => page.waitForFunction(() => document.body.dataset.ready === 'true' && !window.__riff.app.camera.isAnimating)
const still = (page) => page.waitForFunction(() => { const t = window.__riff.app.travel; return t.isOpen && !t.moving && t.focus.kids?.every((k) => k.kids) })
const middle = (page) => page.evaluate(() => window.__riff.app.travel.focus?.thing.title)
/** Where a ring card is on screen; without a title, the one that has most around it. */
const where = (page, title) => page.evaluate((title) => {
  const t = window.__riff.app.travel
  const kids = t.focus.kids.filter((k) => k.card.checkVisibility({ opacityProperty: true }))
  const k = title ? kids.find((k) => k.thing.title === title) : kids.filter((k) => !k.el.classList.contains('way-back')).sort((a, b) => b.thing.links - a.thing.links)[0]
  const r = k.card.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, title: k.thing.title }
}, title)
const wheelIn = async (page, step = 7, pace = 16) => {
  const from = await page.evaluate(() => window.__riff.app.travel.root.dataset.focus)
  await page.keyboard.down('Control')
  for (let i = 0; i < 200 && (await page.evaluate(() => window.__riff.app.travel.root.dataset.focus)) === from; i++) { await page.mouse.wheel(0, -step); await page.waitForTimeout(pace) }
  for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, -step); await page.waitForTimeout(pace) }
  await page.keyboard.up('Control')
}

const demo = await riff(7796)
for (const [board, ops] of Object.entries(workspace)) await demo.tool('apply_ops', { board, ops })
await new Promise((r) => setTimeout(r, 900))
const before = hashes(demo.boards)

const browser = await chromium.launch()
const size = { width: 1280, height: 800 }
const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: `${OUT}/raw`, size } })
await ctx.addInitScript(() => addEventListener('DOMContentLoaded', () => {
  const c = document.createElement('div')
  c.innerHTML = '<svg width="20" height="22" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;pointer-events:none;margin:-2px 0 0 -2px'
  const at = JSON.parse(sessionStorage.getItem('rec-pointer') ?? 'null')
  if (at) (c.style.left = at[0] + 'px'), (c.style.top = at[1] + 'px')
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; sessionStorage.setItem('rec-pointer', JSON.stringify([e.clientX, e.clientY])) }, true)
  const cap = Object.assign(document.createElement('div'), { id: 'cap', textContent: sessionStorage.getItem('rec-cap') ?? '' })
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:22px;transform:translateX(-50%);background:rgba(20,20,22,.92);color:#fff;font:600 20px system-ui;padding:10px 18px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
}))
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => /ViewTransition/.test(e.message) || errors.push(e.message))
const sleep = (ms) => page.waitForTimeout(ms)
const log = []
const say = async (t, ms = 1200) => {
  await page.evaluate((t) => { sessionStorage.setItem('rec-cap', t); document.getElementById('cap').textContent = t }, t)
  log.push(t)
  await sleep(ms)
}
const into = async (title) => {
  await still(page)
  const p = await where(page, title)
  await page.mouse.move(p.x, p.y, { steps: 22 })
  await sleep(250)
  await wheelIn(page)
  await sleep(300)
  await still(page)
  log.push(`now in the middle: ${await middle(page)}`)
}
await page.goto(`${demo.url}/?board=Today`)
await ready(page)
const started = Date.now()
await say('Today: a daily note on its board', 1500)
const doc = await page.evaluate(() => { const a = window.__riff.app; const i = a.board.all().find((i) => i.type === 'doc'); return a.camera.worldToScreen({ x: i.x + i.w / 2, y: i.y + i.h - 30 }) })
await page.mouse.move(doc.x, doc.y, { steps: 20 })
await page.mouse.click(doc.x, doc.y)
await sleep(500)
await say('Press X: everything it connects to unfolds', 300)
await page.keyboard.press('x')
await still(page)
await sleep(1900)
await say('Zoom into the PRD it mentions, on another board', 500)
await into('Share links PRD')
await sleep(1300)
await say('Its connections unfold too. Keep going', 400)
await into('Link service design')
await sleep(900)
await say('Into the work it became, in the sprint', 300)
await into('Read-only viewer, from the Link service design')
await sleep(900)
await into('Doing')
await sleep(700)
await say('Zoom out: the way you came is still there', 300)
await page.mouse.move(640, 420, { steps: 12 })
await page.keyboard.down('Control')
for (let i = 0; i < 400 && (await middle(page)) !== 'Share links PRD'; i++) { await page.mouse.wheel(0, 7); await sleep(16) }
await page.keyboard.up('Control')
await sleep(300)
await still(page)
await sleep(900)
await say('Or click. The board it sits on', 400)
let p = await where(page, 'Share links')
await page.mouse.move(p.x, p.y, { steps: 20 })
await page.mouse.click(p.x, p.y)
await sleep(300)
await still(page)
await sleep(1200)
await say('And what the roadmap says about it', 300)
p = await page.evaluate(() => { const k = window.__riff.app.travel.focus.kids.find((k) => k.thing.board === 'Roadmap'); const r = k.card.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
await page.mouse.move(p.x, p.y, { steps: 20 })
await page.mouse.click(p.x, p.y)
await sleep(300)
await still(page)
await sleep(1200)
await say('Open it where it really is', 300)
const b = await page.getByTestId('travel-open').boundingBox()
await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 20 })
await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
await page.waitForURL(/board=Roadmap/)
await ready(page)
await say('The Roadmap board. Nothing was changed', 2200)
const seconds = (Date.now() - started) / 1000
await ctx.close()
await new Promise((r) => setTimeout(r, 500))
const unchanged = JSON.stringify(before) === JSON.stringify(hashes(demo.boards))

// Pictures, sharp enough for a phone.
const still2 = await browser.newContext({ viewport: size, deviceScaleFactor: 2 })
const sp = await still2.newPage()
await sp.goto(`${demo.url}/?board=Share%20links`)
await ready(sp)
await sp.evaluate(() => { const a = window.__riff.app; void a.travel.open({ board: a.boardName, id: a.board.all().find((i) => i.type === 'doc').id }) })
await still(sp)
await sp.waitForTimeout(600)
await sp.screenshot({ path: `${OUT}/in-the-middle.png` })

// Frame times while zooming in and out by hand, step after step.
const frames = async (url, board, id) => {
  const c = await browser.newContext({ viewport: size })
  const pg = await c.newPage()
  await pg.goto(`${url}/?board=${encodeURIComponent(board)}`)
  await ready(pg)
  const t = Date.now()
  await pg.evaluate(([board, id]) => window.__riff.app.travel.open({ board, id: id ?? '' }), [board, id])
  await still(pg)
  const openMs = Date.now() - t
  await pg.waitForTimeout(800)
  await pg.evaluate(() => { const f = (window.__f = []); let l = performance.now(); const go = (n) => { f.push(n - l); l = n; requestAnimationFrame(go) }; requestAnimationFrame((n) => { l = n; requestAnimationFrame(go) }) })
  const path = []
  for (let i = 0; i < 8; i++) {
    const p = await where(pg)
    await pg.mouse.move(p.x, p.y)
    await wheelIn(pg, 10)
    path.push(await middle(pg))
    await pg.waitForTimeout(300)
    await still(pg)
  }
  const f = (await pg.evaluate(() => window.__f)).sort((a, b) => a - b)
  await c.close()
  return { board, stepsDeep: path.length, frames: f.length, medianMs: +f[Math.floor(f.length / 2)].toFixed(1), p95Ms: +f[Math.floor(f.length * 0.95)].toFixed(1), worstMs: +f.at(-1).toFixed(1), over33ms: f.filter((x) => x > 33.4).length, openMs }
}
const speed = [await frames(demo.url, 'Share links')]
if (big) speed.push(await frames((await riff(7795, big)).url, 'Board 3'))
await browser.close()
const report = { made: new Date().toISOString(), browser: 'headless Chromium, no GPU', seconds, log, boardFilesUnchanged: unchanged, errors, speed }
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2))
renameSync(`${OUT}/raw/${readdirSync(`${OUT}/raw`)[0]}`, `${OUT}/travel.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/travel.webm`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-movflags', '+faststart', `${OUT}/travel.mp4`])
rmSync(`${OUT}/travel.webm`)
console.log(JSON.stringify(report, null, 1))
process.exit(errors.length || !unchanged ? 1 : 0)
