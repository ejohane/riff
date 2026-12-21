// Records rich text on the board: bold, italic, underline, strikethrough,
// code and highlight in sticky notes, shape labels, text and arrow labels.
// Real mouse and keyboard on Riff's dev server (its own ~/.riff and boards),
// and an agent formatting text through Riff's own tool endpoint. The board's
// data is read back after each step into transcript.json.
//   node scripts/record-rich-text.mjs [outDir]
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const OUT = process.argv[2] ?? 'proof'
const root = mkdtempSync(join(tmpdir(), 'riff-rich-'))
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

await page.goto(`${BASE}/?board=Launch%20review`)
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

// A small launch board to work on.
const shape = await add({ type: 'shape', kind: 'rect', x: 120, y: 200, w: 300, h: 130, color: '#1d1d1f', fill: 'none', text: 'Launch on Friday', fontSize: 22, align: 'middle', size: 2.5, dash: 'solid' })
const note = await add({ type: 'note', x: 560, y: 380, w: 240, h: 240, s: 1, text: '', color: '#fff3a3' })
const diamond = await add({ type: 'shape', kind: 'diamond', x: 900, y: 190, w: 240, h: 170, color: '#0b7cff', fill: 'tint', text: 'Go / no go', fontSize: 20, align: 'middle', size: 2.5, dash: 'solid' })
await page.evaluate(([a, b]) => window.__riff.app.board.create({ type: 'arrow', start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, startBind: a, endBind: b, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, x: 0, y: 0, w: 1, h: 1, startHead: 'none', endHead: 'arrow', color: '#1d1d1f', size: 2.5, text: '', route: 'straight', fontSize: 16 }), [shape, diamond])
await sleep(300)
await caption('Text on the board: a shape, a sticky note, an arrow', '01-start', 1400)

// 1. A text title: T, click, type, select words, Cmd+B.
await page.keyboard.press('t')
await moveTo(130, 110)
await page.mouse.click(130, 110)
await sleep(300)
await typeSlow('Q1 launch review')
await sleep(200)
await shiftLeft(6)
await caption('Select words while typing…', null, 500)
await press(`${MOD}+b`, 'Cmd + B')
await caption('…Cmd+B makes them bold', '02-text-bold', 1100)
await page.keyboard.press('Escape')
await sleep(300)
const title = await page.evaluate(() => window.__riff.app.board.all().find((i) => i.type === 'text').id)
log[log.length - 1].stored = (await item(title)).runs

// 2. A shape label: double-click, select "Friday", bold + underline from the keyboard.
const sb = { x: 120 + 150, y: 200 + 65 }
await moveTo(sb.x, sb.y)
await page.mouse.dblclick(sb.x, sb.y)
await sleep(400)
await page.keyboard.press('End')
await shiftLeft(6)
await press(`${MOD}+b`, 'Cmd + B')
await press(`${MOD}+u`, 'Cmd + U')
await caption('Shape labels too: bold and underline "Friday"', '03-shape-bold-underline', 1100)
await page.keyboard.press('Escape')
await sleep(300)
log[log.length - 1].stored = (await item(shape)).runs

// 3. A sticky note: italic for what you type next, then highlight a word with the button.
const nb = { x: 560 + 120, y: 380 + 120 }
await moveTo(nb.x, nb.y)
await page.mouse.click(nb.x, nb.y)
await sleep(300)
await page.keyboard.press('Enter')
await sleep(400)
await typeSlow('Risk: ')
await press(`${MOD}+i`, 'Cmd + I')
await typeSlow('vendor contract')
await press(`${MOD}+i`, 'Cmd + I')
await typeSlow(' not signed')
await caption('Cmd+I with nothing selected: what you type next is italic', '04-note-italic', 1200)
await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
await sleep(100)
for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight')
await sleep(300)
await caption('The format buttons appear while you type', null, 600)
await btn('hl')
await btn('b')
await caption('Highlight and bold from the buttons; you keep typing', '05-note-highlight', 1300)
await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
await page.keyboard.press('Enter')
await typeSlow('Owner: ')
await press(`${MOD}+e`, 'Cmd + E')
await typeSlow('legal-team')
await caption('Code style for names and commands (Cmd+E)', '06-note-code', 1200)
await page.keyboard.press('Escape')
await sleep(300)
// Out of the note, back to the whole board.
for (let i = 0; i < 3 && (await page.evaluate(() => window.__riff.app.state.focus.peek())); i++) {
  await page.keyboard.press('Escape')
  await sleep(700)
}
await page.evaluate(() => window.__riff.app.camera.set({ x: 0, y: 0, z: 1 }))
await sleep(400)
log[log.length - 1].stored = (await item(note)).runs

// 4. Arrow label: double-click the arrow, type, strike a word.
const arrowId = await page.evaluate(() => window.__riff.app.board.all().find((i) => i.type === 'arrow').id)
const mid = await page.evaluate((id) => { const a = window.__riff.app.board.get(id); return { x: (a.a.x + a.b.x) / 2, y: (a.a.y + a.b.y) / 2 } }, arrowId)
const ms = await page.evaluate((p) => window.__riff.app.camera.worldToScreen(p), mid)
await moveTo(ms.x, ms.y)
await page.mouse.dblclick(ms.x, ms.y)
await sleep(400)
await typeSlow('Thursday Friday')
await page.keyboard.press('Home')
for (let i = 0; i < 8; i++) await page.keyboard.press('Shift+ArrowRight')
await press(`Shift+${MOD}+s`, 'Shift + Cmd + S')
await caption('Arrow labels: strike through (Shift+Cmd+S)', '07-arrow-strike', 1200)
await page.keyboard.press('Escape')
await sleep(300)
log[log.length - 1].stored = (await item(arrowId)).runs

// 5. Whole items: select two, one click formats all their text; again turns it off.
await page.evaluate(([a, b]) => window.__riff.app.state.select([a, b]), [diamond, title])
await sleep(400)
await caption('Select whole items…', null, 700)
await btn('i')
await caption('…one click formats all their text', '08-items-italic', 1200, { diamond: (await item(diamond)).runs })
await press(`${MOD}+i`, 'Cmd + I')
await caption('Again turns it off', '09-items-off', 1000, { diamond: (await item(diamond)).runs ?? null })
await press(`${MOD}+z`, 'Cmd + Z')
await caption('Undo brings it back, one step', '10-undo', 1100, { diamond: (await item(diamond)).runs })
await page.evaluate(() => window.__riff.app.state.select([]))

// 6. The agent writes and reads formatting through Riff's tools (markdown).
await caption('Your agent can format text too…', null, 900)
const made = await tool('apply_ops', {
  board: 'Launch review',
  ops: [{ op: 'create', type: 'note', x: 900, y: 420, w: 260, h: 200, color: 'green', markdown: 'Agent: **ship it** if _legal_ signs by ==Wednesday==' }],
})
await sleep(900)
const read = await tool('read_board', { board: 'Launch review' })
const fromAgent = read.items.find((i) => i.type === 'note' && i.text.startsWith('Agent'))
const humanNote = read.items.find((i) => i.id === note)
await page.evaluate((lines) => {
  const box = document.createElement('pre')
  box.id = 'agentbox'
  box.style.cssText = 'position:fixed;z-index:9999;left:24px;top:400px;max-width:520px;white-space:pre-wrap;background:#1d1d1f;color:#e8e8ea;font:13px/1.5 ui-monospace,Menlo,monospace;padding:12px 14px;border-radius:12px;box-shadow:0 6px 20px rgba(0,0,0,.25)'
  box.textContent = lines
  document.body.append(box)
}, `apply_ops  create note  markdown:\n  ${JSON.stringify('Agent: **ship it** if _legal_ signs by ==Wednesday==')}\n\nread_board  → your note's markdown:\n  ${JSON.stringify(humanNote?.markdown)}`)
await caption('…and reads it back as markdown', '11-agent', 2500, { created: made.created, agentNoteMarkdown: fromAgent?.markdown, yourNoteMarkdown: humanNote?.markdown })

// 7. Reload: it all stays.
await page.reload()
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:118px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 22px system-ui;padding:11px 20px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
await caption('After a reload, every bit of formatting is still there', '12-reloaded', 1600, {
  strong: await page.locator('strong').count(),
  em: await page.locator('em').count(),
  u: await page.locator('u').count(),
  s: await page.locator('.riff-item s').count(),
  code: await page.locator('.riff-item code').count(),
  mark: await page.locator('mark').count(),
})
const png = await page.evaluate(() => window.__riff.app.exportSvg('all').svg)
log.push({ export: 'svg', boldTspans: (png.match(/font-weight="700"/g) ?? []).length, italicTspans: (png.match(/font-style="italic"/g) ?? []).length })

writeFileSync(`${OUT}/transcript.json`, JSON.stringify(log, null, 2))
await ctx.close()
await browser.close()
server.kill()
const rawFile = readdirSync(`${OUT}/raw`)[0]
renameSync(`${OUT}/raw/${rawFile}`, `${OUT}/rich-text.webm`)
rmSync(`${OUT}/raw`, { recursive: true, force: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/rich-text.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/rich-text.mp4`])
rmSync(`${OUT}/rich-text.webm`)
console.log('wrote', `${OUT}/rich-text.mp4`)
