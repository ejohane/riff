// Records drawing inside a nested board with the real pointer: arrows (free,
// and from one shape to another), a line, a shape and pen ink.
//   node scripts/record-nested-arrows.mjs <baseUrl> <outDir> <label>
// Point it at two builds (before and after a fix) to compare them.
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'

const [BASE = 'http://localhost:4173', OUT = 'proof/nested-arrows', LABEL = 'after'] = process.argv.slice(2)
mkdirSync(`${OUT}/raw-${LABEL}`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw-${LABEL}`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
await page.goto(`${BASE}/?board=arrows-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate((label) => {
  const c = document.createElement('div')
  c.innerHTML = '<svg width="20" height="22" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;pointer-events:none;margin:-2px 0 0 -2px'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:70px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 20px system-ui;padding:10px 18px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
  const tag = document.createElement('div')
  tag.textContent = label === 'before' ? 'BEFORE (main)' : 'AFTER (fix)'
  tag.style.cssText = `position:fixed;z-index:9999;left:14px;bottom:14px;background:${label === 'before' ? '#e5484d' : '#2fa84f'};color:#fff;font:700 16px system-ui;padding:6px 12px;border-radius:10px;pointer-events:none`
  document.body.append(tag)
}, LABEL)
const ids = await page.evaluate(() => {
  const a = window.__riff.app
  const b = a.board
  b.delete(b.ids())
  const nb = b.create({ type: 'board', x: 0, y: 0, w: 900, h: 560, s: 1, text: 'Agentic Platform Designs', color: '#0b7cff' })
  const S = (x, y, text) => b.create({ type: 'shape', parentId: nb, kind: 'rect', x, y, w: 220, h: 80, color: '#1d1d1f', fill: 'none', text, fontSize: 20 })
  const g = S(120, 140, 'Field Tool Gateway')
  const p = S(560, 140, 'Planning Tools')
  b.stopCapturing()
  a.zoomToFit()
  return { nb, g, p }
})
await sleep(700)
const caption = (t) => page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
const centre = (id) => page.evaluate((id) => { const a = window.__riff.app; const it = a.board.get(id); return a.camera.worldToScreen({ x: it.x + it.w / 2, y: it.y + it.h / 2 }) }, id)
const drag = async (from, to) => {
  await page.mouse.move(from.x, from.y, { steps: 8 })
  await page.mouse.down()
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2 + 10, { steps: 14 })
  await page.mouse.move(to.x, to.y, { steps: 14 })
  await page.mouse.up()
  await sleep(500)
}
const facts = []
const note = (step) =>
  page.evaluate(([step, nb]) => {
    const a = window.__riff.app
    const all = a.board.all()
    const it = all.reduce((m, i) => (!m || i.z > m.z ? i : m), null)
    const len = it.type === 'arrow' ? Math.round(Math.hypot(it.b.x - it.a.x, it.b.y - it.a.y)) : undefined
    const name = (id) => (id ? (id === nb ? 'the nested board itself' : a.board.get(id)?.text ?? id) : null)
    return { step, made: it.type, length: len, startsOn: it.type === 'arrow' ? name(it.startBind) : undefined, endsOn: it.type === 'arrow' ? name(it.endBind) : undefined, inNestedBoard: it.parentId === nb }
  }, [step, ids.nb])

await caption('Inside a nested board')
const c = await centre(ids.nb)
await page.mouse.move(c.x, c.y + 150, { steps: 8 })
await page.mouse.dblclick(c.x, c.y + 150)
await sleep(1100)

await caption('Arrow tool (A): drag in empty space')
await page.keyboard.press('a')
await drag({ x: 300, y: 520 }, { x: 560, y: 600 })
facts.push(await note('free arrow'))
await page.evaluate(() => window.__riff.app.state.select([]))

await caption('Arrow from one box to the other')
await page.keyboard.press('a')
await drag(await centre(ids.g), await centre(ids.p))
facts.push(await note('arrow between boxes'))
await page.evaluate(() => window.__riff.app.state.select([]))

await caption('Line tool (L)')
await page.keyboard.press('l')
await drag({ x: 700, y: 520 }, { x: 960, y: 560 })
facts.push(await note('line'))
await page.evaluate(() => window.__riff.app.state.select([]))

await caption('Rectangle (R) and pen (D)')
await page.keyboard.press('r')
await drag({ x: 620, y: 600 }, { x: 760, y: 680 })
facts.push(await note('rectangle'))
await page.evaluate(() => window.__riff.app.state.select([]))
await page.keyboard.press('d')
await drag({ x: 860, y: 620 }, { x: 1000, y: 660 })
facts.push(await note('pen'))
await page.keyboard.press('v')
await page.evaluate(() => window.__riff.app.state.select([]))
await caption(LABEL === 'before' ? 'Before: the arrows collapse to nothing' : 'After: every tool draws inside the board')
await sleep(1400)
await page.screenshot({ path: `${OUT}/${LABEL}.png` })

writeFileSync(`${OUT}/${LABEL}.json`, JSON.stringify(facts, null, 2))
await ctx.close()
await browser.close()
const raw = readdirSync(`${OUT}/raw-${LABEL}`)[0]
renameSync(`${OUT}/raw-${LABEL}/${raw}`, `${OUT}/${LABEL}.webm`)
rmSync(`${OUT}/raw-${LABEL}`, { recursive: true, force: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/${LABEL}.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/${LABEL}.mp4`])
rmSync(`${OUT}/${LABEL}.webm`)
console.log('wrote', `${OUT}/${LABEL}.mp4`)
