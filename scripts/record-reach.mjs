// Records the agent reaching every board: it searches the whole library,
// answers with links that fly you to the items (on this board or another),
// can't change a board you aren't on, and copies things over to yours.
//   npm run build && node scripts/record-reach.mjs [outDir] [--real]
// It starts its own Riff on a spare port with its own boards folder, so your
// boards are never touched. Without --real the agent is the stand-in for the
// `claude` command in tests/fixtures/stand-in-claude (Riff calls it exactly as
// it calls Claude Code; it uses the Riff tools through riff-mcp, but what it
// does is scripted). With --real, Riff calls your signed-in Claude Code.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

const args = process.argv.slice(2)
const real = args.includes('--real')
const OUT = resolve(args.filter((a) => !a.startsWith('--'))[0] ?? 'proof/reach')
mkdirSync(`${OUT}/raw`, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'riff-rec-reach-'))
const BOARDS = join(home, 'boards')
const log = join(home, 'standin.jsonl')
const env = { ...process.env, RIFF_HOME: home, RIFF_BOARDS: BOARDS, RIFF_AGENT: 'claude', RIFF_STANDIN_LOG: log, RIFF_STANDIN_PACE: '0.6' }
if (!real) env.PATH = resolve('tests/fixtures/stand-in-claude') + delimiter + process.env.PATH
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7797'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const serverLog = []
server.stderr.on('data', (d) => serverLog.push(String(d)))
const BASE = await new Promise((ok) => server.stdout.on('data', (d) => { serverLog.push(String(d)); const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))

process.on('exit', () => server.kill())
process.on('uncaughtException', (e) => { console.error(e); process.exit(1) })
process.on('unhandledRejection', (e) => { console.error(e); process.exit(1) })

const tool = async (name, a = {}) => {
  const r = await (await fetch(`${BASE}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args: a }) })).json()
  return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text)
}

// Three other boards, made before any browser is open (nobody is looking, so the agent may).
const seeded = {
  Research: await tool('apply_ops', { board: 'Research', ops: [
    { op: 'create', ref: 'ui', type: 'board', x: 0, y: 0, w: 1500, h: 900, title: 'User interviews', color: '#8e4ec6' },
    { op: 'create', ref: 'n1', type: 'note', parent: '$ui', x: 60, y: 120, text: 'Price felt high for teams of 3', color: 'pink' },
    { op: 'create', type: 'note', parent: '$ui', x: 320, y: 120, text: 'Wants to annotate live pages' },
    { op: 'create', type: 'note', parent: '$ui', x: 60, y: 380, text: 'Nobody found the share button', color: 'blue' },
    { op: 'create', ref: 'd', type: 'doc', parent: '$ui', x: 620, y: 120, w: 520, h: 420, markdown: '# Interview notes\n\nFive of six people asked **what we charge** before anything else.\n\n- Two compared us to a free tool\n- One would pay if templates were included' },
  ] }),
  'Q3 plan': await tool('apply_ops', { board: 'Q3 plan', ops: [
    { op: 'create', type: 'note', x: 0, y: 0, color: 'green', text: 'Pricing: $12 per seat, annual only' },
    { op: 'create', type: 'shape', x: 300, y: 40, text: 'Beta invites Monday' },
    { op: 'create', type: 'shape', x: 560, y: 40, text: 'Launch Dec 1' },
  ] }),
  'Old notes': await tool('apply_ops', { board: 'Old notes', ops: [{ op: 'create', type: 'text', x: 0, y: 0, text: 'Hosting cost is about $40 a month' }] }),
}
await new Promise((r) => setTimeout(r, 800))

const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
// Pointer, caption and the tool panel survive page loads (opening another board is a page load).
await ctx.addInitScript(() => {
  addEventListener('DOMContentLoaded', () => {
    const c = document.createElement('div')
    c.innerHTML = '<svg width="20" height="22" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
    c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;pointer-events:none;margin:-2px 0 0 -2px'
    const at = JSON.parse(sessionStorage.getItem('rec-pointer') ?? 'null')
    if (at) (c.style.left = at[0] + 'px'), (c.style.top = at[1] + 'px')
    document.body.append(c)
    addEventListener('pointermove', (e) => { if (e.isTrusted) { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; sessionStorage.setItem('rec-pointer', JSON.stringify([e.clientX, e.clientY])) } }, true)
    const cap = document.createElement('div')
    cap.id = 'cap'
    cap.textContent = sessionStorage.getItem('rec-cap') ?? ''
    cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:14px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 19px system-ui;padding:9px 18px;border-radius:14px;pointer-events:none;white-space:nowrap'
    document.body.append(cap)
    const panel = document.createElement('pre')
    panel.id = 'panel'
    panel.hidden = true
    panel.style.cssText = 'position:fixed;z-index:9999;left:18px;bottom:18px;max-width:640px;white-space:pre-wrap;background:#111;color:#d6f5d6;font:13px/1.45 ui-monospace,Menlo,monospace;padding:12px 14px;border-radius:10px;pointer-events:none;box-shadow:0 8px 30px rgba(0,0,0,.3)'
    document.body.append(panel)
  })
})
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
const t0 = Date.now()
const transcript = { agent: real ? 'Claude Code (real)' : 'stand-in for the claude command (scripted)', started: new Date().toISOString(), seeded, steps: [] }
const stamp = () => ((Date.now() - t0) / 1000).toFixed(1) + ' s'
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/rc-${String(++n).padStart(2, '0')}-${name}.png` })
const caption = async (t, name, wait = 900) => {
  await page.evaluate((t) => { sessionStorage.setItem('rec-cap', t); document.getElementById('cap').textContent = t }, t)
  transcript.steps.push({ at: stamp(), caption: t })
  await sleep(wait)
  if (name) await shot(name)
}
const panel = (text) => page.evaluate((t) => { const p = document.getElementById('panel'); p.hidden = !t; p.textContent = t ?? '' }, text)
const ready = async () => {
  await page.waitForSelector('body[data-ready=true]')
  await page.waitForFunction(() => document.querySelector('.riff-live')?.getAttribute('data-state') === 'live')
}
const clickBuddy = async () => {
  if (await page.getByTestId('buddy-chat').isVisible()) return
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
  await page.waitForFunction(() => window.__riff.app.buddy.state.status === 'idle', null, { timeout: 240_000 })
  await sleep(1400)
  const reply = await page.evaluate(() => window.__riff.app.buddy.state.messages.at(-1))
  transcript.steps.push({ at: stamp(), said: text, answered: reply.text, seconds: ((Date.now() - t) / 1000).toFixed(1) })
  if (name) await shot(name)
  return reply
}
// A real agent picks its own links: fall back to any link to the same board, then any link at all.
const clickLink = async (...sels) => {
  let sel = null
  for (const s of sels) if ((await page.locator(s).count()) > 0) { sel = s; break }
  if (!sel) { transcript.steps.push({ at: stamp(), missingLink: sels }); return null }
  const el = page.locator(sel).last()
  const target = { board: await el.getAttribute('data-board'), item: await el.getAttribute('data-item') }
  // A link can wrap over two lines: aim at its widest line, not the middle of the box around both.
  await el.scrollIntoViewIfNeeded()
  const box = await el.evaluate((e) => { const r = [...e.getClientRects()].sort((a, b) => b.width - a.width)[0]; return { x: r.x, y: r.y, width: r.width, height: r.height } })
  await page.mouse.move(box.x + Math.min(30, box.width / 2), box.y + box.height / 2, { steps: 25 })
  await sleep(500)
  await page.mouse.click(box.x + Math.min(30, box.width / 2), box.y + box.height / 2)
  return target
}
const fileStamp = (name) => { const s = statSync(join(BOARDS, `${encodeURIComponent(name)}.riff`)); return `${s.size} bytes, saved ${new Date(s.mtimeMs).toISOString().slice(11, 19)}` }

// ---- You are on today's board.
await page.goto(`${BASE}/?board=Today`)
await ready()
await page.evaluate(() => {
  const app = window.__riff.app
  app.board.delete(app.board.ids())
  app.board.create({ type: 'shape', kind: 'rect', x: 0, y: 0, w: 260, h: 110, color: '#1d1d1f', fill: 'none', text: 'Pricing page draft', fontSize: 20 })
  app.board.create({ type: 'note', x: 320, y: -30, w: 200, h: 200, s: 1, text: 'What should we charge?', color: '#fff3a3' })
  app.camera.set(app.camera.fitState({ x: -500, y: -420, w: 1500, h: 1000 }, 20, 1))
  app.board.undo.clear()
})
await page.mouse.move(640, 520)
await caption('You are on "Today". Your other boards hold the rest.', 'today', 1600)

await caption('Ask the agent about anything, on any board', null, 300)
await clickBuddy()
const a1 = await ask('where did we talk about pricing across my boards?', 'answer-with-links')
await caption('Its answer links to the exact items, on every board', null, 2200)

// ---- Read only across boards: the same tools, refused.
const before = fileStamp('Research')
const refused = await tool('apply_ops', { board: 'Research', ops: [{ op: 'delete', ids: [seeded.Research.created.n1] }] })
transcript.steps.push({ at: stamp(), tool: 'apply_ops on "Research" while you are on "Today"', answer: refused.error })
await panel(`agent → apply_ops  board: "Research"  delete "Price felt high…"\nRiff  → ${refused.error}\n\nResearch.riff: ${before}`)
await caption('Read only: it can\'t change a board you aren\'t on', 'read-only', 3800)
await panel(null)

// ---- Follow a link to another board.
await caption('Click a link: that board opens, right at the item', null, 300)
const t1 = await clickLink(`a.riff-ref[data-item="${seeded.Research.created.n1}"]`, 'a.riff-ref[data-board="Research"][data-item]', 'a.riff-ref[data-item]:not([data-board="Today"])')
await page.waitForURL(new RegExp(`board=${encodeURIComponent(t1.board).replace(/[%]/g, '%')}`))
await ready()
await page.waitForFunction((id) => window.__riff.app.state.selection.peek().has(id) || window.__riff.app.state.focus.peek() === id, t1.item)
await sleep(1500)
await shot('opened-other-board')
transcript.steps.push({ at: stamp(), landed: await page.evaluate(() => ({ url: location.search + location.hash, selected: [...window.__riff.app.state.selection.peek()], inside: window.__riff.app.state.focus.peek() })) })
await caption('The conversation came along', null, 1400)
await caption('A link on this board: the view just flies there', null, 300)
const here = await page.evaluate(() => new URLSearchParams(location.search).get('board'))
const t2 = await clickLink(`a.riff-ref[data-item="${seeded.Research.created.d}"]`, `a.riff-ref[data-board="${here}"][data-item]:not([data-item="${t1.item}"])`)
if (t2) {
  await page.waitForFunction((id) => window.__riff.app.state.selection.peek().has(id) || window.__riff.app.state.focus.peek() === id, t2.item)
  await sleep(1300)
  await shot('flew-on-same-board')
}

// ---- Back on Today: bring something over.
await caption('Back on "Today": bring something over from another board', null, 300)
await page.goto(`${BASE}/?board=Today`)
await ready()
await sleep(800)
await clickBuddy()
const a2 = await ask('copy the pricing note over here', 'copied')
await caption('A copy lands where you are looking. The original is untouched.', null, 2200)
const q3 = await tool('find_items', { board: 'Q3 plan', text: 'pricing' })
transcript.steps.push({ at: stamp(), check: 'Q3 plan after the copy', pricingNotes: q3.count, youCanChange: q3.youCanChange })
await page.keyboard.press('Escape')
await sleep(300)
await page.mouse.click(1100, 120)
await page.keyboard.press('ControlOrMeta+z')
await sleep(900)
await caption('Cmd+Z takes the copy back', 'undone', 1600)
transcript.steps.push({ at: stamp(), check: 'Research.riff unchanged through all of it', before, after: fileStamp('Research') })

transcript.serverLog = serverLog.join('').split('\n').filter((l) => /buddy|copied|read only/i.test(l)).slice(0, 40)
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
renameSync(`${OUT}/raw/${vid}`, `${OUT}/reach.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
try {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/reach.webm`, '-vf', 'scale=1280:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart', `${OUT}/reach.mp4`])
  rmSync(`${OUT}/reach.webm`)
} catch {
  console.log('No ffmpeg: kept the .webm video.')
}
console.log(JSON.stringify({ a1: a1.text, a2: a2.text }, null, 1))
console.log('Saved to', OUT)
