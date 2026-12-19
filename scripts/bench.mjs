// Speed benchmark for the Riff canvas. Drives real input (CDP mouse, wheel and
// pen events) against a built app and measures frame times, ink latency, click
// response and board open time. Usage:
//   npm run build && npx vite preview --port 4173 &   (or let this script start it)
//   node scripts/bench.mjs [--items 1000] [--embeds 10] [--headed] [--out bench-results]
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name)
  return i > 0 ? process.argv[i + 1] : def
}
const flag = (name) => process.argv.includes('--' + name)
const BASE = arg('url', 'http://localhost:4173')
const OUT = arg('out', 'bench-results')
const SIZES = (arg('items', '1000,5000')).split(',').map(Number)
const EMBED_SET = arg('embeds', '10').split(',').map(Number)
const SECONDS = Number(arg('seconds', 5))
const EXTRA = arg('extra', '')

const up = async () => {
  try {
    return (await fetch(BASE)).ok
  } catch {
    return false
  }
}
let server
if (!(await up())) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise((r) => setTimeout(r, 200))
}

const browser = await chromium.launch({ headless: !flag('headed') })
const results = { when: new Date().toISOString(), environment: {}, runs: [] }

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]

async function openBoard(page, n, embeds, boardName) {
  await page.goto(`${BASE}/?bench=${n}&embeds=${embeds}&board=${boardName}${EXTRA}`)
  await page.waitForSelector('body[data-ready=true]', { timeout: 60000 })
  await page.waitForTimeout(800) // let embeds load
}

/** Drive a gesture with real input events for `seconds`, recording every frame. */
async function gesture(page, cdp, kind, seconds) {
  const start = await page.evaluate(() => window.__riff.app.renderer.stats)
  await cdp.send('Performance.enable')
  const m0 = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  const w0 = Date.now()
  await page.evaluate(() => window.__riff.perf.startRecording())
  const t0 = Date.now()
  let i = 0
  let maxLive = start.liveEmbeds
  let maxMounted = start.mounted
  let minZ = Infinity
  let maxZ = 0
  while (Date.now() - t0 < seconds * 1000) {
    const phase = Math.sin(i / 25)
    if (kind === 'pan') {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 700, y: 430, deltaX: phase * 14, deltaY: Math.cos(i / 25) * 10 })
    } else {
      // Trackpad pinch = ctrl + wheel. Zoom in and out around the cursor.
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 700, y: 430, deltaX: 0, deltaY: phase * 2.5, modifiers: 2 })
    }
    i++
    if (i % 10 === 0) {
      const s = await page.evaluate(() => ({ ...window.__riff.app.renderer.stats, z: window.__riff.app.camera.z }))
      maxLive = Math.max(maxLive, s.liveEmbeds)
      maxMounted = Math.max(maxMounted, s.mounted)
      minZ = Math.min(minZ, s.z)
      maxZ = Math.max(maxZ, s.z)
    }
    await new Promise((r) => setTimeout(r, 8))
  }
  const live = await page.evaluate(() => window.__riff.app.renderer.stats)
  const m1 = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]))
  const wall = (Date.now() - w0) / 1000
  // Share of wall time the page's main thread spent busy: script, style, layout and other tasks.
  const mainThread = {
    busy: (m1.TaskDuration - m0.TaskDuration) / wall,
    script: (m1.ScriptDuration - m0.ScriptDuration) / wall,
    style: (m1.RecalcStyleDuration - m0.RecalcStyleDuration) / wall,
    layout: (m1.LayoutDuration - m0.LayoutDuration) / wall,
  }
  const stats = await page.evaluate(() => window.__riff.perf.stopRecording())
  return { ...stats, events: i, startLiveEmbeds: start.liveEmbeds, maxLiveEmbeds: maxLive, maxMounted, zoomRange: [minZ, maxZ], endLiveEmbeds: live.liveEmbeds, mainThread }
}

async function ink(page, strokes = 12) {
  await page.keyboard.press('d')
  await page.evaluate(() => window.__riff.perf.startRecording())
  for (let s = 0; s < strokes; s++) {
    const y = 200 + s * 30
    await page.mouse.move(300, y)
    await page.mouse.down()
    for (let k = 1; k <= 60; k++) {
      await page.mouse.move(300 + k * 12, y + Math.sin(k / 6) * 25)
      await new Promise((r) => setTimeout(r, 4))
    }
    await page.mouse.up()
  }
  const stats = await page.evaluate(() => window.__riff.perf.stopRecording())
  await page.keyboard.press('v')
  return stats
}

/** pointerdown to the start of the frame that shows the result. */
async function clickResponse(page, clicks = 20) {
  await page.evaluate(() => {
    window.__clicks = []
    window.addEventListener('pointerdown', (e) => {
      const t = e.timeStamp
      requestAnimationFrame(() => window.__clicks.push(performance.now() - t))
    }, { capture: true })
  })
  for (let i = 0; i < clicks; i++) {
    await page.mouse.click(250 + (i % 10) * 90, 250 + Math.floor(i / 10) * 300)
    await new Promise((r) => setTimeout(r, 30))
  }
  const c = await page.evaluate(() => window.__clicks)
  return { median: median(c), p95: [...c].sort((a, b) => a - b)[Math.floor(c.length * 0.95)], samples: c.length }
}

for (const EMBEDS of EMBED_SET) for (const n of SIZES) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } })
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  const board = `bench-${n}-${EMBEDS}-${Date.now()}`
  // First open seeds the board into IndexedDB; later opens measure loading it from disk.
  await openBoard(page, n, EMBEDS, board)
  if (!results.environment.userAgent) {
    results.environment = await page.evaluate(() => ({
      userAgent: navigator.userAgent,
      cores: navigator.hardwareConcurrency,
      dpr: devicePixelRatio,
      gpu: (() => {
        const gl = document.createElement('canvas').getContext('webgl')
        const ext = gl && gl.getExtension('WEBGL_debug_renderer_info')
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown'
      })(),
    }))
  }
  const opens = []
  for (let k = 0; k < 5; k++) {
    await openBoard(page, n, EMBEDS, board)
    opens.push(await page.evaluate(() => window.__riff.app.openMs))
  }
  const idle = await gesture(page, cdp, 'idle-baseline', 0) // warm
  void idle
  await page.evaluate(() => window.__riff.perf.watch())
  const pan = await gesture(page, cdp, 'pan', SECONDS)
  const zoom = await gesture(page, cdp, 'zoom', SECONDS)
  await openBoard(page, n, EMBEDS, board)
  await page.evaluate(() => window.__riff.perf.watch())
  const inkStats = await ink(page)
  const click = await clickResponse(page)
  await page.screenshot({ path: `${OUT}/bench-${n}.png` })
  results.runs.push({ items: n, embeds: EMBEDS, openMs: { median: median(opens), all: opens }, pan, zoom, ink: inkStats, click })
  await ctx.close()
}

// Baseline: the same gestures on an empty board, to show what this machine does with no content.
{
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } })
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await openBoard(page, 0, 0, 'bench-empty-' + Date.now())
  await page.evaluate(() => window.__riff.perf.watch())
  results.baseline = { pan: await gesture(page, cdp, 'pan', 3) }
  await ctx.close()
}

await browser.close()
server?.kill()
mkdirSync(OUT, { recursive: true })
writeFileSync(`${OUT}/results.json`, JSON.stringify(results, null, 2))

const f = (x) => (typeof x === 'number' ? x.toFixed(1) : x)
console.log(`\nEnvironment: ${results.environment.gpu}, ${results.environment.cores} cores\n`)
console.log(`Baseline (empty board) pan: ${f(results.baseline.pan.fps)} fps, p95 frame ${f(results.baseline.pan.frameP95)} ms\n`)
for (const r of results.runs) {
  console.log(`== ${r.items} items, ${r.embeds} embeds`)
  console.log(`open (from disk): median ${f(r.openMs.median)} ms  [${r.openMs.all.map(f).join(', ')}]`)
  for (const k of ['pan', 'zoom'])
    console.log(`${k}: ${f(r[k].fps)} fps, median frame ${f(r[k].frameMedian)} ms, p95 ${f(r[k].frameP95)} ms, max ${f(r[k].frameMax)} ms, long frames ${r[k].longFrames}/${r[k].frames}, max rendered ${r[k].maxMounted}, live embeds start/max ${r[k].startLiveEmbeds}/${r[k].maxLiveEmbeds}, zoom ${r[k].zoomRange.map((z) => z.toFixed(2)).join('-')}, main thread busy ${(r[k].mainThread.busy * 100).toFixed(0)}% (script ${(r[k].mainThread.script * 100).toFixed(0)}%)`)
  console.log(`ink: input-to-draw p50 ${f(r.ink.inkP50)} ms, p95 ${f(r.ink.inkP95)} ms (${r.ink.inkSamples} samples); frames during ink p95 ${f(r.ink.frameP95)} ms`)
  console.log(`click: input-to-frame median ${f(r.click.median)} ms, p95 ${f(r.click.p95)} ms`)
}
