// Records one document living on two boards, shown side by side: put there by
// hand, written in on either, changed by an agent, brought over from search.
// Then measures how fast typing crosses over, and opening a board that has
// many shared things.
//   npm run build && node scripts/record-shared.mjs [outDir]
// It runs its own Riff with its own boards folder.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { workspace } from '../tests/fixtures/workspace.mjs'

const OUT = resolve(process.argv[2] ?? 'proof/shared')
mkdirSync(`${OUT}/raw`, { recursive: true })
const home = mkdtempSync(join(tmpdir(), 'riff-rec-shared-'))
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7794'], { env: { ...process.env, RIFF_HOME: home, RIFF_BOARDS: join(home, 'boards') }, stdio: ['ignore', 'pipe', 'inherit'] })
process.on('exit', () => server.kill())
const url = await new Promise((ok) => server.stdout.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))
const tool = async (name, args = {}) => {
  const r = await (await fetch(`${url}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, args }) })).json()
  if (r.isError) throw new Error(r.content[0].text)
  return JSON.parse(r.content[0].text)
}
for (const [board, ops] of Object.entries(workspace)) await tool('apply_ops', { board, ops })

const browser = await chromium.launch()
const size = { width: 1800, height: 900 }
const errors = []
const log = []
const side = async (ctx, left, right) => {
  const page = await ctx.newPage()
  page.on('pageerror', (e) => /ViewTransition/.test(e.message) || errors.push(e.message))
  await page.route('**/side-by-side', (r) => r.fulfill({ contentType: 'text/html', body: `<body style="margin:0;background:#1d1d1f;overflow:hidden">
    <div style="display:flex;gap:6px;height:836px">${[left, right].map((b, i) => `<iframe name="f${i}" src="/?board=${encodeURIComponent(b)}" style="flex:1;border:0;background:#fff"></iframe>`).join('')}</div>
    <div id="cap" style="height:64px;display:grid;place-items:center;color:#fff;font:600 26px system-ui"></div>
    <svg id="ptr" width="26" height="28" viewBox="0 0 22 24" style="position:fixed;left:0;top:0;pointer-events:none"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#1d1d1f" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>` }))
  await page.goto(`${url}/side-by-side`)
  const f = [page.frame('f0'), page.frame('f1')]
  for (const x of f) {
    await x.waitForFunction(() => document.body?.dataset.ready === 'true' && !window.__riff.app.camera.isAnimating)
    await x.evaluate(() => { const a = window.__riff.app; if (a.nav.minimap.visible) a.nav.minimap.toggle(); a.zoomToFit() })
  }
  return { page, f }
}
const ctx = await browser.newContext({ viewport: size, recordVideo: { dir: `${OUT}/raw`, size } })
const { page, f: [L, R] } = await side(ctx, 'Share links', 'Roadmap')
const sleep = (ms) => page.waitForTimeout(ms)
const say = async (t, ms = 1000) => { log.push(t); await page.evaluate((t) => { document.getElementById('cap').textContent = t }, t); await sleep(ms) }
let at = [900, 400]
const move = async (x, y) => {
  const [a, b] = at
  for (let i = 1; i <= 24; i++) {
    const k = i / 24, e = k * k * (3 - 2 * k)
    const p = [a + (x - a) * e, b + (y - b) * e]
    await page.mouse.move(...p)
    await page.evaluate(([x, y]) => { document.getElementById('ptr').style.transform = `translate(${x - 2}px, ${y - 2}px)` }, p)
    await sleep(14)
  }
  at = [x, y]
}
const click = async (x, y, o) => { await move(x, y); await sleep(200); await page.mouse.click(x, y, o) }
const clickOn = async (loc) => { const b = await loc.boundingBox(); await click(b.x + b.width / 2, b.y + b.height / 2) }
/** The middle of an item on screen, by its words. */
const spot = async (frame, text, dy = 0.5) => {
  const p = await frame.evaluate(([t, dy]) => {
    const a = window.__riff.app
    const i = a.board.all().find((i) => (i.text ?? '').includes(t) || (i.type === 'doc' && a.board.docContent(i.id).toString().includes(t)))
    return a.camera.worldToScreen({ x: i.x + i.w / 2, y: i.y + i.h * dy })
  }, [text, dy])
  return [p.x + (frame === R ? 903 : 0), p.y]
}
const fit = (frame) => frame.evaluate(() => { const a = window.__riff.app; a.state.select([]); a.zoomToFit() })
const calm = (frame) => frame.waitForFunction(() => !window.__riff.app.camera.isAnimating)
const says = (frame, t) => frame.waitForFunction((t) => { const b = window.__riff.app.board; return b.all().some((i) => i.type === 'doc' && b.docContent(i.id).toString().includes(t)) }, t)

await calm(L); await calm(R)
await say('Two boards: Share links on the left, Roadmap on the right', 2000)
await say('Right-click the PRD, "Also put on…", Roadmap', 300)
await click(...(await spot(L, 'Share links PRD')), { button: 'right' })
await sleep(500)
await clickOn(L.getByText('Also put on…'))
await sleep(500)
await page.keyboard.type('Road', { delay: 90 })
await sleep(600)
await page.keyboard.press('Enter')
await says(R, 'Share links PRD')
await sleep(700)
await fit(R); await fit(L)
await sleep(900)
await say('Not a copy: the same document. Write in it on the left…', 600)
const end = async (frame, text) => {
  await move(...(await spot(frame, 'Share links PRD', 0.6)))
  await page.mouse.dblclick(...at)
  await frame.waitForFunction(() => window.__riff.app.state.editing.value)
  await calm(frame)
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Enter')
  await sleep(300)
  await page.keyboard.type(text, { delay: 55 })
  await sleep(900)
}
await end(L, 'Decided today: links expire after 30 days.')
await page.keyboard.press('Escape')
await sleep(400)
await fit(L)
await sleep(700)
await say('…and on the right', 400)
await end(R, 'Agreed. Priya tells the pricing team.')
await page.keyboard.press('Escape')
await sleep(400)
await fit(R)
await sleep(900)
await say('Your agent changes it once, both boards show it', 700)
const doc = (await tool('find_items', { board: 'Roadmap', text: 'Share links PRD', type: 'doc' })).items[0]
await tool('apply_ops', { board: 'Roadmap', ops: [{ op: 'update', id: doc.id, markdown: '# Share links PRD\n\n**Status: ready to build**\n\n- One click makes a link\n- Links expire after 30 days\n- Turning one off works at once\n\nPriya tells the pricing team.' }] })
await says(L, 'ready to build')
await sleep(2600)
await say('From search: Shift+Enter puts something from another board here too', 300)
await click(...[1790, 620])
await page.keyboard.press('Control+k')
await sleep(400)
await page.keyboard.type('old links stay', { delay: 70 })
await R.getByTestId('put-here').first().waitFor()
await sleep(1000)
await page.keyboard.press('Shift+Enter')
await R.waitForFunction(() => window.__riff.app.board.all().some((i) => i.text?.includes('old links stay')))
await sleep(900)
await fit(R)
await sleep(900)
await say('The number says how many places it is in. Click it to go there, or make one separate', 300)
await clickOn(R.getByTestId('shared-badge').first())
await sleep(2600)
await page.screenshot({ path: `${OUT}/side-by-side-1x.png` })
await sleep(400)
await ctx.close()

// A picture for a phone.
const sharp = await browser.newContext({ viewport: size, deviceScaleFactor: 2 })
const s = await side(sharp, 'Share links', 'Roadmap')
await s.page.evaluate(() => { document.getElementById('ptr').remove(); document.getElementById('cap').textContent = 'One document, two boards' })
await s.page.waitForTimeout(700)
await s.f[1].getByTestId('shared-badge').first().click()
await s.page.waitForTimeout(500)
await s.page.screenshot({ path: `${OUT}/side-by-side.png` })
await sharp.close()
rmSync(`${OUT}/side-by-side-1x.png`)

// From a key on one board to the words on the other, on screen in both.
const lat = await browser.newContext({ viewport: size })
const m = await side(lat, 'Share links', 'Roadmap')
const ms = await m.page.evaluate(async () => {
  const [a, b] = [0, 1].map((i) => frames[i].__riff.app)
  const find = (x) => x.board.all().find((i) => i.text?.includes('old links stay'))
  const out = []
  for (let n = 0; n < 60; n++) {
    const text = `old links stay ${n}`
    const t = performance.now()
    a.board.update(find(a).id, { text })
    while (find(b)?.text !== text) await new Promise((ok) => setTimeout(ok, 1))
    out.push(performance.now() - t)
    await new Promise((ok) => setTimeout(ok, 40))
  }
  return out.sort((x, y) => x - y)
})
await lat.close()

// Opening a board of 300 notes and documents: all its own, then all shared.
const ops = Array.from({ length: 300 }, (_, i) => (i % 3 ? { op: 'create', type: 'note', x: (i % 20) * 260, y: Math.floor(i / 20) * 520, text: `Idea ${i}` } : { op: 'create', type: 'doc', x: (i % 20) * 260, y: Math.floor(i / 20) * 520, w: 240, h: 460, markdown: `# Doc ${i}\n\n${'Words to read. '.repeat(40)}` }))
await tool('apply_ops', { board: 'Own', ops })
const ids = (await tool('read_board', { board: 'Own', limit: 1000 })).items.map((i) => i.id)
await tool('copy_items', { from: 'Own', board: 'Plain copy', ids })
await tool('copy_items', { from: 'Own', board: 'All shared', ids, shared: true })
const openMs = async (board) => {
  const t = []
  for (let i = 0; i < 5; i++) {
    const c = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const p = await c.newPage()
    const t0 = performance.now()
    await p.goto(`${url}/?board=${encodeURIComponent(board)}`)
    await p.waitForSelector('body[data-ready=true]')
    t.push(performance.now() - t0)
    if (!i) console.log(board, await p.evaluate(() => [window.__riff.app.board.all().length, window.__riff.app.board.thingIds().size]))
    await c.close()
  }
  return Math.round(t.sort((a, b) => a - b)[2])
}
const report = { made: new Date().toISOString(), browser: 'headless Chromium, no GPU', agent: 'the edit in the recording is a direct tool call, not a signed-in agent', log, errors, acrossMs: { median: +ms[30].toFixed(1), p95: +ms[57].toFixed(1) }, open300ItemsMs: { own: await openMs('Plain copy'), allShared: await openMs('All shared') } }
await browser.close()
writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2))
renameSync(`${OUT}/raw/${readdirSync(`${OUT}/raw`)[0]}`, `${OUT}/shared.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/shared.webm`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-movflags', '+faststart', `${OUT}/shared.mp4`])
rmSync(`${OUT}/shared.webm`)
console.log(JSON.stringify(report, null, 1))
process.exit(errors.length ? 1 : 0)
