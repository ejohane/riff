// Records finding your way around a board: search three boards deep, back,
// bookmarks, links between items, the minimap, and a link that opens Riff
// right at an item.
//   node scripts/record-nav.mjs [outDir]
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
mkdirSync(`${OUT}/raw-nav`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw-nav`, size: { width: W, height: H } } })
await ctx.addInitScript(() => localStorage.setItem('riff:minimap', '1'))
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
const overlay = () => page.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:-40px;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:92px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 21px system-ui;padding:10px 18px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
  const keys = document.createElement('div')
  keys.id = 'keys'
  keys.style.cssText = 'position:fixed;z-index:9999;left:16px;bottom:16px;background:#fff;color:#1d1d1f;font:700 20px ui-monospace,Menlo,monospace;padding:8px 14px;border-radius:10px;box-shadow:0 4px 18px rgba(0,0,0,.18);pointer-events:none;display:none'
  document.body.append(keys)
})

const name = `nav-${Date.now()}`
await page.goto(`${BASE}/?demo=dive&board=${name}`)
await page.waitForSelector('body[data-ready=true]')
await overlay()
let n = 0
const shot = (label) => page.screenshot({ path: `${OUT}/nv-${String(++n).padStart(2, '0')}-${label}.png` })
const caption = async (t, label, wait = 900) => {
  await page.evaluate((t) => { const c = document.getElementById('cap'); c.textContent = t; c.style.display = t ? 'block' : 'none' }, t)
  await sleep(wait)
  if (label) await shot(label)
}
const key = async (combo, label = combo) => {
  await page.evaluate((l) => { const k = document.getElementById('keys'); k.textContent = l; k.style.display = 'block' }, label)
  await page.keyboard.press(combo)
  await sleep(500)
  await page.evaluate(() => (document.getElementById('keys').style.display = 'none'))
}
const landed = async (extra = 500) => {
  await page.waitForFunction(() => !window.__riff.app.camera.isAnimating)
  await sleep(extra)
}
const idOf = (text) => page.evaluate((t) => window.__riff.app.board.all().find((i) => i.text === t)?.id, text)
const at = (id, fx = 0.5, fy = 0.5) => page.evaluate(([id, fx, fy]) => { const a = window.__riff.app; const it = a.board.get(id); return a.camera.worldToScreen({ x: it.x + it.w * fx, y: it.y + it.h * fy }) }, [id, fx, fy])
const moveTo = async (p) => page.mouse.move(p.x, p.y, { steps: 14 })

await caption('A board with boards inside it, three deep', 'overview', 1500)

// 1. Search, three boards deep.
await key('Control+k', '⌘K')
await caption('⌘K searches this board and every board inside it', null, 600)
await page.keyboard.type('zooming in should', { delay: 70 })
await caption('Every match, and the boards it sits inside', 'search', 1600)
await key('Enter', '↵')
await caption('Enter flies straight there', null, 200)
await landed(300)
await caption('Three boards down, the note selected', 'arrived', 1500)
await key('Alt+ArrowLeft', '⌥←')
await landed(200)
await caption('⌥← flies back to where you were', 'back', 1300)

// 2. Search inside documents.
await key('Control+k', '⌘K')
await page.keyboard.type('annotate', { delay: 90 })
await caption('It reads inside documents too', 'search-doc', 1500)
await key('Enter', '↵')
await landed(300)
await caption('The interview notes, two boards down', 'doc-arrived', 1300)

// 3. Bookmark this place.
await page.keyboard.press('Escape')
await key('b', 'B')
await caption('B bookmarks what you see. Name it…', null, 500)
await page.keyboard.press('Control+a')
await page.keyboard.type('Interviews', { delay: 80 })
await sleep(300)
await shot('bookmark-name')
await page.keyboard.press('Enter')
await caption('…and it lives in the board file', 'bookmark-list', 1300)
await page.keyboard.press('Escape')
const crumb = page.locator('[data-testid=crumbs] button[data-target=board]')
const cb = await crumb.boundingBox()
await moveTo({ x: cb.x + cb.width / 2, y: cb.y + cb.height / 2 })
await crumb.click()
await landed(200)
await caption('Somewhere else entirely…', null, 900)
await key('1', '1')
await caption('1 jumps to your first bookmark', null, 300)
await landed(300)
await caption('1 jumps to your first bookmark', 'bookmark-jump', 1200)
await key('Alt+ArrowLeft', '⌥←')
await landed(400)

// 4. Link an item to a nested board.
const note = await page.evaluate(() => window.__riff.app.board.all().find((i) => i.type === 'note' && !i.parentId).id)
let p = await at(note, 0.5, 0.82)
await moveTo(p)
await page.mouse.click(p.x, p.y)
await sleep(300)
await page.mouse.click(p.x, p.y, { button: 'right' })
await caption('Link any item to any other: right-click › Link to…', null, 900)
const li = page.locator('[data-testid=menu-link]')
const lb = await li.boundingBox()
await moveTo({ x: lb.x + 40, y: lb.y + lb.height / 2 })
await sleep(300)
await li.click()
await page.keyboard.type('raw data', { delay: 80 })
await caption('Pick where it goes', 'link-pick', 1200)
await page.keyboard.press('Enter')
await page.keyboard.press('Escape')
await caption('A badge shows where the link goes', 'link-badge', 1500)
const badge = page.locator(`[data-testid=link-badge][data-id="${note}"]`)
const bb = await badge.boundingBox()
await moveTo({ x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 })
await sleep(300)
await badge.click()
await caption('Click it: straight into Raw data', null, 300)
await landed(300)
await caption('Click it: straight into Raw data', 'link-followed', 1300)
await key('Alt+ArrowLeft', '⌥←')
await landed(400)

// 5. The map.
await page.evaluate(() => { const a = window.__riff.app; const { w, h } = a.camera.viewport.peek(); a.camera.animateTo({ x: w / 2 / 2.2 - (-500), y: h / 2 / 2.2 - (-100), z: 2.2 }, 500) })
await landed(300)
await caption('The map, bottom right, shows where you are', 'map', 1500)
const mini = page.locator('[data-testid=minimap] canvas')
const mb = await mini.boundingBox()
await moveTo({ x: mb.x + mb.width * 0.82, y: mb.y + mb.height * 0.42 })
await sleep(300)
await page.mouse.click(mb.x + mb.width * 0.82, mb.y + mb.height * 0.42)
await caption('Click it to go there', null, 200)
await landed(300)
await caption('Click it to go there', 'map-click', 1000)
const r = await page.evaluate(() => window.__riff.app.nav.minimap.viewRect())
const s0 = { x: mb.x + r.x + r.w / 2, y: mb.y + r.y + r.h / 2 }
await moveTo(s0)
await page.mouse.down()
await caption('…or drag the frame to pan', null, 200)
for (let i = 1; i <= 40; i++) await page.mouse.move(s0.x - i * 3.2, s0.y + Math.sin(i / 8) * 14)
await page.mouse.up()
await caption('…or drag the frame to pan', 'map-drag', 900)
const research = await idOf('Research')
await page.evaluate((id) => window.__riff.app.nav.goToItem(id), research)
await landed(300)
await caption('Inside a board, the map shows that board', 'map-inside', 1500)

// 6. A link to an item opens Riff right there.
const ship = await idOf('Ship date: March 3')
const url = await page.evaluate((id) => window.__riff.app.nav.itemUrl(id), ship)
await caption('Copy link gives an address that opens right at the item', null, 1200)
await page.goto('about:blank')
await page.goto(url)
await page.waitForSelector('body[data-ready=true]')
await overlay()
await caption('Opened from the link: there it is', 'deep-link', 1800)
await caption('', null, 300)

await ctx.close()
await browser.close()
server?.kill()
const raw = readdirSync(`${OUT}/raw-nav`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw-nav/${raw}`, `${OUT}/nav.webm`)
rmSync(`${OUT}/raw-nav`, { recursive: true, force: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/nav.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/nav.mp4`])
console.log(`wrote ${OUT}/nav.mp4 and ${n} screenshots`)
