// Records molding Riff from comments on its own interface, for proof.
//   npm run build && node scripts/record-molding.mjs [outDir]
// It starts its own Riff on a spare port with its own empty ~/.riff
// (RIFF_HOME) and boards folder, so your own are never touched. Comments are
// answered by tests/fixtures/stand-in-molder.mjs (no signed-in agent in the
// cloud): it goes through riff-mcp's read_riff_folder and write_riff_file like
// a real agent, but only knows three requests.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { readFileSync } from 'node:fs'

const OUT = resolve(process.argv[2] ?? 'proof/molding')
mkdirSync(`${OUT}/raw`, { recursive: true })
const root = mkdtempSync(join(tmpdir(), 'riff-molding-rec-'))
const HOME = join(root, '.riff')
const env = { ...process.env, RIFF_HOME: HOME, RIFF_BOARDS: join(root, 'boards'), RIFF_AGENT: 'command', RIFF_AGENT_COMMAND: `node ${resolve('tests/fixtures/stand-in-molder.mjs')}`, RIFF_AGENT_NAME: 'Agent', RIFF_AGENT_TOOLS: '1' }
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7799'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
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
const shot = (name) => page.screenshot({ path: `${OUT}/mo-${String(++n).padStart(2, '0')}-${name}.jpg`, quality: 85 })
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


const fileText = (rel) => { try { return readFileSync(join(HOME, rel), 'utf8') } catch { return '' } }
const reply = () => page.locator('.riff-cmsg-agent .riff-cmsg-body').last()

/** Comment on a part of Riff, as a person would: C, point, click, type, Enter. */
const ask = async (sel, text, shotName) => {
  await page.keyboard.press('c')
  await sleep(500)
  const box = await page.locator(sel).boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 14 })
  await sleep(900)
  await shot(`${shotName}-point`)
  await page.mouse.down(); await page.mouse.up()
  await sleep(500)
  await page.getByTestId('comment-input').pressSequentially(text, { delay: 38 })
  await sleep(400)
  const at = Date.now()
  await page.keyboard.press('Enter')
  await page.locator('.riff-cmsg-agent').last().waitFor({ timeout: 30000 })
  log.push({ t: (at - t0) / 1000, asked: text, on: sel, answeredInMs: Date.now() - at, reply: await reply().innerText() })
}

await page.goto(`${BASE}/?board=molding`)
await overlays()
await page.evaluate(() => {
  const app = window.__riff.app
  app.board.delete(app.board.ids())
  const pos = [[0, 0], [260, 40], [90, 300], [520, 10], [400, 280], [700, 200]]
  pos.forEach(([x, y], i) => app.board.create({ type: 'note', x, y, w: 200, h: 200, s: 1, text: ['Pricing page', 'Beta emails', 'Demo video', 'Signup bug', 'Launch tweet', 'Docs pass'][i], color: '#fff3a3' }))
  app.camera.set(app.camera.fitState({ x: -100, y: -120, w: 1100, h: 700 }, 30, 1))
})
await caption('Riff, as it ships. Let’s change Riff itself, by commenting on it')
await sleep(1800)
await shot('start')

await caption('Comment tool (C), then click a part of Riff instead of the board')
await ask('[data-testid="tool-highlight"]', 'Hide this, I never use it', 'hide')
await caption('The agent changed ~/.riff/style.css. The button is gone, no reload')
await showFile('~/.riff/style.css  (written by the agent)', fileText('style.css'))
await sleep(2600)
await shot('hidden')
await showFile(null)
await page.getByTestId('comment-close').click()

await ask('[data-testid="tool-draw"]', 'Put this toolbar on the left', 'left')
await caption('settings.json: the toolbar moved to the left')
await showFile('~/.riff/settings.json  (written by the agent)', fileText('settings.json'))
await sleep(2600)
await shot('left')
await showFile(null)
await page.getByTestId('comment-close').click()

await ask('.riff-topbar [data-testid="zoom-fit"]', 'Add a button that tidies my notes into a grid', 'button')
await caption('A new extension: a Tidy notes button on the toolbar')
await showFile('~/.riff/extensions/tidy-notes.js  (written by the agent)', fileText('extensions/tidy-notes.js').split('\n').filter((l) => !l.includes('<svg')).join('\n'))
await sleep(3200)
await shot('button')
await showFile(null)
await page.getByTestId('comment-close').click()
await sleep(400)
await caption('Press it')
const b = await page.getByTestId('your-tidy-notes').boundingBox()
await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
await sleep(500)
await page.mouse.down(); await page.mouse.up()
await sleep(1400)
await shot('tidied')

await caption('Every change is in the folder’s history, in the agent’s words')
await page.evaluate(() => window.__riff.app.mold.openHistory())
await sleep(2400)
await shot('history')
log.push({ history: await (await fetch(`${BASE}/riff/home/history`, { headers: { origin: BASE } })).json().then((h) => h.entries?.map((e) => e.message)).catch(() => null) })
await caption('Go back two versions: toolbar at the bottom again, Tidy button gone')
await page.getByTestId('history-restore').nth(1).click()
await sleep(2200)
await shot('back')
log.push({ reloaded: await page.evaluate(() => !document.getElementById('cap')) })

writeFileSync(`${OUT}/transcript.json`, JSON.stringify({ started: new Date(t0).toISOString(), steps: log }, null, 2))
await ctx.close()
await browser.close()
server.kill()
const vid = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw/${vid}`, `${OUT}/molding.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
try {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/molding.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/molding.mp4`])
  rmSync(`${OUT}/molding.webm`)
} catch {
  console.log('No ffmpeg: kept the .webm video.')
}
console.log(JSON.stringify(log, null, 1))
console.log('Saved to', OUT)
