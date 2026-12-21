// Records a nested board holding everything made inside it: by you and by the
// agent, past its edges. Zoom back out and the board has grown around it all;
// move the board and it all comes along.
//   npm run build && node scripts/record-nested-hold.mjs [outDir]
// It starts its own Riff on a spare port with an empty boards folder. The
// agent is the stand-in for the `claude` command (tests/fixtures/stand-in-claude),
// called exactly as Riff calls Claude Code, using the Riff tools.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

const OUT = resolve(process.argv[2] ?? 'proof/nested-hold')
mkdirSync(`${OUT}/raw`, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'riff-rec-hold-'))
const env = { ...process.env, RIFF_HOME: home, RIFF_BOARDS: join(home, 'boards'), RIFF_AGENT: 'claude', PATH: resolve('tests/fixtures/stand-in-claude') + delimiter + process.env.PATH }
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7797'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
const BASE = await new Promise((ok) => server.stdout.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))

const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
await page.goto(`${BASE}/?board=Platform`)
await page.waitForSelector('body[data-ready=true]')
await page.waitForSelector('.riff-live[data-state=live]')
await page.evaluate(() => {
  const c = document.createElement('div')
  c.innerHTML = '<svg width="20" height="22" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;pointer-events:none;margin:-2px 0 0 -2px'
  document.body.append(c)
  addEventListener('pointermove', (e) => { if (e.isTrusted) { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' } }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:70px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 20px system-ui;padding:10px 18px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
const nb = await page.evaluate(() => {
  const app = window.__riff.app
  const b = app.board
  b.delete(b.ids())
  const nb = b.create({ type: 'board', x: 0, y: 0, w: 900, h: 560, s: 1, text: 'Agentic Platform Designs', color: '#0b7cff' })
  const S = (y, text) => b.create({ type: 'shape', parentId: nb, kind: 'rect', x: 330, y, w: 240, h: 80, color: '#1d1d1f', fill: 'none', text, fontSize: 20 })
  const A = (a, c) => b.create({ type: 'arrow', parentId: nb, start: { x: 0, y: 0 }, end: { x: 0, y: 0 }, startBind: a, endBind: c, a: { x: 0, y: 0 }, b: { x: 0, y: 0 }, startHead: 'none', endHead: 'arrow', color: '#1d1d1f', size: 2, text: '', x: 0, y: 0, w: 1, h: 1 })
  const g = S(90, 'Field Tool Gateway'), p = S(250, 'Planning Tools'), api = S(410, 'APIs')
  A(g, p)
  A(p, api)
  b.create({ type: 'note', x: 980, y: 40, w: 220, h: 220, text: 'Top board: notes about the platform', color: '#fff3a3' })
  b.stopCapturing()
  app.zoomToFit()
  return nb
})
await sleep(800)
const facts = []
const state = (label) =>
  page.evaluate(([nb, label]) => {
    const app = window.__riff.app
    const b = app.board
    const box = b.get(nb)
    const inside = b.all().filter((i) => i.id !== nb && b.ancestors(i.id).some((a) => a.id === nb))
    const outsideTop = inside.filter((i) => i.x < box.x || i.y < box.y || i.x + i.w > box.x + box.w || i.y + i.h > box.y + box.h).length
    return {
      label,
      nestedBoard: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) },
      itemsBelongingToIt: inside.length,
      ofThoseOutsideItsEdge: outsideTop,
      topLevelItems: b.all().filter((i) => !i.parentId && i.id !== nb).map((i) => i.text || i.type),
    }
  }, [nb, label])
let n = 0
const shot = async (name, label) => {
  await page.screenshot({ path: `${OUT}/nh-${String(++n).padStart(2, '0')}-${name}.png` })
  facts.push({ shot: name, ...(await state(label)) })
}
const caption = (t) => page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
const centreOf = (id) => page.evaluate((id) => { const a = window.__riff.app; const it = a.board.get(id); return a.camera.worldToScreen({ x: it.x + it.w / 2, y: it.y + it.h / 2 }) }, id)

await caption('A nested board on the top board')
await sleep(1200)
await shot('start', 'start')

// In, the way a person does: double-click it.
const c0 = await centreOf(nb)
await page.mouse.move(c0.x - 300, c0.y + 150, { steps: 8 })
await page.mouse.dblclick(c0.x - 300, c0.y + 150)
await sleep(1000)
await caption('Inside it, it is the whole board')
await sleep(900)
await shot('inside', 'inside')

// You: a note well above the board's top edge.
await caption('You: a note above where its edge was')
await page.keyboard.press('n')
const gw = await page.evaluate((nb) => { const a = window.__riff.app; const g = a.board.all().find((i) => i.text === 'Field Tool Gateway'); return a.camera.worldToScreen({ x: g.x + g.w / 2, y: g.y }) }, nb)
await page.mouse.move(gw.x - 60, gw.y - 130, { steps: 10 })
await page.mouse.click(gw.x - 60, gw.y - 130)
await sleep(200)
await page.keyboard.type('Claude Agent')
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
await sleep(700)
await shot('person-note', 'after the person made a note past the top edge')

// The agent: asked in the agent chat. It draws to the right, past that edge.
await caption('The agent: "make a flowchart of the steps"')
const home2 = await page.evaluate(() => window.__riff.app.buddy.home)
await page.mouse.move(home2.x, home2.y, { steps: 10 })
await page.mouse.click(home2.x, home2.y)
await page.getByTestId('buddy-input').fill('make a flowchart of the steps')
await sleep(500)
await page.keyboard.press('Enter')
await page.waitForFunction(() => window.__riff.app.buddy.state.status === 'thinking')
await page.waitForFunction(() => window.__riff.app.buddy.state.status === 'idle', null, { timeout: 60000 })
await sleep(800)
await shot('agent-drew', 'after the agent drew a flowchart')
await page.keyboard.press('Escape')
await page.mouse.click(60, 400)
await sleep(300)

// Out: zoom out by hand.
await caption('Zoom out: the board grew to hold all of it')
await page.mouse.move(W / 2, H / 2)
await page.keyboard.down('Control')
for (let i = 0; i < 80 && (await page.evaluate(() => window.__riff.app.state.focus.peek())); i++) {
  await page.mouse.wheel(0, 6)
  await sleep(25)
}
await page.keyboard.up('Control')
await sleep(500)
// Shift+1: fit the whole top board in view.
await page.keyboard.press('Shift+Digit1')
await sleep(1000)
await shot('outside', 'zoomed back out to the top board')

// Move it: everything that belongs to it comes along.
await caption('Move the board: everything made inside comes with it')
const bar = await page.evaluate((id) => { const a = window.__riff.app; const it = a.board.get(id); return a.camera.worldToScreen({ x: it.x + 80, y: it.y + 6 }) }, nb)
await page.mouse.move(bar.x, bar.y, { steps: 8 })
await page.mouse.down()
await page.mouse.move(bar.x - 120, bar.y + 90, { steps: 30 })
await page.mouse.up()
await sleep(900)
await shot('moved', 'after dragging the nested board')

writeFileSync(`${OUT}/transcript.json`, JSON.stringify({ agent: 'stand-in for the claude command (scripted)', facts }, null, 2))
await ctx.close()
await browser.close()
server.kill()
const raw = readdirSync(`${OUT}/raw`)[0]
renameSync(`${OUT}/raw/${raw}`, `${OUT}/nested-hold.webm`)
rmSync(`${OUT}/raw`, { recursive: true, force: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/nested-hold.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/nested-hold.mp4`])
rmSync(`${OUT}/nested-hold.webm`)
console.log('wrote', `${OUT}/nested-hold.mp4`)
