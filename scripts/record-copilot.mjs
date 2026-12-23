/**
 * Records Riff as a canvas in GitHub Copilot, for proof:
 *
 *   npm run build && COPILOT_DIR=/path node scripts/record-copilot.mjs [out]
 *
 * COPILOT_DIR is a folder with @github/copilot@1.0.112 and
 * @github/copilot-sdk@1.0.34 installed (npm i there; not a dependency of Riff).
 *
 * Real here: the Copilot runtime, how it loads the extension npm run copilot
 * installs, its canvas tools and its events, and all of Riff. Stand-ins: the
 * window around it (a page with a chat on the left and the canvas in a frame on
 * the right, because the Copilot app itself needs a Mac or PC and a sign-in)
 * and the model (a script that answers through the runtime's own model
 * interface, using what Riff's tools return).
 */
import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const OUT = resolve(process.argv[2] ?? 'proof/copilot')
const COPILOT = resolve(process.env.COPILOT_DIR ?? '.')
mkdirSync(OUT, { recursive: true })
const sdkDir = join(COPILOT, 'node_modules/@github/copilot-sdk')
const { CopilotClient, RuntimeConnection } = await import(pathToFileURL(join(sdkDir, 'dist/index.js')).href)
const bin = join(COPILOT, `node_modules/@github/copilot-${process.platform}-${process.arch}/copilot`)

const root = mkdtempSync(join(tmpdir(), 'riff-copilot-'))
const project = join(root, 'shop')
mkdirSync(project)
execFileSync('git', ['init', '-q', project])
const env = { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: root, COPILOT_HOME: join(root, '.copilot'), RIFF_HOME: join(root, '.riff'), RIFF_BOARDS: join(root, 'boards'), RIFF_IDLE_MS: '5000' }
execFileSync(process.execPath, ['dist-server/copilot-install.mjs'], { env, stdio: 'inherit' })

// ---------------------------------------------------------------- the scripted model
const act = (actionName, input) => ['invoke_canvas_action', { instanceId: 'riff', actionName, input }]
const box = (ref, x, text, more = {}) => ({ op: 'create', ref, type: 'shape', x, y: 0, w: 180, h: 90, text, ...more })
/** What the "model" does: each script gets the tool answers so far and gives the next call, or what to say. */
const SCRIPTS = [
  [/open riff/i, [
    () => ['open_canvas', { canvasId: 'riff', instanceId: 'riff' }],
    () => act('apply_ops', { ops: [box('a', 0, 'Cart'), box('b', 300, 'Payment', { color: 'blue', fill: 'tint' }), box('c', 600, 'Receipt'), { op: 'create', type: 'arrow', from: '$a', to: '$b' }, { op: 'create', type: 'arrow', from: '$b', to: '$c' }] }),
    () => act('use_app', { command: 'zoom_to_fit' }),
    () => "Here's the checkout on this project's board: cart, payment, receipt. Draw on it, or tell me what to change.",
  ]],
  [/before this/i, [
    () => act('get_view', {}),
    (r) => {
      const b = r[0].selection[0]
      return act('apply_ops', { ops: [{ op: 'create', ref: 'f', type: 'shape', kind: 'diamond', x: b.x - 10, y: b.y - 190, w: 200, h: 120, text: 'Fraud?', color: 'orange', fill: 'tint' }, { op: 'create', type: 'arrow', from: '$f', to: b.id, text: 'ok' }] })
    },
    (r) => `You had “${r[0].selection[0].text}” selected, so I put a fraud check in front of it.`,
  ]],
  [/what happens if this fails/i, [
    () => act('find_items', { text: 'Payment', type: 'shape' }),
    (r) => {
      const b = r[0].items[0]
      return act('apply_ops', { ops: [{ op: 'create', ref: 'x', type: 'shape', x: b.x, y: b.y + 190, w: 180, h: 90, text: 'Retry, then email', color: 'red', fill: 'tint' }, { op: 'create', type: 'arrow', from: b.id, to: '$x', text: 'declined', dash: 'dashed' }] })
    },
    () => 'The order stays open: we retry once, then email the customer. I drew that path below Payment.',
  ]],
  [/write this up/i, [
    () => act('read_board', {}),
    (r) => act('apply_ops', { ops: [{ op: 'create', type: 'doc', x: 860, y: -170, w: 440, h: 460, title: 'Checkout design', markdown: `# Checkout design\n\nSteps on the board:\n\n${r[0].items.filter((i) => i.type === 'shape').map((i) => `- **${i.text}**`).join('\n')}\n\n## Open questions\n\n- [ ] Who sees the fraud queue?\n- [ ] How long do we keep a failed order?` }] }),
    () => act('use_app', { command: 'zoom_to_fit' }),
    () => 'The design doc is on the board next to the flow. Double-click it to write in it.',
  ]],
]
const parse = (c) => {
  const s = typeof c === 'string' ? c : (c ?? []).map((x) => x.text ?? '').join('')
  try { return JSON.parse(s) } catch { return s }
}
let calls = 0
const modelLog = []
const model = createServer((req, res) => {
  let body = ''
  req.on('data', (d) => (body += d)).on('end', async () => {
    const { messages, model, tools } = JSON.parse(body)
    const last = messages.findLastIndex((m) => m.role === 'user')
    const said = JSON.stringify(messages[last].content)
    const results = messages.slice(last + 1).filter((m) => m.role === 'tool').map((m) => parse(m.content))
    const asked = said.slice(Math.max(0, said.lastIndexOf('They said:'), said.lastIndexOf('Person:')))
    const script = SCRIPTS.find(([re]) => re.test(asked))?.[1] ?? SCRIPTS.find(([re]) => re.test(said))?.[1]
    await new Promise((r) => setTimeout(r, 700))
    const next = script ? script[results.length](results) : 'ok'
    modelLog.push({ asked: asked.slice(-300), tools: tools?.length, results: results.length, next })
    const message = typeof next === 'string' ? { role: 'assistant', content: next } : { role: 'assistant', content: null, tool_calls: [{ id: `call${++calls}`, type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: `r${calls}`, object: 'chat.completion', created: 1, model, choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }))
  })
})
await new Promise((r) => model.listen(0, '127.0.0.1', r))

// ---------------------------------------------------------------- the window around it
const HTML = `<!doctype html><meta charset="utf-8"><title>Copilot stand-in</title><style>
*{box-sizing:border-box}body{margin:0;display:grid;grid-template-columns:400px 1fr;height:100vh;font:14px/1.5 system-ui;background:#0d1117;color:#e6edf3}
#chat{display:flex;flex-direction:column;border-right:1px solid #30363d;min-height:0}
#top{padding:12px 16px;border-bottom:1px solid #30363d;font-weight:600}#top small{display:block;font-weight:400;color:#8b949e}
#log{flex:1;overflow:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.me{align-self:flex-end;background:#1f6feb;border-radius:14px;padding:8px 13px;max-width:90%}.me small{display:block;opacity:.75;font-size:11px}
.it{max-width:95%}.do{color:#8b949e;font:12px ui-monospace,Menlo,monospace}.do b{color:#7ee787;font-weight:500}
#in{margin:12px;padding:11px 13px;border-radius:12px;border:1px solid #30363d;background:#161b22;color:inherit;font:inherit;outline:none}#in:focus{border-color:#1f6feb}
#side{display:flex;flex-direction:column;min-width:0;background:#fff}#tab{background:#161b22;padding:9px 14px;font-size:13px;border-bottom:1px solid #30363d}
iframe{flex:1;border:0;width:100%}#none{flex:1;display:grid;place-items:center;color:#8b949e;background:#0d1117}
</style><div id="chat"><div id="top">shop<small>Real Copilot runtime 1.0.112. Stand-in window, scripted model.</small></div><div id="log"></div><input id="in" placeholder="Ask Copilot"></div>
<div id="side"><div id="tab">Canvas</div><div id="none">No canvas open</div></div>
<script>
const log=document.getElementById('log');const add=(c,t,s)=>{const d=document.createElement('div');d.className=c;d.append(t);if(s){const x=document.createElement('small');x.textContent=s;d.append(x)}log.append(d);log.scrollTop=1e6;return d}
const inp=document.getElementById('in');inp.addEventListener('keydown',e=>{if(e.key==='Enter'&&inp.value.trim()){window.sendChat(inp.value.trim());window.typed=inp.value.trim();inp.value=''}})
window.show=(e)=>{ if(e.type==='user.message'){add('me',e.data.content,window.typed===e.data.content?'':'asked on the board');window.typed=null}
 if(e.type==='assistant.message'&&e.data.content)add('it',e.data.content)
 if(e.type==='tool.execution_start'){const a=e.data.arguments;const d=add('do','');const b=document.createElement('b');b.textContent=e.data.toolName;d.append(b,' '+(a.actionName?a.actionName+(a.input?.command?' '+a.input.command:''):a.canvasId??''))}
 if(e.type==='session.canvas.opened'){document.getElementById('none')?.remove();document.getElementById('tab').textContent=e.data.title;let f=document.querySelector('iframe');if(!f){f=document.createElement('iframe');document.getElementById('side').append(f)}f.src=e.data.url}}
</script>`
const site = createServer((_q, s) => s.writeHead(200, { 'content-type': 'text/html' }).end(HTML))
await new Promise((r) => site.listen(0, '127.0.0.1', r))

const client = new CopilotClient({ connection: RuntimeConnection.forStdio({ path: bin }), useLoggedInUser: false, env })
await client.start()
const session = await client.createSession({
  model: 'scripted',
  provider: { type: 'openai', baseUrl: `http://127.0.0.1:${model.address().port}/v1`, apiKey: 'none' },
  requestCanvasRenderer: true,
  requestExtensions: true,
  enableConfigDiscovery: true,
  workingDirectory: project,
  onPermissionRequest: () => ({ kind: 'approve-once' }),
})
const browser = await chromium.launch()
const size = { width: 1440, height: 860 }
const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: OUT, size } })
const page = await ctx.newPage()
const events = []
session.on((e) => {
  if (!/^(user\.message|assistant\.message|tool\.execution_start|session\.canvas\.opened|session\.idle|session\.error|session\.extensions_loaded|session\.mcp_servers_loaded)$/.test(e.type)) return
  events.push({ type: e.type, data: e.type === 'user.message' ? { content: e.data.content } : e.type === 'assistant.message' ? { content: e.data.content } : e.type === 'tool.execution_start' ? { tool: e.data.toolName, arguments: e.data.arguments } : e.data })
  void page.evaluate((e) => window.show(e), { type: e.type, data: e.data }).catch(() => {})
})
await page.exposeFunction('sendChat', (t) => void session.send({ prompt: t }))
await page.goto(`http://localhost:${site.address().port}`)
const sleep = (ms) => page.waitForTimeout(ms)
let n = 0
const shot = (name) => page.screenshot({ path: join(OUT, `cp-0${++n}-${name}.png`) })
const idle = async () => {
  const from = events.length
  for (let i = 0; i < 300; i++) {
    if (events.slice(from).some((e) => e.type === 'session.idle')) return
    if (events.some((e) => e.type === 'session.error')) throw new Error(JSON.stringify(events.at(-1)))
    await sleep(100)
  }
  throw new Error('the chat did not finish')
}
const riff = () => page.frames().find((f) => f !== page.mainFrame())
const items = () => riff().evaluate(() => window.__riff.app.board.all().map((i) => ({ id: i.id, type: i.type, text: i.text ?? i.title })))
const at = async (text) => {
  const p = await riff().evaluate((t) => { const a = window.__riff.app; const i = a.board.all().find((i) => i.text === t); const s = a.camera.worldToScreen({ x: i.x + i.w / 2, y: i.y + i.h / 2 }); return s }, text)
  const f = await page.locator('iframe').boundingBox()
  return { x: f.x + p.x, y: f.y + p.y }
}
const chat = async (t) => { await page.locator('#in').click(); await page.locator('#in').pressSequentially(t, { delay: 28 }); await sleep(250); const d = idle(); await page.keyboard.press('Enter'); await d; await sleep(900) }
const check = (ok, what) => { if (!ok) throw new Error(`Not as it should be: ${what}`); console.log('✓', what); checks.push(what) }
const checks = []

try {
  for (let i = 0; !events.some((e) => e.type === 'session.extensions_loaded') && i < 100; i++) await sleep(100)
  check(events.find((e) => e.type === 'session.extensions_loaded')?.data.extensions.some((x) => x.name === 'riff' && x.status === 'running'), 'the real Copilot runtime loaded the Riff extension')
  await sleep(600)
  await chat('Open Riff and sketch our checkout')
  await riff().waitForSelector('body[data-ready=true]')
  check((await items()).filter((i) => i.type === 'shape').length === 3, "Copilot opened this project's board and drew three steps on it")
  check(new URL(riff().url()).searchParams.get('board') === 'shop', 'the board is the one named after the project')
  await sleep(700)
  await shot('opened')

  const pay = await at('Payment')
  await page.mouse.move(pay.x - 60, pay.y + 120, { steps: 10 })
  await page.mouse.move(pay.x, pay.y, { steps: 14 })
  await page.mouse.click(pay.x, pay.y)
  await sleep(600)
  await chat('Add a fraud check before this')
  check((await items()).some((i) => i.text === 'Fraud?'), 'Copilot knew what was selected on the board and added to it')
  await shot('selected')

  // The other way round: ask on the board, answered by the same chat.
  await page.mouse.click(pay.x + 330, pay.y + 300)
  await page.keyboard.press('c')
  const p2 = await at('Payment')
  await page.mouse.move(p2.x, p2.y, { steps: 12 })
  await page.mouse.click(p2.x, p2.y)
  await riff().getByTestId('comment-input').pressSequentially('What happens if this fails?', { delay: 28 })
  await sleep(300)
  const d = idle()
  await page.keyboard.press('Enter')
  await sleep(900)
  await shot('comment-asked')
  await d
  await sleep(1200)
  const thread = await riff().evaluate(() => window.__riff.app.comments.store.all()[0])
  check(thread.messages.at(-1).who === 'agent' && thread.messages.at(-1).by === 'Copilot', 'a comment on the board was answered by that same chat, in the comment')
  check((await items()).some((i) => i.text === 'Retry, then email'), '...and it drew the answer on the board')
  check(events.some((e) => e.type === 'user.message' && e.data.content === 'What happens if this fails?'), '...and the chat shows just what was asked')
  await shot('comment-answered')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  await chat('Write this up as a design doc')
  await sleep(500)
  await shot('doc')
  const docAt = await riff().evaluate(() => { const a = window.__riff.app; const i = a.board.all().find((i) => i.type === 'doc'); return a.camera.worldToScreen({ x: i.x + i.w / 2, y: i.y + i.h * 0.8 }) })
  const f = await page.locator('iframe').boundingBox()
  await page.mouse.move(f.x + docAt.x, f.y + docAt.y, { steps: 10 })
  await page.mouse.dblclick(f.x + docAt.x, f.y + docAt.y)
  await sleep(1300)
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Does the retry reuse the same payment?', { delay: 25 })
  await sleep(700)
  const doc = await session.rpc.canvas.action.invoke({ instanceId: 'riff', actionName: 'read_board', input: {} })
  check(JSON.stringify(doc).includes('Does the retry reuse the same payment?'), 'what was typed in the document is there for Copilot to read')
  await shot('writing')
  check(events.find((e) => e.type === 'session.mcp_servers_loaded')?.data.servers.length === 0, 'no MCP server was involved')
  await sleep(500)
} catch (e) {
  await shot('failed')
  console.error(events.slice(-6).map((x) => JSON.stringify(x).slice(0, 400)).join('\n'), modelLog.slice(-3))
  process.exitCode = 1
  console.error(e)
} finally {
  writeFileSync(join(OUT, 'transcript.json'), JSON.stringify({ runtime: '1.0.112 (real)', window: 'stand-in', model: 'scripted', checks, events }, null, 1))
  await ctx.close()
  await browser.close()
  await client.stop().catch(() => {})
  const webm = readdirSync(OUT).find((x) => x.endsWith('.webm'))
  if (webm) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(OUT, webm), '-c:v', 'libx264', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(OUT, 'copilot.mp4')])
    renameSync(join(OUT, webm), join(tmpdir(), webm))
  }
  process.exit()
}
