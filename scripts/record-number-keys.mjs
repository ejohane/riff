// Records the number keys: each tool picked by its number and used, then
// Alt+1 going to a bookmark. Real mouse and keyboard on the built app.
//   node scripts/record-number-keys.mjs [outDir]
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'

const BASE = 'http://localhost:4173'
const OUT = process.argv[2] ?? 'proof'
const up = async () => fetch(BASE).then((r) => r.ok, () => false)
let server
if (!(await up())) {
  server = spawn('node_modules/.bin/vite', ['preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
}
mkdirSync(`${OUT}/raw`, { recursive: true })
const size = { width: 1280, height: 800 }
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: size, deviceScaleFactor: 2, recordVideo: { dir: `${OUT}/raw`, size } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
await page.goto(`${BASE}/?board=nk-${Date.now()}`)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const app = window.__riff.app
  app.board.delete(app.board.ids())
  app.camera.set({ x: 0, y: 0, z: 1 })
  const cap = document.createElement('div')
  cap.id = 'cap'
  cap.style.cssText = 'position:fixed;z-index:9999;left:50%;top:90px;transform:translateX(-50%);background:rgba(20,20,22,.9);color:#fff;font:600 22px system-ui;padding:11px 20px;border-radius:14px;pointer-events:none;white-space:nowrap'
  document.body.append(cap)
})
const log = []
const tool = () => page.evaluate(() => window.__riff.app.state.tool.peek())
const press = async (key, label) => {
  await page.evaluate((t) => (document.getElementById('cap').textContent = t), `${key}: ${label}`)
  await page.keyboard.press(key)
  await sleep(500)
  log.push({ key, tool: await tool() })
}
const drag = async (pts) => {
  await page.mouse.move(...pts[0])
  await page.mouse.down()
  for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 10 })
  await page.mouse.up()
  await sleep(400)
}
await press('6', 'Shape')
await drag([[200, 250], [380, 360]])
await press('6', 'Shape')
await drag([[620, 250], [800, 360]])
await press('7', 'Arrow')
await drag([[384, 305], [616, 305]])
await press('8', 'Line')
await drag([[200, 420], [800, 420]])
await press('3', 'Draw')
await drag([[220, 500], [280, 460], [340, 520], [400, 460], [460, 510]])
await press('4', 'Highlighter')
await drag([[520, 490], [780, 490]])
await press('9', 'Text')
await page.mouse.click(200, 570)
await page.keyboard.type('Typing 123 stays text', { delay: 40 })
await page.keyboard.press('Escape')
await press('0', 'Sticky note')
await page.mouse.click(1000, 300)
await page.keyboard.type('Note', { delay: 40 })
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
await page.screenshot({ path: `${OUT}/nk-01-drawn.png` })
await page.locator('.riff-toolbar').screenshot({ path: `${OUT}/nk-02-toolbar.png` })
await press('5', 'Eraser')
await drag([[500, 400], [500, 440]])
await press('2', 'Hand')
await drag([[700, 600], [640, 560]])
await press('1', 'Select')
await page.keyboard.press('b')
await sleep(400)
await page.keyboard.press('Enter')
await sleep(300)
await page.screenshot({ path: `${OUT}/nk-03-bookmark.png` })
await page.keyboard.press('Escape')
await press('2', 'Hand')
await drag([[900, 600], [200, 200]])
await press('Alt+1', 'back to bookmark 1')
await sleep(1200)
await page.keyboard.press('?')
await sleep(500)
await page.screenshot({ path: `${OUT}/nk-04-shortcuts.png` })
await page.keyboard.press('Escape')
await sleep(300)
await ctx.close()
await browser.close()
renameSync(`${OUT}/raw/${readdirSync(`${OUT}/raw`)[0]}`, `${OUT}/number-keys.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
writeFileSync(`${OUT}/transcript.json`, JSON.stringify(log, null, 1))
console.log(JSON.stringify(log))
server?.kill()
