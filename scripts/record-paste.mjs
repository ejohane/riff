// Records paste and drop: a screenshot pasted with a real Ctrl+V, a PDF
// dropped and marked up, video, a markdown file and a spreadsheet dropped
// together, real web links becoming link cards, rich text becoming a
// document, and a card switched to the live page. Runs against `npm start`
// (the Riff server), so link previews come from the server like they do at home.
//   npm run build && node scripts/record-paste.mjs [outDir]
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'

const OUT = process.argv[2] ?? 'proof/paste'
const PORT = 7790
const BASE = `http://127.0.0.1:${PORT}`
const boards = mkdtempSync(join(tmpdir(), 'riff-rec-'))
const server = spawn('node', ['dist-server/riff.mjs', '--port', String(PORT)], { env: { ...process.env, RIFF_BOARDS: boards, RIFF_HOME: boards }, stdio: 'inherit' })
const up = async () => fetch(BASE).then((r) => r.ok, () => false)
for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))

mkdirSync(`${OUT}/raw`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
const fixture = (n) => readFileSync(`tests/fixtures/${n}`).toString('base64')

await page.goto(`${BASE}/?board=paste-demo&live=1`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  addEventListener('dragover', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:64px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 21px system-ui;padding:11px 20px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
  const key = document.createElement('div')
  key.id = 'key'
  key.style.cssText = 'position:fixed;z-index:9999;right:24px;bottom:24px;background:#fff;color:#111;font:700 26px system-ui;padding:10px 18px;border-radius:12px;box-shadow:0 4px 18px rgba(0,0,0,.2);pointer-events:none;display:none'
  document.body.append(key)
})
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/pd-${String(++n).padStart(2, '0')}-${name}.png` })
const caption = async (t, name, wait = 1000) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  await sleep(wait)
  if (name) await shot(name)
}
const showKey = (k) => page.evaluate((k) => { const e = document.getElementById('key'); e.textContent = k; e.style.display = k ? 'block' : 'none' }, k)
const settle = async () => {
  await page.evaluate(() => window.__riff.app.ingest.pending)
  await sleep(250)
}
const glide = async (box, pad = 60, max = 4, ms = 700) => {
  await page.evaluate(([b, pad, max, ms]) => { const a = window.__riff.app; a.camera.animateTo(a.camera.fitState(b, pad, max), ms) }, [box, pad, max, ms])
  await sleep(ms + 250)
}
const itemsOf = (type) => page.evaluate((t) => window.__riff.app.board.all().filter((i) => i.type === t), type)
const screenOf = (it, fx = 0.5, fy = 0.5) => page.evaluate(([it, fx, fy]) => window.__riff.app.camera.worldToScreen({ x: it.x + it.w * fx, y: it.y + it.h * fy }), [it, fx, fy])

/** Drag files over the board and drop them, with the events and file bytes a desktop drag delivers. */
const dragDrop = async (files, from, to) => {
  await page.mouse.move(from.x, from.y)
  await page.evaluate((files) => {
    window.__dt = new DataTransfer()
    for (const f of files) window.__dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: f.type }))
  }, files)
  const steps = 18
  for (let i = 0; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps, y = from.y + ((to.y - from.y) * i) / steps
    await page.evaluate(([x, y, first]) => {
      const root = document.querySelector('.riff-viewport')
      root.dispatchEvent(new DragEvent(first ? 'dragenter' : 'dragover', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: window.__dt }))
    }, [x, y, i === 0])
    await sleep(28)
  }
  await sleep(500)
  await page.evaluate(([x, y]) => {
    document.querySelector('.riff-viewport').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: window.__dt }))
  }, [to.x, to.y])
  await settle()
}

// 1. A screenshot, pasted with a real Ctrl+V from the system clipboard.
await caption('An empty board', 'empty', 1200)
await page.evaluate(async (b64) => {
  const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' })
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
}, fixture('screenshot.png'))
await page.mouse.move(640, 420, { steps: 10 })
await page.mouse.move(330, 470, { steps: 18 })
await caption('A screenshot is on the clipboard. Point, and paste', null, 900)
await showKey('Ctrl V')
await page.keyboard.press('Control+V')
await settle()
await caption('It lands where the pointer is, at its real size', 'screenshot', 1300)
await showKey('')

// 2. A PDF dragged in: every page on the board.
await caption('Drag a PDF onto the board', null, 300)
await dragDrop([{ name: 'spec.pdf', type: 'application/pdf', b64: fixture('spec.pdf') }], { x: 1260, y: 700 }, { x: 1000, y: 300 })
await sleep(600)
await shot('pdf-dropped')
let [pdf] = await itemsOf('pdf')
await glide({ x: pdf.x - 40, y: pdf.y - 40, w: pdf.w + 80, h: pdf.h + 80 }, 40, 2, 900)
await caption('Every page is on the board', 'pdf-pages', 1300)
// 3. Zoom into page 2 and mark it up.
await glide({ x: pdf.x, y: pdf.y + pdf.h * 0.40, w: pdf.w, h: pdf.h * 0.16 }, 20, 8, 1000)
await caption('Zoom into any page: it redraws sharp', 'pdf-zoomed', 1400)
await page.locator('[data-testid=tool-draw]').click()
const t = await screenOf(pdf, 0.27, 0.468)
await page.mouse.move(t.x + 190, t.y)
await page.mouse.down()
for (let i = 0; i <= 48; i++) { const a = (i / 48) * Math.PI * 2.15; await page.mouse.move(t.x + Math.cos(a) * 190, t.y + Math.sin(a) * 110); await sleep(10) }
await page.mouse.up()
await page.locator('[data-testid=tool-text]').click()
await page.mouse.click(t.x + 230, t.y - 120)
await page.keyboard.type('Add Loom + Vimeo to this', { delay: 30 })
await page.keyboard.press('Escape')
await page.locator('[data-testid=tool-select]').click()
await caption('and mark it up, right on the page', 'pdf-marked', 1300)
await page.evaluate(() => window.__riff.app.zoomToFit())
await sleep(900)

// 4. Several files at once.
await caption('Drop a video, a markdown file and a spreadsheet together', null, 300)
await dragDrop([
  { name: 'clip.webm', type: 'video/webm', b64: fixture('clip.webm') },
  { name: 'notes.md', type: '', b64: fixture('notes.md') },
  { name: 'scores.csv', type: 'text/csv', b64: fixture('scores.csv') },
], { x: 40, y: 780 }, { x: 420, y: 640 })
await sleep(500)
await caption('They line up where you dropped them', 'files', 1500)
const [video] = await itemsOf('media')
await glide({ x: video.x - 300, y: video.y - 200, w: video.w + 600, h: video.h + 400 }, 40, 2, 800)
let v = await screenOf(video)
await page.mouse.move(v.x, v.y, { steps: 12 })
await page.mouse.dblclick(v.x, v.y)
await sleep(700)
await page.evaluate((id) => { const el = document.querySelector(`[data-id="${id}"] video`); el.muted = true; el.play() }, video.id)
await caption('Double-click the video to dive in and play it', 'video-playing', 2200)
await page.keyboard.press('Escape')
await sleep(300)
await page.keyboard.press('Escape')
await sleep(500)
const [doc] = await itemsOf('doc')
await glide({ x: doc.x - 40, y: doc.y - 40, w: doc.w + 80, h: doc.h + 80 }, 40, 1.6, 800)
await caption('A markdown file becomes a document you can edit', 'markdown-doc', 1500)
await page.evaluate(() => window.__riff.app.zoomToFit())
await sleep(900)

// 5. Real links: the Riff server reads each page's title, summary and picture.
const free = await page.evaluate(() => { const b = window.__riff.app.renderer.contentBounds(); return { x: b.x + b.w + 200, y: b.y } })
await glide({ x: free.x - 100, y: free.y - 100, w: 1100, h: 700 }, 0, 1, 900)
await page.evaluate(() => navigator.clipboard.writeText('https://nodejs.org/en/blog\nhttps://pypi.org/project/requests/'))
await page.mouse.move(640, 380, { steps: 14 })
await caption('Copy two links and paste them', null, 700)
await showKey('Ctrl V')
await page.keyboard.press('Control+V')
await settle()
await sleep(200)
await caption('Link cards: title, summary and picture from the page', null, 400)
await page.waitForFunction(() => document.querySelectorAll('.riff-link.has-pic img').length >= 2 && [...document.querySelectorAll('.riff-link.has-pic img')].every((i) => i.complete), null, { timeout: 15000 }).catch(() => {})
await showKey('')
await caption('Link cards: title, summary and picture from the page', 'link-cards', 1600)

// 6. Rich text from a web page or email becomes a document.
await page.evaluate(async () => {
  const html = '<h2>Retro notes</h2><p>What went <b>well</b> this sprint:</p><ul><li>Paste anything onto a board</li><li>PDFs you can mark up</li></ul><p>Next: <i>library</i> and search.</p>'
  await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob(['Retro notes\nWhat went well this sprint:\nPaste anything onto a board\nPDFs you can mark up\nNext: library and search.'], { type: 'text/plain' }) })])
})
await page.mouse.move(640, 660, { steps: 14 })
await caption('Copy formatted text from a page or an email', null, 700)
await showKey('Ctrl V')
await page.keyboard.press('Control+V')
await settle()
await showKey('')
await caption('It keeps its headings and lists, as a document', 'rich-text', 1600)

// 7. A local app: a card can become the live page, and back.
const local = `${BASE}/demo-site.html`
await page.evaluate((u) => navigator.clipboard.writeText(u), local)
await page.mouse.move(1110, 650, { steps: 12 })
await showKey('Ctrl V')
await page.keyboard.press('Control+V')
await settle()
await showKey('')
await caption('An app running on this computer pastes in live', 'local-app', 1600)
await page.evaluate(() => window.__riff.app.zoomToFit())
await caption('One board: screenshot, PDF, video, docs, links, apps', 'end', 2200)
await ctx.close()

// The board file on disk has it all.
await new Promise((r) => setTimeout(r, 800))
const doc2 = new Y.Doc()
Y.applyUpdate(doc2, readFileSync(join(boards, 'paste-demo.riff')))
const items = [...doc2.getMap('items').values()].map((m) => m.toJSON())
const assets = [...doc2.getMap('assets').entries()].map(([id, m]) => ({ id, name: m.get('name'), mime: m.get('mime'), bytes: m.get('data').length }))
const report = { file: 'paste-demo.riff', fileBytes: statSync(join(boards, 'paste-demo.riff')).size, items: items.map((i) => ({ type: i.type, name: i.name, title: i.title, url: i.url, site: i.site, image: i.image })), assets }
writeFileSync(`${OUT}/board-file.json`, JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
await browser.close()
server.kill()
const vid = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw/${vid}`, `${OUT}/paste.webm`)
