// Records the whiteboard polish with real mouse and keyboard input: the style
// panel, new shapes, elbow and curved arrows, snapping, grid, rotate, resize,
// align and distribute, group, lock, highlighter, menus and export.
//   node scripts/record-polish.mjs [outDir]
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'

const BASE = 'http://localhost:4173'
const OUT = process.argv[2] ?? 'proof'
const up = async () => fetch(BASE).then((r) => r.ok, () => false)
let server
if (!(await up())) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
}
mkdirSync(`${OUT}/raw-polish`, { recursive: true })
const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, acceptDownloads: true, recordVideo: { dir: `${OUT}/raw-polish`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)

await page.goto(`${BASE}/?board=polish-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
const clear = () =>
  page.evaluate(() => {
    const { app } = window.__riff
    app.board.delete(app.board.ids())
    app.board.undo.clear()
    app.state.select([])
    app.state.grid.value = false
    app.camera.set({ x: 0, y: 0, z: 1 })
  })
await clear()
await page.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:14px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 17px system-ui;padding:9px 16px;border-radius:12px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/po-${String(++n).padStart(2, '0')}-${name}.png` })
const caption = async (t, name) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
  await sleep(700)
  if (name) await shot(name)
}
const glide = async (a, b, steps = 16, hold) => {
  await page.mouse.move(a.x, a.y, { steps: 6 })
  await page.mouse.down()
  for (let k = 1; k <= steps; k++) {
    await page.mouse.move(a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps)
    await sleep(14)
  }
  if (hold) await hold()
  await page.mouse.up()
}
const tid = (id) => page.locator(`[data-testid=${id}]`).click()
const color = (hex) => page.locator(`.riff-swatch[data-color="${hex}"]`).click()
const handle = async (id) => {
  await page.locator(`.riff-handle[data-handle=${id}]`).waitFor({ state: 'visible', timeout: 3000 }).catch(() => {})
  const b = await page.locator(`.riff-handle[data-handle=${id}]`).boundingBox()
  if (!b) console.log('no handle', id, await page.evaluate(() => { const a = window.__riff.app; return { sel: [...a.state.selection.peek()].map((i) => a.board.get(i)?.type), tool: a.state.tool.peek(), editing: a.state.editing.peek() } }))
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const kind = async (k) => {
  await page.keyboard.press('r')
  await tid('kind-picker')
  await sleep(250)
  await tid(`kind-${k}`)
}
const label = async (t) => {
  await page.keyboard.press('Enter')
  await page.keyboard.type(t, { delay: 25 })
  await page.keyboard.press('Escape')
}
const blank = () => page.mouse.click(1240, 560)

// 1. Shapes and line styles.
await caption('New shapes, picked from the style panel')
await kind('pill'); await glide({ x: 80, y: 130 }, { x: 250, y: 210 }, 10); await label('Start')
await kind('parallelogram'); await glide({ x: 330, y: 130 }, { x: 520, y: 210 }, 10); await label('Read input')
await kind('hexagon'); await glide({ x: 600, y: 130 }, { x: 780, y: 210 }, 10); await label('Prepare')
await kind('cylinder'); await glide({ x: 870, y: 110 }, { x: 1010, y: 230 }, 10); await label('Database')
await kind('triangle'); await glide({ x: 1080, y: 110 }, { x: 1220, y: 230 }, 10)
await caption('Line thickness, dashes and dots', null)
await color('#0b7cff'); await tid('stroke-XL')
await sleep(300)
await page.mouse.click(165, 140)
await tid('stroke-L'); await tid('dash-dashed'); await color('#e5484d'); await tid('fill-tint')
await page.mouse.click(700, 170)
await tid('dash-dotted'); await color('#2fa84f')
await page.mouse.click(940, 170)
await blank()
await caption('Line thickness, dashes and dots', 'shapes-styles')

// 2. Arrows.
await caption('Elbow arrows route square to the shapes')
await page.keyboard.press('r'); await tid('kind-picker'); await sleep(200); await tid('kind-rect')
await color('#1d1d1f'); await tid('dash-solid'); await tid('stroke-M'); await tid('fill-none')
await glide({ x: 610, y: 380 }, { x: 780, y: 460 }, 10); await label('Process')
await page.keyboard.press('a'); await tid('route-elbow')
await glide({ x: 165, y: 170 }, { x: 425, y: 170 }, 12)
await page.keyboard.press('a')
await glide({ x: 425, y: 170 }, { x: 690, y: 420 }, 12)
await page.keyboard.press('a')
await glide({ x: 695, y: 420 }, { x: 940, y: 170 }, 12)
await blank()
await caption('Elbow arrows route square to the shapes', 'elbow')
await caption('Curved arrows: drag the middle dot to bend')
await page.keyboard.press('a'); await tid('route-curve'); await color('#8e4ec6')
await tid('end-head-picker'); await sleep(200); await tid('end-head-triangle')
await tid('start-head-picker'); await sleep(200); await tid('start-head-dot')
await glide({ x: 165, y: 175 }, { x: 640, y: 420 }, 12)
const mid = await handle('mid')
await glide(mid, { x: mid.x - 160, y: mid.y + 120 }, 16)
await sleep(300)
await caption('Curved arrows: drag the middle dot to bend', 'curve')
await caption('Move a shape: every kind of arrow follows')
await blank()
await glide({ x: 690, y: 420 }, { x: 900, y: 560 }, 24)
await blank()
await caption('Move a shape: every kind of arrow follows', 'arrows-follow')

// 3. Snapping, guides, grid.
await clear()
await caption('Snapping: pink guides when edges or centres line up')
await page.evaluate(() => {
  const { app } = window.__riff
  const B = app.board
  const s = (x, y, w, h, text, color = '#1d1d1f') => B.create({ type: 'shape', kind: 'rect', x, y, w, h, color, fill: 'tint', text })
  s(200, 200, 200, 120, 'Anchor')
  s(700, 420, 160, 100, 'Drag me', '#0b7cff')
})
await glide({ x: 780, y: 470 }, { x: 485, y: 263 }, 24, async () => {
  await sleep(200)
  await shot('snap-guides')
})
await caption("Grid (Cmd+'): moves snap to it")
await page.keyboard.press("ControlOrMeta+'")
await glide({ x: 480, y: 260 }, { x: 653, y: 517 }, 20)
await sleep(300)
await caption("Grid (Cmd+'): moves snap to it", 'grid')
await page.keyboard.press("ControlOrMeta+'")

// 4. Rotate and resize.
await caption('Rotate with the top handle (Shift = 15° steps)')
await page.mouse.click(300, 260)
const rot = await handle('rot')
await page.keyboard.down('Shift')
await glide(rot, { x: 470, y: 180 }, 16)
await page.keyboard.up('Shift')
await sleep(200)
await caption('Rotate with the top handle (Shift = 15° steps)', 'rotate')
await caption('Select several and resize them together')
await page.keyboard.press('ControlOrMeta+a')
await sleep(200)
const se = await handle('se')
await glide(se, { x: se.x + 120, y: se.y + 70 }, 16)
await sleep(300)
await caption('Select several and resize them together', 'multi-resize')

// 5. Align, distribute, group, lock.
await clear()
await caption('Align and distribute')
await page.evaluate(() => {
  const B = window.__riff.app.board
  const cs = ['#e5484d', '#f5a524', '#2fa84f', '#0b7cff', '#8e4ec6']
  const xs = [120, 330, 420, 760, 1000]
  const ys = [250, 330, 200, 380, 290]
  xs.forEach((x, i) => B.create({ type: 'shape', kind: i % 2 ? 'ellipse' : 'rect', x, y: ys[i], w: 110 + (i % 3) * 30, h: 90, color: cs[i], fill: 'tint', text: 'Step ' + (i + 1) }))
})
await sleep(300)
await glide({ x: 60, y: 120 }, { x: 1230, y: 560 }, 16)
await sleep(400)
await shot('align-before')
await tid('align-vcenter'); await sleep(500)
await tid('dist-x'); await sleep(500)
await caption('Align and distribute', 'align-after')
await caption('Cmd+G groups: they select and move as one')
await page.keyboard.press('ControlOrMeta+g')
await blank()
await page.mouse.click(180, 330)
await sleep(300)
await glide({ x: 180, y: 330 }, { x: 180, y: 470 }, 16)
await sleep(300)
await caption('Cmd+G groups: they select and move as one', 'group')
await page.keyboard.press('ControlOrMeta+Shift+g')
await caption('Lock: a locked item stays put and can’t be selected')
await blank()
await page.mouse.click(180, 470)
await page.keyboard.press('ControlOrMeta+Shift+l')
await glide({ x: 180, y: 470 }, { x: 300, y: 650 }, 14)
await sleep(300)
await caption('Lock: a locked item stays put and can’t be selected', 'lock')

// 6. Text and highlighter.
await clear()
await caption('Text sizes and alignment')
await page.keyboard.press('t')
await tid('text-XL')
await page.mouse.click(160, 200)
await page.keyboard.type('Quarterly plan', { delay: 30 })
await page.keyboard.press('Escape')
await page.keyboard.press('t')
await tid('text-M')
await page.mouse.click(160, 300)
await page.keyboard.type('Ship the polish, then the desktop app.', { delay: 20 })
await page.keyboard.press('Escape')
await page.keyboard.press('r'); await tid('kind-picker'); await sleep(200); await tid('kind-rect'); await color('#1d1d1f'); await tid('fill-none')
await glide({ x: 700, y: 170 }, { x: 900, y: 330 }, 10)
await label('A long label wraps inside its shape, left aligned')
await tid('align-start'); await tid('text-L')
await caption('Highlighter (Shift+D): see-through, over anything')
await page.keyboard.press('Shift+D')
await color('#f5a524'); await tid('stroke-L')
await glide({ x: 160, y: 222 }, { x: 420, y: 222 }, 16)
await page.keyboard.press('v')
await blank()
await caption('Highlighter (Shift+D): see-through, over anything', 'text-highlight')

// 7. Hover, menus, shortcuts.
await caption('Hover outline and right-click menu')
await page.mouse.move(800, 250, { steps: 8 })
await sleep(300)
await page.mouse.click(800, 250, { button: 'right' })
await sleep(400)
await caption('Hover outline and right-click menu', 'context-menu')
await page.keyboard.press('Escape')
await caption('Press ? for every shortcut')
await page.keyboard.press('Shift+Slash')
await sleep(500)
await caption('Press ? for every shortcut', 'shortcuts')
await page.keyboard.press('Escape')

// 8. Zoom to selection and export.
await caption('Shift+2 zooms to the selection, Shift+1 to everything')
await page.mouse.click(800, 250)
await page.keyboard.press('Shift+Digit2')
await sleep(700)
await caption('Shift+2 zooms to the selection, Shift+1 to everything', 'zoom-selection')
await page.keyboard.press('Shift+Digit1')
await sleep(600)
await blank()
await caption('Export as PNG or SVG')
const dl = page.waitForEvent('download')
await tid('export-png')
const file = await (await dl).path()
copyFileSync(file, `${OUT}/po-export.png`)
await caption('Export as PNG or SVG', 'export')
await sleep(800)

await ctx.close()
await browser.close()
server?.kill()
const raw = readdirSync(`${OUT}/raw-polish`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw-polish/${raw}`, `${OUT}/polish.webm`)
rmSync(`${OUT}/raw-polish`, { recursive: true })
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/polish.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '27', '-movflags', '+faststart', `${OUT}/polish.mp4`])
console.log('wrote', `${OUT}/polish.mp4`)
