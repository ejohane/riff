/**
 * Riff as a canvas in the GitHub Copilot app: the real Riff, on your real
 * boards, in the panel beside the chat.
 *
 * Copilot starts this as an extension of a chat session (the small file
 * copilot-install.ts puts in ~/.copilot/extensions/riff loads it). It adds one
 * canvas, "riff":
 *
 * - opening it finds the Riff that is running, or brings one up in the
 *   background, and hands Copilot the address of this project's board;
 * - its actions are Riff's tools (tools.ts), all of them, run in that panel;
 * - what the person asks in the panel (a comment, the agent button) is put to
 *   the same chat session, and the answer goes back to Riff (sessions.ts).
 *
 * No MCP is involved, so it also works where that is turned off.
 *
 * stdout belongs to Copilot's protocol: nothing here may print to it.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { callRiff, type ToolResult } from './connect'
import { boardsDir, findRunning } from './host'
import type { SessionQuestion } from './sessions'
import { RIFF_GUIDE, toolManifest } from './tools'

const log = (m: string) => process.stderr.write(`[riff] ${m}\n`)
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

// ------------------------------------------------------------------ which board

/**
 * The project a folder belongs to, by name: the repository's folder, also from
 * a worktree of it (the Copilot app gives each session its own worktree).
 * Null when it isn't in a project.
 */
export const projectOf = (folder: string | undefined, home = homedir()): string | null => {
  if (!folder) return null
  const start = resolve(folder)
  for (let d = start; ; d = dirname(d)) {
    const git = join(d, '.git')
    if (existsSync(git)) {
      if (statSync(git).isFile()) {
        const at = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/m.exec(readFileSync(git, 'utf8'))
        if (at) return basename(resolve(d, at[1])) || null
      }
      return basename(d) || null
    }
    if (dirname(d) === d) break
  }
  // Not a repository: the folder itself, unless it is only where Copilot happened to start.
  if (start === resolve(home) || start === dirname(start) || start.includes(`${join(home, '.copilot')}`)) return null
  return basename(start)
}

// ------------------------------------------------------------------ a Riff to show

/** First port to try for a Riff brought up from here. `npm start` keeps 7717 for the person's own. */
const PORT = Number(process.env.RIFF_CANVAS_PORT ?? 7737)

export interface CanvasOptions {
  /** The node to run Riff with. Copilot runs extensions with its own program, which isn't one. */
  node?: string
}

const bringUp = async (opts: CanvasOptions, port = PORT) => {
  const script = join(dirname(fileURLToPath(import.meta.url)), 'riff.mjs')
  const node = opts.node && existsSync(opts.node) ? opts.node : 'node'
  const logs = join(process.env.RIFF_HOME ?? join(homedir(), '.riff'), 'logs')
  mkdirSync(logs, { recursive: true })
  const out = openSync(join(logs, 'background.log'), 'a')
  // Its own process: other chats and tabs use it too, so it outlives this chat.
  const child = spawn(node, [script, '--background', '--port', String(port)], { detached: true, stdio: ['ignore', out, out] })
  let failed: string | null = null
  child.on('error', (e) => (failed = e.message))
  child.on('exit', (code) => (failed ??= `it stopped (exit ${code})`))
  child.unref()
  for (let i = 0; i < 100 && !failed; i++) {
    await wait(100)
    const up = (await findRunning({ dir: boardsDir() }))[0]
    if (up) return up
  }
  throw new Error(`Riff couldn't start: ${failed ?? 'no answer after 10 seconds'}. Look in ${join(logs, 'background.log')}, or start it yourself with npm start in the riff folder.`)
}

let starting: ReturnType<typeof bringUp> | null = null
const aRiff = async (opts: CanvasOptions) => {
  const up = (await findRunning({ dir: boardsDir() }))[0]
  return up ?? (await (starting ??= bringUp(opts).finally(() => (starting = null))))
}

// ------------------------------------------------------------------ asking the chat

/** The parts of Copilot's session this uses (@github/copilot-sdk, provided by Copilot when it starts this). */
export interface ChatSession {
  sessionId: string
  send(m: { prompt: string; displayPrompt?: string; attachments?: { type: 'file'; path: string; displayName?: string }[] }): Promise<string>
  on(handler: (e: ChatEvent) => void): () => void
  abort(): Promise<void>
}
export interface ChatEvent {
  type: string
  agentId?: string
  data: any
}

/**
 * Put one message to the chat and wait for its answer. The chat may be busy
 * with something else first (the message then waits its turn), and it answers
 * in several steps: the answer is the last thing it says about this message.
 */
export const askChat = (session: ChatSession, m: Parameters<ChatSession['send']>[0]) => {
  let id: string | null = null
  let mine = false
  let said = ''
  let settle!: { ok: (s: string) => void; no: (e: Error) => void }
  const done = new Promise<string>((ok, no) => (settle = { ok, no }))
  const early: ChatEvent[] = []
  const see = (e: ChatEvent) => {
    // What sub-agents say is between them and the chat.
    if (e.agentId || e.data?.parentToolCallId) return
    switch (e.type) {
      case 'user.message':
        if (e.data.messageId === id) mine = true
        // The next message has its turn: this one has been answered.
        else if (mine && said && !e.data.source?.startsWith('skill-')) settle.ok(said)
        return
      case 'assistant.message':
        if (e.data.originatingMessageId ? e.data.originatingMessageId === id : mine) {
          mine = true
          if (e.data.content?.trim()) said = (e.data.chunkIndex ?? 0) > 0 ? said + e.data.content : e.data.content
        }
        return
      case 'session.error':
        if (mine || e.data?.originatingMessageId === id) settle.no(new Error(e.data?.message ?? 'Copilot ran into a problem.'))
        return
      case 'session.idle':
        if (!mine) return
        if (said) settle.ok(said)
        else settle.no(new Error(e.data?.aborted ? 'Stopped in the chat.' : 'Copilot finished without an answer.'))
    }
  }
  // Events can overtake the answer to send, which carries the message's id.
  const off = session.on((e) => (id === null ? early.push(e) : see(e)))
  void session.send(m).then(
    (x) => {
      id = x
      early.splice(0).forEach(see)
    },
    (e) => settle.no(e as Error),
  )
  void done.catch(() => {}).finally(off)
  return {
    done,
    /** Stop it if it is being answered now; if it is still waiting its turn, it is left alone. */
    stop: () => void (mine && session.abort().catch(() => {})),
  }
}

/** How this chat reaches the tools the question talks about. */
const actionsHelp = (instanceId: string) =>
  `The person asked this inside the Riff canvas that is open beside this chat (instanceId "${instanceId}"). The riff tools named here are that canvas's actions: ` +
  `call invoke_canvas_action with instanceId "${instanceId}", actionName (e.g. "apply_ops") and input; list_canvas_capabilities shows each one's input. ` +
  'Your final message is shown to them in Riff, where they asked.'

// ------------------------------------------------------------------ the canvas

/** What `@github/copilot-sdk/extension` gives an extension. */
export interface CopilotSdk {
  createCanvas(o: object): unknown
  joinSession(o: object): Promise<ChatSession>
  CanvasError: new (code: string, message: string) => Error
}

interface Panel {
  id: string
  instanceId: string
  board: string
  url: string
  closed: AbortController
}

/** Reads one JSON value per line from an answer that keeps coming. */
async function* lines(res: Response) {
  let buf = ''
  const dec = new TextDecoder()
  for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += dec.decode(c, { stream: true })
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i)
      buf = buf.slice(i + 1)
      if (line.trim()) yield JSON.parse(line)
    }
  }
}

/** Riff's tool answers as Copilot's: text, and pictures the model can look at. */
export const toCopilotResult = (r: ToolResult) => {
  const text = r.content.flatMap((c) => (c.type === 'text' ? [c.text] : [])).join('\n')
  const pics = r.content.flatMap((c) => (c.type === 'image' ? [{ type: 'image' as const, data: c.data, mimeType: c.mimeType }] : []))
  return { textResultForLlm: text, resultType: 'success' as const, ...(pics.length ? { binaryResultsForLlm: pics } : {}) }
}

export const startCanvas = async (sdk: CopilotSdk, opts: CanvasOptions = {}) => {
  let session: ChatSession
  const panels = new Map<string, Panel>()

  /** Stay attached to Riff while the panel is open, and take its questions to the chat. */
  const attach = async (p: Panel, first: () => void) => {
    const running = new Map<string, () => void>()
    const answer = (body: object) =>
      fetch(`${p.url}/riff/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch((e) => log(`couldn't hand back an answer: ${e.message}`))
    for (let tries = 0; !p.closed.signal.aborted; tries++) {
      try {
        const res = await fetch(`${p.url}/riff/session?id=${encodeURIComponent(p.id)}&name=Copilot&board=${encodeURIComponent(p.board)}`, { signal: p.closed.signal })
        if (!res.ok) throw new Error(`Riff answered ${res.status}`)
        for await (const m of lines(res)) {
          tries = 0
          if (m.t === 'attached') first()
          if (m.t === 'stop') running.get(m.req)?.()
          if (m.t !== 'ask') continue
          const q = m as SessionQuestion
          const run = askChat(session, {
            prompt: `${actionsHelp(p.instanceId)}\n\n${q.prompt}`,
            ...(q.say ? { displayPrompt: q.say } : {}),
            ...(q.image ? { attachments: [{ type: 'file' as const, path: q.image, displayName: 'What they see in Riff' }] } : {}),
          })
          running.set(q.req, run.stop)
          void run.done
            .then(
              (text) => answer({ req: q.req, text }),
              (e: Error) => answer({ req: q.req, error: e.message }),
            )
            .finally(() => running.delete(q.req))
        }
      } catch (e) {
        if (p.closed.signal.aborted) return
        // An older Riff, or one that has stopped: the panel works without this, or not at all.
        if (tries === 0) log(`not attached to ${p.url}: ${(e as Error).message}`)
        first()
      }
      await wait(Math.min(10_000, 500 * 2 ** Math.min(tries, 5)))
    }
  }

  const open = async (ctx: { instanceId: string; input?: any; session?: { workingDirectory?: string } }) => {
    const riff = await aRiff(opts)
    const id = `${session.sessionId}.${ctx.instanceId}`
    const was = panels.get(ctx.instanceId)
    let board: string | undefined = typeof ctx.input?.board === 'string' && ctx.input.board.trim() ? ctx.input.board.trim() : undefined
    board ??= was?.board ?? projectOf(ctx.session?.workingDirectory ?? process.cwd()) ?? undefined
    // Riff knows the board by its real name ("Riff" finds "riff") and, without one, the board used last.
    const known = await callRiff('open_board', board ? { board } : {}, { url: riff.url })
    if (known.isError) throw new sdk.CanvasError('riff', known.content.map((c) => ('text' in c ? c.text : '')).join(' '))
    const { board: name } = JSON.parse((known.content[0] as { text: string }).text) as { board: string }
    was?.closed.abort()
    const p: Panel = { id, instanceId: ctx.instanceId, board: name, url: riff.url, closed: new AbortController() }
    panels.set(ctx.instanceId, p)
    // Attached before the page loads, so the page finds its chat straight away.
    await new Promise<void>((ok) => void attach(p, ok))
    return { url: `${p.url}/?board=${encodeURIComponent(name)}&live=1&via=${encodeURIComponent(id)}`, title: `Riff: ${name}` }
  }

  const act = async (ctx: { instanceId: string; actionName: string; input?: any }) => {
    const p = panels.get(ctx.instanceId)
    if (!p) throw new sdk.CanvasError('not_open', 'This Riff canvas is not open. Open it again with open_canvas.')
    const r = await callRiff(ctx.actionName, (ctx.input ?? {}) as Record<string, unknown>, { url: p.url, via: p.id })
    if (r.isError) {
      const text = toCopilotResult(r).textResultForLlm
      throw new sdk.CanvasError('riff', /isn't running at/.test(text) ? 'The Riff this canvas shows has stopped. Open the canvas again with open_canvas: that finds or starts one.' : text)
    }
    return toCopilotResult(r)
  }

  const canvas = sdk.createCanvas({
    id: 'riff',
    displayName: 'Riff',
    description:
      'The person\'s whiteboard, live, shared with you: draw diagrams, write documents and notes, arrange and connect things, and see what they draw. Opens this project\'s board. Use it for diagrams, sketches, plans, design docs, brainstorming, or when they say "Riff" or "the board".',
    inputSchema: { type: 'object', properties: { board: { type: 'string', description: "Which board to open (made if it doesn't exist). Leave out for this project's own board." } } },
    actions: canvasActions().map((a) => ({ ...a, handler: act })),
    open,
    onClose: (ctx: { instanceId: string }) => {
      panels.get(ctx.instanceId)?.closed.abort()
      panels.delete(ctx.instanceId)
    },
  })
  session = await sdk.joinSession({ canvases: [canvas] })
  log('ready')
}

/** Every one of Riff's tools, except the one that gives out a link: here the board is already open. */
export const canvasActions = () =>
  toolManifest()
    .filter((t) => t.name !== 'open_board')
    .map((t) => ({
      name: t.name,
      description: t.name === 'get_view' ? `${t.description}\n\nAbout Riff: ${CANVAS_GUIDE}` : t.description,
      inputSchema: t.inputSchema,
    }))

/** RIFF_GUIDE, as it applies in a panel. */
const CANVAS_GUIDE =
  RIFF_GUIDE.replace(/These tools connect to[^.]*\. /, '').replace(/Tools use the board[^.]*\. /, '').replace(/If no browser tab[^.]*\. /, '') +
  ' These actions work on the board in this canvas. To show another board here, use use_app with open_board (or new_board and open: true).'
