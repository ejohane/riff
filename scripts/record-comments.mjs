// Records comments on a board with an agent answering, for proof.
//   npm run build && node scripts/record-comments.mjs [outDir] [--agent claude|copilot|pi|standin]
// It starts its own Riff on a spare port with its own empty boards folder, so
// your boards are never touched. With --agent standin (the default) the
// answers come from tests/fixtures/stand-in-agent.mjs; with --agent claude
// they come from the Claude Code installed and signed in on this computer.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const ai = args.indexOf('--agent')
const AGENT = ai >= 0 ? args.splice(ai, 2)[1] : 'standin'
const OUT = resolve(args[0] ?? 'proof/comments')
mkdirSync(`${OUT}/raw`, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'riff-rec-'))
const env = { ...process.env, RIFF_HOME: home, RIFF_BOARDS: join(home, 'boards') }
if (AGENT === 'standin') Object.assign(env, { RIFF_AGENT: 'command', RIFF_AGENT_COMMAND: `node ${resolve('tests/fixtures/stand-in-agent.mjs')}`, RIFF_AGENT_NAME: 'Stand-in agent', RIFF_AGENT_RESUMES: '1', RIFF_STANDIN_DELAY: '2500' })
else env.RIFF_AGENT = AGENT
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7795'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const serverLog = []
server.stderr.on('data', (d) => serverLog.push(String(d)))
const BASE = await new Promise((ok) => server.stdout.on('data', (d) => { serverLog.push(String(d)); const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))

const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
const transcript = { agent: AGENT, started: new Date().toISOString(), steps: [] }
const t0 = Date.now()

await page.goto(`${BASE}/?board=launch`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:76px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 20px system-ui;padding:10px 18px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
// The board: a sign-up flow, and a Research board with notes inside.
const ids = await page.evaluate(async () => {
  const app = window.__riff.app
  app.board.delete(app.board.ids())
  const S = (x, y, text, kind = 'rect', w = 190, h = 90) => app.board.create({ type: 'shape', kind, x, y, w, h, color: '#1d1d1f', fill: 'none', text, fontSize: 18 })
  const A = (a, b, text = '') => app.board.create({ type: 'arrow', start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, startBind: a, endBind: b, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, startHead: 'none', endHead: 'arrow', color: '#1d1d1f', size: 2.5, text, x: 0, y: 0, w: 1, h: 1 })
  const s1 = S(0, 0, 'Sign up form')
  const s2 = S(280, 0, 'Send email')
  const s3 = S(560, -20, 'Clicked link?', 'diamond', 200, 130)
  const s4 = S(860, 0, 'Dashboard')
  A(s1, s2); A(s2, s3); A(s3, s4, 'yes')
  const research = app.board.create({ type: 'board', x: 0, y: 260, w: 1060, h: 560, text: 'Research', color: '#8e4ec6' })
  app.board.defaultParent = research
  const N = (x, y, text, color) => app.board.create({ type: 'note', x, y, w: 200, h: 200, s: 1, text, color })
  N(60, 340, '4 of 6 people never opened the verification email', '#fff3a3')
  N(300, 340, 'People sign up on their phone, check email on their laptop', '#ffd6e0')
  N(780, 560, 'Pricing page: later', '#cfe4ff')
  app.board.defaultParent = null
  app.camera.set(app.camera.fitState({ x: -80, y: -120, w: 1240, h: 980 }, 30, 1))
  return { s3, research }
})
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/cm-${String(++n).padStart(2, '0')}-${name}.png` })
const caption = async (t, name, wait = 900) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  await sleep(wait)
  if (name) await shot(name)
}
const toScreen = (x, y) => page.evaluate(([x, y]) => window.__riff.app.camera.worldToScreen({ x, y }), [x, y])
const replies = () => page.locator('.riff-cmsg-agent').count()
const ask = async (text, name) => {
  const before = await replies()
  await page.getByTestId('comment-input').pressSequentially(text, { delay: 22 })
  await sleep(300)
  const sentAt = Date.now()
  await page.keyboard.press('Enter')
  await caption(`Riff starts ${AGENT === 'standin' ? 'the agent' : 'Claude Code'} in the background with this area`, `${name}-asked`, 1500)
  await page.waitForFunction((b) => document.querySelectorAll('.riff-cmsg-agent').length > b || document.querySelector('.riff-cstatus[data-state=error]'), before, { timeout: 300_000, polling: 250 })
  const ms = Date.now() - sentAt
  const thread = await page.evaluate(() => { const c = window.__riff.app.comments; return c.store.get(c.openId) })
  const last = thread.messages[thread.messages.length - 1]
  transcript.steps.push({ asked: text, answeredInSeconds: +(ms / 1000).toFixed(1), status: thread.status, error: thread.error ?? null, reply: last.who === 'agent' ? last.text : null, by: last.by ?? null })
  return ms
}

await caption('A sign-up flow, and a Research board with notes in it', 'board', 1800)
// 1. Comment on an item.
const tool = await page.getByTestId('tool-comment').boundingBox()
await page.mouse.move(tool.x + tool.width / 2, tool.y + tool.height / 2, { steps: 14 })
await page.mouse.click(tool.x + tool.width / 2, tool.y + tool.height / 2)
await caption('The comment tool (C)', null, 900)
let p = await toScreen(700, 30)
await page.mouse.move(p.x, p.y, { steps: 16 })
await page.mouse.click(p.x, p.y)
await caption('Click anything to comment on it', null, 700)
let ms = await ask('What happens if they never click the link? Is a step missing?', 'item')
await caption(`The answer lands in the thread (${(ms / 1000).toFixed(0)} s)`, 'item-answer', 2600)

// 2. Carry on the conversation, and ask for a change.
ms = await ask('Add the missing step to the flow, please.', 'change')
await caption(`Same thread, it remembers (${(ms / 1000).toFixed(0)} s)`, 'change-answer', 2200)
await page.keyboard.press('Escape')
await caption('', null, 300)
await page.evaluate(() => { const a = window.__riff.app; a.camera.animateTo(a.camera.fitState(a.renderer.contentBounds(), 40, 1), 500) })
await caption('Back on the board', 'board-after', 1800)

// 3. An area inside the nested board.
await page.evaluate((id) => window.__riff.app.diveInto(id), ids.research)
await caption('Inside the Research board', null, 1200)
await page.keyboard.press('c')
const a = await toScreen(40, 320)
const b = await toScreen(530, 570)
await page.mouse.move(a.x, a.y, { steps: 10 })
await page.mouse.down()
await page.mouse.move(b.x, b.y, { steps: 24 })
await page.mouse.up()
await caption('Drag around an area to comment on all of it', null, 900)
ms = await ask('What do these two notes add up to?', 'region')
await caption(`About just this area, inside this board (${(ms / 1000).toFixed(0)} s)`, 'region-answer', 2600)
await page.keyboard.press('Escape')

// 4. Every comment, from anywhere.
await page.evaluate(() => { const a = window.__riff.app; a.setFocus(null); a.camera.animateTo(a.camera.fitState(a.renderer.contentBounds(), 40, 1), 500) })
await sleep(700)
const lb = await page.getByTestId('comments-list').boundingBox()
await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2, { steps: 14 })
await page.mouse.click(lb.x + lb.width / 2, lb.y + lb.height / 2)
await caption('Every comment, wherever it is', 'list', 2200)
await page.keyboard.press('Escape')

transcript.finished = new Date().toISOString()
transcript.totalSeconds = Math.round((Date.now() - t0) / 1000)
const store = await page.evaluate(() => window.__riff.app.comments.store.all())
transcript.threads = store
transcript.boardAfter = await page.evaluate(() => window.__riff.app.board.all().filter((i) => i.type === 'shape' || i.type === 'arrow').map((i) => ({ type: i.type, text: i.text })))
// What Riff sent the agent for each question.
transcript.prompts = []
for (const t of store) {
  const f = join(home, 'comments', 'launch', t.id, 'prompt.txt')
  if (existsSync(f)) transcript.prompts.push({ comment: t.id, lastPrompt: readFileSync(f, 'utf8') })
  const img = join(home, 'comments', 'launch', t.id, 'area.png')
  if (existsSync(img)) writeFileSync(`${OUT}/area-${t.id}.png`, readFileSync(img))
}
transcript.serverLog = serverLog.join('').split('\n').filter((l) => l.includes('comment')).slice(0, 40)
writeFileSync(`${OUT}/transcript.json`, JSON.stringify(transcript, null, 2))
await ctx.close()
await browser.close()
server.kill()
const vid = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw/${vid}`, `${OUT}/comments.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
try {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/comments.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/comments.mp4`])
  rmSync(`${OUT}/comments.webm`)
} catch {
  console.log('No ffmpeg: kept the .webm video.')
}
console.log(JSON.stringify(transcript.steps, null, 1))
console.log('Saved to', OUT)
