// Records drawing arrows between shapes with the real pointer, and times it.
//   node scripts/record-arrows.mjs <baseUrl> <outDir> <label>
// Label "before" runs the same gestures on an older build for comparison
// (stills and facts only make sense side by side).
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'

const [BASE = 'http://localhost:4173', OUT = 'proof/arrows', LABEL = 'after'] = process.argv.slice(2)
const RAW = `${OUT}/raw-${LABEL}`
mkdirSync(RAW, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: RAW, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
await page.goto(`${BASE}/?board=arrows-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate((label) => {
  const c = document.createElement('div')
  c.innerHTML = '<svg width="20" height="22" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;pointer-events:none;margin:-2px 0 0 -2px'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = `position:fixed;z-index:9999;left:50%;top:64px;transform:translateX(-50%);background:${label === 'before' ? '#b3363b' : 'rgba(20,20,22,.9)'};color:#fff;font:600 20px system-ui;padding:10px 18px;border-radius:14px;pointer-events:none;white-space:nowrap`
  document.body.append(cap)
}, LABEL)
const facts = []
const caption = (t) => page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
const scene = async (name, text, shapes, zoom = {}) => {
  const ids = await page.evaluate(([shapes, zoom]) => {
    const a = window.__riff.app
    a.state.tool.value = 'select'
    a.state.select([])
    a.board.delete(a.board.ids())
    a.camera.set({ x: 0, y: 0, z: 1, ...zoom })
    const ids = shapes.map((s) => a.board.create({ type: 'shape', kind: 'rect', w: 180, h: 100, color: '#1d1d1f', fill: 'none', text: '', fontSize: 20, ...s }))
    a.board.stopCapturing()
    return ids
  }, [shapes, zoom])
  await caption(text)
  await sleep(900)
  return ids
}
const move = (x, y, steps = 18) => page.mouse.move(x, y, { steps })
const shot = (name) => page.screenshot({ path: `${OUT}/${LABEL}-${name}.png` })
const note = async (step) => {
  const ars = await page.evaluate(() => {
    const b = window.__riff.app.board
    const name = (id) => (id ? b.get(id).text || b.get(id).kind : null)
    return b.all().filter((i) => i.type === 'arrow').map((a) => ({ from: name(a.startBind), to: name(a.endBind), route: a.route, start: a.a, end: a.b, corners: a.path?.pts.length }))
  })
  facts.push({ step, arrows: ars })
}
const route = (r) => page.locator(`[data-testid=route-${r}]`).click()

// 1. See what you will attach to.
await scene('hover', 'Pick the arrow: whatever you point at lights up', [{ x: 160, y: 300, text: 'Idea' }, { x: 860, y: 300, kind: 'ellipse', text: 'Plan' }, { x: 520, y: 520, kind: 'diamond', w: 200, h: 130, text: 'Ready?' }])
await page.keyboard.press('a')
await move(250, 350); await sleep(900); await shot('1-whole-item')
await caption('Near an edge: a spot on the edge, sticking to the middle of each side')
await move(346, 356); await sleep(900); await shot('2-edge')
await page.mouse.down()
await move(700, 330, 25); await move(870, 345, 14); await sleep(700); await shot('3-landing')
await page.mouse.up(); await sleep(500)
await caption('Filled ends are attached, and the boxes they hold show an outline')
await sleep(1100); await shot('4-attached'); await note('edge to edge')
await page.keyboard.press('a')
await caption('Or click one, then the other')
await move(250, 350); await page.mouse.down(); await page.mouse.up()
await move(420, 480, 20); await move(620, 585, 14); await sleep(400)
await page.mouse.down(); await page.mouse.up(); await sleep(900); await note('click, click')

// 2. Drop short of the box.
await scene('short', 'Stopped just short of the box? Still attached, exactly there', [{ x: 160, y: 300, text: 'Idea' }, { x: 860, y: 300, text: 'Plan' }])
await page.keyboard.press('a')
await move(250, 350); await page.mouse.down(); await move(852, 322, 30); await sleep(600); await page.mouse.up(); await sleep(500)
await note('dropped 8 px short'); await shot('5-short')
// Prove it by moving the box.
await page.evaluate(() => window.__riff.app.state.select([]))
await move(960, 370); await page.mouse.down(); await move(960, 560, 25); await page.mouse.up(); await sleep(700)
await note('after moving the box'); await shot('6-short-moved')

// 3. Pull on an attached arrow.
await scene('pull', 'Pull on an attached arrow: it bends, and stays attached', [{ x: 160, y: 300, text: 'Idea' }, { x: 860, y: 300, text: 'Plan' }])
await page.keyboard.press('a')
await move(250, 350); await page.mouse.down(); await move(950, 350, 25); await page.mouse.up()
await page.evaluate(() => window.__riff.app.state.select([]))
await move(520, 350); await page.mouse.down(); await move(520, 460, 25); await page.mouse.up(); await sleep(800)
await note('pulled the line down'); await shot('7-pulled')

// 4. Elbows.
await scene('elbow', 'Elbows leave the side you pick and go around, not through', [{ x: 260, y: 300, text: 'Idea' }, { x: 760, y: 300, text: 'Plan' }])
await page.keyboard.press('a'); await route('elbow')
await move(350, 298); await page.mouse.down(); await move(600, 180, 14); await move(850, 402, 25); await sleep(400); await page.mouse.up(); await sleep(800)
await note('elbow top to bottom'); await shot('8-elbow')
await page.evaluate(() => window.__riff.app.state.select([]))
await caption('Move a box and it finds a new way round')
await move(900, 350); await page.mouse.down(); await move(700, 600, 30); await sleep(300); await move(330, 610, 40); await page.mouse.up(); await sleep(900)
await shot('9-elbow-moved'); await note('elbow after moving')

// 5. Inside a bigger box.
await scene('around', 'Boxes inside a box: the inner ones win, blank space is a spot', [{ x: 200, y: 340, w: 160, h: 90, text: 'One' }, { x: 640, y: 340, w: 160, h: 90, text: 'Two' }, { x: 140, y: 180, w: 840, h: 440, text: '' }])
await page.keyboard.press('a'); await route('straight')
await move(280, 385); await page.mouse.down(); await move(720, 385, 25); await page.mouse.up(); await sleep(400)
await page.keyboard.press('a')
await move(450, 560); await page.mouse.down(); await move(700, 410, 25); await page.mouse.up(); await sleep(900)
await note('inside a bigger box'); await shot('10-inside')

// How long placing an end takes with a busy board (scripting time per pointer move).
const ms = await page.evaluate(() => {
  const a = window.__riff.app
  a.board.delete(a.board.ids())
  const ids = []
  a.board.transact(() => { for (let i = 0; i < 400; i++) ids.push(a.board.create({ type: 'shape', kind: 'rect', x: (i % 25) * 50, y: Math.floor(i / 25) * 50, w: 40, h: 34, color: '#1d1d1f', fill: 'none', text: '' })) })
  a.board.transact(() => { for (let i = 0; i < 30; i++) a.board.create({ type: 'arrow', route: 'elbow', start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, x: 0, y: 0, w: 1, h: 1, startBind: ids[0], endBind: ids[40 + i * 7], startHead: 'none', endHead: 'arrow', color: '#1d1d1f', size: 2.5, text: '' }) })
  const t = []
  for (let i = 0; i < 60; i++) { const s = performance.now(); a.board.update(ids[0], { x: i * 3, y: i * 2 }); t.push(performance.now() - s) }
  t.sort((x, y) => x - y)
  return { 'move a box with 30 elbows attached, median ms': +t[30].toFixed(2), 'p95 ms': +t[57].toFixed(2) }
})
writeFileSync(`${OUT}/${LABEL}.json`, JSON.stringify({ facts, ms }, null, 2))
await ctx.close()
await browser.close()
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${RAW}/${readdirSync(RAW)[0]}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart', `${OUT}/${LABEL}.mp4`])
rmSync(RAW, { recursive: true, force: true })
console.log(JSON.stringify({ facts, ms }))
