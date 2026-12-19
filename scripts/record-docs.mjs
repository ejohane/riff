// Records documents worth writing in: typing markdown, the / menu, tables,
// code, links, ticking a box on the board, pasting markdown, and an agent
// writing a document over MCP. Needs `npm run build` first (app + server).
//   node scripts/record-docs.mjs [outDir]
import { chromium } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BASE = 'http://localhost:4173'
const OUT = process.argv[2] ?? 'proof'
const up = async () => fetch(BASE).then((r) => r.ok, () => false)
let server
if (!(await up())) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
}
mkdirSync(`${OUT}/raw-docs`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw-docs`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

const overlay = (p) => p.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:14px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 20px system-ui;padding:10px 18px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
let n = 0
const shot = (name, p = page) => p.screenshot({ path: `${OUT}/dc-${String(++n).padStart(2, '0')}-${name}.png` })
const caption = async (t, name, wait = 900, p = page) => {
  await p.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  await p.waitForTimeout(wait)
  if (name) await shot(name, p)
}
const type = (t) => page.keyboard.type(t, { delay: 28 })
const press = async (sel) => {
  const b = await page.locator(sel).boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await sleep(200)
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
}

await page.goto(`${BASE}/?board=docs-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const a = window.__riff.app
  a.board.delete(a.board.ids())
  a.board.undo.clear()
  a.camera.set({ x: 0, y: 0, z: 1 })
})
await overlay(page)
await caption('A new document', null, 700)
await press('[data-testid=add-doc]')
// Give it room to hold a real spec.
const doc = await page.evaluate(() => {
  const a = window.__riff.app
  const id = [...a.state.selection.peek()][0]
  const it = a.board.get(id)
  a.board.update(id, { w: 780, h: 1000 })
  a.camera.set(a.camera.fitState({ x: it.x - 30, y: it.y - 70, w: 840, h: 820 }, 0, 1))
  return id
})
await sleep(400)
await page.locator('.riff-doc .ProseMirror').click()
await caption('Type markdown as you go: # for a heading', null, 300)
await type('# Launch plan')
await page.keyboard.press('Enter')
await type('Ship the **beta** to ten teams by _Friday_, see `plan.md`.')
await page.keyboard.press('Enter')
await caption('**bold**, _italic_ and `code` turn into formatting', 'typing', 1000)
await type('## Checklist')
await page.keyboard.press('Enter')
await caption('[ ] makes a checklist', null, 200)
await type('[ ] Write the spec')
await page.keyboard.press('Enter')
await type('Book the demo room')
await page.keyboard.press('Enter')
await page.keyboard.press('Enter')
await caption('[ ] makes a checklist', 'checklist', 800)

await caption('Type / for any block', null, 200)
await type('/')
await caption('Type / for any block', 'slash-menu', 900)
await type('tab')
await caption('Filter as you type, Enter to insert', 'slash-table', 900)
await page.keyboard.press('Enter')
for (const [i, cell] of ['Owner', 'Task', 'Status', 'Erik', 'Spec', 'Done', 'Ana', 'Design', 'In review'].entries()) {
  if (i) await page.keyboard.press('Tab')
  await type(cell)
}
await caption('Tab walks the cells; the bar adds rows and columns', null, 300)
await press('[data-testid=doc-row-add]')
await page.keyboard.press('Tab') // into the new row
await type('Sam')
await page.keyboard.press('Tab')
await type('Launch post')
await caption('Tab walks the cells; the bar adds rows and columns', 'table', 1100)

// Out of the table to a new line, then a code block.
await page.evaluate((id) => window.__riff.app.renderer.getView(id).tiptap.commands.focus('end'), doc)
await caption('``` and a language makes a code block, coloured', null, 200)
await type('```ts ')
await type('export const launch = (teams: number) => {')
await page.keyboard.press('Enter')
await type('  return teams >= 10 ? "go" : "wait"')
await page.keyboard.press('Enter')
await type('}')
await caption('``` and a language makes a code block, coloured', 'code', 1100)
// Leave the code block: three Enters at the end exit it.
await page.keyboard.press('Enter')
await page.keyboard.press('Enter')
await page.keyboard.press('Enter')
await type('Details are in the brief.')
for (let i = 0; i < 1; i++) await page.keyboard.press('ArrowLeft')
await page.keyboard.press('ArrowLeft')
await caption(`${mod === 'Meta' ? '⌘' : 'Ctrl+'}K links the word`, null, 300)
await page.keyboard.press(`${mod}+k`)
await sleep(300)
await page.keyboard.type('example.com/launch-brief', { delay: 30 })
await caption(`${mod === 'Meta' ? '⌘' : 'Ctrl+'}K links the word`, 'link-editor', 700)
await page.keyboard.press('Enter')
await page.keyboard.press('ArrowLeft')
await caption('A card shows where the link goes: open, edit, remove', 'link-card', 1300)

// Done writing: back to the board, and tick a box without opening the doc.
await page.keyboard.press('Escape')
await page.evaluate(() => window.__riff.app.state.select([]))
await caption('Back on the board', null, 700)
const box = page.locator('.riff-doc ul[data-type="taskList"] > li').first().locator('input')
const bb = await box.boundingBox()
await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 14 })
await sleep(300)
await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2)
await caption('Tick a box right on the board, no need to open it', 'tick', 1500)

// Paste a whole spec as markdown into a second document.
const doc2 = await page.evaluate(() => {
  const a = window.__riff.app
  const d = a.board.get([...a.board.ids()][0])
  const id = a.board.create({ type: 'doc', x: d.x + d.w + 60, y: d.y, w: 640, h: 720 })
  a.camera.animateTo(a.camera.fitState({ x: d.x - 40, y: d.y - 80, w: d.w + 60 + 640 + 80, h: 1100 }, 0, 1))
  return id
})
await sleep(900)
await page.evaluate((id) => {
  const s = window.__riff.app.state
  s.select([id])
  s.editing.value = id
}, doc2)
await sleep(300)
await caption('Paste markdown from anywhere', null, 600)
const pasted = `## Pasted from a .md file

- [x] Headings, lists and checklists
- [x] Tables and code
- [ ] Your next spec

| Format | Becomes |
| --- | --- |
| \`- [ ]\` | a checkbox |
| \`1.\` | a numbered list |

\`\`\`bash
npm run dev
\`\`\`

> Paste it, and it's a document.`
await page.locator(`[data-id="${doc2}"] .ProseMirror`).evaluate((el, md) => {
  const dt = new DataTransfer()
  dt.setData('text/plain', md)
  el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}, pasted)
await caption('Paste markdown from anywhere: it arrives formatted', 'paste', 1600)
await page.keyboard.press('Escape')
await page.evaluate(() => window.__riff.app.state.select([]))
await caption('Real notes and specs on the board', 'overview', 1600)
const markdown = await page.evaluate((id) => window.__riff.app.readDocMarkdown(id), doc)
writeFileSync(`${OUT}/doc-as-markdown.md`, markdown + '\n')
await ctx.close()

// An agent writes a document over MCP; the person ticks a box; the agent reads it back.
const dir = mkdtempSync(join(tmpdir(), 'riff-docs-proof-'))
const port = 7990
const transport = new StdioClientTransport({ command: 'node', args: ['dist-server/riff-mcp.mjs', join(dir, 'spec.riff'), '--port', String(port)], env: { ...process.env, RIFF_HOME: dir }, stderr: 'pipe' })
const client = new Client({ name: 'riff-proof', version: '1.0.0' })
await client.connect(transport)
const transcript = []
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args })
  const out = JSON.parse(r.content.find((c) => c.type === 'text').text)
  transcript.push({ tool: name, arguments: args, result: out })
  return out
}
const { url } = await call('open_board')
const actx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw-docs`, size: { width: W, height: H } } })
const ap = await actx.newPage()
await ap.goto(url)
await ap.waitForSelector('body[data-ready=true]')
await overlay(ap)
await caption('An agent connects over MCP', null, 1000, ap)
const agentMd = `# Spec from the agent

What we **ship**, and _when_.

## Open questions

- [ ] Who owns the launch post?
- [ ] Do we need a waitlist?

| Milestone | Date |
| --- | --- |
| Beta | Jan 12 |
| GA | Feb 2 |

\`\`\`ts
export const ready = (checks: boolean[]) => checks.every(Boolean)
\`\`\`

Background in [the brief](https://example.com/brief).`
const r = await call('apply_ops', { ops: [{ op: 'create', ref: 'd', type: 'doc', x: 0, y: 0, w: 640, h: 700, markdown: agentMd }] })
const aid = r.created.d
await ap.waitForSelector(`[data-id="${aid}"] table`)
await ap.evaluate((id) => {
  const a = window.__riff.app
  const it = a.board.get(id)
  a.camera.animateTo(a.camera.fitState({ x: it.x - 40, y: it.y - 70, w: it.w + 80, h: it.h + 100 }, 0, 1))
}, aid)
await caption('It writes markdown: the board shows a real document', 'agent-wrote', 1800, ap)
const abox = ap.locator(`[data-id="${aid}"] ul[data-type="taskList"] input`).first()
const ab = await abox.boundingBox()
await ap.mouse.move(ab.x + ab.width / 2, ab.y + ab.height / 2, { steps: 14 })
await ap.waitForTimeout(300)
await ap.mouse.click(ab.x + ab.width / 2, ab.y + ab.height / 2)
await caption('You tick a box...', null, 1200, ap)
let back = ''
for (let i = 0; i < 20 && !back.includes('- [x]'); i++) {
  back = (await call('read_board')).items.find((i) => i.id === aid)?.markdown ?? ''
  if (!back.includes('- [x]')) await ap.waitForTimeout(150)
}
await ap.evaluate((md) => {
  const pre = document.createElement('pre')
  pre.style.cssText = 'position:fixed;z-index:9998;right:16px;top:70px;width:420px;max-height:640px;overflow:hidden;margin:0;background:#1d1d1f;color:#e5e5ea;font:12px/1.5 ui-monospace,Menlo,monospace;padding:14px 16px;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.25);white-space:pre-wrap'
  pre.textContent = 'read_board → markdown\n\n' + md
  document.body.append(pre)
}, back)
await caption('...and the agent reads it back: - [x]', 'agent-reads', 2200, ap)
await actx.close()
await client.close()
writeFileSync(`${OUT}/agent-transcript.json`, JSON.stringify(transcript, null, 2))

await browser.close()
server?.kill()
const raws = readdirSync(`${OUT}/raw-docs`).filter((f) => f.endsWith('.webm')).map((f) => `${OUT}/raw-docs/${f}`).sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs)
// Two recordings (person, then agent): join them.
writeFileSync(`${OUT}/raw-docs/list.txt`, raws.map((f) => `file '${f.split('/').pop()}'`).join('\n'))
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${OUT}/raw-docs/list.txt`, '-vf', 'scale=1280:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart', `${OUT}/docs.mp4`])
rmSync(`${OUT}/raw-docs`, { recursive: true })
console.log('wrote', `${OUT}/docs.mp4`, 'agent read back:', back.includes('- [x] Who owns'))
