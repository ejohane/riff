// Records the expand button and full screen: open a note with a visible
// button, take it full screen, do the same for a board, and a phone view.
//   node scripts/record-expand.mjs [outDir]
import { chromium, devices } from '@playwright/test'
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
mkdirSync(`${OUT}/raw-expand`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw-expand`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
const overlay = () => page.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:64px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 22px system-ui;padding:11px 20px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})

await page.goto(`${BASE}/?demo=dive&board=expand-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await overlay()
let n = 0
const shot = (name, p = page) => p.screenshot({ path: `${OUT}/ex-${String(++n).padStart(2, '0')}-${name}.png` })
const caption = async (t, name, wait = 900) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  await sleep(wait)
  if (name) await shot(name)
}
const noteId = () => page.evaluate(() => window.__riff.app.board.all().find((i) => i.type === 'note' && !i.parentId)?.id)
const idOf = (text) => page.evaluate((t) => window.__riff.app.board.all().find((i) => i.text === t)?.id, text)
const at = (id, fx = 0.5, fy = 0.5) => page.evaluate(([id, fx, fy]) => { const a = window.__riff.app; const it = a.board.get(id); return a.camera.worldToScreen({ x: it.x + it.w * fx, y: it.y + it.h * fy }) }, [id, fx, fy])
const press = async (loc) => {
  const b = await page.locator(loc).boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await sleep(250)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
}

await caption('A note on the board', 'overview', 1300)
const note = await noteId()
let c = await at(note)
await page.mouse.move(c.x, c.y, { steps: 14 })
await page.mouse.click(c.x, c.y)
await caption('Select it: an Open button appears beside it', 'button', 1300)
await press('[data-testid=expand-open]')
await caption('Open glides in, ready to type', 'open', 1200)
await page.keyboard.press('End')
await page.keyboard.type(' Opened with the button.', { delay: 35 })
await sleep(500)
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
await caption('Escape: back on the board', 'back', 1100)

c = await at(note)
await page.mouse.move(c.x, c.y, { steps: 10 })
await page.mouse.click(c.x, c.y)
await sleep(500)
await caption('Or go full screen', null, 900)
await press('[data-testid=expand-fullscreen]')
await caption('Full screen: just the note, no board around it', 'note-fullscreen', 1400)
await page.keyboard.press('End')
await page.keyboard.type(' Nothing else on screen.', { delay: 35 })
await caption('Full screen: just the note, no board around it', 'note-typing', 800)
await page.keyboard.press('Escape')
await caption('Escape brings you back to where you were', 'note-back', 1200)

const launch = await idOf('Launch plan')
c = await at(launch, 0.5, 0.04)
await page.mouse.move(c.x, c.y, { steps: 14 })
await page.mouse.click(c.x, c.y)
await caption('Boards too: select one and press F', 'board-selected', 1100)
await page.keyboard.press('f')
await caption('A whole board, edge to edge', 'board-fullscreen', 1400)
await page.locator('[data-testid=tool-draw]').click()
await page.mouse.move(1190, 620)
await page.mouse.down()
for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 2.1; await page.mouse.move(1040 + Math.cos(a) * 150, 620 + Math.sin(a) * 70); await sleep(12) }
await page.mouse.up()
await page.locator('[data-testid=tool-select]').click()
await caption('Mark it up while you are in there', 'board-ink', 1000)
await press('[data-testid=fs-toggle]')
await caption('The button by the breadcrumb leaves full screen', 'board-back', 1300)
await page.keyboard.press('Escape')
await sleep(300)
await page.keyboard.press('Escape')
await caption('One world: open anything, or give it the whole screen', 'end', 1500)

await ctx.close()

// Phone: the same button and full screen at phone size.
const phone = await browser.newContext({ ...devices['iPhone 13'], browserName: undefined })
const pp = await phone.newPage()
await pp.goto(`${BASE}/?demo=dive&board=phone-${Date.now()}`)
await pp.waitForSelector('body[data-ready=true]')
await pp.evaluate(() => {
  const a = window.__riff.app
  const it = a.board.all().find((i) => i.type === 'note' && !i.parentId)
  a.camera.set(a.camera.fitState({ x: it.x - 60, y: it.y - 60, w: it.w + 120, h: it.h + 120 }, 20, 1.6))
})
await pp.waitForTimeout(400)
const pn = await pp.evaluate(() => { const a = window.__riff.app; const it = a.board.all().find((i) => i.type === 'note' && !i.parentId); return a.camera.worldToScreen({ x: it.x + it.w / 2, y: it.y + it.h / 2 }) })
await pp.touchscreen.tap(pn.x, pn.y)
await pp.waitForTimeout(500)
await shot('phone-button', pp)
const fb = await pp.locator('[data-testid=expand-fullscreen]').boundingBox()
await pp.touchscreen.tap(fb.x + fb.width / 2, fb.y + fb.height / 2)
await pp.waitForTimeout(900)
await pp.evaluate(() => document.activeElement?.blur?.())
await pp.waitForTimeout(200)
await shot('phone-fullscreen', pp)
await phone.close()

await browser.close()
server?.kill()
const raw = readdirSync(`${OUT}/raw-expand`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw-expand/${raw}`, `${OUT}/expand.webm`)
rmSync(`${OUT}/raw-expand`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/expand.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/expand.mp4`])
console.log('wrote', `${OUT}/expand.mp4`)
