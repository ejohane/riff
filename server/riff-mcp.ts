#!/usr/bin/env node
/**
 * riff-mcp: gives any MCP client (Claude Code, Claude Desktop, Copilot CLI,
 * the Copilot app, VS Code) Riff's tools (tools.ts), over stdio.
 *
 * It connects to the Riff that is already running, wherever that is: each
 * call goes to the one the person is using. If none is running it brings one
 * up itself, and moves over as soon as the person starts their own.
 *
 * Usage: riff-mcp [board.riff] [--url http://localhost:5173] [--port 7717]
 *   board.riff  work on this board file instead of the boards in ~/boards
 *   --url       only ever use the Riff at this address
 *   --port      where to bring Riff up when none is running
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { basename, dirname, resolve } from 'node:path'
import { callRiff } from './connect'
import type { RiffHost } from './host'
import { serveRiff } from './serve'
import { RIFF_GUIDE, RIFF_TOOLS } from './tools'

const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(name)
  return i < 0 ? undefined : args.splice(i, 2)[1]
}
const port = Number(flag('--port') ?? process.env.RIFF_PORT ?? 7717)
const fixedUrl = flag('--url') ?? process.env.RIFF_URL
/** Set when Riff started this for one agent run (see tools_ready below). */
const run = flag('--run')
const fileArg = args[0] ?? process.env.RIFF_BOARD
// stdout is the MCP channel: everything human-readable goes to stderr.
const log = (m: string) => console.error('[riff-mcp]', m)

let dir: string | undefined
let defaultBoard: string | undefined
if (fileArg) {
  const file = resolve(fileArg)
  if (!file.endsWith('.riff')) {
    log(`The board file must end in .riff: ${file}`)
    process.exit(1)
  }
  dir = dirname(file)
  defaultBoard = decodeURIComponent(basename(file, '.riff'))
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(0))

let own: Promise<RiffHost> | null = null
const ownHost = () => (own ??= serveRiff({ kind: 'agent', port, dir, log }).catch((e) => ((own = null), Promise.reject(e))))

const mcp = new McpServer({ name: 'riff', version: '0.3.0' }, { instructions: RIFF_GUIDE })
for (const t of RIFF_TOOLS)
  mcp.registerTool(t.name, { title: t.title, description: t.description, inputSchema: t.input }, (input: Record<string, unknown>) =>
    callRiff(t.name, { ...input, board: input.board ?? defaultBoard }, { url: fixedUrl, dir, start: async (n, i) => (await ownHost()).tool(n, i) }),
  )

// When the agent goes away, so does this process.
process.stdin.on('end', () => process.exit(0))
await mcp.connect(new StdioServerTransport())
log('ready')
// Started by Riff for one agent run: tell Riff the agent really has its tools.
if (run && fixedUrl) void fetch(`${fixedUrl}/riff/tool`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'tools_ready', args: { run } }) }).catch(() => {})
