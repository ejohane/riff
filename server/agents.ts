/**
 * The agents Riff can call to answer comments. Each one is a coding-agent
 * command line the person has already installed and signed in to: Riff starts
 * it in the background, hands it the comment, a picture of the area and the
 * items there, and puts its answer back in the comment thread.
 *
 * Riff never handles anyone's sign-in or tokens: the agent's own command line
 * does that, exactly as when the person runs it in a terminal.
 *
 * Adding another harness means adding one entry to AGENTS: how to call it, and
 * how to read its answer.
 */
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** `session:<id>`: a chat Riff is shown in (sessions.ts), never one of AGENTS. */
export type AgentId = 'claude' | 'copilot' | 'pi' | 'command' | 'none' | `session:${string}`

export interface AgentRequest {
  prompt: string
  /** The agent runs here; the picture of the area is saved here too. */
  cwd: string
  /** File name (in cwd) of the picture of the area, or null. */
  image: string | null
  /** How to start riff-mcp for this Riff, so the agent can also change the board. Null: no board tools. */
  mcp: { command: string; args: string[] } | null
  /** Carry on an earlier conversation with this agent (from a previous reply), when it supports that. */
  resume?: string | null
  /** What the person typed, without everything Riff adds. */
  say?: string
  /** A stable name for this comment's conversation, for agents that let us pick one. */
  sessionName?: string
  /** Which model the agent should use; empty or missing means the agent's own default. */
  model?: string | null
  /** Set by runAgent for agents with shellTools: the folder holding the `riff` command. */
  riffBin?: string | null
}

export interface AgentReply {
  text: string
  /** Set when the agent should have had Riff's tools but ran without them (what to tell the person). */
  noTools?: string
  /** Pass back as `resume` to carry the conversation on. */
  session?: string
}

export interface Agent {
  id: AgentId
  name: string
  /** The program on PATH this agent needs (none for 'none'). */
  bin?: string
  /** Whether it gets the Riff board tools (and may change the board). */
  tools: boolean
  /**
   * Whether it also gets them as a `riff` shell command, for when MCP servers
   * are turned off for it (Copilot under an organization policy). The command
   * is on PATH for the run and allowed; the prompt says how to use it.
   */
  shellTools?: boolean
  /** Whether it can carry a conversation on, so follow-ups send only what changed. */
  resumes: boolean
  /** How to call it. The prompt goes on stdin when `stdin` is set. */
  call(req: AgentRequest): { cmd: string; args: string[]; stdin?: string; shell?: boolean; env?: Record<string, string> }
  /** For an agent that is already running: ask it, instead of starting a command. */
  run?(req: AgentRequest): Running
  /** The reply text from what it printed. Throws with a readable message when it failed. */
  read(stdout: string, stderr: string, code: number | null, req: AgentRequest): AgentReply
  /** After a failure: another way to ask once more (e.g. for an older version), or null to give up. */
  retry?(err: Error, req: AgentRequest): AgentRequest | null
  /**
   * The models it offers, for the picker. Asked of the agent's own command line
   * where it can say (Copilot, pi), else a short list it is known to accept.
   * Missing: the agent can't be told a model (Riff doesn't offer a picker).
   */
  models?(): Promise<ModelOption[]>
}

export interface ModelOption {
  id: string
  /** What the picker shows, when it differs from the id. */
  name?: string
  /** The heading it sits under in the picker (pi: the provider). */
  group?: string
}

const mcpJson = (req: AgentRequest) => JSON.stringify({ mcpServers: { riff: { type: 'stdio', command: req.mcp!.command, args: req.mcp!.args } } })

/** What Copilot says when an organization's policy turns MCP servers off. */
export const MCP_OFF_BY_POLICY = /MCP servers are disabled by your organi[sz]ation/i
export const COPILOT_NO_TOOLS =
  "_Copilot couldn't use Riff's board tools: your organization's Copilot policy turns MCP servers off, so it can talk but can't change the board. A Copilot admin can turn on \"MCP servers in Copilot\", or pick Claude Code in the agent menu._"

/** What an agent with the `riff` command is told about it. */
export const SHELL_TOOLS_HELP = [
  "Riff's tools are also a shell command here, `riff`, in case the riff MCP tools aren't available to you (some setups turn MCP servers off). Use the MCP tools when you have them; otherwise every riff tool named above works through the command:",
  '- `riff list` shows every tool and the JSON it takes; `riff help <tool>` shows one in full (read `riff help apply_ops` before changing the board).',
  "- `riff <tool> '<json>'` runs one, e.g. `riff get_screen '{}'` or `riff read_board '{\"board\":\"plan\"}'`.",
  "- For long input, `riff <tool> -` reads the JSON from stdin: `riff apply_ops - <<'JSON'` then the JSON, then `JSON`.",
  '- Pictures (snapshot) are saved to a file; it prints the path.',
].join('\n')

const lastLines = (s: string, n = 4) => s.trim().split('\n').slice(-n).join('\n')

const plain = (name: string) => (stdout: string, stderr: string, code: number | null): AgentReply => {
  const text = stdout.trim()
  if (code !== 0 || !text) throw new Error(`${name} stopped${code !== null ? ` (exit ${code})` : ''}: ${lastLines(stderr || stdout) || 'no answer'}`)
  return { text }
}

export const AGENTS: Agent[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    bin: 'claude',
    tools: true,
    resumes: true,
    // Headless mode: https://code.claude.com/docs/en/headless
    call: (req) => ({
      cmd: 'claude',
      args: [
        '-p',
        '--output-format',
        'json',
        // Only the Riff tools, whatever else is set up, plus reading the picture.
        ...(req.mcp ? ['--strict-mcp-config', '--mcp-config', mcpJson(req), '--allowedTools', 'Read,mcp__riff'] : ['--allowedTools', 'Read']),
        ...(req.resume ? ['--resume', req.resume] : []),
        ...(req.model ? ['--model', req.model] : []),
      ],
      stdin: req.prompt,
    }),
    // Claude Code has no command that lists models; these aliases always mean
    // the latest of each, and any full model name typed in works too.
    models: async () => [
      { id: 'fable', name: 'Fable (latest)' },
      { id: 'opus', name: 'Opus (latest)' },
      { id: 'sonnet', name: 'Sonnet (latest)' },
      { id: 'haiku', name: 'Haiku (latest)' },
    ],
    read: (stdout, stderr, code) => {
      let r: any
      try {
        r = JSON.parse(stdout.trim().split('\n').pop() ?? '')
      } catch {
        throw new Error(`Claude Code stopped${code ? ` (exit ${code})` : ''}: ${lastLines(stderr || stdout) || 'no answer'}`)
      }
      const text = String(r.result ?? '').trim()
      if (r.is_error || !text) {
        if (/log ?in|logged in|sign ?in|authenticat|api key/i.test(text)) throw new Error(`Claude Code isn't signed in on this computer. Run \`claude\` in a terminal once and sign in, then ask again. (${text})`)
        throw new Error(`Claude Code: ${text || 'no answer'}`)
      }
      return { text, session: typeof r.session_id === 'string' ? r.session_id : undefined }
    },
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    bin: 'copilot',
    tools: true,
    shellTools: true,
    resumes: false,
    // Programmatic mode: https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference
    call: (req) => ({
      cmd: 'copilot',
      args: [
        '-p',
        req.riffBin ? `${req.prompt}\n\n${SHELL_TOOLS_HELP}\n- If \`riff\` isn't found, it is ${join(req.riffBin, 'riff')}.` : req.prompt,
        '-s',
        ...(req.image ? ['--attachment', join(req.cwd, req.image)] : []),
        ...(req.mcp ? ['--additional-mcp-config', mcpJson(req), '--allow-tool', 'riff'] : []),
        ...(req.riffBin ? ['--allow-tool', 'shell(riff:*)'] : []),
        ...(req.model ? ['--model', req.model] : []),
      ],
    }),
    // `copilot help config` lists the models this Copilot accepts for `model`.
    models: async () => {
      const out = await quietly('copilot', ['help', 'config'])
      return [{ id: 'auto', name: 'Auto (Copilot picks)' }, ...copilotModels(out).map((id) => ({ id }))]
    },
    read: (o, e, c, req) => {
      try {
        const reply = plain('GitHub Copilot')(o, e, c)
        // An organization can turn MCP servers off for Copilot; then it drops Riff's tools
        // without failing, and can talk but not touch the board. Say so plainly.
        if (req.mcp && !req.riffBin && MCP_OFF_BY_POLICY.test(`${e}\n${o}`)) reply.noTools = COPILOT_NO_TOOLS
        return reply
      } catch (err) {
        if (req.mcp && !req.riffBin && MCP_OFF_BY_POLICY.test(`${e}\n${o}`)) (err as Error).message += `\n${COPILOT_NO_TOOLS}`
        if (/unknown option/i.test((err as Error).message)) (err as Error).message += '\nYour Copilot command line may be older than Riff expects: run `copilot update` (or `brew upgrade copilot-cli`).'
        throw err
      }
    },
    // Older Copilot command lines have no --attachment: ask again without the picture
    // attached, and tell it where the picture is so it can open it itself.
    retry: (err, req) =>
      req.image && /--attachment/.test(err.message)
        ? { ...req, image: null, prompt: `${req.prompt}\n\n(The picture mentioned above is the file ${join(req.cwd, req.image)}. Open it if you can read images.)` }
        : null,
  },
  {
    id: 'pi',
    name: 'pi',
    bin: 'pi',
    tools: false,
    resumes: true,
    // Print mode: https://pi.dev/docs/latest/cli. One named session per comment.
    call: (req) => ({
      cmd: 'pi',
      args: ['--print', '--session-id', req.resume ?? req.sessionName ?? 'riff', '--tools', 'read', ...(req.model ? ['--model', req.model] : []), ...(req.image ? [`@${req.image}`] : []), '--', req.prompt],
    }),
    read: (o, e, c, req) => ({ ...plain('pi')(o, e, c), session: req.resume ?? req.sessionName }),
    // `pi --list-models` prints a table of the models pi can use (provider, model, ...).
    models: async () => piModels(await quietly('pi', ['--list-models'])),
  },
  {
    id: 'command',
    get name() {
      return process.env.RIFF_AGENT_NAME || 'Your agent'
    },
    // RIFF_AGENT_TOOLS=1: the program gets RIFF_MCP, how to start riff-mcp, so it can use the Riff tools.
    get tools() {
      return process.env.RIFF_AGENT_TOOLS === '1'
    },
    get resumes() {
      return !!process.env.RIFF_AGENT_RESUMES
    },
    // Any program: the prompt on stdin, the answer on stdout. RIFF_COMMENT_IMAGE is the picture.
    call: (req) => ({
      cmd: process.env.RIFF_AGENT_COMMAND ?? '',
      args: [],
      shell: true,
      stdin: req.prompt,
      env: { RIFF_COMMENT_IMAGE: req.image ? join(req.cwd, req.image) : '', RIFF_RESUME: req.resume ?? '', RIFF_SESSION: req.sessionName ?? '', RIFF_AGENT_MODEL: req.model ?? '', ...(req.mcp ? { RIFF_MCP: JSON.stringify(req.mcp) } : {}) },
    }),
    read: (o, e, c, req) => ({ ...plain(process.env.RIFF_AGENT_NAME || 'Your agent')(o, e, c), session: process.env.RIFF_AGENT_RESUMES ? (req.resume ?? req.sessionName) : undefined }),
  },
  {
    id: 'none',
    name: 'An agent you have open',
    tools: false,
    resumes: false,
    call: () => {
      throw new Error('Waiting for an agent that has the Riff tools to answer.')
    },
    read: () => ({ text: '' }),
  },
]

export const agentById = (id: string) => AGENTS.find((a) => a.id === id)

/** Run a command line quietly and give back what it printed ('' if it failed or took too long). */
const quietly = (cmd: string, args: string[], timeoutMs = 15_000) =>
  new Promise<string>((resolve) => {
    let out = ''
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, NO_COLOR: '1' } })
    } catch {
      return resolve('')
    }
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs)
    child.stdout!.on('data', (d) => (out = (out + d).slice(0, 500_000)))
    child.on('error', () => (clearTimeout(timer), resolve('')))
    child.on('close', () => (clearTimeout(timer), resolve(out)))
  })

/** The model ids under `model` in `copilot help config` (a list of quoted names). */
export const copilotModels = (help: string): string[] => {
  const lines = help.split('\n')
  const start = lines.findIndex((l) => /^\s*`model`:/.test(l))
  if (start < 0) return []
  const ids: string[] = []
  for (const l of lines.slice(start + 1)) {
    const m = /^\s*-\s*"([^"]+)"\s*$/.exec(l)
    if (m) ids.push(m[1])
    else if (ids.length || /^\s*`/.test(l)) break
  }
  return [...new Set(ids)].filter(validModel)
}

/** The models in `pi --list-models`: a table with provider and model columns. */
export const piModels = (table: string): ModelOption[] => {
  const out: ModelOption[] = []
  for (const l of table.split('\n')) {
    const [provider, model] = l.trim().split(/\s+/)
    if (!provider || !model || provider === 'provider') continue
    const id = `${provider}/${model}`
    if (validModel(id)) out.push({ id, name: model, group: provider })
  }
  return out
}

/** A model name Riff will pass on: letters, digits and . _ - / : @ +, nothing a shell could read. */
export const validModel = (m: string) => /^[\w.\-/:@+]{1,160}$/.test(m)

const modelCache = new Map<AgentId, { at: number; models: Promise<ModelOption[]> }>()

/** The models an agent offers (asked of it at most every ten minutes). */
export const agentModels = (a: Agent): Promise<ModelOption[]> => {
  if (!a.models || !available(a)) return Promise.resolve([])
  const hit = modelCache.get(a.id)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.models
  const models = a.models().catch(() => [])
  modelCache.set(a.id, { at: Date.now(), models })
  return models
}

/** Whether a program is on PATH. */
export const onPath = (bin: string, path = process.env.PATH ?? '') => {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  return path.split(delimiter).some((d) => d && exts.some((x) => existsSync(join(d, bin + x))))
}

export const available = (a: Agent) => (a.id === 'none' ? true : a.id === 'command' ? !!process.env.RIFF_AGENT_COMMAND : !!a.bin && onPath(a.bin))

const riffHome = () => process.env.RIFF_HOME ?? join(homedir(), '.riff')
const settingsFile = () => join(riffHome(), 'agent.json')

interface AgentSettings {
  agent?: string
  /** The model picked for each agent; missing means that agent's own default. */
  models?: Record<string, string>
}

const readSettings = (): AgentSettings => {
  try {
    const s = JSON.parse(readFileSync(settingsFile(), 'utf8'))
    return s && typeof s === 'object' ? s : {}
  } catch {
    return {}
  }
}

const writeSettings = (s: AgentSettings) => {
  mkdirSync(riffHome(), { recursive: true })
  // Whole or not at all, so nobody reads half a file.
  const tmp = `${settingsFile()}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 2))
  renameSync(tmp, settingsFile())
}

/**
 * Which agent answers comments: the one picked in Riff, else RIFF_AGENT, else
 * the first one installed (Claude Code, then Copilot, then pi), else none.
 */
export const chosenAgent = (): Agent => {
  const a = agentById(readSettings().agent ?? '')
  if (a && available(a)) return a
  const env = process.env.RIFF_AGENT && agentById(process.env.RIFF_AGENT)
  if (env && available(env)) return env
  return AGENTS.find((a) => a.id !== 'none' && available(a)) ?? agentById('none')!
}

export const chooseAgent = (id: string) => {
  const a = agentById(id)
  if (!a) throw new Error(`Unknown agent "${id}".`)
  if (!available(a)) throw new Error(`${a.name} isn't installed on this computer.`)
  writeSettings({ ...readSettings(), agent: a.id })
  return a
}

/** The model picked in Riff for an agent, or '' for the agent's own default. */
export const chosenModel = (id: AgentId): string => {
  const m = readSettings().models?.[id]
  if (typeof m === 'string' && validModel(m)) return m
  return ''
}

/** Pick the model an agent uses; '' goes back to the agent's own default. */
export const chooseModel = (id: string, model: string) => {
  const a = agentById(id)
  if (!a) throw new Error(`Unknown agent "${id}".`)
  if (!a.models && a.id !== 'command') throw new Error(`${a.name} can't be given a model.`)
  model = model.trim()
  if (model && !validModel(model)) throw new Error(`"${model}" doesn't look like a model name.`)
  const s = readSettings()
  const models = { ...s.models }
  if (model) models[a.id] = model
  else delete models[a.id]
  writeSettings({ ...s, models })
  return a
}

/** How an agent is named in answers: "Claude Code", or "Claude Code · opus" when a model is picked. */
export const agentLabel = (a: Agent, model = chosenModel(a.id)) => (model ? `${a.name} · ${model}` : a.name)

export interface AgentChoice {
  current: AgentId
  agents: { id: AgentId; name: string; available: boolean; /** Whether a model can be picked. */ models: boolean; /** The picked model, '' for the default. */ model: string }[]
}

export const agentList = (): AgentChoice => {
  const cur = chosenAgent()
  return {
    current: cur.id,
    agents: AGENTS.filter((a) => a.id !== 'command' || available(a)).map((a) => ({ id: a.id, name: a.name, available: available(a), models: !!a.models || a.id === 'command', model: chosenModel(a.id) })),
  }
}

/** The Riff folder (where package.json is), from this file's place in server/ or dist-server/. */
const riffRoot = () => {
  let d = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 4; i++) {
    if (existsSync(join(d, 'package.json')) && existsSync(join(d, 'server'))) return d
    d = dirname(d)
  }
  return null
}

/** How an agent can start riff-mcp pointed at this Riff. */
export const riffMcpCommand = (url: string): AgentRequest['mcp'] => {
  const root = riffRoot()
  if (!root) return null
  const built = join(root, 'dist-server', 'riff-mcp.mjs')
  if (existsSync(built)) return { command: process.execPath, args: [built, '--url', url] }
  const tsx = join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  if (existsSync(tsx)) return { command: process.execPath, args: [tsx, join(root, 'server', 'riff-mcp.ts'), '--url', url] }
  return null
}

/** How to run the `riff` command (server/riff-tool.ts), built or from source. */
export const riffToolCommand = (): { command: string; args: string[] } | null => {
  const root = riffRoot()
  if (!root) return null
  const built = join(root, 'dist-server', 'riff-tool.mjs')
  if (existsSync(built)) return { command: process.execPath, args: [built] }
  const tsx = join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  if (existsSync(tsx)) return { command: process.execPath, args: [tsx, join(root, 'server', 'riff-tool.ts')] }
  return null
}

const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** Write a `riff` command for one run into a fresh folder; null if the tool can't be found. */
const writeRiffBin = (mcp: NonNullable<AgentRequest['mcp']>): string | null => {
  const tool = riffToolCommand()
  if (!tool) return null
  const dir = mkdtempSync(join(tmpdir(), 'riff-bin-'))
  const mcpFile = join(dir, 'mcp.json')
  writeFileSync(mcpFile, JSON.stringify(mcp))
  const argv = [tool.command, ...tool.args, '--mcp-file', mcpFile]
  if (process.platform === 'win32') writeFileSync(join(dir, 'riff.cmd'), `@echo off\r\n${argv.map((a) => `"${a}"`).join(' ')} %*\r\n`)
  else {
    writeFileSync(join(dir, 'riff'), `#!/bin/sh\nexec ${argv.map(shq).join(' ')} "$@"\n`)
    chmodSync(join(dir, 'riff'), 0o755)
  }
  return dir
}

export interface Running {
  done: Promise<AgentReply>
  stop: () => void
}

/**
 * Start an agent. `done` resolves with its reply, or rejects with a readable error.
 * When it fails and the agent knows another way to ask (`retry`), it asks once more that way.
 */
export const runAgent = (agent: Agent, req: AgentRequest, timeoutMs = 5 * 60_000): Running => {
  // The model picked in Riff, unless the caller said otherwise.
  if (req.model === undefined) req = { ...req, model: chosenModel(agent.id) || null }
  if (agent.run) return agent.run(req)
  let stopped = false
  let cur = runOnce(agent, req, timeoutMs)
  const done = cur.done.catch((e: Error) => {
    const again = !stopped && agent.retry?.(e, req)
    if (!again) throw e
    cur = runOnce(agent, again, timeoutMs)
    return cur.done
  })
  return {
    done,
    stop: () => {
      stopped = true
      cur.stop()
    },
  }
}

/** Agent runs whose riff-mcp said it started (see riff-mcp --run). */
const ready = new Set<string>()
let runs = 0
export const toolsReady = (run: string) => (run.startsWith('run-') ? (ready.add(run), true) : false)

/** Said when an agent that should have Riff's tools answered without ever starting them. */
export const noToolsNote = (name: string) =>
  `_${name} answered without Riff's board tools, so it couldn't see or change the board. Its own setup didn't start them (an organization policy that turns MCP servers off does this). Claude Code in the agent menu has them._`

const runOnce = (agent: Agent, req: AgentRequest, timeoutMs: number): Running => {
  // Give riff-mcp a name for this run, so we can tell whether the agent really started it.
  const run = req.mcp ? `run-${process.pid}-${++runs}-${Date.now()}` : null
  if (req.mcp && run) req = { ...req, mcp: { ...req.mcp, args: [...req.mcp.args, '--run', run] } }
  // And as a `riff` command, for agents that may have MCP turned off.
  const riffBin = req.mcp && agent.shellTools ? writeRiffBin(req.mcp) : null
  if (riffBin) req = { ...req, riffBin }
  const cleanup = () => riffBin && rmSync(riffBin, { recursive: true, force: true })
  const c = agent.call(req)
  const env: NodeJS.ProcessEnv = { ...process.env, ...c.env }
  if (riffBin) env.PATH = `${riffBin}${delimiter}${env.PATH ?? ''}`
  const child = spawn(c.cmd, c.args, { cwd: req.cwd, shell: c.shell ?? false, env, stdio: ['pipe', 'pipe', 'pipe'] })
  let out = ''
  let err = ''
  let stopped = false
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (err = (err + d).slice(-20_000)))
  child.stdin.on('error', () => {})
  child.stdin.end(c.stdin ?? '')
  const timer = setTimeout(() => {
    stopped = true
    child.kill('SIGTERM')
  }, timeoutMs)
  const done = new Promise<AgentReply>((resolve, reject) => {
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer)
      cleanup()
      reject(new Error(e.code === 'ENOENT' ? `${agent.name} isn't installed on this computer (no \`${c.cmd}\` command).` : e.message))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      cleanup()
      if (stopped) return reject(new Error(`${agent.name} took longer than ${Math.round(timeoutMs / 60000)} minutes and was stopped.`))
      try {
        const reply = agent.read(out, err, code, req)
        if (run && !ready.has(run)) {
          // Only riff-mcp with --url says hello; when it never did, the agent had no tools.
          // With the `riff` command it may simply not have needed the board, so only MCP-only agents get this.
          if (!reply.noTools && !riffBin && req.mcp!.args.includes('--url')) reply.noTools = noToolsNote(agent.name)
        }
        if (run) ready.delete(run)
        if (reply.noTools) reply.text = `${reply.noTools}\n\n${reply.text}`
        resolve(reply)
      } catch (e) {
        if (run) ready.delete(run)
        reject(e)
      }
    })
  })
  return {
    done,
    stop: () => {
      clearTimeout(timer)
      child.kill('SIGTERM')
    },
  }
}
