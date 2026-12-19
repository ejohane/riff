// A recording studio for the agent path. Starts riff-mcp over stdio with a
// real MCP client, opens the board it serves in a recorded browser, and takes
// commands over a local HTTP port, so an agent can drive the board one tool
// call at a time while a person (real mouse input) works on the same board.
//
//   node scripts/agent-studio.mjs <outDir> [port]
//   curl -s localhost:7799/tool -d '{"name":"read_board","args":{}}'
//   curl -s localhost:7799/say -d '{"who":"Erik","text":"..."}'
//   curl -s localhost:7799/person -d '{"do":"select","ids":["..."]}'
//   curl -s localhost:7799/stop
import { chromium } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createServer } from 'node:http'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const OUT = resolve(process.argv[2] ?? 'proof-agent')
const CTRL = Number(process.argv[3] ?? 7799)
mkdirSync(join(OUT, 'raw'), { recursive: true })
const file = join(OUT, 'riff-in-any-agent.riff')
rmSync(file, { force: true })

const client = new Client({ name: 'claude-code', version: '1.0.0' })
await client.connect(new StdioClientTransport({ command: 'node', args: ['dist-server/riff-mcp.mjs', file, '--port', '7717'], stderr: 'inherit' }))
const call = async (name, args = {}) => client.callTool({ name, arguments: args })
const open = JSON.parse((await call('open_board')).content[0].text)

const W = 1280, H = 800
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, recordVideo: { dir: join(OUT, 'raw'), size: { width: W, height: H } } })
const page = await ctx.newPage()
await page.goto(open.url)
await page.waitForSelector('body[data-ready=true]')
await page.evaluate(() => {
  const c = document.createElement('div')
  c.style.cssText = 'position:fixed;z-index:9999;left:-50px;top:0;width:18px;height:18px;border-radius:50%;background:rgba(229,72,77,.35);border:2px solid #e5484d;pointer-events:none;transform:translate(-50%,-50%)'
  document.body.append(c)
  addEventListener('pointermove', (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px' }, true)
  const log = document.createElement('div')
  log.id = 'agentlog'
  log.style.cssText = 'position:fixed;z-index:9998;left:14px;bottom:76px;width:360px;display:flex;flex-direction:column;gap:6px;pointer-events:none;font:13px/1.35 system-ui,sans-serif'
  document.body.append(log)
  window.__say = (who, text, kind) => {
    const el = document.createElement('div')
    const person = kind === 'person'
    el.style.cssText = `padding:8px 11px;border-radius:12px;box-shadow:0 2px 10px rgba(0,0,0,.12);background:${person ? '#0b7cff' : kind === 'tool' ? 'rgba(30,30,34,.92)' : '#fff'};color:${person || kind === 'tool' ? '#fff' : '#1d1d1f'};${person ? 'align-self:flex-end' : ''};${kind === 'tool' ? 'font:12px ui-monospace,Menlo,monospace' : ''}`
    el.innerHTML = `<b style="display:block;font:600 11px system-ui;opacity:.75;margin-bottom:2px">${who}</b>`
    el.append(document.createTextNode(text))
    log.append(el)
    while (log.children.length > 6) log.firstChild.remove()
  }
})

const say = (who, text, kind) => page.evaluate(([w, t, k]) => window.__say(w, t, k), [who, text, kind])
const describe = (name, args) => {
  if (name === 'apply_ops') {
    const counts = {}
    for (const o of args.ops) counts[o.op] = (counts[o.op] ?? 0) + 1
    return `apply_ops(${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')})`
  }
  const a = JSON.stringify(args)
  return `${name}(${a === '{}' ? '' : a.length > 60 ? a.slice(0, 57) + '…' : a})`
}

let shots = 0
const transcript = []
const body = (req) => new Promise((r) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => r(s ? JSON.parse(s) : {})) })
const ctrl = createServer(async (req, res) => {
  const reply = (v) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v, null, 1))
  try {
    const b = await body(req)
    if (req.url === '/tool') {
      await say('Claude · tool call', describe(b.name, b.args ?? {}), 'tool')
      const t0 = Date.now()
      const r = await call(b.name, b.args ?? {})
      transcript.push({ at: new Date().toISOString(), tool: b.name, args: b.args, ms: Date.now() - t0, isError: !!r.isError, result: r.content.map((c) => (c.type === 'image' ? '[image]' : c.text)) })
      const out = []
      for (const c of r.content) {
        if (c.type === 'image') {
          const p = join(OUT, `snapshot-${++shots}.png`)
          writeFileSync(p, Buffer.from(c.data, 'base64'))
          out.push({ image: p })
        } else out.push(c.text)
      }
      return reply({ isError: !!r.isError, out })
    }
    if (req.url === '/say') return reply(await say(b.who, b.text, b.kind ?? (b.who === 'Claude' ? 'agent' : 'person')))
    if (req.url === '/person') {
      // Real input: mouse moves, drags and keys go through the browser like a person's.
      if (b.do === 'select') {
        const pts = await page.evaluate((ids) => {
          const { app } = window.__riff
          return ids.map((id) => {
            const it = app.board.get(id)
            const { x, y, z } = app.camera.state.peek()
            return { x: (it.x + it.w / 2 + x) * z, y: (it.y + it.h / 2 + y) * z }
          })
        }, b.ids)
        for (let i = 0; i < pts.length; i++) {
          await page.mouse.move(pts[i].x, pts[i].y, { steps: 18 })
          if (i > 0) await page.keyboard.down('Shift')
          await page.mouse.down(); await page.mouse.up()
          if (i > 0) await page.keyboard.up('Shift')
          await page.waitForTimeout(250)
        }
      } else if (b.do === 'drag') {
        await page.mouse.move(b.from.x, b.from.y, { steps: 15 })
        await page.mouse.down()
        await page.mouse.move(b.to.x, b.to.y, { steps: 30 })
        await page.mouse.up()
      } else if (b.do === 'key') {
        await page.keyboard.press(b.key)
      } else if (b.do === 'click') {
        await page.mouse.move(b.x, b.y, { steps: 15 })
        await page.mouse.click(b.x, b.y)
      }
      await page.waitForTimeout(300)
      return reply({ ok: true })
    }
    if (req.url === '/wait') return reply(await page.waitForTimeout(b.ms ?? 1000))
    if (req.url === '/shot') {
      const p = join(OUT, `${b.name}.png`)
      await page.screenshot({ path: p })
      return reply({ path: p })
    }
    if (req.url === '/eval') return reply(await page.evaluate(b.js))
    if (req.url === '/stop') {
      writeFileSync(join(OUT, 'transcript.json'), JSON.stringify(transcript, null, 1))
      await page.waitForTimeout(800)
      const video = page.video()
      await ctx.close()
      const path = await video.path()
      await browser.close()
      await client.close()
      reply({ video: path, transcript: join(OUT, 'transcript.json') })
      setTimeout(() => process.exit(0), 200)
      return
    }
    res.writeHead(404).end()
  } catch (e) {
    reply({ error: String(e?.stack ?? e) })
  }
})
ctrl.listen(CTRL, '127.0.0.1', () => console.error(`studio ready on ${CTRL}; board at ${open.url}`))
