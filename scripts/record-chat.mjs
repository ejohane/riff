// Records Riff's live board inside a chat app, for proof.
//   npm run build && node scripts/record-chat.mjs [outDir]
//
// The chat app is the MCP Apps reference host (basic-host from
// github.com/modelcontextprotocol/ext-apps), the host the MCP Apps spec ships
// to test views: it reads ui://riff/board.html, renders it in a sandboxed
// iframe on another origin with the spec's CSP, and passes the view's tool
// calls to riff-mcp, as Claude, VS Code and the Copilot app do. Build it once:
//   git clone --depth 1 https://github.com/modelcontextprotocol/ext-apps /tmp/ext-apps
//   cd /tmp/ext-apps/examples/basic-host && npm install --no-workspaces && npm i -D tsx
//   INPUT=index.html npx vite build && INPUT=sandbox.html npx vite build
// and point MCP_HOST_DIR at it if it lives elsewhere.
//
// It starts its own Riff (own boards folder and ~/.riff), riff-mcp over HTTP
// for the host, and plays the agent itself through the same riff-mcp, so
// nothing of yours is touched. Left: the board in a browser tab. Right: the
// same board inside the chat.
import { chromium } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const OUT = resolve(process.argv[2] ?? 'proof/chat')
const HOST_DIR = process.env.MCP_HOST_DIR ?? '/tmp/ext-apps/examples/basic-host'
mkdirSync(`${OUT}/raw`, { recursive: true })
const root = mkdtempSync(join(tmpdir(), 'riff-chat-rec-'))
const env = { ...process.env, RIFF_HOME: join(root, '.riff'), RIFF_BOARDS: join(root, 'boards') }
const kids = []
// Whatever happens, leave nothing running.
process.on('exit', () => kids.forEach((k) => k.kill()))
process.on('uncaughtException', (e) => (console.error(e), process.exit(1)))
process.on('unhandledRejection', (e) => (console.error(e), process.exit(1)))
const run = (cmd, args, opts) => {
  const k = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts })
  kids.push(k)
  return k
}
const waitFor = (k, re) => new Promise((ok, no) => {
  let all = ''
  const on = (d) => { all += d; const m = re.exec(all); if (m) ok(m) }
  k.stdout.on('data', on)
  k.stderr.on('data', on)
  k.on('exit', (c) => no(new Error(`exited ${c}: ${all}`)))
})

const riff = run(process.execPath, ['dist-server/riff.mjs', '--port', '7798'], { env })
const BASE = (await waitFor(riff, /running at (\S+)/))[1]
const MCP_PORT = 3011
const mcpServer = run(process.execPath, ['dist-server/riff-mcp.mjs', '--http', String(MCP_PORT), '--url', BASE], { env })
await waitFor(mcpServer, /MCP over HTTP/)
const host = run(join(HOST_DIR, 'node_modules/.bin/tsx'), ['serve.ts'], { cwd: HOST_DIR, env: { ...process.env, SERVERS: JSON.stringify([`http://localhost:${MCP_PORT}/mcp`]) } })
await waitFor(host, /Sandbox server/)

// The agent: an MCP client on the same riff-mcp, as Claude or Copilot would be.
const agent = new Client({ name: 'stand-in agent', version: '1' })
await agent.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${MCP_PORT}/mcp`)))
const transcript = []
const tool = async (name, args) => {
  const r = await agent.callTool({ name, arguments: args })
  const text = r.content?.find((c) => c.type === 'text')?.text
  transcript.push({ at: Date.now(), call: name, args, isError: !!r.isError, text: text?.slice(0, 2000), image: r.content?.some((c) => c.type === 'image') })
  if (r.isError) throw new Error(`${name}: ${text}`)
  return r
}

const BOARD = 'Trip planning'
// Something on the board to start from.
const seed = await fetch(`${BASE}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'open_board', args: { board: BOARD } }) })
await seed.json()

// Two panes side by side, with a caption on top.
const W = 1600, H = 900
const wrapper = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><meta charset="utf-8">
<style>
body{margin:0;background:#1b1b1d;font:15px system-ui;color:#fff;overflow:hidden}
#cap{height:52px;display:flex;align-items:center;gap:12px;padding:0 20px;font-weight:650;font-size:20px}
#cap b{background:#2F6BFF;border-radius:8px;padding:2px 9px;font-size:15px}
.row{display:flex;gap:10px;padding:0 10px;height:${H - 62}px}
.pane{flex:1;display:flex;flex-direction:column;min-width:0}
.pane h2{margin:0;height:30px;font:600 13px system-ui;color:#bbb;display:flex;align-items:center;gap:8px}
.pane h2 i{width:9px;height:9px;border-radius:50%;background:#30a46c;display:inline-block}
iframe{flex:1;border:0;border-radius:10px;background:#fff}
#pic{position:fixed;right:24px;bottom:24px;width:360px;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.5);display:none;background:#fff;border:3px solid #FF6A3D}
#calls{position:fixed;left:20px;bottom:20px;max-width:640px;font:12.5px/1.45 ui-monospace,Menlo,monospace;background:rgba(10,10,12,.92);border-radius:10px;padding:10px 12px;white-space:pre-wrap;display:none;color:#d7dae0;border:1px solid #333}
</style>
<div id="cap"><b>1</b><span>…</span></div>
<div class="row">
  <div class="pane"><h2><i></i>Riff in your browser · ${BASE}</h2><iframe id="tab" src="${BASE}/?board=${encodeURIComponent(BOARD)}&live=1"></iframe></div>
  <div class="pane"><h2><i></i>Inside a chat app (MCP Apps reference host)</h2><iframe id="chat" src="http://localhost:8080/"></iframe></div>
</div>
<img id="pic"><div id="calls"></div>`))
await new Promise((ok) => wrapper.listen(8199, ok))

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
if (process.env.DEBUG) page.on('console', (m) => m.type() !== 'debug' && console.log('[console]', m.type(), m.text().slice(0, 200)))
const sleep = (ms) => page.waitForTimeout(ms)
await page.goto('http://localhost:8199/')
let step = 0
const caption = (t) => page.evaluate(([n, t]) => { document.querySelector('#cap b').textContent = n; document.querySelector('#cap span').textContent = t }, [++step, t])
const calls = (t) => page.evaluate((t) => { const c = document.getElementById('calls'); c.style.display = t ? 'block' : 'none'; c.textContent = t ?? '' }, t)
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/ch-${String(++n).padStart(2, '0')}-${name}.jpg`, quality: 85 })
const frameOf = async (pred) => {
  for (let i = 0; i < 80; i++) {
    for (const f of page.frames()) if (await f.evaluate(pred).catch(() => false)) return f
    await sleep(200)
  }
  await page.screenshot({ path: `${OUT}/failed.png` })
  throw new Error('frame not found')
}
const tab = await frameOf(() => location.port === '7798' && document.body.dataset.ready === 'true')
const hostFrame = await frameOf(() => location.port === '8080' && !!document.querySelector('textarea'))
const box = async (f, sel) => {
  const el = await f.$(sel)
  return el.boundingBox()
}
/** Where a board point (world units) is on the recording, in a pane's frame. */
const at = async (f, x, y) => {
  const vb = await box(f, '.riff-viewport')
  const s = await f.evaluate(([x, y]) => {
    const { app } = window.__riff
    const p = app.camera.worldToScreen({ x, y })
    const r = app.renderer.root.getBoundingClientRect()
    const v = document.querySelector('.riff-viewport').getBoundingClientRect()
    return { x: p.x + r.left - v.left, y: p.y + r.top - v.top }
  }, [x, y])
  return [vb.x + s.x, vb.y + s.y]
}
/** Both panes look at the same part of the board. */
const frameScene = (f) => f.evaluate(() => {
  const { app } = window.__riff
  app.camera.set(app.camera.fitState({ x: -60, y: -140, w: 980, h: 640 }, 10, 1))
})

// 1. The agent opens the board: it appears in the chat.
await caption('The agent calls open_board: the live board appears in the chat')
await calls('agent → open_board { board: "Trip planning" }')
await sleep(1200)
await hostFrame.fill('textarea', JSON.stringify({ board: BOARD }))
await sleep(300)
await hostFrame.click('text=Call Tool')
const view = await frameOf(() => document.body.classList.contains('riff-in-chat') && document.body.dataset.ready === 'true' && !!window.__riff?.app)
const viewReadyAt = Date.now()
await frameScene(view)
await frameScene(tab)
await sleep(1800)
await shot('board-in-chat')

// 2. You draw in the chat: it shows in the browser.
await caption('You draw in the chat → it appears in your browser, live')
await calls(null)
await view.evaluate(() => (window.__riff.app.state.tool.value = 'draw'))
const pts = []
for (let i = 0; i <= 40; i++) pts.push(await at(view, i * 9, Math.sin(i / 4) * 50))
await page.mouse.move(...pts[0])
await page.mouse.down()
for (const p of pts) await page.mouse.move(...p, { steps: 2 })
await page.mouse.up()
await tab.waitForFunction(() => window.__riff.app.board.all().some((i) => i.type === 'ink'), null, { timeout: 10000 })
await sleep(1500)
await shot('drawn-in-chat')

// 3. You add a sticky note in the browser: it shows in the chat.
await caption('You add a sticky note in your browser → it appears in the chat')
await tab.evaluate(() => (window.__riff.app.state.tool.value = 'note'))
await page.mouse.click(...(await at(tab, 520, -40)))
await sleep(400)
await page.keyboard.type('Book the ferry', { delay: 45 })
await page.keyboard.press('Escape')
await view.waitForFunction(() => window.__riff.app.board.all().some((i) => i.type === 'note' && /ferry/.test(i.text)), null, { timeout: 10000 })
await sleep(1500)
await shot('note-from-browser')

// 4. The agent changes the board: both update.
await caption('The agent changes the board (apply_ops) → both update at once')
const ops = [
  { op: 'create', ref: 'a', type: 'shape', x: 0, y: 260, w: 200, h: 90, text: 'Fly to Oslo', color: 'blue', fill: 'tint' },
  { op: 'create', ref: 'b', type: 'shape', x: 300, y: 260, w: 200, h: 90, text: 'Train to Bergen', color: 'blue', fill: 'tint' },
  { op: 'create', ref: 'c', type: 'shape', kind: 'diamond', x: 600, y: 245, w: 200, h: 120, text: 'Ferry?', color: 'orange', fill: 'tint' },
  { op: 'create', type: 'arrow', from: '$a', to: '$b' },
  { op: 'create', type: 'arrow', from: '$b', to: '$c' },
]
await calls(`agent → apply_ops {\n  ops: [ 3 shapes, 2 arrows: "Fly to Oslo" → "Train to Bergen" → "Ferry?" ],\n  show: true\n}`)
await tool('apply_ops', { board: BOARD, ops, show: true })
await view.waitForFunction(() => window.__riff.app.board.all().filter((i) => i.type === 'arrow').length >= 2, null, { timeout: 10000 })
await sleep(2200)
await shot('agent-changed')

// 5. The agent reads what you drew in the chat.
await caption('The agent reads the board: your ink from the chat is there')
const read = JSON.parse((await tool('read_board', { board: BOARD })).content[0].text)
const kinds = {}
for (const it of read.items ?? []) kinds[it.type] = (kinds[it.type] ?? 0) + 1
const ink = (read.items ?? []).find((i) => i.type === 'ink')
await calls(`agent → read_board\n← ${read.items?.length} items: ${Object.entries(kinds).map(([k, v]) => `${v} ${k}`).join(', ')}\n← ink ${ink?.id} at (${Math.round(ink?.x)}, ${Math.round(ink?.y)}), drawn in the chat`)
await sleep(3000)
await shot('agent-read')

// 6. The agent looks at the board as a picture.
await caption('The agent takes a snapshot to look at the board')
const snap = await tool('snapshot', { board: BOARD, maxSize: 900 })
const png = snap.content.find((c) => c.type === 'image')
writeFileSync(`${OUT}/agent-snapshot.png`, Buffer.from(png.data, 'base64'))
await calls(`agent → snapshot\n← ${JSON.parse(snap.content.find((c) => c.type === 'text').text).info?.items ?? '?'} items in a PNG (shown bottom right)`)
await page.evaluate((d) => { const i = document.getElementById('pic'); i.src = `data:image/png;base64,${d}`; i.style.display = 'block' }, png.data)
await sleep(3000)
await shot('agent-snapshot')
await page.evaluate(() => (document.getElementById('pic').style.display = 'none'))

// 7. Full screen in the chat app.
await caption('Full screen inside the chat app, still live')
await calls(null)
await view.click('[data-testid=chat-fullscreen]')
await sleep(1500)
await view.evaluate(() => (window.__riff.app.state.tool.value = 'note'))
await page.mouse.click(...(await at(view, 860, 110)))
await sleep(300)
await page.keyboard.type('Pack rain gear', { delay: 45 })
await page.keyboard.press('Escape')
await tab.waitForFunction(() => window.__riff.app.board.all().some((i) => i.type === 'note' && /rain/.test(i.text)), null, { timeout: 10000 })
await sleep(1600)
await shot('fullscreen')
await view.click('[data-testid=chat-fullscreen]')
await sleep(800)

// 8. Undo in the browser takes back the agent's change, in the chat too.
await caption('Cmd+Z in your browser takes back the agent\'s change, in the chat too')
await page.mouse.click(...(await at(tab, 400, 560)))
await page.keyboard.press('Control+z')
await view.waitForFunction(() => !window.__riff.app.board.all().some((i) => i.type === 'shape'), null, { timeout: 10000 }).catch(() => {})
await sleep(1500)
const shapesLeft = await view.evaluate(() => window.__riff.app.board.all().filter((i) => i.type === 'shape').length)
await shot('undo')

// Measured: how long a change takes to show on the other side, 30 times each way.
await caption('Measuring: how long a change takes to reach the other side')
const lat = async (from, to, n) => {
  const out = []
  for (let i = 0; i < n; i++) {
    const id = await from.evaluate((i) => window.__riff.app.board.create({ type: 'text', x: 900 + i * 4, y: 900, w: 80, h: 30, text: `m${i}` }), i)
    const t = Date.now()
    await to.waitForFunction((id) => !!window.__riff.app.board.get(id), id, { timeout: 10000, polling: 'raf' })
    out.push(Date.now() - t)
  }
  return out
}
const chatToTab = await lat(view, tab, 30)
const tabToChat = await lat(tab, view, 30)
const agentToChat = []
for (let i = 0; i < 15; i++) {
  const t = Date.now()
  const r = await tool('apply_ops', { board: BOARD, ops: [{ op: 'create', ref: 'z', type: 'text', x: 900 + i * 4, y: 1000, text: `z${i}` }] })
  const id = JSON.parse(r.content[0].text).created?.z ?? JSON.parse(r.content[0].text).refs?.z
  await view.waitForFunction((t) => window.__riff.app.board.all().some((it) => it.type === 'text' && it.text === t), `z${i}`, { timeout: 10000, polling: 'raf' })
  void id
  agentToChat.push(Date.now() - t)
}
const stats = (a) => {
  const s = [...a].sort((x, y) => x - y)
  return { n: s.length, median: s[Math.floor(s.length / 2)], p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))], max: s[s.length - 1] }
}
const numbers = { chatToBrowser: stats(chatToTab), browserToChat: stats(tabToChat), agentToChat: stats(agentToChat), viewHtmlBytes: null, errors }
await caption('Same board, three places: your browser, the chat, the agent')
await calls(`measured (ms)    median  p95  max\nchat → browser   ${String(numbers.chatToBrowser.median).padStart(6)} ${String(numbers.chatToBrowser.p95).padStart(4)} ${String(numbers.chatToBrowser.max).padStart(4)}\nbrowser → chat   ${String(numbers.browserToChat.median).padStart(6)} ${String(numbers.browserToChat.p95).padStart(4)} ${String(numbers.browserToChat.max).padStart(4)}\nagent → chat     ${String(numbers.agentToChat.median).padStart(6)} ${String(numbers.agentToChat.p95).padStart(4)} ${String(numbers.agentToChat.max).padStart(4)}\n(agent → chat includes the agent's own tool call)`)
await sleep(3500)
await shot('end')

const same = await Promise.all([tab, view].map((f) => f.evaluate(() => JSON.stringify(window.__riff.app.board.all().map((i) => i.id).sort()))))
numbers.sameItemsBothSides = same[0] === same[1]
numbers.shapesAfterUndo = shapesLeft
numbers.viewReadyMs = viewReadyAt
await ctx.close()
await browser.close()
const raw = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
if (raw) renameSync(`${OUT}/raw/${raw}`, `${OUT}/chat.webm`)
rmSync(`${OUT}/raw`, { recursive: true, force: true })
writeFileSync(`${OUT}/transcript.json`, JSON.stringify(transcript, null, 1))
writeFileSync(`${OUT}/numbers.json`, JSON.stringify(numbers, null, 1))
console.log(JSON.stringify(numbers, null, 1))
await agent.close()
wrapper.close()
for (const k of kids) k.kill()
rmSync(root, { recursive: true, force: true })
process.exit(0)
