// Records nested boards snapping open the way documents do: zoom into a
// board and it becomes the board (the board around fades away, its edges and
// title bar go); zoom out and the board around comes back. Real mouse, wheel
// and keyboard input on the built app.
//   node scripts/record-board-page.mjs [outDir]
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'

const BASE = 'http://localhost:4173'
const OUT = process.argv[2] ?? 'proof'
const up = async () => fetch(BASE).then((r) => r.ok, () => false)
let server
if (!(await up())) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
}
mkdirSync(`${OUT}/raw`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)

await page.goto(`${BASE}/?demo=dive&board=bp-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:70px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 22px system-ui;padding:11px 20px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
let n = 0
const log = []
const shot = (name) => page.screenshot({ path: `${OUT}/bp-${String(++n).padStart(2, '0')}-${name}.png` })
const caption = async (t, name, wait = 900) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  await sleep(wait)
  if (name) {
    await shot(name)
    log.push({ shot: name, caption: t, ...(await stateNow()) })
  }
}
const idOf = (text) => page.evaluate((t) => window.__riff.app.board.all().find((i) => i.text === t)?.id, text)
const stateNow = () =>
  page.evaluate(() => {
    const a = window.__riff.app
    const f = a.state.focus.peek()
    const root = a.renderer.root
    return {
      inside: f ? a.board.get(f)?.text ?? f : 'top board',
      boardAroundOpacity: root.classList.contains('board-page') ? Number(getComputedStyle(root).getPropertyValue('--away') || 0) : 1,
      zoom: +a.camera.z.toFixed(3),
    }
  })
const centre = (id, fx = 0.5, fy = 0.5) => page.evaluate(([id, fx, fy]) => { const a = window.__riff.app; const it = a.board.get(id); return a.camera.worldToScreen({ x: it.x + it.w * fx, y: it.y + it.h * fy }) }, [id, fx, fy])
const focus = () => page.evaluate(() => window.__riff.app.state.focus.peek())
/**
 * Scroll an empty spot of a board to the middle of the window, then pinch
 * there until the app snaps into it (it opens what is under the middle).
 */
const zoomInto = async (id, fx, fy) => {
  await page.mouse.move(W / 2, H / 2)
  for (let i = 0; i < 30; i++) {
    const c = await centre(id, fx, fy)
    const dx = c.x - W / 2, dy = c.y - H / 2
    if (Math.hypot(dx, dy) < 4) break
    await page.mouse.wheel(Math.max(-60, Math.min(60, dx)), Math.max(-60, Math.min(60, dy)))
    await sleep(22)
  }
  await page.keyboard.down('Control')
  for (let i = 0; i < 200 && (await focus()) !== id; i++) {
    await page.mouse.wheel(0, -6)
    await sleep(22)
  }
  await page.keyboard.up('Control')
  await sleep(900)
}
/** Pinch out slowly from the middle of the window, stopping to look. */
const zoomOut = async (steps, stopAt) => {
  await page.mouse.move(W / 2, H / 2)
  await page.keyboard.down('Control')
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, 5)
    await sleep(28)
    if (stopAt && (await stopAt())) break
  }
  await page.keyboard.up('Control')
}

const launch = await idOf('Launch plan')
const research = await idOf('Research')
const raw = await idOf('Raw data')

await caption('A board with boards inside it', '01-top', 1400)
await caption('Pinch into "Launch plan"…', null, 500)
await zoomInto(launch, 0.5, 0.88)
await caption('…it snaps open and becomes the board', '02-launch-open', 1400)

// Work on it like any board: a note, and some ink.
await caption('Work on it like any board', null, 400)
await page.keyboard.press('n')
await page.mouse.click(300, 560)
await sleep(200)
await page.keyboard.type('Owner: Erik')
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
await page.keyboard.press('d')
await page.mouse.move(470, 640)
await page.mouse.down()
for (let i = 0; i <= 24; i++) await page.mouse.move(470 + i * 9, 640 + Math.sin(i / 3) * 14, { steps: 2 })
await page.mouse.up()
await page.keyboard.press('v')
await caption('Work on it like any board', '03-worked', 900)

await caption('Pinch into "Research"…', null, 500)
await zoomInto(research, 0.3, 0.85)
await caption('…and again: "Research" is the board now', '04-research-open', 1300)
await zoomInto(raw, 0.47, 0.75)
await caption('Three boards down: "Raw data"', '05-raw-open', 1300)

// Zoom out by hand: the board around comes back as you leave.
await caption('Pinch out: the board around fades back in', null, 300)
await zoomOut(60, async () => {
  const s = await stateNow()
  return s.inside === 'Raw data' && s.boardAroundOpacity > 0.35 && s.boardAroundOpacity < 0.75
})
await caption('Pinch out: the board around fades back in', '06-raw-half', 400)
await zoomOut(40, async () => (await focus()) !== raw)
await sleep(700)
await caption('Out of "Raw data", back on "Research"', '07-back-research', 1200)
await zoomOut(160, async () => (await focus()) === null)
await sleep(800)
await caption('All the way out: the top board, with your note inside', '08-top-again', 1600)

// Double-click and Escape, the other way in and out.
const c = await centre(launch)
await page.mouse.dblclick(c.x, c.y - (await page.evaluate((id) => window.__riff.app.board.get(id).h * window.__riff.app.camera.z * 0.47, launch)))
await sleep(900)
await caption('Double-click a board: it opens the same way', '09-dblclick', 1300)
await page.keyboard.press('Escape')
await sleep(900)
await caption('Escape: back out to the board around it', '10-escape', 1400)

writeFileSync(`${OUT}/transcript.json`, JSON.stringify(log, null, 2))
await ctx.close()
await browser.close()
server?.kill()
const rawFile = readdirSync(`${OUT}/raw`)[0]
renameSync(`${OUT}/raw/${rawFile}`, `${OUT}/board-page.webm`)
rmSync(`${OUT}/raw`, { recursive: true, force: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/board-page.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/board-page.mp4`])
rmSync(`${OUT}/board-page.webm`)
console.log('wrote', `${OUT}/board-page.mp4`)
