// Records a flowchart being drawn from scratch with real mouse and keyboard
// input: shapes, labels, colours, arrows that stick to shapes, a line, text.
//   node scripts/record-flowchart.mjs [outDir]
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
mkdirSync(`${OUT}/raw-fc`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw-fc`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)

await page.goto(`${BASE}/?board=flow-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const { app } = window.__riff
  app.board.delete(app.board.ids())
  app.board.undo.clear()
  app.camera.set({ x: 0, y: 0, z: 1 })
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:14px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 17px system-ui;padding:9px 16px;border-radius:12px;pointer-events:none'
  document.body.append(cap)
})
let n = 0
const caption = async (t, shot) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  await sleep(600)
  if (shot) await page.screenshot({ path: `${OUT}/fc-${String(++n).padStart(2, '0')}-${shot}.png` })
}
const glide = async (a, b, steps = 16) => {
  await page.mouse.move(a.x, a.y, { steps: 6 })
  await page.mouse.down()
  for (let k = 1; k <= steps; k++) {
    await page.mouse.move(a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps)
    await sleep(12)
  }
  await page.mouse.up()
}
const shape = async (key, a, b, label) => {
  await page.keyboard.press(key)
  await glide(a, b, 12)
  if (label) {
    await page.keyboard.press('Enter')
    await page.keyboard.type(label, { delay: 30 })
    await page.keyboard.press('Escape')
  }
  await sleep(150)
}
const color = (hex) => page.locator(`.riff-swatch[data-color="${hex}"]`).click()
const fill = (f) => page.locator(`[data-testid=fill-${f}]`).click()
const arrow = async (a, b, label) => {
  await page.keyboard.press('a')
  await glide(a, b, 14)
  if (label) {
    await page.mouse.dblclick((a.x + b.x) / 2, (a.y + b.y) / 2)
    await page.keyboard.type(label, { delay: 30 })
    await page.keyboard.press('Escape')
  }
  await sleep(150)
}

await caption('Drawing a flowchart from scratch')
await page.keyboard.press('t')
await page.mouse.click(70, 120)
await page.keyboard.type('Signup flow', { delay: 40 })
await page.keyboard.press('Escape')
await caption('Shapes: O ellipse, R box, G diamond. Enter types a label')
await shape('o', { x: 50, y: 330 }, { x: 200, y: 410 }, 'Start')
await color('#2fa84f'); await fill('tint')
await shape('r', { x: 280, y: 320 }, { x: 450, y: 420 }, 'Enter email')
await shape('r', { x: 530, y: 320 }, { x: 700, y: 420 }, 'Send code')
await shape('g', { x: 780, y: 290 }, { x: 960, y: 450 }, 'Code valid?')
await color('#f5a524'); await fill('tint')
await shape('r', { x: 1050, y: 320 }, { x: 1220, y: 420 }, 'Welcome')
await color('#0b7cff'); await fill('solid')
await shape('r', { x: 780, y: 560 }, { x: 960, y: 650 }, 'Resend code')
await color('#e5484d'); await fill('none')
await page.mouse.click(640, 720)
await caption('Arrows snap onto shapes', 'shapes')
await color('#1d1d1f')
await arrow({ x: 125, y: 370 }, { x: 365, y: 370 })
await arrow({ x: 365, y: 370 }, { x: 615, y: 370 })
await arrow({ x: 615, y: 370 }, { x: 870, y: 370 })
await arrow({ x: 870, y: 370 }, { x: 1135, y: 370 }, 'yes')
await arrow({ x: 870, y: 370 }, { x: 870, y: 605 }, 'no')
await arrow({ x: 870, y: 605 }, { x: 615, y: 370 })
await page.mouse.click(640, 740)
await caption('Labels on arrows, colours and fills', 'flowchart')
await caption('Move a shape: its arrows follow')
await glide({ x: 615, y: 350 }, { x: 615, y: 230 }, 20)
await sleep(300)
await glide({ x: 1135, y: 350 }, { x: 1135, y: 520 }, 20)
await page.mouse.click(640, 740)
await caption('Arrows stayed attached', 'moved')
await caption('Lines, and freehand ink to circle what matters')
await page.keyboard.press('l')
await color('#0b7cff')
await page.keyboard.down('Shift')
await glide({ x: 70, y: 150 }, { x: 250, y: 152 }, 12)
await page.keyboard.up('Shift')
await page.keyboard.press('d')
await color('#e5484d')
await page.mouse.move(870, 270)
await page.mouse.down()
for (let i = 0; i <= 40; i++) {
  const a = (i / 40) * Math.PI * 2.15 - Math.PI / 2
  await page.mouse.move(870 + Math.cos(a) * 125, 370 + Math.sin(a) * 105)
  await sleep(10)
}
await page.mouse.up()
await page.keyboard.press('v')
await page.mouse.click(640, 740)
await caption('Undo and redo work for all of it')
await page.keyboard.press('ControlOrMeta+z'); await sleep(300)
await page.keyboard.press('ControlOrMeta+z'); await sleep(300)
await page.keyboard.press('ControlOrMeta+Shift+z'); await sleep(300)
await page.keyboard.press('ControlOrMeta+Shift+z'); await sleep(300)
await caption('Finished flowchart', 'final')
await sleep(800)

await ctx.close()
await browser.close()
server?.kill()
const raw = readdirSync(`${OUT}/raw-fc`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw-fc/${raw}`, `${OUT}/flowchart.webm`)
rmSync(`${OUT}/raw-fc`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/flowchart.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '27', '-movflags', '+faststart', `${OUT}/flowchart.mp4`])
console.log('wrote', `${OUT}/flowchart.mp4`)
