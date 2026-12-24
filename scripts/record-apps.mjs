// Records apps on the board, for proof.
//   npm run build && node scripts/record-apps.mjs [outDir]
// It starts its own Riff on a spare port with its own empty ~/.riff
// (RIFF_HOME) and boards folder, so your own are never touched. The agent's
// calls go to the same /riff/tool endpoint riff-mcp uses; each is shown on
// screen as it is made.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'

const OUT = resolve(process.argv[2] ?? 'proof/apps')
mkdirSync(`${OUT}/raw`, { recursive: true })
const root = mkdtempSync(join(tmpdir(), 'riff-apps-rec-'))
const HOME = join(root, '.riff')
const env = { ...process.env, RIFF_HOME: HOME, RIFF_BOARDS: join(root, 'boards') }
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7798'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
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
const shot = (name) => page.screenshot({ path: `${OUT}/ap-${String(++n).padStart(2, '0')}-${name}.jpg`, quality: 85 })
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
  if (r.isError) throw new Error(r.content[0].text)
  return JSON.parse(r.content[0].text)
}
/** An agent's call, shown on screen while it runs. */
const agent = async (label, name, args, shown) => {
  await showFile(`agent → ${name}  (${label})`, shown ?? JSON.stringify(args, null, 2))
  await sleep(900)
  const at = Date.now()
  const r = await tool(name, args)
  log.push({ t: (at - t0) / 1000, agent: name, label, ms: Date.now() - at })
  return r
}
const KANBAN = readFileSync(new URL('../tests/fixtures/kanban-app.html', import.meta.url), 'utf8')

await page.goto(`${BASE}/?board=apps`)
await overlays()
await page.evaluate(() => {
  const app = window.__riff.app
  app.board.delete(app.board.ids())
  app.board.create({ type: 'text', x: 0, y: -150, w: 900, h: 60, text: 'Launch plan', fontSize: 44, color: '#1d1d1f' })
  app.board.create({ type: 'note', x: 0, y: 0, w: 220, h: 220, s: 1, text: 'Ship Friday. Track the work here', color: '#fff3a3' })
  app.camera.set(app.camera.fitState({ x: -60, y: -200, w: 940, h: 700 }, 30, 1))
})
await caption('A board. Ask your agent for a kanban that lives on it')
await sleep(1500)
await shot('start')

const r = await agent('makes an app', 'apply_ops', { board: 'apps', ops: [{ op: 'create', ref: 'k', type: 'app', title: 'Launch kanban', x: 280, y: -20, html: KANBAN, state: { cards: [{ id: 'a', text: 'Write the pricing page', col: 0 }, { id: 'b', text: 'Email beta users', col: 1 }, { id: 'c', text: 'Fix signup bug', col: 2 }] } }] },
  `apply_ops([{ op: "create", type: "app",
  title: "Launch kanban",
  html: "<!doctype html>… (${KANBAN.length} characters)",
  state: { cards: [
    { text: "Write the pricing page", col: 0 },
    { text: "Email beta users", col: 1 },
    { text: "Fix signup bug", col: 2 } ] } }])`)
const id = r.created.k
await caption('The app is saved inside the board: its HTML and its state')
await sleep(2200)
await showFile(null)
await shot('made')
const el = page.locator(`[data-id="${id}"]`)
const fr = page.frameLocator(`[data-id="${id}"] iframe`).frameLocator('iframe')
const box = await el.boundingBox()
await caption('Double-click to use it: move a card, add one')
await page.mouse.move(box.x + box.width / 2, box.y + 30, { steps: 10 })
await page.mouse.dblclick(box.x + box.width / 2, box.y + 30)
await sleep(500)
await fr.locator('[data-card="a"] button').click()
await sleep(700)
await fr.locator('input').click()
await fr.locator('input').pressSequentially('Record demo video', { delay: 45 })
await fr.locator('form button').click()
await sleep(900)
await shot('used')
await page.keyboard.press('Escape')

const read = await agent('reads it', 'read_board', { board: 'apps' }, 'read_board({ board: "apps" })')
const st = read.items.find((i) => i.id === id).state
log.push({ agentRead: st })
await showFile('agent ← read_board  (the app\'s state, as it reads it)', JSON.stringify(st, null, 1).slice(0, 700))
await caption('Your agent reads what you did: every change is saved state')
await sleep(2600)
await shot('agent-reads')
await agent('adds a card', 'apply_ops', { board: 'apps', ops: [{ op: 'update', id, state: { cards: [...st.cards, { id: 'z', text: 'Agent: draft launch tweet', col: 0 }] } }] },
  'apply_ops([{ op: "update", id, state: { cards: [ …, { text: "Agent: draft launch tweet", col: 0 } ] } }])')
await caption('The agent changes it; the running app updates in place')
await sleep(1600)
await showFile(null)
await shot('agent-changed')

await caption('Undo takes back the agent’s change too, one step at a time')
await page.keyboard.press('ControlOrMeta+z')
await sleep(1100)
await shot('undo')
await page.keyboard.press('ControlOrMeta+Shift+z')
await sleep(600)

const probe = await fr.locator('body').evaluate(async () => {
  const out = {}
  try { await fetch('https://example.com'); out.internet = 'reached' } catch { out.internet = 'blocked' }
  try { await fetch('/riff/library'); out.riffServer = 'reached' } catch { out.riffServer = 'blocked' }
  try { out.riffPage = String(parent.document.title) } catch { out.riffPage = 'blocked' }
  try { out.storage = String(localStorage.length) } catch { out.storage = 'blocked' }
  return out
})
log.push({ sandboxProbe: probe })
await showFile('run inside the app (what an app can reach)', Object.entries(probe).map(([k, v]) => `${k.padEnd(12)} ${v}`).join('\n'))
await caption('Locked in: no internet, no Riff, no other boards')
await sleep(2600)
await shot('sandbox')
await showFile(null)

await caption('Zoom out: it is a card on the board like anything else')
await page.evaluate(() => { const a = window.__riff.app; a.camera.set({ ...a.camera.state.peek(), z: 0.03 }) })
await page.evaluate(() => window.__riff.app.zoomToFit?.())
await sleep(400)
await page.evaluate((id) => { const a = window.__riff.app; const it = a.board.get(id); a.camera.set(a.camera.fitState({ x: it.x - 2600, y: it.y - 1600, w: 6000, h: 3600 }, 0, 1)) }, id)
await sleep(1500)
await shot('card')
await caption('Search finds it by what is on it')
await page.keyboard.press('ControlOrMeta+k')
await page.getByTestId('finder-input').pressSequentially('launch tweet', { delay: 50 })
await sleep(1200)
await shot('search')
await page.keyboard.press('Enter')
await sleep(1800)
await caption('One board, one app, saved in the .riff file. Nothing in Riff changed')
await sleep(1600)
await shot('end')

writeFileSync(`${OUT}/transcript.json`, JSON.stringify({ started: new Date(t0).toISOString(), steps: log }, null, 2))
await ctx.close()
await browser.close()
server.kill()
const vid = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw/${vid}`, `${OUT}/apps.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
try {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/apps.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/apps.mp4`])
  rmSync(`${OUT}/apps.webm`)
} catch {
  console.log('No ffmpeg: kept the .webm video.')
}
console.log(JSON.stringify(log, null, 1))
console.log('Saved to', OUT)
