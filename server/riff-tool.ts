#!/usr/bin/env node
/**
 * `riff`: Riff's tools (tools.ts) as a command line, for people, scripts and
 * agents that can run shell commands:
 *
 *   riff list                       the tools, what each does and what it takes
 *   riff help <tool>                one tool in full
 *   riff <tool> '{"board":"x"}'     run a tool with JSON input
 *   riff <tool> - < input.json      ...with the JSON on stdin
 *
 * It talks to the running Riff itself; no MCP is involved. `--url` picks one
 * address. For its own agent runs Riff writes a small `riff` launcher (see
 * agents.ts) that passes --mcp-file, which names this Riff and the run.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { callRiff } from './connect'
import { toolManifest } from './tools'

const argv = process.argv.slice(2)
const take = (name: string) => {
  const i = argv.indexOf(name)
  return i < 0 ? undefined : argv.splice(i, 2)[1]
}
/** Written by Riff for one agent run: JSON { command, args }; the --url among the args is this Riff. */
const mcpFile = take('--mcp-file')
let url = take('--url') ?? process.env.RIFF_URL
const [what, input] = argv

const out = (s: string) => process.stdout.write(s.endsWith('\n') ? s : s + '\n')
const fail = (s: string): never => {
  process.stderr.write(s + '\n')
  process.exit(1)
}

if (mcpFile) {
  const { args } = JSON.parse(readFileSync(mcpFile, 'utf8')) as { args: string[] }
  const after = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
  url = after('--url') ?? url
}

const usage = `Riff's board tools, as a command:
  riff list                      what each tool does and the JSON it takes
  riff help <tool>               one tool in full
  riff <tool> '<json input>'     run a tool, e.g. riff get_screen '{}'
  riff <tool> - < input.json     the same, with the JSON input on stdin`

if (!what || what === '--help' || what === '-h') {
  out(usage)
  process.exit(0)
}

const shape = (schema: any) => {
  const props = schema?.properties ?? {}
  const req = new Set<string>(schema?.required ?? [])
  return Object.entries(props)
    .map(([k, v]: [string, any]) => `${k}${req.has(k) ? '' : '?'}: ${v.type ?? (v.anyOf ? 'any' : 'object')}${v.description ? ` (${v.description})` : ''}`)
    .join('; ')
}

const tools = toolManifest()
if (what === 'list') {
  out(usage + '\n')
  for (const t of tools) out(`${t.name}: ${(t.description ?? '').split('\n')[0]}\n  input: { ${shape(t.inputSchema)} }`)
  process.exit(0)
}
if (what === 'help') {
  const t = tools.find((x) => x.name === input)
  if (!t) fail(`riff: no tool "${input ?? ''}". Run riff list.`)
  out(`${t!.name}\n\n${t!.description ?? ''}\n\nInput (JSON schema):\n${JSON.stringify(t!.inputSchema, null, 2)}`)
  process.exit(0)
}
if (!tools.some((t) => t.name === what)) fail(`riff: no tool "${what}". Run riff list.`)

let text = input ?? '{}'
if (text === '-') {
  text = ''
  for await (const c of process.stdin) text += c
}
let args: Record<string, unknown>
try {
  args = JSON.parse(text || '{}')
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('not an object')
} catch (e) {
  fail(`riff: the input must be a JSON object, like '{"board":"plan"}' (${(e as Error).message}). Run riff help ${what}.`)
}

const r = await callRiff(what, args!, { url })
let n = 0
for (const c of r.content ?? []) {
  if (c.type === 'text') out(c.text)
  else if (c.type === 'image') {
    // Pictures (snapshot, get_screen) go to a file the agent can open.
    const file = join(process.cwd(), `riff-${what}-${Date.now()}-${++n}.${c.mimeType === 'image/jpeg' ? 'jpg' : 'png'}`)
    writeFileSync(file, Buffer.from(c.data, 'base64'))
    out(`Picture saved: ${file}`)
  }
}
process.exitCode = r.isError ? 1 : 0
