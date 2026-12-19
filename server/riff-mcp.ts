#!/usr/bin/env node
/**
 * riff-mcp: a local MCP server that owns one Riff board file.
 *
 * - Any MCP client (Claude Code, Claude Desktop, Copilot CLI, the Copilot app,
 *   VS Code) connects over stdio and gets the same board tools.
 * - The board opens in a browser tab served from this process; the tab syncs
 *   with the board live, both ways, and reports what the person is looking at.
 * - Every change, from a person or an agent, lands in one Yjs document that is
 *   saved back to the .riff file.
 *
 * Usage: riff-mcp [board.riff] [--port 7717] [--open]
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import * as Y from 'yjs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, createReadStream, statSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { WebSocketServer, type WebSocket } from 'ws'
import { Board } from '../src/core/board'
import { AGENT_ORIGIN, applyOps, findItems, readBoard, summarize, type BoardOp } from '../src/agent/boardTools'
import { OPS_HELP } from './opsHelp'

// ------------------------------------------------------------------ setup

const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(name)
  if (i < 0) return undefined
  const v = args[i + 1]
  args.splice(i, 2)
  return v
}
const wantOpen = args.includes('--open')
if (wantOpen) args.splice(args.indexOf('--open'), 1)
const basePort = Number(flag('--port') ?? process.env.RIFF_PORT ?? 7717)
const file = resolve(args[0] ?? process.env.RIFF_BOARD ?? 'board.riff')
const boardName = basename(file, extname(file))
const here = dirname(fileURLToPath(import.meta.url))
const webRoot = [join(here, '../dist'), join(here, '../../dist')].find((p) => existsSync(join(p, 'index.html')))
// stdout is the MCP channel: everything human-readable goes to stderr.
const log = (...a: unknown[]) => console.error('[riff-mcp]', ...a)

const board = new Board()
if (existsSync(file)) {
  board.load(new Uint8Array(readFileSync(file)))
  log(`opened ${file} (${board.size} items)`)
} else log(`new board, will save to ${file}`)

let saveTimer: NodeJS.Timeout | null = null
const saveNow = () => {
  saveTimer = null
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  writeFileSync(tmp, board.encode())
  renameSync(tmp, file)
}
board.doc.on('update', () => {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(saveNow, 250)
})
const flushSave = () => {
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveNow()
  }
}
process.on('exit', flushSave)
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    flushSave()
    process.exit(0)
  })

// ------------------------------------------------------------------ live views (browser tabs)

/** What a connected view last reported: where its camera is and what is selected. */
interface ViewState {
  visible: { x: number; y: number; w: number; h: number }
  zoom: number
  focus: string | null
  selection: string[]
  at: number
}

const MSG_UPDATE = 0
const MSG_AGENT_UPDATE = 1
const views = new Map<WebSocket, ViewState | null>()
let lastView: ViewState | null = null
const pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>()

const frame = (kind: number, update: Uint8Array) => {
  const out = new Uint8Array(update.length + 1)
  out[0] = kind
  out.set(update, 1)
  return out
}

board.doc.on('update', (update: Uint8Array, origin: unknown) => {
  const kind = origin === AGENT_ORIGIN ? MSG_AGENT_UPDATE : MSG_UPDATE
  for (const ws of views.keys()) if (ws !== origin && ws.readyState === ws.OPEN) ws.send(frame(kind, update))
})

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.map': 'application/json',
  '.woff2': 'font/woff2',
}
const serveStatic = (req: IncomingMessage, res: ServerResponse) => {
  if (!webRoot) {
    res.writeHead(500, { 'content-type': 'text/plain' }).end('Riff web app not built. Run `npm run build` in the riff folder.')
    return
  }
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
  let p = join(webRoot, path)
  if (!p.startsWith(webRoot)) return void res.writeHead(403).end()
  if (!existsSync(p) || statSync(p).isDirectory()) p = join(webRoot, 'index.html')
  res.writeHead(200, { 'content-type': mime[extname(p)] ?? 'application/octet-stream', 'cache-control': 'no-cache' })
  createReadStream(p).pipe(res)
}

const http = createServer(serveStatic)
const wss = new WebSocketServer({ noServer: true })
http.on('upgrade', (req, socket, head) => {
  // Only pages served by this process may connect: no other site can drive the board.
  const origin = req.headers.origin ?? ''
  const host = req.headers.host ?? ''
  if (origin && origin !== `http://${host}`) return socket.destroy()
  if (!req.url?.startsWith('/sync')) return socket.destroy()
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws))
})

wss.on('connection', (ws: WebSocket) => {
  views.set(ws, null)
  log(`view connected (${views.size} open)`)
  ws.send(frame(MSG_UPDATE, Y.encodeStateAsUpdate(board.doc)))
  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      const buf = new Uint8Array(data as Buffer)
      if (buf[0] === MSG_UPDATE) Y.applyUpdate(board.doc, buf.subarray(1), ws)
      return
    }
    let msg: any
    try {
      msg = JSON.parse(String(data))
    } catch {
      return
    }
    if (msg.t === 'view') {
      const v: ViewState = { visible: msg.visible, zoom: msg.zoom, focus: msg.focus ?? null, selection: msg.selection ?? [], at: Date.now() }
      views.set(ws, v)
      lastView = v
    } else if (msg.t === 'reply' && pending.has(msg.req)) {
      const p = pending.get(msg.req)!
      pending.delete(msg.req)
      clearTimeout(p.timer)
      if (msg.error) p.reject(new Error(msg.error))
      else p.resolve(msg)
    }
  })
  ws.on('close', () => {
    views.delete(ws)
    log(`view closed (${views.size} open)`)
  })
})

/** The view the person most recently used. */
const activeView = (): WebSocket | null => {
  let best: WebSocket | null = null
  let at = -1
  for (const [ws, v] of views) if (ws.readyState === ws.OPEN && (v?.at ?? 0) > at) (best = ws), (at = v?.at ?? 0)
  return best
}

let reqSeq = 0
const ask = (cmd: Record<string, unknown>, timeoutMs = 15000): Promise<any> => {
  const ws = activeView()
  if (!ws) return Promise.reject(new Error(`The board isn't open anywhere. Call open_board and open ${url()} in a browser first.`))
  const req = String(++reqSeq)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(req)
      reject(new Error('The board view did not answer in time.'))
    }, timeoutMs)
    pending.set(req, { resolve, reject, timer })
    ws.send(JSON.stringify({ ...cmd, req }))
  })
}

let port = basePort
const url = () => `http://127.0.0.1:${port}/?live=1&board=${encodeURIComponent(boardName)}`
const listen = (p: number): Promise<number> =>
  new Promise((res, rej) => {
    const onErr = (e: NodeJS.ErrnoException) => {
      http.off('listening', onOk)
      if (e.code === 'EADDRINUSE' && p < basePort + 20) res(listen(p + 1))
      else rej(e)
    }
    const onOk = () => {
      http.off('error', onErr)
      res(p)
    }
    http.once('error', onErr)
    http.once('listening', onOk)
    http.listen(p, '127.0.0.1')
  })

const openInBrowser = (u: string) => {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open'
  const a = process.platform === 'win32' ? ['/c', 'start', '', u] : [u]
  try {
    spawn(cmd, a, { stdio: 'ignore', detached: true }).unref()
  } catch {
    /* no browser available */
  }
}

// ------------------------------------------------------------------ MCP tools

const mcp = new McpServer(
  { name: 'riff', version: '0.1.0' },
  {
    instructions:
      'Riff is an infinite canvas the person and you share. Call open_board first and give the person the link. ' +
      'Use get_view to see what they are looking at and what they selected, read_board to read items, apply_ops to change the board ' +
      '(batch related changes into one call), show to move their view, and snapshot to look at the board as an image. ' +
      'Only change the board when the person asks.',
  },
)

const json = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(v, null, 1) }] })
const fail = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] })
const boxSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })

mcp.registerTool(
  'open_board',
  {
    title: 'Open the board',
    description: 'Get the link to the live board (and optionally open it in the default browser). The person and you both see and edit this board.',
    inputSchema: { open: z.boolean().optional().describe('Also open it in the default browser on this computer.') },
  },
  async ({ open }) => {
    if (open) openInBrowser(url())
    return json({ url: url(), file, items: board.size, openViews: views.size })
  },
)

mcp.registerTool(
  'read_board',
  {
    title: 'Read the board',
    description:
      'Read items as structured data: id, type, position and size, text, colours, arrow ends, document text as markdown. ' +
      'By default reads the top level. Pass `inside` with a board/document/embed id to read what is inside it, in its own coordinates. ' +
      'Items with `children` contain more items.',
    inputSchema: {
      inside: z.string().optional().describe('Id of a board (frame), document or embed to read inside.'),
      deep: z.boolean().optional().describe('Include items at every depth, not just one level.'),
      region: boxSchema.optional().describe('Only items overlapping this box.'),
      docText: z.boolean().optional().describe('Include document text (default true).'),
      limit: z.number().int().positive().optional(),
    },
  },
  async (input) => {
    try {
      return json(readBoard(board, input))
    } catch (e) {
      return fail(e)
    }
  },
)

mcp.registerTool(
  'find_items',
  {
    title: 'Find items',
    description: 'Search the whole board (every depth) by text and/or type. Matches shape labels, notes, text, arrow labels, board titles, embed titles and URLs, and document text.',
    inputSchema: {
      text: z.string().optional(),
      type: z.enum(['shape', 'arrow', 'text', 'note', 'frame', 'doc', 'embed', 'ink']).optional(),
      inside: z.string().optional().describe('Only items inside this item, at any depth.'),
    },
  },
  async (input) => json(findItems(board, input)),
)

mcp.registerTool(
  'apply_ops',
  {
    title: 'Change the board',
    description: OPS_HELP,
    inputSchema: {
      ops: z.array(z.object({ op: z.enum(['create', 'update', 'move', 'delete', 'group', 'ungroup', 'order']) }).passthrough()).min(1),
      show: z.boolean().optional().describe('Also glide the person\'s view to what changed (default false).'),
    },
  },
  async ({ ops, show }) => {
    try {
      const r = applyOps(board, ops as unknown as BoardOp[])
      const touched = [...Object.values(r.created), ...r.changed]
      if (show && touched.length) ask({ t: 'show', ids: touched }).catch(() => {})
      return json(r)
    } catch (e) {
      return fail(e)
    }
  },
)

mcp.registerTool(
  'get_view',
  {
    title: 'See what the person sees',
    description:
      'What the person is looking at right now: the visible region (top-level world coordinates), zoom, the item they have dived into, ' +
      'and the items they have selected (with full details). Use this to resolve "this", "these" or "here".',
    inputSchema: {},
  },
  async () => {
    const ws = activeView()
    const v = (ws && views.get(ws)) ?? lastView
    if (!v) return fail(new Error(`The board isn't open in a browser. Open ${url()} first.`))
    return json({
      ...v,
      focus: v.focus && board.get(v.focus) ? summarize(board, board.get(v.focus)!, { docText: false }) : null,
      selection: v.selection.map((id) => board.get(id)).filter(Boolean).map((it) => summarize(board, it!)),
      updatedSecondsAgo: Math.round((Date.now() - v.at) / 1000),
    })
  },
)

mcp.registerTool(
  'show',
  {
    title: "Move the person's view",
    description: "Glide the person's view to items or a region, optionally diving into a board, document or embed. Use sparingly: it moves their screen.",
    inputSchema: {
      ids: z.array(z.string()).optional().describe('Frame these items.'),
      region: boxSchema.optional().describe('Or frame this top-level world region.'),
      dive: z.string().optional().describe('Dive into this board, document or embed.'),
      select: z.boolean().optional().describe('Also select the items.'),
    },
  },
  async (input) => {
    try {
      await ask({ t: 'show', ...input })
      return json({ ok: true })
    } catch (e) {
      return fail(e)
    }
  },
)

mcp.registerTool(
  'snapshot',
  {
    title: 'Look at the board',
    description:
      'A PNG picture of part of the board, rendered by the open view. Default: what the person currently sees. ' +
      'Live websites and videos appear as labelled cards. Use it to check layout after changes.',
    inputSchema: {
      ids: z.array(z.string()).optional().describe('Picture just these items.'),
      region: boxSchema.optional().describe('Or this top-level world region.'),
      maxSize: z.number().int().min(200).max(2000).optional().describe('Longest side in pixels (default 1200).'),
    },
  },
  async (input) => {
    try {
      const r = await ask({ t: 'snapshot', ...input })
      return { content: [{ type: 'image' as const, data: r.png, mimeType: 'image/png' }, { type: 'text' as const, text: JSON.stringify(r.info) }] }
    } catch (e) {
      return fail(e)
    }
  },
)

// ------------------------------------------------------------------ start

port = await listen(basePort)
log(`board view at ${url()}`)
if (wantOpen) openInBrowser(url())
await mcp.connect(new StdioServerTransport())
log('MCP ready on stdio')
