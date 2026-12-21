// Records renaming from the breadcrumb at the top: inside a nested board or a
// document, click its name, type, Enter. Real mouse and keyboard on the built
// app; the board's own data is read back after each step.
//   node scripts/record-crumb-rename.mjs [outDir]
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

await page.goto(`${BASE}/?demo=dive&board=cr-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:40px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 22px system-ui;padding:11px 20px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
let n = 0
const log = []
const crumbsText = () => page.evaluate(() => document.querySelector('[data-testid=crumbs]')?.textContent ?? '')
const caption = async (t, name, wait = 900, extra = {}) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  await sleep(wait)
  if (name) {
    await page.screenshot({ path: `${OUT}/cr-${String(++n).padStart(2, '0')}-${name}.png` })
    log.push({ shot: name, caption: t, breadcrumb: await crumbsText(), ...extra })
  }
}
const idOf = (text) => page.evaluate((t) => window.__riff.app.board.all().find((i) => i.text === t)?.id, text)
const item = (id) => page.evaluate((id) => window.__riff.app.board.get(id), id)
const focus = () => page.evaluate(() => window.__riff.app.state.focus.peek())
const screenBox = (id) => page.evaluate((id) => { const a = window.__riff.app; const it = a.board.get(id); const p = a.camera.worldToScreen({ x: it.x, y: it.y }); return { x: p.x, y: p.y, w: it.w * a.camera.z, h: it.h * a.camera.z } }, id)
const clickCrumbName = async () => {
  const b = await page.getByTestId('crumb-name').boundingBox()
  await page.mouse.move(b.x + b.width * 0.4, b.y + b.height / 2, { steps: 12 })
  await sleep(500)
  await page.mouse.click(b.x + b.width * 0.4, b.y + b.height / 2)
  await sleep(300)
}
const typeSlow = (t) => page.keyboard.type(t, { delay: 70 })

const launch = await idOf('Launch plan')
const research = await idOf('Research')

await caption('A board with boards inside it', '01-top', 1300)
// Into "Launch plan" by double-clicking its title bar.
let b = await screenBox(launch)
await page.mouse.move(b.x + b.w / 2, b.y + b.h * 0.03, { steps: 14 })
await page.mouse.dblclick(b.x + b.w / 2, b.y + b.h * 0.03)
await sleep(900)
await caption('Inside "Launch plan": its name is at the top', '02-inside', 1100)
await clickCrumbName()
await caption('Click the name: it becomes a field, all selected', '03-editing', 900)
await typeSlow('Q1 launch')
await caption('Type a new name…', '04-typed', 500)
await page.keyboard.press('Enter')
await caption('…Enter keeps it', '05-renamed', 1200, { stored: (await item(launch)).text })

// One level deeper.
b = await screenBox(research)
await page.mouse.move(b.x + b.w / 2, b.y + b.h * 0.03, { steps: 14 })
await page.mouse.dblclick(b.x + b.w / 2, b.y + b.h * 0.03)
await sleep(900)
await clickCrumbName()
await typeSlow('Not this')
await caption('Esc leaves the name alone', null, 500)
await page.keyboard.press('Escape')
await caption('Esc leaves the name alone', '06-esc', 1000, { stored: (await item(research)).text, stillInside: (await focus()) === research })
await clickCrumbName()
await typeSlow('User interviews')
await page.mouse.click(W * 0.75, H * 0.6)
await caption('Clicking away keeps it too', '07-click-away', 1300, { stored: (await item(research)).text })

// Back to the top, a fresh document, opened as a page.
await page.locator('[data-testid=crumbs] button[data-target=board]').click()
await sleep(900)
await caption('Back on the top board: the new names are on the boards', '08-top-renamed', 1500)
const doc = await page.evaluate(() => {
  const a = window.__riff.app
  const v = a.camera.viewportWorld()
  return a.board.create({ type: 'doc', x: v.x + v.w * 0.7, y: v.y + v.h * 0.66, w: v.w * 0.16, h: v.h * 0.2, s: 1 / a.camera.z })
})
await sleep(400)
b = await screenBox(doc)
await page.mouse.move(b.x + b.w / 2, b.y + b.h / 2, { steps: 14 })
await page.mouse.click(b.x + b.w / 2, b.y + b.h / 2)
await sleep(500)
const open = await page.getByTestId('expand-open').boundingBox()
await page.mouse.move(open.x + open.width / 2, open.y + open.height / 2, { steps: 12 })
await page.mouse.click(open.x + open.width / 2, open.y + open.height / 2)
await sleep(1000)
await page.keyboard.press('Escape') // stop typing in it; still open as a page
await sleep(400)
if ((await focus()) !== doc) await page.evaluate((id) => window.__riff.app.diveInto(id), doc)
await sleep(600)
await caption('A new document, open as a page: "Untitled document"', '09-untitled', 1300)
await clickCrumbName()
await typeSlow('Kickoff notes')
await page.keyboard.press('Enter')
await caption('Named from the top bar', '10-doc-named', 1300, { stored: (await item(doc)).title })
await page.evaluate(() => window.__riff.app.undo())
await caption('Undo puts the old name back', '11-undo', 1300, { stored: (await item(doc)).title ?? null })
await page.evaluate(() => window.__riff.app.redo())
await caption('Redo: named again', '12-redo', 1000, { stored: (await item(doc)).title })
await page.locator('[data-testid=crumbs] button[data-target=board]').click()
await sleep(1200)
await caption('Search finds it by its new name', null, 300)
await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
await sleep(400)
await typeSlow('kickoff')
await caption('Search finds it by its new name', '13-search', 1600, { firstHit: await page.getByTestId('finder-row').first().textContent() })
await page.keyboard.press('Escape')
await sleep(500)

writeFileSync(`${OUT}/transcript.json`, JSON.stringify(log, null, 2))
await ctx.close()
await browser.close()
server?.kill()
const rawFile = readdirSync(`${OUT}/raw`)[0]
renameSync(`${OUT}/raw/${rawFile}`, `${OUT}/crumb-rename.webm`)
rmSync(`${OUT}/raw`, { recursive: true, force: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/crumb-rename.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/crumb-rename.mp4`])
rmSync(`${OUT}/crumb-rename.webm`)
console.log('wrote', `${OUT}/crumb-rename.mp4`)
