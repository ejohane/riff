// Records that zooming never leaves a nested board: go in, zoom all the way
// out, draw out there, zoom back in, and leave with Esc or the breadcrumb.
//   npm run build && npx vite preview --port 4173 & node scripts/record-stay-in-board.mjs [outDir]
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const OUT = resolve(process.argv[2] ?? 'proof/stay-in-board')
const BASE = process.env.BASE ?? 'http://localhost:4173'
mkdirSync(`${OUT}/raw`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
await page.goto(`${BASE}/?board=stay-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
const nb = await page.evaluate(() => {
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:66px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 19px system-ui;padding:9px 17px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
  const app = window.__riff.app
  const b = app.board
  b.delete(b.ids())
  const nb = b.create({ type: 'board', x: 0, y: 0, w: 620, h: 420, s: 1, text: 'Launch plan', color: '#0b7cff' })
  const S = (y, text) => b.create({ type: 'shape', parentId: nb, kind: 'rect', x: 200, y, w: 220, h: 80, color: '#1d1d1f', fill: 'none', text, fontSize: 20 })
  S(90, 'Design'), S(200, 'Build'), S(310, 'Ship')
  b.create({ type: 'board', x: 660, y: 0, w: 420, h: 420, s: 1, text: 'Roadmap', color: '#8e4ec6' })
  b.create({ type: 'note', x: 0, y: 460, w: 160, h: 160, text: 'On the top board', color: '#cdebc5' })
  b.create({ type: 'note', x: 200, y: 460, w: 160, h: 160, text: 'Also on the top board', color: '#fff3a3' })
  b.stopCapturing()
  app.zoomToFit()
  return nb
})
const facts = []
const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/sb-${String(facts.length + 1).padStart(2, '0')}-${name}.png` })
  facts.push(await page.evaluate(([nb, name]) => {
    const { state, camera } = window.__riff.app
    return { shot: name, inLaunchPlan: state.focus.peek() === nb, zoomPercent: +(camera.z * 100).toFixed(1), breadcrumb: document.querySelector('[data-testid=crumbs]').innerText.replace(/\s+/g, ' ').trim() }
  }, [nb, name]))
}
const caption = (t) => page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
const zoom = async (dy, until) => {
  await page.keyboard.down('Control')
  for (let i = 0; i < 160 && !(await page.evaluate(([dy, u]) => { const z = window.__riff.app.camera.z; return dy > 0 ? z <= u : z >= u }, [dy, until])); i++) { await page.mouse.wheel(0, dy); await sleep(28) }
  await page.keyboard.up('Control')
  await sleep(500)
}
await caption('Two nested boards and two notes on the top board')
await sleep(1500)
await shot('top')
const c = await page.evaluate(() => window.__riff.app.camera.worldToScreen({ x: 80, y: 380 }))
await page.mouse.dblclick(c.x, c.y)
await caption('Inside Launch plan')
await sleep(1400)
await shot('inside')
await caption('Zoom out: still in Launch plan')
await page.mouse.move(W / 2, H / 2)
await zoom(4, 0.2)
await sleep(900)
await shot('zoomed-out')
await caption('Draw out here: it belongs to Launch plan')
for (const [x, y] of [[250, 250], [900, 480]]) {
  await page.keyboard.press('r')
  await page.mouse.move(x, y, { steps: 6 })
  await page.mouse.down()
  await page.mouse.move(x + 150, y + 100, { steps: 14 })
  await page.mouse.up()
  await sleep(300)
}
await page.evaluate(() => window.__riff.app.state.select([]))
await sleep(900)
await shot('drawn-far-out')
await caption('All the way out: still in Launch plan')
await page.mouse.move(W / 2, H / 2)
await zoom(5, 0.0101)
await sleep(900)
await shot('all-the-way-out')
await caption('And back in')
await zoom(-5, 1.2)
await sleep(900)
await shot('back-in')
await caption('Esc (or the breadcrumb) takes you back to the top board')
await page.keyboard.press('Escape')
await sleep(1800)
await shot('escape')
await ctx.close()
await browser.close()
const raw = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/raw/${raw}`, '-c:v', 'libx264', '-crf', '22', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/stay-in-board.mp4`])
rmSync(`${OUT}/raw`, { recursive: true })
writeFileSync(`${OUT}/numbers.json`, JSON.stringify(facts, null, 2))
console.log(facts.map((f) => JSON.stringify(f)).join('\n'))
