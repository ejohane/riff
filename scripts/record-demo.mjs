// Records a narrated screen video of the canvas being used with real input,
// plus screenshots of each step. Output: proof/demo.mp4 and proof/*.png
//   node scripts/record-demo.mjs   (expects `vite preview` on :4173 or starts it)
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
mkdirSync(`${OUT}/raw`, { recursive: true })

const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
let shot = 0

// A visible cursor and caption, injected after every navigation (videos don't show the real cursor).
const chrome = async () => {
  await page.evaluate(() => {
    const c = document.createElement('div')
    c.id = 'demo-cursor'
    c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%);transition:width .1s,height .1s'
    document.body.append(c)
    addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
    addEventListener('pointerdown', () => { c.style.width = c.style.height = '28px' }, true)
    addEventListener('pointerup', () => { c.style.width = c.style.height = '18px' }, true)
    const cap = document.createElement('div')
    cap.id = 'demo-caption'
    cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:14px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 17px system-ui;padding:9px 16px;border-radius:12px;pointer-events:none;max-width:70%;text-align:center'
    document.body.append(cap)
  })
}
const caption = async (text, name) => {
  await page.evaluate((t) => (document.getElementById('demo-caption').textContent = t), text)
  await sleep(700)
  if (name) await page.screenshot({ path: `${OUT}/${String(++shot).padStart(2, '0')}-${name}.png` })
}
const glide = async (pts, steps = 18, delay = 12) => {
  await page.mouse.move(pts[0].x, pts[0].y, { steps: 10 })
  await page.mouse.down()
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    for (let k = 1; k <= steps; k++) {
      await page.mouse.move(a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps)
      await sleep(delay)
    }
  }
  await page.mouse.up()
}
const wheel = async (dx, dy, n, ctrl = false) => {
  if (ctrl) await page.keyboard.down('Control')
  for (let i = 0; i < n; i++) {
    await page.mouse.wheel(dx, dy)
    await sleep(16)
  }
  if (ctrl) await page.keyboard.up('Control')
}
const items = () => page.evaluate(() => window.__riff.app.board.all())

// ---- Scene 1: a board with a live video stand-in, a website, a document and a note.
const board = 'demo-' + Date.now()
await page.goto(`${BASE}/?board=${board}&perf`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const { app } = window.__riff
  app.board.delete(app.board.ids())
  const o = location.origin
  app.board.create({ type: 'embed', x: 40, y: 120, w: 520, h: 320, url: o + '/bench-embed.html', title: 'Live video stand-in (repaints every frame)' })
  app.board.create({ type: 'embed', x: 600, y: 120, w: 620, h: 360, url: o + '/demo-site.html', title: 'A website' })
  const d = app.board.create({ type: 'doc', x: 40, y: 480, w: 520, h: 250 })
  app.board.create({ type: 'note', x: 640, y: 520, w: 200, h: 200, text: 'Ideas go here', color: '#fff3a3' })
  app.board.undo.clear()
  window.__docId = d
  app.camera.set({ x: 0, y: 0, z: 1 })
})
await chrome()
await caption('Riff: a video, a website, a document and a note on one canvas', 'board')

// ---- Scene 2: pan and zoom with trackpad-style input.
await page.mouse.move(640, 400)
await caption('Two-finger scroll pans')
await wheel(6, 4, 40)
await wheel(-6, -4, 40)
await caption('Pinch zooms around the cursor')
await wheel(0, -6, 30, true)
await page.screenshot({ path: `${OUT}/${String(++shot).padStart(2, '0')}-zoomed-in.png` })
await wheel(0, 6, 45, true)
await wheel(0, -6, 15, true)
await page.evaluate(() => window.__riff.app.camera.animateTo({ x: 0, y: 0, z: 1 }))
await sleep(500)

// ---- Scene 3: ink over a playing video, a website, and a document.
await caption('Press D and draw: ink goes on top of the playing video')
await page.keyboard.press('d')
await page.locator('.riff-swatch').nth(1).click()
const circle = Array.from({ length: 33 }, (_, i) => ({ x: 300 + Math.cos((i / 32) * Math.PI * 2.1) * 170, y: 290 + Math.sin((i / 32) * Math.PI * 2.1) * 100 }))
await glide(circle, 4, 10)
await caption('...over a live website', null)
await glide([{ x: 650, y: 330 }, { x: 800, y: 300 }, { x: 980, y: 340 }, { x: 1150, y: 300 }], 14)
await caption('...and over a document, all in one stacking order', null)
await page.locator('.riff-swatch').nth(2).click()
await glide([{ x: 80, y: 640 }, { x: 300, y: 600 }, { x: 520, y: 650 }], 14)
await caption('The video kept playing underneath the whole time', 'ink-over-everything')
await sleep(800)

// ---- Scene 4: use the website inside the canvas.
await page.keyboard.press('v')
await caption('Double-click a website to use it; click the canvas to come back')
const frame = page.frameLocator('iframe[src*="demo-site"]')
const btn = await frame.locator('#b').boundingBox()
await page.mouse.dblclick(btn.x + 20, btn.y + 10)
await sleep(300)
for (let i = 0; i < 3; i++) {
  await page.mouse.click(btn.x + 20, btn.y + 10)
  await sleep(250)
}
await caption('Clicked the button inside the site 3 times', 'use-website')
await page.mouse.click(1000, 760)

// ---- Scene 5: write in the document.
await caption('Double-click the document to write')
await page.mouse.dblclick(300, 560)
await sleep(300)
await page.keyboard.type('Checkout ideas: cut it to two steps, keep the summary visible.', { delay: 25 })
await page.keyboard.press('Escape')
await caption('Rich text is stored in the board itself', 'document')

// ---- Scene 6: move things, undo and redo.
await caption('Drag to move. Ink and embeds move the same way')
await glide([{ x: 740, y: 620 }, { x: 900, y: 600 }], 20)
await caption('Undo (Cmd+Z) and redo (Shift+Cmd+Z)')
await page.keyboard.press('ControlOrMeta+z')
await sleep(500)
await page.keyboard.press('ControlOrMeta+z')
await sleep(500)
await page.keyboard.press('ControlOrMeta+Shift+z')
await sleep(500)
await page.keyboard.press('ControlOrMeta+Shift+z')
await sleep(400)

// ---- Scene 7: reload. Everything is saved locally.
const before = (await items()).length
await caption(`Reloading the page. Board has ${before} items...`)
await sleep(400)
await page.reload()
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => window.__riff.app.camera.set({ x: 0, y: 0, z: 1 }))
await chrome()
const after = (await items()).length
const openMs = await page.evaluate(() => window.__riff.app.openMs)
await caption(`After reload: ${after} items, opened in ${openMs.toFixed(0)} ms. Saved on this machine, no server`, 'after-reload')
await sleep(1200)

// ---- Scene 8: the stress board.
await page.goto(`${BASE}/?bench=1000&embeds=10&board=demo-bench-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await chrome()
await sleep(800)
await caption('Stress board: 1,000 items and 10 live embeds. Overlay top left shows frame times', 'stress-board')
await page.mouse.move(640, 400)
await wheel(0, 5, 50, true)
await caption('Zoomed out: all 1,000 items on screen. Embeds sleep when too small to use', 'stress-zoomed-out')
await wheel(0, -5, 50, true)
await wheel(8, 5, 50)
await wheel(-8, -5, 50)
await caption('Frame-time overlay after panning and zooming', 'stress-overlay')
await sleep(1000)

await ctx.close()
await browser.close()
server?.kill()
const raw = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw/${raw}`, `${OUT}/demo.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/demo.webm`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart', `${OUT}/demo.mp4`])
console.log('wrote', `${OUT}/demo.mp4`)
