// Records mixed sizes and colours inside one box: a big bold first line and
// small lines under it in a shape, a sticky note and a text item.
// Real mouse and keyboard on Riff's dev server (its own ~/.riff and boards),
// and an agent formatting text through Riff's own tool endpoint. The board's
// data is read back after each step into transcript.json.
//   node scripts/record-mixed-text.mjs [outDir]
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OUT = process.argv[2] ?? 'proof'
const root = mkdtempSync(join(tmpdir(), 'riff-mixed-'))
const port = 20000 + Math.floor(Math.random() * 20000)
const env = { ...process.env, RIFF_HOME: join(root, 'riff-home'), RIFF_BOARDS: join(root, 'boards'), RIFF_VITE_CACHE: join(root, 'vite') }
const server = spawn('node', ['node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort', '--bypass-lock'], { env, stdio: 'ignore' })
const BASE = `http://localhost:${port}`
const up = () => fetch(`${BASE}/riff/info`).then((r) => r.ok, () => false)
for (let i = 0; i < 150 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
const tool = async (name, args = {}) => {
  const r = await (await fetch(`${BASE}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })).json()
  if (r.isError) throw new Error(r.content[0].text)
  return JSON.parse(r.content[0].text)
}

mkdirSync(`${OUT}/raw`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

await page.goto(`${BASE}/?board=Mixed%20sizes`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const app = window.__riff.app
  app.board.delete(app.board.ids())
  app.board.undo.clear()
  app.camera.set({ x: 0, y: 0, z: 1 })
})
await page.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:118px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 22px system-ui;padding:11px 20px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
  const keys = document.createElement('div')
  keys.id = 'keys'
  keys.style.cssText = 'position:fixed;z-index:9999;right:24px;bottom:40px;background:#fff;color:#1d1d1f;font:700 20px ui-monospace,Menlo,monospace;padding:8px 14px;border-radius:10px;border:1.5px solid #c8c8cc;box-shadow:0 2px 8px rgba(0,0,0,.12);pointer-events:none;opacity:0;transition:opacity .2s'
  document.body.append(keys)
})
let n = 0
const log = []
const item = (id) => page.evaluate((id) => window.__riff.app.board.get(id), id)
const showKeys = async (k) => {
  await page.evaluate((k) => { const e = document.getElementById('keys'); e.textContent = k; e.style.opacity = '1'; clearTimeout(window.__kt); window.__kt = setTimeout(() => (e.style.opacity = '0'), 1400) }, k)
}
const caption = async (t, name, wait = 900, extra = {}) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  await sleep(wait)
  if (name) {
    await page.screenshot({ path: `${OUT}/rt-${String(++n).padStart(2, '0')}-${name}.png` })
    log.push({ shot: name, caption: t, ...extra })
  }
}
const press = async (combo, label) => {
  await showKeys(label)
  await sleep(250)
  await page.keyboard.press(combo)
  await sleep(350)
}
const shiftLeft = async (k) => {
  for (let i = 0; i < k; i++) {
    await page.keyboard.press('Shift+ArrowLeft')
    await sleep(45)
  }
}
const typeSlow = (t) => page.keyboard.type(t, { delay: 60 })
const moveTo = (x, y) => page.mouse.move(x, y, { steps: 14 })
const btn = async (mark) => {
  const b = await page.getByTestId(`format-${mark}`).boundingBox()
  await moveTo(b.x + b.width / 2, b.y + b.height / 2)
  await sleep(250)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  await sleep(400)
}
const add = (it) => page.evaluate((it) => window.__riff.app.board.create(it), it)


const swatch = async (hex) => {
  const b = await page.locator(`.riff-swatch[data-color="${hex}"]`).boundingBox()
  await moveTo(b.x + b.width / 2, b.y + b.height / 2)
  await sleep(250)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  await sleep(400)
}
const sizeBtn = async (k) => {
  const b = await page.getByTestId(`text-${k}`).boundingBox()
  await moveTo(b.x + b.width / 2, b.y + b.height / 2)
  await sleep(250)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  await sleep(400)
}
const HOME = process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home'
const END = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End'

const shape = await add({ type: 'shape', kind: 'rect', x: 90, y: 150, w: 360, h: 220, color: '#1d1d1f', fill: 'none', text: 'Launch plan\nowner: Erik\ndue Friday', fontSize: 18, align: 'middle', size: 2.5, dash: 'solid' })
await sleep(300)
await caption('One box, plain text: every word the same size', '01-start', 1400)

// Shape: first line XL and bold, last word red, the rest small.
await moveTo(270, 260)
await page.mouse.dblclick(270, 260)
await sleep(400)
await page.keyboard.press(HOME)
await page.keyboard.press('Shift+End')
await sleep(300)
await caption('Select the first line…', null, 600)
await sizeBtn('XL')
await press(`${MOD}+b`, 'Cmd + B')
await caption('…XL and bold: a heading inside the box', '02-shape-heading', 1200)
await page.keyboard.press(END)
await shiftLeft(6)
await swatch('#e5484d')
await caption('One word red, from the colours', '03-shape-red', 1100)
await page.keyboard.press(HOME)
await page.keyboard.press('ArrowDown')
await page.keyboard.press('Home')
for (let i = 0; i < 'owner: Erik\ndue'.length; i++) await page.keyboard.press('Shift+ArrowRight')
await sizeBtn('S')
await caption('The details small', '04-shape-small', 1200)
await page.keyboard.press('Escape')
await sleep(300)
log[log.length - 1].stored = (await item(shape)).runs

// Text item: typed with sizes picked as you go.
await page.keyboard.press('t')
await moveTo(560, 160)
await page.mouse.click(560, 160)
await sleep(300)
await press(`Shift+${MOD}+Period`, 'Shift + Cmd + .')
await press(`Shift+${MOD}+Period`, 'Shift + Cmd + .')
await typeSlow('Q1 roadmap')
await page.keyboard.press('Enter')
await press(`Shift+${MOD}+Comma`, 'Shift + Cmd + ,')
await press(`Shift+${MOD}+Comma`, 'Shift + Cmd + ,')
await press(`Shift+${MOD}+Comma`, 'Shift + Cmd + ,')
await typeSlow('draft, last edited Monday')
await caption('Pick a size, then type: big title, small line', '05-text-typed', 1300)
await page.keyboard.press('Escape')
await sleep(300)
const textId = await page.evaluate(() => window.__riff.app.board.all().find((i) => i.type === 'text').id)
log[log.length - 1].stored = (await item(textId)).runs

// Sticky note: a big bold first line, normal list, one blue name.
await page.keyboard.press('n')
await moveTo(680, 420)
await page.mouse.click(680, 420)
await sleep(500)
await press(`Shift+${MOD}+Period`, 'Shift + Cmd + .')
await press(`Shift+${MOD}+Period`, 'Shift + Cmd + .')
await press(`${MOD}+b`, 'Cmd + B')
await typeSlow('Risks')
await page.keyboard.press('Enter')
await typeSlow('vendor contract\nlegal review: ')
await swatch('#0b7cff')
await typeSlow('Sam')
await caption('Sticky notes too, and they still fit', '06-note', 1400)
await page.keyboard.press('Escape')
await sleep(300)
for (let i = 0; i < 3 && (await page.evaluate(() => window.__riff.app.state.focus.peek())); i++) {
  await page.keyboard.press('Escape')
  await sleep(700)
}
await page.evaluate(() => window.__riff.app.camera.set({ x: 0, y: 0, z: 1 }))
await sleep(500)
const noteId = await page.evaluate(() => window.__riff.app.board.all().find((i) => i.type === 'note').id)
await caption('All three boxes, each with mixed sizes and colours', '07-overview', 1400, { note: (await item(noteId)).runs })

// The agent writes the same with markdown spans.
const made = await tool('apply_ops', {
  board: 'Mixed sizes',
  ops: [{ op: 'create', type: 'shape', x: 90, y: 440, w: 360, h: 180, fill: 'tint', color: 'green', markdown: '<span size="XL">**Ship it**</span>\nif legal signs by <span color="red">Wednesday</span>\n<span size="S">agent, from the board tools</span>' }],
})
await sleep(900)
const read = await tool('read_board', { board: 'Mixed sizes' })
const fromAgent = read.items.find((i) => i.text?.startsWith('Ship it'))
await caption('Your agent writes sizes and colours too', '08-agent', 1500, { created: made.created, agentMarkdown: fromAgent?.markdown, shapeMarkdown: read.items.find((i) => i.id === shape)?.markdown })

await page.reload()
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:118px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 22px system-ui;padding:11px 20px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
const sizes = await page.evaluate(() => [...document.querySelectorAll('.riff-item span[data-size]')].map((e) => [e.textContent, e.dataset.size, parseFloat(getComputedStyle(e).fontSize)]))
await caption('After a reload it is all still there', '09-reloaded', 1600, { sizes })
const svg = await page.evaluate(() => window.__riff.app.exportSvg('all').svg)
// What the PNG export draws, rendered on its own.
const shot = await ctx.newPage()
await shot.setContent(`<body style="margin:0;background:#fff">${svg}</body>`)
await shot.locator('svg').first().screenshot({ path: `${OUT}/rt-10-export.png` })
await shot.close()
log.push({ export: 'svg', sizedTspans: (svg.match(/<tspan[^>]* font-size="/g) ?? []).length, colouredTspans: (svg.match(/<tspan[^>]* fill="/g) ?? []).length })

writeFileSync(`${OUT}/transcript.json`, JSON.stringify(log, null, 2))
await ctx.close()
await browser.close()
server.kill()
const rawFile = readdirSync(`${OUT}/raw`)[0]
renameSync(`${OUT}/raw/${rawFile}`, `${OUT}/mixed-text.webm`)
rmSync(`${OUT}/raw`, { recursive: true, force: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/mixed-text.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/mixed-text.mp4`])
rmSync(`${OUT}/mixed-text.webm`)
console.log('wrote', `${OUT}/mixed-text.mp4`)
