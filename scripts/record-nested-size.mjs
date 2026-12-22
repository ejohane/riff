// Records a nested board keeping its size: go in, draw past its edges, come
// back out, and its neighbours are where they were. Go in again and it is all there.
//   npm run build && npx vite preview --port 4173 & node scripts/record-nested-size.mjs [outDir]
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const OUT = resolve(process.argv[2] ?? 'proof/nested-size')
const BASE = process.env.BASE ?? 'http://localhost:4173'
mkdirSync(`${OUT}/raw`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
await page.goto(`${BASE}/?board=nested-size-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
const nb = await page.evaluate(() => {
  const c = document.createElement('div')
  c.innerHTML = '<svg width="20" height="22" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;pointer-events:none;margin:-2px 0 0 -2px'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:66px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 19px system-ui;padding:9px 17px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
  const app = window.__riff.app
  const b = app.board
  b.delete(b.ids())
  const nb = b.create({ type: 'board', x: 0, y: 0, w: 620, h: 420, s: 1, text: 'Agentic Platform Designs', color: '#0b7cff' })
  const S = (y, text) => b.create({ type: 'shape', parentId: nb, kind: 'rect', x: 200, y, w: 220, h: 70, color: '#1d1d1f', fill: 'none', text, fontSize: 20 })
  const A = (a, c) => b.create({ type: 'arrow', parentId: nb, start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, startBind: a, endBind: c, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, startHead: 'none', endHead: 'arrow', color: '#1d1d1f', size: 2, text: '', x: 0, y: 0, w: 1, h: 1 })
  const g = S(70, 'Field Tool Gateway'), p = S(195, 'Planning Tools'), api = S(320, 'APIs')
  A(g, p); A(p, api)
  const nb2 = b.create({ type: 'board', x: 660, y: 0, w: 420, h: 420, s: 1, text: 'Roadmap', color: '#8e4ec6' })
  b.create({ type: 'note', parentId: nb2, x: 700, y: 80, w: 160, h: 160, text: 'Q1: gateway', color: '#fff3a3' })
  b.create({ type: 'note', x: 0, y: 460, w: 160, h: 160, text: 'Notes on the top board', color: '#cdebc5' })
  b.stopCapturing()
  app.zoomToFit()
  return nb
})
const facts = []
let n = 0
const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/ns-${String(++n).padStart(2, '0')}-${name}.png` })
  facts.push(await page.evaluate(([nb, name]) => {
    const { board: b, renderer: r, state } = window.__riff.app
    const f = b.get(nb)
    const on = b.all().filter((i) => i.parentId === nb)
    const e = r.viewBox(f)
    return { shot: name, inside: state.focus.peek() === nb, sizeOnParent: [f.x, f.y, f.w, f.h].map(Math.round), everythingOnIt: [e.x, e.y, e.w, e.h].map(Math.round), items: on.length, showing: on.filter((i) => !r.hidden(i.id)).length }
  }, [nb, name]))
}
const caption = (t) => page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
const pause = (ms = 900) => sleep(ms)
await caption('Two nested boards side by side on the top board')
await pause(1400)
await shot('start')
const at = (x, y) => page.evaluate(([x, y]) => window.__riff.app.camera.worldToScreen({ x, y }), [x, y])
const goIn = async () => {
  const c = await at(80, 380)
  await page.mouse.move(c.x, c.y, { steps: 12 })
  await page.mouse.dblclick(c.x, c.y)
  await sleep(1000)
}
await goIn()
await caption('Inside: zoom out a little and draw past where its edge was')
await page.keyboard.down('Control')
for (let i = 0; i < 9; i++) { await page.mouse.wheel(0, 5); await sleep(30) }
await page.keyboard.up('Control')
await sleep(400)
const draw = async (key, a, b) => {
  await page.evaluate(() => window.__riff.app.state.select([]))
  await page.keyboard.press(key)
  await page.mouse.move(...a, { steps: 8 })
  await page.mouse.down()
  await page.mouse.move(...b, { steps: 20 })
  await page.mouse.up()
  await sleep(350)
}
await draw('r', [1010, 230], [1190, 340])
await draw('o', [1010, 450], [1190, 580])
await draw('r', [60, 230], [220, 340])
const e = await at(420, 230)
await draw('a', [e.x + 10, e.y], [1000, 290])
await draw('d', [80, 480], [220, 600])
await page.evaluate(() => window.__riff.app.state.select([]))
await page.keyboard.press('v')
await pause()
await shot('drawn-past-the-edge')
await caption('Back out: same size as before, nothing overlaps')
await page.keyboard.press('Escape')
await pause(1800)
await shot('outside-again')
await caption('Go in again: all of it is there')
await goIn()
await pause(1200)
await shot('inside-again')
await caption('Zoom out by hand: it closes back into its frame')
await page.mouse.move(W / 2, H / 2)
await page.keyboard.down('Control')
for (let i = 0; i < 90 && (await page.evaluate(() => window.__riff.app.state.focus.peek())); i++) { await page.mouse.wheel(0, 4); await sleep(28) }
await page.keyboard.up('Control')
await sleep(500)
await page.keyboard.press('Shift+Digit1')
await pause(1500)
await shot('zoomed-out')
await caption('Drag something out from here: it lands on the top board')
const g = await at(230, 80)
await page.mouse.move(g.x, g.y + 20, { steps: 10 })
await page.mouse.down()
await page.mouse.move(g.x + 80, g.y + 420, { steps: 30 })
await shot('dragging-out')
await page.mouse.up()
await pause(1300)
await shot('dragged-out')
writeFileSync(`${OUT}/numbers.json`, JSON.stringify(facts, null, 2))
console.log(facts.map((f) => JSON.stringify(f)).join('\n'))
await ctx.close()
await browser.close()
renameSync(`${OUT}/raw/${readdirSync(`${OUT}/raw`)[0]}`, `${OUT}/nested-size.webm`)
rmSync(`${OUT}/raw`, { recursive: true, force: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/nested-size.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/nested-size.mp4`])
rmSync(`${OUT}/nested-size.webm`)
