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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type AgentId = 'claude' | 'copilot' | 'pi' | 'command' | 'none'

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
  /** A stable name for this comment's conversation, for agents that let us pick one. */
  sessionName?: string
}

export interface AgentReply {
  text: string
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
  /** Whether it can carry a conversation on, so follow-ups send only what changed. */
  resumes: boolean
  /** How to call it. The prompt goes on stdin when `stdin` is set. */
  call(req: AgentRequest): { cmd: string; args: string[]; stdin?: string; shell?: boolean; env?: Record<string, string> }
  /** The reply text from what it printed. Throws with a readable message when it failed. */
  read(stdout: string, stderr: string, code: number | null, req: AgentRequest): AgentReply
  /** After a failure: another way to ask once more (e.g. for an older version), or null to give up. */
  retry?(err: Error, req: AgentRequest): AgentRequest | null
}

const mcpJson = (req: AgentRequest) => JSON.stringify({ mcpServers: { riff: { type: 'stdio', command: req.mcp!.command, args: req.mcp!.args } } })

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
      ],
      stdin: req.prompt,
    }),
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
    resumes: false,
    // Programmatic mode: https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference
    call: (req) => ({
      cmd: 'copilot',
      args: [
        '-p',
        req.prompt,
        '-s',
        ...(req.image ? ['--attachment', join(req.cwd, req.image)] : []),
        ...(req.mcp ? ['--additional-mcp-config', mcpJson(req), '--allow-tool', 'riff'] : []),
      ],
    }),
    read: (o, e, c) => {
      try {
        return plain('GitHub Copilot')(o, e, c)
      } catch (err) {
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
    call: (req) => ({ cmd: 'pi', args: ['--print', '--session-id', req.resume ?? req.sessionName ?? 'riff', '--tools', 'read', ...(req.image ? [`@${req.image}`] : []), '--', req.prompt] }),
    read: (o, e, c, req) => ({ ...plain('pi')(o, e, c), session: req.resume ?? req.sessionName }),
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
      env: { RIFF_COMMENT_IMAGE: req.image ? join(req.cwd, req.image) : '', RIFF_RESUME: req.resume ?? '', RIFF_SESSION: req.sessionName ?? '', ...(req.mcp ? { RIFF_MCP: JSON.stringify(req.mcp) } : {}) },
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

/** Whether a program is on PATH. */
export const onPath = (bin: string, path = process.env.PATH ?? '') => {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  return path.split(delimiter).some((d) => d && exts.some((x) => existsSync(join(d, bin + x))))
}

export const available = (a: Agent) => (a.id === 'none' ? true : a.id === 'command' ? !!process.env.RIFF_AGENT_COMMAND : !!a.bin && onPath(a.bin))

const riffHome = () => process.env.RIFF_HOME ?? join(homedir(), '.riff')
const settingsFile = () => join(riffHome(), 'agent.json')

/**
 * Which agent answers comments: the one picked in Riff, else RIFF_AGENT, else
 * the first one installed (Claude Code, then Copilot, then pi), else none.
 */
export const chosenAgent = (): Agent => {
  try {
    const a = agentById(JSON.parse(readFileSync(settingsFile(), 'utf8')).agent)
    if (a && available(a)) return a
  } catch {
    /* not picked yet */
  }
  const env = process.env.RIFF_AGENT && agentById(process.env.RIFF_AGENT)
  if (env && available(env)) return env
  return AGENTS.find((a) => a.id !== 'none' && available(a)) ?? agentById('none')!
}

export const chooseAgent = (id: string) => {
  const a = agentById(id)
  if (!a) throw new Error(`Unknown agent "${id}".`)
  if (!available(a)) throw new Error(`${a.name} isn't installed on this computer.`)
  mkdirSync(riffHome(), { recursive: true })
  writeFileSync(settingsFile(), JSON.stringify({ agent: a.id }))
  return a
}

export interface AgentChoice {
  current: AgentId
  agents: { id: AgentId; name: string; available: boolean }[]
}

export const agentList = (): AgentChoice => {
  const cur = chosenAgent()
  return { current: cur.id, agents: AGENTS.filter((a) => a.id !== 'command' || available(a)).map((a) => ({ id: a.id, name: a.name, available: available(a) })) }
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

export interface Running {
  done: Promise<AgentReply>
  stop: () => void
}

/**
 * Start an agent. `done` resolves with its reply, or rejects with a readable error.
 * When it fails and the agent knows another way to ask (`retry`), it asks once more that way.
 */
export const runAgent = (agent: Agent, req: AgentRequest, timeoutMs = 5 * 60_000): Running => {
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

const runOnce = (agent: Agent, req: AgentRequest, timeoutMs: number): Running => {
  const c = agent.call(req)
  const child = spawn(c.cmd, c.args, { cwd: req.cwd, shell: c.shell ?? false, env: { ...process.env, ...c.env }, stdio: ['pipe', 'pipe', 'pipe'] })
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
      reject(new Error(e.code === 'ENOENT' ? `${agent.name} isn't installed on this computer (no \`${c.cmd}\` command).` : e.message))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (stopped) return reject(new Error(`${agent.name} took longer than ${Math.round(timeoutMs / 60000)} minutes and was stopped.`))
      try {
        resolve(agent.read(out, err, code, req))
      } catch (e) {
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
