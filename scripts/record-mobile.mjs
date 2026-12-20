// Records Riff on a phone: iPhone 15 Pro size, touch only, opened over plain
// http at the computer's network address (as from a phone over Wi-Fi or
// Tailscale), so crypto.subtle and navigator.clipboard are missing, as in Safari.
//   npm run dev -- --host            (in another terminal)
//   node scripts/record-mobile.mjs http://<this computer's address>:5173 [outDir]
import { chromium, devices } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const BASE = process.argv[2] ?? 'http://127.0.0.1:5173'
const OUT = process.argv[3] ?? 'proof/mobile'
mkdirSync(`${OUT}/raw`, { recursive: true })

// A stand-in phone photo: a 1200x900 PNG with a sky and a hill.
const photo = (() => {
  const W = 1200, H = 900
  const raw = Buffer.alloc((W * 3 + 1) * H)
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0
    for (let x = 0; x < W; x++) {
      const hill = y > 600 - 120 * Math.sin((x / W) * Math.PI)
      const o = y * (W * 3 + 1) + 1 + x * 3
      raw[o] = hill ? 70 : 120 + (y / H) * 80
      raw[o + 1] = hill ? 150 : 170 + (y / H) * 50
      raw[o + 2] = hill ? 80 : 235
    }
  }
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c })
  const crc = (b) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0 }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
})()

const { defaultBrowserType: _, ...phone } = devices['iPhone 15 Pro']
const { width: W, height: H } = phone.viewport
const browser = await chromium.launch()
const ctx = await browser.newContext({ ...phone, recordVideo: { dir: `${OUT}/raw`, size: { width: W * 2, height: H * 2 } } })
const page = await ctx.newPage()
const cdp = await ctx.newCDPSession(page)
const sleep = (ms) => page.waitForTimeout(ms)
const log = []
const errors = []
page.on('pageerror', (e) => errors.push(e.message))

// Fingers: real touch events, shown as soft grey dots.
const fingers = () => page.evaluate(() => {
  const dots = new Map()
  const show = (e) => {
    let d = dots.get(e.pointerId)
    if (!d) {
      d = document.createElement('div')
      d.style.cssText = 'position:fixed;z-index:9999;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(60,60,67,.28);border:2px solid rgba(255,255,255,.9);box-shadow:0 1px 6px rgba(0,0,0,.25);pointer-events:none'
      document.body.append(d)
      dots.set(e.pointerId, d)
    }
    d.style.left = e.clientX + 'px'
    d.style.top = e.clientY + 'px'
  }
  const hide = (e) => { dots.get(e.pointerId)?.remove(); dots.delete(e.pointerId) }
  addEventListener('pointerdown', show, true)
  addEventListener('pointermove', (e) => dots.has(e.pointerId) && show(e), true)
  addEventListener('pointerup', hide, true)
  addEventListener('pointercancel', hide, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:118px;transform:translateX(-50%);background:rgba(20,20,22,.88);color:#fff;font:600 14px system-ui;padding:8px 14px;border-radius:12px;pointer-events:none;max-width:90vw;text-align:center'
  cap.hidden = true
  document.body.append(cap)
})
const caption = async (t, wait = 900) => {
  await page.evaluate((t) => { const c = document.getElementById('cap'); c.textContent = t; c.hidden = !t }, t)
  log.push(t)
  await sleep(wait)
}
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/mb-${String(++n).padStart(2, '0')}-${name}.png` })
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await sleep(60); await touch('touchEnd', []); await sleep(250) }
const tapOn = async (testid) => { const b = await page.getByTestId(testid).boundingBox(); await tap(b.x + b.width / 2, b.y + b.height / 2) }
const hold = async (x, y) => { await touch('touchStart', [[x, y]]); await sleep(800); await touch('touchEnd', []); await sleep(300) }
const stroke = async (pts, ms = 12) => {
  await touch('touchStart', [pts[0]])
  for (const p of pts.slice(1)) { await touch('touchMove', [p]); await sleep(ms) }
  await touch('touchEnd', [])
  await sleep(200)
}
const pinch = async (c, from, to, steps = 18) => {
  const at = (d) => [[c[0] - d, c[1]], [c[0] + d, c[1]]]
  await touch('touchStart', at(from))
  for (let i = 1; i <= steps; i++) { await touch('touchMove', at(from + ((to - from) * i) / steps)); await sleep(16) }
  const z = await page.evaluate(() => window.__riff.app.camera.z)
  await touch('touchEnd', [])
  await sleep(300)
  return z
}
const app = (fn, arg) => page.evaluate(fn, arg)

await page.goto(`${BASE}/?board=phone-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await fingers()
const secure = await app(() => ({ secure: isSecureContext, subtle: !!globalThis.crypto?.subtle, clipboard: !!navigator.clipboard }))
log.push(`page: ${JSON.stringify(secure)}`)
await app(() => {
  const a = window.__riff.app
  a.board.delete(a.board.ids())
  a.camera.set({ x: 0, y: 0, z: 1 })
})
await caption('Riff on a phone: eight thumb-sized tools along the bottom', 1600)
await shot('board')

await caption('+ holds the rest: highlighter, eraser, line, documents, boards, links, photos')
await tapOn('tool-tray')
await sleep(700)
await shot('tray')
await tapOn('tool-tray')

await caption('Two fingers pinch and pan')
const z0 = await app(() => window.__riff.app.camera.z)
const z1 = await pinch([196, 360], 40, 110)
log.push(`pinch: zoom ${z0.toFixed(2)} -> ${z1.toFixed(2)} while fingers went 80px -> 220px apart (${(220 / 80).toFixed(2)}x)`)
await pinch([196, 360], 110, 40)

await caption('Draw with a finger')
await tapOn('tool-draw')
const wave = Array.from({ length: 40 }, (_, i) => [60 + i * 7, 230 + Math.sin(i / 4) * 40])
await stroke(wave)
await caption('A shape, and a sticky note')
await tapOn('tool-shape')
await stroke(Array.from({ length: 12 }, (_, i) => [70 + i * 12, 330 + i * 8]))
await tapOn('tool-note')
await tap(290, 380)
await sleep(300)
await page.keyboard.type('Call Dana')
await tap(40, 520)
await shot('drawn')

await caption('Hold a finger down for the menu: Copy…')
await tapOn('tool-select')
await hold(290, 400)
await shot('hold-menu')
await tapOn('menu-copy')
await caption('…hold on an empty spot: Paste')
await hold(120, 470)
await shot('paste-menu')
await tapOn('menu-paste')
await sleep(500)
const notes = await app(() => window.__riff.app.board.all().filter((i) => i.type === 'note').length)
log.push(`notes after paste: ${notes}`)
await shot('pasted')

await caption('A new document opens as a page that fits the phone')
await tapOn('tool-tray')
await tapOn('add-doc')
await sleep(900)
await page.keyboard.type('Ideas from the train\n\nEverything I write here is on the board too.')
await sleep(400)
await shot('doc-page')
const doc = await app(() => {
  const a = window.__riff.app
  const r = document.querySelector(`[data-id="${a.state.page.peek()}"]`).getBoundingClientRect()
  const p = document.querySelector(`[data-id="${a.state.page.peek()}"] .ProseMirror p`)
  return { left: Math.round(r.left), right: Math.round(r.right), screen: innerWidth, textPx: +(parseFloat(getComputedStyle(p).fontSize) * p.getBoundingClientRect().height / p.offsetHeight).toFixed(1) }
})
log.push(`doc page: ${JSON.stringify(doc)}`)
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
await caption('Close it and it sits on the board, on screen', 1200)
await shot('doc-back')

await caption('A photo, over plain http where Safari has no crypto.subtle')
await tapOn('tool-tray')
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tapOn('add-files')])
await chooser.setFiles({ name: 'hill.png', mimeType: 'image/png', buffer: photo })
await sleep(1500)
const img = await app(() => {
  const a = window.__riff.app
  const i = a.board.all().find((x) => x.type === 'image')
  return i ? { onScreenWidth: Math.round(i.w * a.camera.z), screen: innerWidth } : null
})
log.push(`photo: ${JSON.stringify(img)}`)
await shot('photo')

await caption('Comment on it and ask your agent')
await tapOn('tool-comment')
await tap(196, 330)
await sleep(500)
await page.keyboard.type('Which colour should the hill be?')
await shot('comment')
await page.keyboard.press('Escape')
await tapOn('tool-select')
await tap(30, 560)

await caption('The agent button, bottom right')
await tapOn('buddy-hit')
await sleep(600)
await shot('agent')
const field = await app(() => parseFloat(getComputedStyle(document.querySelector('.riff-buddy-chat textarea')).fontSize))
log.push(`agent field font-size: ${field}px (Safari zooms the page under 16px)`)
await tapOn('buddy-hit')

await caption('More: everything else, as a sheet under your thumb')
await tapOn('more')
await sleep(500)
await shot('more')
await tap(30, 130)
await caption('Search')
await tapOn('nav-search')
await sleep(400)
await page.keyboard.type('dana')
await sleep(600)
await shot('search')
await page.keyboard.press('Escape')

await caption('And the library of boards')
await page.goto(`${BASE}/?library`)
await sleep(1500)
await fingers()
await shot('library')
await caption('', 600)

await ctx.close()
await browser.close()
const webm = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/raw/${webm}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/mobile.mp4`])
rmSync(`${OUT}/raw`, { recursive: true })
writeFileSync(`${OUT}/transcript.json`, JSON.stringify({ base: BASE, device: 'iPhone 15 Pro (Chromium, touch)', steps: log, pageErrors: errors }, null, 2))
console.log(log.join('\n'))
console.log('page errors:', errors)
