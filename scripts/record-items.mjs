// Records item types from extensions, for proof.
//   npm run build && node scripts/record-items.mjs [outDir]
// It starts its own Riff on a spare port with its own empty ~/.riff
// (RIFF_HOME) and boards folder, so your own are never touched. The script
// writes the files itself, exactly as an agent would; each file it writes is
// shown on screen as it is saved.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const OUT = resolve(process.argv[2] ?? 'proof/items')
mkdirSync(`${OUT}/raw`, { recursive: true })
const root = mkdtempSync(join(tmpdir(), 'riff-items-rec-'))
const HOME = join(root, '.riff')
const env = { ...process.env, RIFF_HOME: HOME, RIFF_BOARDS: join(root, 'boards') }
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7797'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const BASE = await new Promise((ok) => server.stdout.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))

const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
const t0 = Date.now()
const log = []

const overlays = async () => {
  await page.waitForSelector('body[data-ready=true]')
  await page.evaluate(() => {
    const cap = document.createElement('div')
    cap.id = 'cap'
    cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:76px;transform:translateX(-50%);background:rgba(20,20,22,.92);color:#fff;font:600 19px system-ui;padding:10px 18px;border-radius:14px;pointer-events:none;white-space:nowrap'
    document.body.append(cap)
    const file = document.createElement('pre')
    file.id = 'file'
    file.style.cssText = 'position:fixed;z-index:9999;right:16px;top:110px;max-width:470px;margin:0;background:#0f1115;color:#d7dae0;font:12.5px/1.45 ui-monospace,Menlo,monospace;padding:12px 14px;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.35);pointer-events:none;white-space:pre-wrap;display:none'
    document.body.append(file)
    const c = document.createElement('div')
    c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
    document.body.append(c)
    addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  })
}
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/it-${String(++n).padStart(2, '0')}-${name}.jpg`, quality: 85 })
const caption = (t) => page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
const showFile = (title, text) => page.evaluate(([title, text]) => {
  const f = document.getElementById('file')
  f.style.display = title ? 'block' : 'none'
  f.textContent = title ? `// ${title}\n${text}` : ''
}, [title, text])
/** Save a file into ~/.riff, the way an agent would, and show it on screen. */
const save = async (rel, text, note) => {
  await showFile(`~/.riff/${rel}${note ? `  (${note})` : ''}`, text)
  await sleep(700)
  mkdirSync(join(HOME, rel, '..'), { recursive: true })
  const at = Date.now()
  writeFileSync(join(HOME, rel), text)
  log.push({ t: (at - t0) / 1000, wrote: rel })
  return at
}
const waitRev = async (since) => {
  const rev = await page.evaluate(() => window.__riff.app.mold.rev)
  await page.waitForFunction((r) => window.__riff.app.mold.rev > r, rev)
  return Date.now() - since
}


const tool = async (name, args) => {
  const r = await (await fetch(`${BASE}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })).json()
  return JSON.parse(r.content[0].text)
}
const COUNTER = `// A new kind of item: a counter you can click.
export default function (riff) {
  riff.addItemType({
    type: 'counter',
    label: 'Counter',
    size: { w: 220, h: 160 },
    data: { n: 0 },
    editable: true,
    title: (item) => 'Count: ' + item.data.n,
    color: () => '#cfe4ff',
    mount(el, item, ctx) {
      el.style.cssText = 'display:flex;flex-direction:column;gap:8px;align-items:center;' +
        'justify-content:center;background:#cfe4ff;border-radius:14px;font:700 44px system-ui'
      el.innerHTML = '<b></b><button style="font:600 16px system-ui;padding:4px 14px">+1</button>'
      el.querySelector('button').onclick = () => ctx.setData({ n: ctx.get().data.n + 1 })
      const draw = (it) => (el.querySelector('b').textContent = it.data.n)
      draw(item)
      return { update: draw }
    },
  })
}
`
await page.goto(`${BASE}/?board=items`)
await overlays()
await page.evaluate(() => {
  const app = window.__riff.app
  app.board.delete(app.board.ids())
  app.board.create({ type: 'text', x: 0, y: -130, w: 600, h: 60, text: 'New kinds of items', fontSize: 44, color: '#1d1d1f' })
  app.board.create({ type: 'note', x: 0, y: 0, w: 220, h: 220, s: 1, text: 'The sticky note is built on the same interface', color: '#fff3a3' })
  app.camera.set(app.camera.fitState({ x: -80, y: -200, w: 1200, h: 700 }, 30, 1))
})
await caption('A board with a sticky note. The note is itself an item type')
await sleep(1500)
await shot('start')

await caption('An extension adds a new kind of item: a counter')
let at = await save('extensions/counter.js', COUNTER)
let ms = await waitRev(at)
log.push({ t: (Date.now() - t0) / 1000, applied: 'extensions/counter.js', msAfterSave: ms })
await sleep(900)
await showFile(null)
await caption('It comes with an “Add counter” command: here from search')
await page.keyboard.press('ControlOrMeta+k')
await page.getByTestId('finder-input').pressSequentially('add counter', { delay: 50 })
await sleep(800)
await shot('search')
await page.keyboard.press('Enter')
await sleep(900)
const id = await page.evaluate(() => [...window.__riff.app.state.selection.peek()][0])
await page.evaluate((id) => window.__riff.app.commit(new Map([[id, { x: 380, y: 20 }]])), id)
await sleep(500)
const el = page.locator(`[data-id="${id}"]`)
const box = await el.boundingBox()
await caption('Double-click to use it. Each click is saved in the board, and undoable')
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 })
await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
await sleep(400)
for (let i = 0; i < 4; i++) { await el.locator('button').click(); await sleep(350) }
await sleep(700)
await shot('clicked')
await page.keyboard.press('Escape')

await caption('Your agent can make one too (apply_ops, type “custom”)')
const r = await tool('apply_ops', { board: 'items', ops: [{ op: 'create', ref: 'k', type: 'custom', custom: 'counter', x: 680, y: 20, data: { n: 42 } }] })
log.push({ t: (Date.now() - t0) / 1000, agentCreated: r.created })
await sleep(1800)
await shot('agent-made')

await caption('Take the extension away: the items wait as placeholders, data kept')
await showFile('~/.riff/extensions/counter.js  (moved out of the folder)', '')
renameSync(join(HOME, 'extensions/counter.js'), join(HOME, 'counter.js.off'))
await sleep(1400)
await showFile(null)
await sleep(800)
await shot('placeholders')
await caption('Bring it back: they are counters again, at 4 and 42')
renameSync(join(HOME, 'counter.js.off'), join(HOME, 'extensions/counter.js'))
writeFileSync(join(HOME, 'extensions/counter.js'), COUNTER)
await sleep(1800)
await shot('back')
log.push({ itemsAtEnd: await page.evaluate(() => window.__riff.app.board.all().filter((i) => i.type === 'custom').map((i) => ({ custom: i.custom, data: i.data }))) })
await caption('Same interface as the sticky note. Nothing in Riff changed')
await sleep(1800)
await shot('end')

writeFileSync(`${OUT}/transcript.json`, JSON.stringify({ started: new Date(t0).toISOString(), steps: log }, null, 2))
await ctx.close()
await browser.close()
server.kill()
const vid = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw/${vid}`, `${OUT}/items.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
try {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/items.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/items.mp4`])
  rmSync(`${OUT}/items.webm`)
} catch {
  console.log('No ffmpeg: kept the .webm video.')
}
console.log(JSON.stringify(log, null, 1))
console.log('Saved to', OUT)
