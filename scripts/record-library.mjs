// Records the library in a real Riff (the dev server, boards in a folder):
// open it over a board, search inside boards, switch, make a board, rename,
// delete and undo, and shows the boards folder changing alongside.
//   node scripts/record-library.mjs [outDir]
import { chromium, devices } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OUT = process.argv[2] ?? 'proof'
const home = mkdtempSync(join(tmpdir(), 'riff-record-'))
const DIR = join(home, 'boards')
const env = { ...process.env, RIFF_BOARDS: DIR, RIFF_HOME: join(home, 'state'), RIFF_VITE_CACHE: join(home, 'vite') }
const PORT = 5199
const BASE = `http://localhost:${PORT}`
const server = spawn('node', ['node_modules/vite/bin/vite.js', '--port', String(PORT), '--strictPort', '--bypass-lock'], { env, stdio: 'ignore' })
const up = () => fetch(`${BASE}/riff/info`).then((r) => r.ok, () => false)
for (let i = 0; i < 100 && !(await up()); i++) await new Promise((r) => setTimeout(r, 150))
execFileSync('node', ['scripts/seed-library.mjs', BASE], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 800))

/** What is in the boards folder, the way `ls ~/boards` would show it. */
const folder = () => (existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.riff')).map((f) => decodeURIComponent(f)).sort() : [])

mkdirSync(`${OUT}/raw-library`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw-library`, size: { width: W, height: H } } })
// The pointer, a caption and the folder listing survive page loads (switching boards is a page load).
await ctx.addInitScript(() => {
  addEventListener('DOMContentLoaded', () => {
    const c = document.createElement('div')
    c.style.cssText = 'position:fixed;z-index:9999;left:-40px;top:-40px;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
    const at = JSON.parse(sessionStorage.getItem('rec-pointer') ?? 'null')
    if (at) (c.style.left = at[0] + 'px'), (c.style.top = at[1] + 'px')
    document.body.append(c)
    addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; sessionStorage.setItem('rec-pointer', JSON.stringify([e.clientX, e.clientY])) }, true)
    const cap = document.createElement('div')
    cap.id = 'cap'
    cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:92px;transform:translateX(-50%);background:rgba(20,20,22,.92);color:#fff;font:600 21px system-ui;padding:11px 20px;border-radius:14px;pointer-events:none;white-space:nowrap'
    cap.textContent = sessionStorage.getItem('rec-cap') ?? ''
    cap.hidden = !cap.textContent
    document.body.append(cap)
    const ls = document.createElement('pre')
    ls.id = 'ls'
    ls.style.cssText = 'position:fixed;z-index:9999;right:14px;bottom:14px;margin:0;background:#0d1117;color:#7ee787;font:12px/1.5 ui-monospace,Menlo,monospace;padding:9px 12px;border-radius:10px;pointer-events:none;box-shadow:0 6px 20px rgba(0,0,0,.25);white-space:pre'
    ls.textContent = sessionStorage.getItem('rec-ls') ?? ''
    document.body.append(ls)
  })
})
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/lb-${String(++n).padStart(2, '0')}-${name}.png` })
/** Show the folder as it is on disk right now, in the corner of the video. */
const showFolder = async () => {
  const text = `$ ls ~/boards\n${folder().join('\n')}`
  await page.evaluate((t) => { sessionStorage.setItem('rec-ls', t); const e = document.getElementById('ls'); if (e) e.textContent = t }, text)
}
const caption = async (t, name, wait = 900) => {
  await showFolder()
  await page.evaluate((t) => { sessionStorage.setItem('rec-cap', t); const c = document.getElementById('cap'); if (c) { c.textContent = t; c.hidden = !t } }, t)
  await sleep(wait)
  if (name) await shot(name)
}
const press = async (loc) => {
  const b = await page.locator(loc).first().boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 14 })
  await sleep(220)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
}
const boardReady = () => page.waitForSelector('body[data-ready=true]')
/** Wait for the switch to `name` to finish (the old page is ready too, until it goes). */
const landed = async (name) => {
  await page.waitForURL((u) => u.searchParams.get('board') === name)
  await boardReady()
}
const folderSettles = async (test) => {
  for (let i = 0; i < 50 && !test(folder()); i++) await sleep(100)
}
const libReady = () => page.waitForSelector('.riff-lib[data-loaded=true]:not([hidden])')

await page.goto(`${BASE}/?board=${encodeURIComponent('Launch plan')}`)
await boardReady()
await caption('Riff, on the board “Launch plan”', 'board', 1500)
await press('[data-testid=board-chip]')
await libReady()
await caption('The board button opens the library: every board, newest first', 'library', 2200)

await page.keyboard.type('figma', { delay: 90 })
await caption('Search looks inside boards, not just at names', 'search-content', 2000)
await page.keyboard.press('Enter')
await landed('Research notes')
await caption('Enter opens it', 'switched', 1500)

await page.keyboard.press('Control+o')
await libReady()
await caption('Cmd+O, and the board you were on before is already picked', 'quick-switch', 1800)
await page.keyboard.press('Enter')
await landed('Launch plan')
await caption('Enter: straight back to “Launch plan”', 'back', 1400)

await page.keyboard.press('Control+o')
await libReady()
await sleep(500)
await press('[data-testid=new-board]')
await caption('New board: name it…', null, 700)
await page.locator('.riff-lib-rename').fill('')
await page.keyboard.type('Offsite ideas', { delay: 70 })
await caption('New board: name it…', 'new-name', 600)
await page.keyboard.press('Enter')
await landed('Offsite ideas')
await caption('…and you are on it, empty and ready. It is a file in ~/boards already', 'new-board', 2200)
await page.keyboard.press('n')
await page.mouse.move(560, 360, { steps: 12 })
await page.mouse.click(560, 360)
await sleep(300)
await page.keyboard.type('Kayaks or a cooking class?', { delay: 45 })
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
await page.keyboard.press('d')
await page.mouse.move(820, 380)
await page.mouse.down()
for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI * 2.1; await page.mouse.move(890 + Math.cos(a) * 110, 420 + Math.sin(a) * 60); await sleep(10) }
await page.mouse.up()
await page.keyboard.press('v')
await caption('Put something on it', 'drawn', 1200)

await page.keyboard.press('Control+o')
await libReady()
await caption('Back in the library, its card shows what is on it', 'card-preview', 2000)
const card = (name) => `[data-testid=board-card][data-name="${name}"]`
await page.locator(card('Offsite ideas')).hover()
await press(`${card('Offsite ideas')} .riff-lib-more`)
await caption('Rename from the card menu (or F2)', null, 900)
await press('.riff-lib-menu button:has-text("Rename")')
await page.locator('.riff-lib-rename').fill('')
await page.keyboard.type('Team offsite 2027', { delay: 60 })
await caption('Rename from the card menu (or F2)', 'renaming', 500)
await page.keyboard.press('Enter')
await folderSettles((f) => f.includes('Team offsite 2027.riff'))
await caption('Renamed, and the file on disk with it', 'renamed', 2000)

await page.locator(card('Sketches')).hover()
await press(`${card('Sketches')} .riff-lib-more`)
await sleep(300)
await press('.riff-lib-menu button:has-text("Delete")')
await folderSettles((f) => !f.includes('Sketches.riff'))
await caption('Delete: no question asked, it goes to ~/boards/.trash', 'deleted', 2000)
await press('.riff-lib-toast button')
await folderSettles((f) => f.includes('Sketches.riff'))
await caption('Undo puts it back', 'undone', 2000)

await page.keyboard.press('Escape')
await sleep(400)
await caption('Esc: back to your board', 'end', 1600)
await ctx.close()

// Phone size.
const phone = await browser.newContext({ ...devices['iPhone 13'], browserName: undefined })
const pp = await phone.newPage()
await pp.goto(`${BASE}/?library`)
await pp.waitForSelector('.riff-lib[data-loaded=true]')
await pp.waitForTimeout(1200)
await pp.screenshot({ path: `${OUT}/lb-${String(++n).padStart(2, '0')}-phone-library.png` })
await pp.goto(`${BASE}/?board=${encodeURIComponent('Launch plan')}`)
await pp.waitForSelector('body[data-ready=true]')
await pp.waitForTimeout(800)
await pp.screenshot({ path: `${OUT}/lb-${String(++n).padStart(2, '0')}-phone-board.png` })
await phone.close()

await browser.close()
server.kill()
const raws = readdirSync(`${OUT}/raw-library`).filter((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw-library/${raws[0]}`, `${OUT}/library.webm`)
rmSync(`${OUT}/raw-library`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/library.webm`, '-vf', 'scale=1024:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '25', '-movflags', '+faststart', `${OUT}/library.mp4`])
console.log('wrote', `${OUT}/library.mp4`)
console.log('folder at the end:', folder())
