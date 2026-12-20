// How much the companion costs: frame times while the pointer moves across a
// busy board (1,000 items, 10 live embeds), with the companion in its corner and
// without it. Also checks it does no work at all once you stop.
//   npm run build && node scripts/bench-buddy.mjs [out.json]
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'riff-bench-buddy-'))
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7811'], { env: { ...process.env, RIFF_HOME: home, RIFF_BOARDS: join(home, 'boards') }, stdio: ['ignore', 'pipe', 'inherit'] })
const BASE = await new Promise((ok) => server.stdout.on('data', (d) => /running at (\S+)/.test(String(d)) && ok(/running at (\S+)/.exec(String(d))[1])))
const browser = await chromium.launch()
const pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor((a.length * p) / 100))]

const run = async (withBuddy) => {
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 } })
  await page.goto(`${BASE}/?bench=1000&embeds=10${withBuddy ? '&buddy' : ''}`)
  await page.waitForSelector('body[data-ready=true]')
  await page.waitForTimeout(1500)
  await page.evaluate(() => {
    const w = window
    w.__ft = []
    let last = performance.now()
    const tick = (t) => {
      w.__ft.push(t - last)
      last = t
      if (!w.__stop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  // Three seconds of moving around in loops, one move per frame.
  const t0 = Date.now()
  let k = 0
  while (Date.now() - t0 < 3000) {
    const a = k++ / 25
    await page.mouse.move(700 + 420 * Math.cos(a), 430 + 260 * Math.sin(a * 1.3))
  }
  const moving = await page.evaluate(() => {
    window.__stop = true
    return window.__ft.slice(5)
  })
  const buddyFrames = withBuddy ? await page.evaluate(() => window.__riff.app.buddy.frames) : 0
  // Then stand still: the companion should do nothing.
  await page.waitForTimeout(500)
  const f0 = withBuddy ? await page.evaluate(() => window.__riff.app.buddy.frames) : 0
  await page.waitForTimeout(1500)
  const f1 = withBuddy ? await page.evaluate(() => window.__riff.app.buddy.frames) : 0
  await page.close()
  return {
    frames: moving.length,
    p50: +pct(moving, 50).toFixed(1),
    p95: +pct(moving, 95).toFixed(1),
    p99: +pct(moving, 99).toFixed(1),
    longFrames: moving.filter((x) => x > 50).length,
    buddyMoveFrames: buddyFrames,
    buddyFramesWhileStill: f1 - f0,
  }
}

const out = { board: '1,000 items + 10 live embeds, 1400x860, headless Chromium (no GPU)', runs: [] }
for (let i = 0; i < 3; i++) {
  out.runs.push({ buddy: false, ...(await run(false)) })
  out.runs.push({ buddy: true, ...(await run(true)) })
}
console.log(JSON.stringify(out, null, 1))
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(out, null, 1))
await browser.close()
server.kill()
