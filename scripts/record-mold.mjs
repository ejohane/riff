// Records Riff being molded from ~/.riff, for proof.
//   npm run build && node scripts/record-mold.mjs [outDir]
// It starts its own Riff on a spare port with its own empty ~/.riff
// (RIFF_HOME) and boards folder, so your own are never touched. The script
// writes the files itself, exactly as an agent would; each file it writes is
// shown on screen as it is saved.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const OUT = resolve(process.argv[2] ?? 'proof/mold')
mkdirSync(`${OUT}/raw`, { recursive: true })
const root = mkdtempSync(join(tmpdir(), 'riff-mold-rec-'))
const HOME = join(root, '.riff')
const env = { ...process.env, RIFF_HOME: HOME, RIFF_BOARDS: join(root, 'boards') }
const server = spawn(process.execPath, ['dist-server/riff.mjs', '--port', '7796'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
const BASE = await new Promise((ok) => server.stdout.on('data', (d) => { const m = /running at (\S+)/.exec(String(d)); if (m) ok(m[1]) }))

const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: `${OUT}/raw`, size: { width: W, height: H } } })
const page = await ctx.newPage()
const sleep = (ms) => page.waitForTimeout(ms)
const t0 = Date.now()
const log = []

const overlays = async () => {
  await page.waitForSelector('body[data-ready=true]')
  await page.evaluate(() => {
    const cap = document.createElement('div')
    cap.id = 'cap'
    cap.style.cssText = 'position:fixed;z-index:9999;left:50%;bottom:76px;transform:translateX(-50%);background:rgba(20,20,22,.92);color:#fff;font:600 19px system-ui;padding:10px 18px;border-radius:14px;pointer-events:none;white-space:nowrap'
    document.body.append(cap)
    const file = document.createElement('pre')
    file.id = 'file'
    file.style.cssText = 'position:fixed;z-index:9999;right:16px;top:110px;max-width:470px;margin:0;background:#0f1115;color:#d7dae0;font:12.5px/1.45 ui-monospace,Menlo,monospace;padding:12px 14px;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.35);pointer-events:none;white-space:pre-wrap;display:none'
    document.body.append(file)
    const c = document.createElement('div')
    c.style.cssText = 'position:fixed;z-index:9999;left:0;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
    document.body.append(c)
    addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  })
}
let n = 0
const shot = (name) => page.screenshot({ path: `${OUT}/md-${String(++n).padStart(2, '0')}-${name}.jpg`, quality: 85 })
const caption = (t) => page.evaluate((t) => (document.getElementById('cap').textContent = t), t)
const showFile = (title, text) => page.evaluate(([title, text]) => {
  const f = document.getElementById('file')
  f.style.display = title ? 'block' : 'none'
  f.textContent = title ? `// ${title}\n${text}` : ''
}, [title, text])
/** Save a file into ~/.riff, the way an agent would, and show it on screen. */
const save = async (rel, text, note) => {
  await showFile(`~/.riff/${rel}${note ? `  (${note})` : ''}`, text)
  await sleep(700)
  mkdirSync(join(HOME, rel, '..'), { recursive: true })
  const at = Date.now()
  writeFileSync(join(HOME, rel), text)
  log.push({ t: (at - t0) / 1000, wrote: rel })
  return at
}
const waitRev = async (since) => {
  const rev = await page.evaluate(() => window.__riff.app.mold.rev)
  await page.waitForFunction((r) => window.__riff.app.mold.rev > r, rev)
  return Date.now() - since
}

await page.goto(`${BASE}/?board=planning`)
await overlays()
await page.evaluate(() => {
  const app = window.__riff.app
  app.board.delete(app.board.ids())
  const notes = ['Onboarding emails', 'Pricing page', 'Phone sign-up', 'Team invites', 'Dark mode', 'Import from Miro', 'Comments v2', 'Offline boards']
  const colors = ['#fff3a3', '#ffd6e0', '#c9f2d6', '#cfe4ff']
  notes.forEach((text, i) => app.board.create({ type: 'note', x: 40 + ((i * 337) % 900) + (i % 3) * 40, y: 30 + ((i * 211) % 420) + (i % 2) * 70, w: 180, h: 180, s: 1, text, color: colors[i % 4] }))
  app.board.create({ type: 'text', x: 40, y: -110, w: 520, h: 60, text: 'Ideas for next quarter', fontSize: 44, color: '#1d1d1f' })
  app.camera.set(app.camera.fitState({ x: -60, y: -160, w: 1260, h: 820 }, 30, 1))
})
await page.evaluate(() => ((window).__noReload = true))
await caption('Riff as it ships: a board of scattered notes')
await sleep(1600)
await shot('as-shipped')

// 1. Settings as a file.
await caption('Settings are a file: “make it dark, toolbar on the left, coral accent”')
let at = await save('settings.json', JSON.stringify({ theme: 'dark', toolbar: 'left', colors: { accent: '#ff6b4a' }, defaults: { color: '#ff6b4a' } }, null, 2))
let ms = await waitRev(at)
log.push({ t: (Date.now() - t0) / 1000, applied: 'settings.json', msAfterSave: ms })
await caption(`Saved, and the board changed ${ms} ms later. No reload`)
await sleep(1800)
await shot('dark-left')

// 2. An extension adds a command.
const GRID = (cols, label) => `// A command: lay the notes out in a tidy grid.
export default function (riff) {
  riff.addCommand({
    id: 'grid-notes',
    label: '${label}',
    keys: 'Mod+Shift+K',
    run() {
      const notes = riff.items().filter((i) => i.type === 'note')
      notes.forEach((n, i) => riff.update(n.id, {
        x: (i % ${cols}) * 220, y: Math.floor(i / ${cols}) * 220,
      }))
      riff.notify('Laid out ' + notes.length + ' notes')
    },
  })
}
`
await caption('Extensions are files too: a new command, written by your agent')
at = await save('extensions/grid.js', GRID(4, 'Lay out notes in a grid'))
ms = await waitRev(at)
log.push({ t: (Date.now() - t0) / 1000, applied: 'extensions/grid.js', msAfterSave: ms })
await caption(`Loaded ${ms} ms after saving. It is in the right-click menu`)
await sleep(900)
await showFile(null)
await page.mouse.move(700, 680, { steps: 8 })
await page.mouse.click(700, 680, { button: 'right' })
await sleep(1400)
await shot('in-menu')
await page.keyboard.press('Escape')
await caption('…and on its key: ⌘⇧K')
await sleep(800)
await page.keyboard.press('ControlOrMeta+Shift+K')
await sleep(300)
await page.evaluate(() => window.__riff.app.zoomToFit())
await sleep(1700)
await shot('laid-out')
await caption('One undo step takes the whole command back')
await page.keyboard.press('ControlOrMeta+z')
await sleep(1500)
await shot('undone')
await page.keyboard.press('ControlOrMeta+Shift+z')
await sleep(900)

// 3. Change the extension: reloads live.
await caption('Ask for a change: three columns, a new name. It reloads in place')
at = await save('extensions/grid.js', GRID(3, 'Tidy notes into three columns'), 'edited')
ms = await waitRev(at)
log.push({ t: (Date.now() - t0) / 1000, applied: 'extensions/grid.js (edited)', msAfterSave: ms })
await sleep(700)
await showFile(null)
await page.keyboard.press('ControlOrMeta+Shift+K')
await sleep(300)
await page.evaluate(() => window.__riff.app.zoomToFit())
await sleep(1600)
await shot('reloaded')

// 4. A broken extension.
await caption('A broken extension is switched off and named. Nothing else stops')
at = await save('extensions/confetti.js', `export default function (riff) {\n  riff.addCommand({ id: 'confetti', label: 'Confetti', run() {} })\n  throw new Error('confettiCannon is not defined')\n}\n`)
await waitRev(at)
await sleep(800)
await showFile(null)
await sleep(1200)
await shot('broken-named')
await page.keyboard.press('ControlOrMeta+z')
await sleep(500)
await page.keyboard.press('ControlOrMeta+Shift+K')
await sleep(1300)
await shot('still-works')

// 5. Safe mode.
await caption('Safe mode: add ?safe to the address and the folder is switched off')
await sleep(900)
await page.goto(`${BASE}/?board=planning&safe`)
await overlays()
await caption('Safe mode: add ?safe to the address and the folder is switched off')
await sleep(2000)
await shot('safe-mode')
await page.getByTestId('notice-warn').getByText('Turn them back on').click()
await overlays()
await caption('Back on')
await sleep(1200)

// 6. History.
await caption('Every change is recorded. Go back to before the broken extension')
await page.mouse.click(1000, 420, { button: 'right' })
await sleep(500)
await page.getByTestId('menu-settings-history').click()
await page.waitForSelector('[data-testid=history-row]')
await sleep(1600)
await shot('history')
await page.locator('[data-testid=history-row]', { hasText: 'Changed extensions/grid.js' }).getByTestId('history-restore').click()
await sleep(1500)
await shot('went-back')
await page.keyboard.press('Escape')
await caption('confetti.js is gone, everything else is as it was')
await sleep(2200)
await shot('end')
log.push({ t: (Date.now() - t0) / 1000, history: await (await fetch(`${BASE}/riff/home/history`)).json() })
log.push({ extensionsAtEnd: await page.evaluate(() => [...window.__riff.app.mold.status.values()]) })

writeFileSync(`${OUT}/transcript.json`, JSON.stringify({ started: new Date(t0).toISOString(), steps: log }, null, 2))
await ctx.close()
await browser.close()
server.kill()
const vid = readdirSync(`${OUT}/raw`).find((f) => f.endsWith('.webm'))
renameSync(`${OUT}/raw/${vid}`, `${OUT}/mold.webm`)
rmSync(`${OUT}/raw`, { recursive: true })
try {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/mold.webm`, '-vf', 'scale=960:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '26', '-movflags', '+faststart', `${OUT}/mold.mp4`])
  rmSync(`${OUT}/mold.webm`)
} catch {
  console.log('No ffmpeg: kept the .webm video.')
}
console.log(JSON.stringify(log.slice(0, -2), null, 1))
console.log('Saved to', OUT)
