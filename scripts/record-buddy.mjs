// Records your companion at work, for proof.
//   npm run build && node scripts/record-buddy.mjs [outDir]
// It starts its own Riff on a spare port with its own empty boards folder, so
// your boards are never touched. The agent is the stand-in for the `claude`
// command in tests/fixtures/stand-in-claude: Riff calls it exactly as it calls
// Claude Code, and it uses the app through the Riff tools. What it does is
// scripted from a few words; run with a signed-in Claude Code (--real) to see
// the real thing.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

const args = process.argv.slice(2)
const real = args.includes('--real')
const OUT = resolve(args.filter((a) => !a.startsWith('--'))[0] ?? 'proof/buddy')
mkdirSync(`${OUT}/raw`, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'riff-rec-buddy-'))
const log = join(home, 'standin.jsonl')
const env = { ...process.env, RIFF_HOME: home, RIFF_BOARDS: join(home, 'boards'), RIFF_AGENT: 'claude', RIFF_STANDIN_LOG: log }
if (!real) env.PATH = resolve('tests/fixtures/stand-in-claude') + delimiter + process.env.PATH
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7796'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const serverLog = []
server.stderr.on('data', (d) => serverLog.push(String(d)))
const BASE = await new Promise((ok) => server.stdout.on('data', (d) => { serverLog.push(String(d)); const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))

const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
const t0 = Date.now()
const transcript = { agent: real ? 'Claude Code' : 'stand-in for the claude command (scripted)', started: new Date().toISOString(), steps: [] }

await page.goto(`${BASE}/?board=Launch plan`)
await page.waitForSelector('body[data-ready=true]')
// Your own pointer, drawn so the video shows it (headless browsers draw none).
await page.evaluate(() => {
  const c = document.createElement('div')
  c.innerHTML = '<svg width="20" height="22" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;pointer-events:none;margin:-2px 0 0 -2px'
  document.body.append(c)
  addEventListener('pointermove', (e) => { if (e.isTrusted) { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' } }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:14px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 19px system-ui;padding:9px 18px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
const ids = await page.evaluate(() => {
  const app = window.__riff.app
  app.board.delete(app.board.ids())
  const S = (x, y, text, kind = 'rect', w = 190, h = 90) => app.board.create({ type: 'shape', kind, x, y, w, h, color: '#1d1d1f', fill: 'none', text, fontSize: 18 })
  const A = (a, b) => app.board.create({ type: 'arrow', start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, startBind: a, endBind: b, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, startHead: 'none', endHead: 'arrow', color: '#1d1d1f', size: 2.5, text: '', x: 0, y: 0, w: 1, h: 1 })
  const s1 = S(0, 0, 'Beta invite')
  const s2 = S(280, 0, 'Onboarding call')
  A(s1, s2)
  const note = app.board.create({ type: 'note', x: 640, y: -40, w: 210, h: 210, s: 1, text: 'Ship the beta before the holidays?', color: '#fff3a3' })
  const research = app.board.create({ type: 'board', x: 0, y: 220, w: 820, h: 420, text: 'Research', color: '#8e4ec6' })
  app.board.defaultParent = research
  app.board.create({ type: 'note', x: 40, y: 260, w: 200, h: 200, s: 1, text: '5 of 8 testers asked for templates', color: '#ffd6e0' })
  app.board.create({ type: 'note', x: 280, y: 260, w: 200, h: 200, s: 1, text: 'Nobody found the share button', color: '#cfe4ff' })
  app.board.defaultParent = null
  app.camera.set(app.camera.fitState({ x: -120, y: -180, w: 1100, h: 900 }, 20, 1))
  app.board.undo.clear()
  return { note, research }
})
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/bd-${String(++n).padStart(2, '0')}-${name}.png` })
const caption = async (t, name, wait = 900) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  transcript.steps.push({ at: ((Date.now() - t0) / 1000).toFixed(1) + ' s', caption: t })
  await sleep(wait)
  if (name) await shot(name)
}
const glide = async (pts, steps = 30) => {
  for (const [x, y] of pts) await page.mouse.move(x, y, { steps })
}
const buddy = () => page.evaluate(() => window.__riff.app.buddy.pos)
const center = (id) => page.evaluate((id) => { const a = window.__riff.app; const it = a.board.get(id); return a.buddy.toClient({ x: it.x + it.w / 2, y: it.y + it.h / 2 }) }, id)
const clickBuddy = async () => {
  const p = await page.evaluate(() => window.__riff.app.buddy.home)
  await page.mouse.move(p.x, p.y, { steps: 18 })
  await sleep(300)
  await page.mouse.click(p.x, p.y)
  await sleep(400)
}
const ask = async (text, name) => {
  await page.getByTestId('buddy-input').pressSequentially(text, { delay: 35 })
  await sleep(250)
  await page.keyboard.press('Enter')
  const t = Date.now()
  await page.waitForFunction(() => window.__riff.app.buddy.state.status === 'thinking')
  await page.waitForFunction(() => window.__riff.app.buddy.state.status === 'idle', null, { timeout: 180_000 })
  await sleep(1400)
  const reply = await page.evaluate(() => window.__riff.app.buddy.state.messages.at(-1))
  transcript.steps.push({ at: ((Date.now() - t0) / 1000).toFixed(1) + ' s', said: text, answered: reply.text, seconds: ((Date.now() - t) / 1000).toFixed(1) })
  if (name) await shot(name)
}

await page.mouse.move(300, 560)
await caption('Your agent rests in this button in the corner', null, 300)
await sleep(2600)
await page.screenshot({ path: `${OUT}/bd-00-home-close.png`, clip: { x: W - 200, y: H - 260, width: 200, height: 140 } })
await caption('It stays out of your way while you work', 'home', 300)
await glide([[520, 470], [760, 380], [980, 520], [700, 640], [420, 520]], 40)
await sleep(600)

const nc = await center(ids.note)
await caption('Point at something, then click it', null, 200)
await glide([[nc.x, nc.y]], 30)
await sleep(700)
await clickBuddy()
await shot('chat-open')
await caption('"What is this?": its cursor comes out to show you', null, 200)
await ask('what is this?', 'pointed')

await page.keyboard.press('Escape')
await page.mouse.click(nc.x, nc.y)
await sleep(300)
await caption('It can use the whole app like you: pen, colour, pointer', null, 200)
await clickBuddy()
await ask('circle this', 'circled')

await page.keyboard.press('Escape')
await glide([[330, 200]], 20)
await caption('Building things on the board', null, 200)
await clickBuddy()
await ask('make a flowchart of the steps', 'flowchart')

await page.keyboard.press('Escape')
await sleep(400)
await caption('Or ask from the Cmd+K palette', null, 200)
await page.keyboard.press('ControlOrMeta+k')
await sleep(400)
await page.getByTestId('finder-input').pressSequentially('show me my boards in the library', { delay: 35 })
await sleep(500)
await shot('palette')
await caption('…and it carries over to the agent in the corner', null, 100)
await page.keyboard.press('ControlOrMeta+Enter')
await sleep(180)
await shot('handoff')
{
  const t = Date.now()
  await page.waitForFunction(() => window.__riff.app.buddy.state.status === 'idle', null, { timeout: 180_000 })
  await sleep(1400)
  const reply = await page.evaluate(() => window.__riff.app.buddy.state.messages.at(-1))
  transcript.steps.push({ at: ((Date.now() - t0) / 1000).toFixed(1) + ' s', said: 'show me my boards in the library (from the palette)', answered: reply.text, seconds: ((Date.now() - t) / 1000).toFixed(1) })
}
await caption('Going places: nested boards', null, 200)
await ask('take me into Research', 'dived')
await page.keyboard.press('Escape')
await sleep(300)
await caption('Inside the nested board, it is still in its corner', null, 200)
await glide([[400, 420], [800, 380], [640, 560]], 35)
await caption('Cmd+Z takes back anything it did', 'end', 1200)
await sleep(800)

transcript.serverLog = serverLog.join('').split('\n').filter((l) => l.includes('buddy')).slice(0, 40)
try {
  transcript.agentCalls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.calls).map((l) => l.calls)
} catch {
  /* real agent: no stand-in log */
}
writeFileSync(`${OUT}/transcript.json`, JSON.stringify(transcript, null, 2))
await ctx.close()
await browser.close()
server.kill()
const vid = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw/${vid}`, `${OUT}/buddy.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
try {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/buddy.webm`, '-vf', 'scale=1280:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart', `${OUT}/buddy.mp4`])
  rmSync(`${OUT}/buddy.webm`)
} catch {
  console.log('No ffmpeg: kept the .webm video.')
}
console.log(JSON.stringify(transcript.steps, null, 1))
console.log('Saved to', OUT)
