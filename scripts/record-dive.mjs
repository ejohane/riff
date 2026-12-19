// Records diving into items: semantic zoom, boards inside boards, writing on
// a document and on a live website from inside them. Real mouse, wheel and
// keyboard input on the built app.
//   node scripts/record-dive.mjs [outDir]
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'

const BASE = 'http://localhost:4173'
const OUT = process.argv[2] ?? 'proof'
const up = async () => fetch(BASE).then((r) => r.ok, () => false)
let server
if (!(await up())) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
}
mkdirSync(`${OUT}/raw-dive`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw-dive`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)

await page.goto(`${BASE}/?demo=dive&board=dive-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:64px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 22px system-ui;padding:11px 20px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/dv-${String(++n).padStart(2, '0')}-${name}.png` })
const caption = async (t, name, wait = 900) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  await sleep(wait)
  if (name) await shot(name)
}
const idOf = (text) => page.evaluate((t) => window.__riff.app.board.all().find((i) => i.text === t)?.id, text)
const docId = (title) => page.evaluate((t) => { const a = window.__riff.app; return a.board.all().find((i) => i.type === 'doc' && a.renderer.cardTitle(i) === t)?.id }, title)
const centre = (id, fy = 0.5) => page.evaluate(([id, fy]) => { const a = window.__riff.app; const it = a.board.get(id); const p = a.camera.worldToScreen({ x: it.x + it.w / 2, y: it.y + it.h * fy }); return p }, [id, fy])
const focus = () => page.evaluate(() => window.__riff.app.state.focus.peek())
/** Smooth pinch-style zoom towards an item until the app snaps into it. */
const fill = (id) => page.evaluate((id) => { const a = window.__riff.app; const it = a.board.get(id); const v = a.camera.viewport.peek(); return Math.max((it.w * a.camera.z) / v.w, (it.h * a.camera.z) / v.h) }, id)
const zoomInto = async (id) => {
  // Pinch towards the item, then let go: the app snaps the rest of the way.
  await page.keyboard.down('Control')
  for (let i = 0; i < 120 && (await fill(id)) < 0.68; i++) {
    const c = await centre(id)
    await page.mouse.move(c.x, c.y)
    await page.mouse.wheel(0, -7)
    await sleep(16)
  }
  await page.keyboard.up('Control')
  await sleep(1000)
}
const glide = async (a, b, steps = 16) => {
  await page.mouse.move(a.x, a.y, { steps: 6 })
  await page.mouse.down()
  for (let k = 1; k <= steps; k++) {
    await page.mouse.move(a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps)
    await sleep(14)
  }
  await page.mouse.up()
}
const scribble = async (cx, cy, r, turns = 1.1) => {
  await page.mouse.move(cx + r, cy)
  await page.mouse.down()
  for (let i = 0; i <= 36; i++) {
    const a = (i / 36) * Math.PI * 2 * turns
    await page.mouse.move(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.6)
    await sleep(12)
  }
  await page.mouse.up()
}

await caption('One world: a doc, a live website, and a board', 'overview', 1500)

await caption('Zoom in: the board opens up, and snaps you inside')
const launch = await idOf('Launch plan')
await zoomInto(launch)
await caption('Zoom in: the board opens up, and snaps you inside', 'inside-launch', 600)

await caption('Keep going: a board inside the board')
const research = await idOf('Research')
await zoomInto(research)
await caption('Keep going: a board inside the board', 'inside-research', 600)

await caption('And another one: turtles all the way down')
const raw = await idOf('Raw data')
let c = await centre(raw, 0.04)
await page.mouse.dblclick(c.x, c.y)
await sleep(800)
await caption('And another one: turtles all the way down', 'inside-raw', 700)

await caption('Ink you draw in here belongs to this board')
await page.keyboard.press('d')
await page.locator('.riff-swatch[data-color="#e5484d"]').click()
const q = await centre(await idOf('P4: "Zooming in should just open it."'))
await scribble(q.x, q.y, 150)
await page.keyboard.press('v')
await caption('Ink you draw in here belongs to this board', 'ink-inside', 900)

await caption('The breadcrumb takes you back out')
await page.locator('[data-testid=crumbs] button[data-target=board]').click()
await sleep(900)
await caption('…and the ink went along: it lives inside Raw data', 'back-out', 1200)

await caption('Far away, everything becomes a title card')
await page.keyboard.down('Control')
for (let i = 0; i < 10; i++) { await page.mouse.move(640, 300); await page.mouse.wheel(0, 9); await sleep(16) }
await page.keyboard.up('Control')
await caption('Far away, everything becomes a title card', 'cards', 900)
await page.keyboard.press('Shift+Digit1')
await sleep(700)

await caption('Double-click a document to dive in and write')
const spec = await docId('Product spec')
c = await centre(spec)
await page.mouse.dblclick(c.x, c.y)
await sleep(700)
await page.keyboard.press('ControlOrMeta+End')
await page.keyboard.press('Enter')
await page.keyboard.type('Typed from inside, zoomed in.', { delay: 35 })
await caption('Double-click a document to dive in and write', 'doc-typing', 500)
await caption('Or mark it up, in the text and in the margin')
await page.keyboard.press('Escape')
await page.keyboard.press('d')
const sb = await page.evaluate((id) => { const a = window.__riff.app; const it = a.board.get(id); const p = a.camera.worldToScreen({ x: it.x, y: it.y }); return { x: p.x, y: p.y, w: it.w * a.camera.z, h: it.h * a.camera.z } }, spec)
await glide({ x: sb.x + sb.w * 0.06, y: sb.y + sb.h * 0.27 }, { x: sb.x + sb.w * 0.55, y: sb.y + sb.h * 0.27 }, 14)
await scribble(sb.x + sb.w + 70, sb.y + sb.h * 0.5, 50)
await page.keyboard.press('v')
await caption('Or mark it up, in the text and in the margin', 'doc-markup', 700)
await page.keyboard.press('Escape')
await sleep(800)
await caption('Back on the board, the markup travels with the doc')
c = await centre(spec)
await glide(c, { x: c.x + 30, y: c.y + 180 }, 24)
await caption('Back on the board, the markup travels with the doc', 'doc-moved', 700)

await caption('Dive into a live website: use it, or draw on top of it')
const site = await page.evaluate(() => window.__riff.app.board.all().find((i) => i.type === 'embed')?.id)
c = await centre(site)
await page.mouse.dblclick(c.x, c.y)
await sleep(900)
const frame = page.frames().find((f) => f.url().includes('demo-site'))
if (frame) {
  // Bounding boxes from a frame are already in page coordinates.
  const btn = await frame.locator('#b').boundingBox().catch(() => null)
  if (btn) {
    for (let i = 0; i < 3; i++) { await page.mouse.click(btn.x + btn.width / 2, btn.y + btn.height / 2); await sleep(300) }
  }
}
await caption('Dive into a live website: use it, or draw on top of it', 'site-use', 600)
// Keys now go to the website, so pick the pen from the toolbar.
await page.locator('[data-testid=tool-draw]').click()
await page.locator('.riff-swatch[data-color="#0b7cff"]').click()
await scribble(640, 330, 260, 1.05)
await page.locator('[data-testid=tool-select]').click()
await caption('Dive into a live website: use it, or draw on top of it', 'site-ink', 900)
await page.mouse.click(1240, 700)
await page.keyboard.press('Escape')
await sleep(900)
await caption('One world, zoom in and out of anything', 'end', 1500)

await ctx.close()
await browser.close()
server?.kill()
const raw2 = readdirSync(`${OUT}/raw-dive`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw-dive/${raw2}`, `${OUT}/dive.webm`)
rmSync(`${OUT}/raw-dive`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/dive.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/dive.mp4`])
console.log('wrote', `${OUT}/dive.mp4`)
