// Records renaming a board by clicking its title (top left), in a real Riff
// (the dev server, boards in a folder), with the folder shown alongside.
//   node scripts/record-rename.mjs [outDir]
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
await new Promise((r) => setTimeout(r, 800))

/** What is in the boards folder, the way `ls ~/boards` would show it. */
const folder = () => (existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith('.riff')).map((f) => decodeURIComponent(f)).sort() : [])

mkdirSync(`${OUT}/raw-rename`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, recordVideo: { dir: `${OUT}/raw-rename`, size: { width: W, height: H } } })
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
    ls.style.cssText = 'position:fixed;z-index:9999;left:14px;bottom:14px;margin:0;background:#0d1117;color:#7ee787;font:12px/1.5 ui-monospace,Menlo,monospace;padding:9px 12px;border-radius:10px;pointer-events:none;box-shadow:0 6px 20px rgba(0,0,0,.25);white-space:pre'
    ls.textContent = sessionStorage.getItem('rec-ls') ?? ''
    document.body.append(ls)
  })
})
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/rn-${String(++n).padStart(2, '0')}-${name}.png` })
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

const tool = async (name, args) => {
  const r = await (await fetch(`${BASE}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })).json()
  return JSON.parse(r.content[0].text)
}
await tool('apply_ops', { board: 'Untitled', ops: [
  { op: 'create', type: 'note', x: -260, y: -120, w: 220, h: 200, text: 'Who is the buyer?', color: '#fff3a3' },
  { op: 'create', type: 'note', x: 0, y: -120, w: 220, h: 200, text: 'Three tiers or two?', color: '#c9f2d4' },
  { op: 'create', type: 'note', x: 260, y: -120, w: 220, h: 200, text: 'Annual discount', color: '#d6e6ff' },
] })
await tool('create_board', { board: 'Roadmap' }).catch(() => tool('apply_ops', { board: 'Roadmap', ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'Q1' }] }))
await new Promise((r) => setTimeout(r, 600))

await page.goto(`${BASE}/?board=Untitled`)
await boardReady()
await page.waitForSelector('.riff-live[data-state=live]')
await page.evaluate(() => (window.__sameTab = true))
await caption('A board called “Untitled”', 'untitled', 1600)
const t = await page.getByTestId('board-title').boundingBox()
await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 18 })
await caption('Hover the title: it reads as editable', 'hover', 1300)
await page.mouse.click(t.x + t.width / 2, t.y + t.height / 2)
await caption('Click it: the name is selected, ready to type over', 'editing', 1500)
await page.keyboard.type('Roadmap', { delay: 70 })
await page.keyboard.press('Enter')
await caption('A name that’s taken says why, and you keep editing', 'taken', 2000)
await page.keyboard.press('ControlOrMeta+a')
await page.keyboard.type('Pricing workshop', { delay: 70 })
await sleep(400)
await page.keyboard.press('Enter')
for (let i = 0; i < 50 && !folder().includes('Pricing workshop.riff'); i++) await sleep(100)
await caption('Enter: renamed, and the file on disk with it. Same tab, still live', 'renamed', 2600)
const same = await page.evaluate(() => window.__sameTab === true)
await tool('apply_ops', { board: 'Pricing workshop', ops: [{ op: 'create', type: 'note', x: 0, y: 140, w: 220, h: 200, text: 'Agent: here under the new name', color: '#ffd9cc' }] })
await caption('An agent writes to “Pricing workshop” and it shows up live', 'agent', 2400)
await page.getByTestId('board-title').click()
await page.keyboard.type('Nope', { delay: 70 })
await sleep(300)
await page.keyboard.press('Escape')
await caption('Esc keeps the old name', 'escape', 1600)
await press('[data-testid=board-library]')
await page.waitForSelector('.riff-lib[data-loaded=true]:not([hidden])')
await caption('The logo still opens all boards', 'library', 2200)
await ctx.close()
await browser.close()
server.kill()
const raws = readdirSync(`${OUT}/raw-rename`).filter((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw-rename/${raws[0]}`, `${OUT}/rename.webm`)
rmSync(`${OUT}/raw-rename`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/rename.webm`, '-vf', 'scale=1024:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '25', '-movflags', '+faststart', `${OUT}/rename.mp4`])
rmSync(`${OUT}/rename.webm`)
console.log('same tab, never reloaded:', same)
console.log('folder at the end:', folder())
