// Records copy and paste of a drawing landing where the mouse is.
//   npx vite build && node scripts/record-paste-cursor.mjs [outDir]
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { preview } from 'vite'

const OUT = resolve(process.argv[2] ?? 'proof/paste-cursor')
mkdirSync(`${OUT}/raw`, { recursive: true })
const server = await preview({ preview: { port: 7798 } })
const BASE = server.resolvedUrls.local[0]
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
await page.goto(`${BASE}?board=paste-cursor`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const app = window.__riff.app
  app.board.delete(app.board.ids())
  app.camera.set({ x: 0, y: 0, z: 1 })
  const c = document.createElement('div')
  c.innerHTML = '<svg width="22" height="24" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6"/></svg>'
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;pointer-events:none;margin:-2px 0 0 -2px'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
})

// Draw a face with the pen.
const stroke = async (pts) => {
  await page.mouse.move(...pts[0])
  await page.mouse.down()
  for (const p of pts.slice(1)) await page.mouse.move(...p)
  await page.mouse.up()
}
const arc = (x, y, r, from, to, n = 30) => Array.from({ length: n + 1 }, (_, i) => { const t = from + ((to - from) * i) / n; return [x + r * Math.cos(t), y + r * Math.sin(t)] })
await page.keyboard.press('d')
await stroke(arc(260, 250, 80, 0, Math.PI * 2.02))
await stroke(arc(230, 230, 7, 0, Math.PI * 2, 10))
await stroke(arc(290, 230, 7, 0, Math.PI * 2, 10))
await stroke(arc(260, 255, 42, 0.3, Math.PI - 0.3))
await page.keyboard.press('v')
await page.keyboard.press('ControlOrMeta+a')
await page.keyboard.press('ControlOrMeta+c')
await sleep(700)

const facts = []
const paste = async (x, y) => {
  await page.mouse.move(x, y, { steps: 25 })
  await sleep(400)
  const count = await page.evaluate(() => window.__riff.app.board.all().length)
  await page.keyboard.press('ControlOrMeta+v')
  await page.waitForFunction((n) => window.__riff.app.board.all().length > n, count)
  const middle = await page.evaluate(() => {
    const app = window.__riff.app
    const l = [...app.state.selection.peek()].map((id) => app.board.get(id))
    const lo = (k) => Math.min(...l.map((i) => i[k]))
    const hi = (k, s) => Math.max(...l.map((i) => i[k] + i[s]))
    return app.camera.worldToScreen({ x: (lo('x') + hi('x', 'w')) / 2, y: (lo('y') + hi('y', 'h')) / 2 })
  })
  facts.push({ mouse: { x, y }, middleOfPastedDrawing: { x: Math.round(middle.x), y: Math.round(middle.y) } })
  await sleep(700)
}
await paste(900, 260)
await paste(600, 520)
await page.screenshot({ path: `${OUT}/pc-01-pasted.png` })
// Zoomed out too.
await page.keyboard.down('Control')
for (let i = 0; i < 20; i++) { await page.mouse.wheel(0, 5); await sleep(20) }
await page.keyboard.up('Control')
await paste(1000, 560)
await page.screenshot({ path: `${OUT}/pc-02-zoomed-out.png` })
writeFileSync(`${OUT}/numbers.json`, JSON.stringify(facts, null, 2))
console.log(JSON.stringify(facts))
await ctx.close()
await browser.close()
await server.close()
const raw = readdirSync(`${OUT}/raw`)[0]
renameSync(`${OUT}/raw/${raw}`, `${OUT}/paste-cursor.webm`)
rmSync(`${OUT}/raw`, { recursive: true, force: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/paste-cursor.webm`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/paste-cursor.mp4`])
rmSync(`${OUT}/paste-cursor.webm`)
process.exit(0)
