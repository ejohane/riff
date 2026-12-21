/**
 * `riff`: the Riff tools as a command line, for agents that can run shell
 * commands but can't use MCP servers (for example Copilot where an
 * organization's policy turns MCP off). It starts riff-mcp, asks it, prints
 * the answer and exits, so every tool an MCP agent has works the same way:
 *
 *   riff list                       the tools, what each does and what it takes
 *   riff help <tool>                one tool in full
 *   riff <tool> '{"board":"x"}'     run a tool with JSON input
 *   riff <tool> - < input.json      ...with the JSON on stdin
 *
 * Riff writes a small `riff` launcher for each agent run (see agents.ts) that
 * passes --mcp-file: how to start riff-mcp for the running Riff and that run.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const argv = process.argv.slice(2)
const take = (name: string) => {
  const i = argv.indexOf(name)
  return i < 0 ? undefined : argv.splice(i, 2)[1]
}
/** A file with how to start riff-mcp: JSON { command, args }. */
const mcpFile = take('--mcp-file')
const [what, input] = argv

const out = (s: string) => process.stdout.write(s.endsWith('\n') ? s : s + '\n')
const fail = (s: string): never => {
  process.stderr.write(s + '\n')
  process.exit(1)
}

if (!mcpFile) fail('riff: started without --mcp-file (Riff writes the launcher that passes it).')
const how = JSON.parse(readFileSync(mcpFile!, 'utf8')) as { command: string; args: string[] }

const usage = `Riff's board tools, as a command:
  riff list                      what each tool does and the JSON it takes
  riff help <tool>               one tool in full
  riff <tool> '<json input>'     run a tool, e.g. riff get_screen '{}'
  riff <tool> - < input.json     the same, with the JSON input on stdin`

if (!what || what === '--help' || what === '-h') {
  out(usage)
  process.exit(0)
}

const client = new Client({ name: 'riff-command', version: '1.0.0' })
await client
  .connect(
    new StdioClientTransport({
      command: how.command,
      args: how.args,
      stderr: 'ignore',
    }),
  )
  .catch((e) => fail(`riff: couldn't start Riff's tools: ${(e as Error).message}`))

const done = async (code: number) => {
  await client.close().catch(() => {})
  process.exit(code)
}

const shape = (schema: any) => {
  const props = schema?.properties ?? {}
  const req = new Set<string>(schema?.required ?? [])
  return Object.entries(props)
    .map(([k, v]: [string, any]) => `${k}${req.has(k) ? '' : '?'}: ${v.type ?? (v.anyOf ? 'any' : 'object')}${v.description ? ` (${v.description})` : ''}`)
    .join('; ')
}

const { tools } = await client.listTools()
if (what === 'list') {
  out(usage + '\n')
  for (const t of tools) out(`${t.name}: ${(t.description ?? '').split('\n')[0]}\n  input: { ${shape(t.inputSchema)} }`)
  await done(0)
}
if (what === 'help') {
  const t = tools.find((x) => x.name === input)
  if (!t) fail(`riff: no tool "${input ?? ''}". Run riff list.`)
  out(`${t!.name}\n\n${t!.description ?? ''}\n\nInput (JSON schema):\n${JSON.stringify(t!.inputSchema, null, 2)}`)
  await done(0)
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

const r: any = await client.callTool({ name: what, arguments: args! })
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
await done(r.isError ? 1 : 0)
