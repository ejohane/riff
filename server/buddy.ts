/**
 * The agent's side of the conversation. You talk to the agent button;
 * Riff's local server hands what you said, with what you are looking at, to
 * your agent's own command line (Claude Code, Copilot, pi, or any command:
 * the same one that answers comments), and puts its answer back in the chat.
 *
 * The conversation belongs to you, not to a board: it follows you from board
 * to board and is kept in ~/.riff/buddy. Agents with the Riff tools can use
 * the whole app while they answer (use_app, point_at, get_screen and the board
 * tools); every tab shows the same conversation.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Board } from '../src/core/board'
import { summarize } from '../src/agent/boardTools'
import { LIBRARY_GUIDE } from '../src/agent/libraryTools'
import { itemBox } from '../src/core/board'
import { agentLabel, agentList, chosenAgent, riffMcpCommand, runAgent, type Agent, type AgentChoice, type Running } from './agents'

export type BuddyWho = 'person' | 'agent' | 'action' | 'error'
export interface BuddyMessage {
  id: string
  who: BuddyWho
  text: string
  at: number
  by?: string
}
export interface BuddyState {
  messages: BuddyMessage[]
  status: 'idle' | 'thinking' | 'waiting'
  agent?: string
  tools?: boolean
  /** Who can answer, for the picker: the current pick and every agent Riff knows. */
  agents?: AgentChoice
}

/** What the tab said about the moment you spoke. */
export interface AskContext {
  pointer?: { x: number; y: number } | null
  over?: string | null
  library?: boolean
  page?: string | null
  fullscreen?: boolean
  tool?: string
}

/** What the server knows about the board you are on. */
export interface AskWhere {
  boardName: string
  board: Board
  view: { visible: { x: number; y: number; w: number; h: number }; open?: { x: number; y: number; w: number; h: number }; zoom: number; focus: string | null; selection: string[] } | null
  /** A PNG (base64) of what you see, or rejects. */
  picture: () => Promise<string>
  /** Who answers, when that isn't the agent picked in Riff: the chat this panel is in. */
  agent?: Agent
}

export interface BuddyHost {
  url: () => string
  log: (msg: string) => void
  broadcast: (state: BuddyState) => void
}

const MAX_KEPT = 200
const home = () => join(process.env.RIFF_HOME ?? join(homedir(), '.riff'), 'buddy')

let nextId = 0
const id = () => `${Date.now().toString(36)}${(nextId++).toString(36)}`

export const BUDDY_INTRO =
  "You are the person's companion in Riff, an infinite canvas app where a person and an agent work on boards together. " +
  'Between tasks you rest as a small button in the bottom-right corner of the app; when you use the app your coral cursor comes out and goes to the spot, so they see what you do. ' +
  'They clicked that button (or pressed Cmd+J, or asked from the Cmd+K palette) and said something. Your reply shows in a small chat in that corner.'

const TOOLS_GUIDE = [
  'You can see and use everything in Riff that the person can, through the riff tools, in the tab they are looking at:',
  '- get_screen: what the app shows right now (board, what they are inside, selection, items in view, open panels, where their pointer is).',
  '- snapshot: a picture of the board. read_board / find_items: the items as data.',
  '- use_app: run any command the person can (zoom, go to, dive in and out, select, style, align, group, undo, pick a tool, draw or drag with the pointer, press keys, type, search, bookmarks, the library: open, make, rename boards). Your cursor flies to where each one happens, so they watch you do it.',
  '- apply_ops: change many items at once (fastest for building things). Your cursor goes to show what changed.',
  '- point_at: move your cursor to items or a spot with a word or two, to show them what you mean ("this one").',
  '- ' + LIBRARY_GUIDE,
  'Only do what they ask. When they ask about "this", "here" or "these", it is what they selected, what their pointer is over, or what is in view.',
].join('\n')

export class BuddyRunner {
  state: BuddyState = { messages: [], status: 'idle' }
  private session: { agent: string; id: string } | null = null
  private running: Running | null = null
  private runId = 0

  constructor(
    private host: BuddyHost,
    private pick: () => Agent = chosenAgent,
    private list: () => AgentChoice = agentList,
  ) {
    try {
      const saved = JSON.parse(readFileSync(join(home(), 'state.json'), 'utf8'))
      this.state.messages = Array.isArray(saved.messages) ? saved.messages.slice(-MAX_KEPT) : []
      this.session = saved.session ?? null
    } catch {
      /* first time */
    }
  }

  /** The state with who answers, for a tab that just connected. */
  snapshot(): BuddyState {
    let agent: Agent | null = null
    try {
      agent = this.pick()
    } catch {
      /* none */
    }
    let agents: AgentChoice | undefined
    try {
      agents = this.list()
    } catch {
      /* none */
    }
    // The label follows the current pick, not the last agent that answered.
    return { ...this.state, agent: agent ? agentLabel(agent) : this.state.agent, tools: agent ? agent.tools || agent.id === 'none' : undefined, agents }
  }

  /** Whether an agent is answering right now. */
  get busy() {
    return this.state.status === 'thinking'
  }

  /** The state for a panel inside a chat: that chat answers there, so there is nothing to pick. */
  snapshotFor(agent: Agent): BuddyState {
    return { ...this.state, agent: agent.name, tools: true }
  }

  /** Someone picked another agent: show it in every tab, and don't carry the old agent's conversation on. */
  agentChanged() {
    this.host.broadcast(this.snapshot())
  }

  private changed() {
    try {
      mkdirSync(home(), { recursive: true })
      writeFileSync(join(home(), 'state.json'), JSON.stringify({ messages: this.state.messages.slice(-MAX_KEPT), session: this.session }))
    } catch (e) {
      this.host.log(`buddy: couldn't save the conversation (${(e as Error).message})`)
    }
    this.host.broadcast(this.snapshot())
  }

  private add(who: BuddyWho, text: string, by?: string) {
    this.state.messages = [...this.state.messages, { id: id(), who, text, at: Date.now(), ...(by ? { by } : {}) }].slice(-MAX_KEPT)
  }

  /** Something the agent did in the app, shown in the conversation as it happens. */
  action(text: string) {
    if (this.state.status === 'idle') return
    this.add('action', text)
    this.changed()
  }

  reset() {
    this.stop()
    this.state = { messages: [], status: 'idle' }
    this.session = null
    this.changed()
  }

  stop() {
    this.runId++
    this.running?.stop()
    this.running = null
    if (this.state.status !== 'idle') {
      this.state.status = 'idle'
      this.add('action', 'Stopped.')
      this.changed()
    }
  }

  /** An attached agent (riff-mcp, "An agent you have open") answers. */
  reply(text: string, by = 'Agent') {
    this.add('agent', text, by)
    this.state.status = 'idle'
    this.changed()
  }

  async ask(text: string, ctx: AskContext, where: AskWhere) {
    const agent = where.agent ?? this.pick()
    const history = this.state.messages.filter((m) => m.who === 'person' || m.who === 'agent').slice(-12)
    this.add('person', text)
    this.state.agent = agentLabel(agent)
    this.state.status = agent.id === 'none' ? 'waiting' : 'thinking'
    this.changed()
    if (agent.id === 'none') return
    this.running?.stop()
    const run = ++this.runId
    const started = Date.now()
    try {
      const cwd = join(home(), 'work')
      mkdirSync(cwd, { recursive: true })
      let image: string | null = 'view.png'
      try {
        writeFileSync(join(cwd, image), Buffer.from(await where.picture(), 'base64'))
      } catch (e) {
        image = null
        rmSync(join(cwd, 'view.png'), { force: true })
        this.host.log(`buddy: no picture (${(e as Error).message})`)
      }
      if (run !== this.runId) return
      const mcp = agent.tools && !agent.run ? riffMcpCommand(this.host.url()) : null
      const tools = !!mcp || !!agent.run
      const resume = agent.resumes && this.session?.agent === agent.id ? this.session.id : null
      const prompt = buddyPrompt(text, ctx, where, { image, tools, history: resume ? [] : history, followUp: !!resume })
      writeFileSync(join(cwd, 'prompt.txt'), prompt)
      this.host.log(`buddy: asking ${agentLabel(agent)}${resume ? ' (carrying on)' : ''}`)
      const req = { prompt, say: text, cwd, image, mcp, resume, sessionName: 'riff-buddy' }
      this.running = runAgent(agent, req)
      let reply
      try {
        reply = await this.running.done
      } catch (e) {
        if (!resume || run !== this.runId) throw e
        // It lost the conversation: start again, with the recent messages.
        this.host.log(`buddy: carrying on failed (${(e as Error).message}), starting again`)
        const prompt2 = buddyPrompt(text, ctx, where, { image, tools, history, followUp: false })
        this.running = runAgent(agent, { ...req, prompt: prompt2, resume: null })
        reply = await this.running.done
      }
      if (run !== this.runId) return
      this.running = null
      if (reply.session) this.session = { agent: agent.id, id: reply.session }
      this.add('agent', reply.text, agentLabel(agent))
      this.state.status = 'idle'
      this.changed()
      this.host.log(`buddy: ${agent.name} answered in ${((Date.now() - started) / 1000).toFixed(1)} s`)
    } catch (e) {
      if (run !== this.runId) return
      this.running = null
      this.add('error', (e as Error).message)
      this.state.status = 'idle'
      this.changed()
      this.host.log(`buddy: ${(e as Error).message}`)
    }
  }
}

const r1 = (n: number) => Math.round(n * 10) / 10

/** The prompt: who it is, what it can do, what the person is looking at, and what they said. */
export const buddyPrompt = (
  text: string,
  ctx: AskContext,
  where: AskWhere,
  opts: { image: string | null; tools: boolean; history: BuddyMessage[]; followUp: boolean },
): string => {
  const { board, view, boardName } = where
  const lines: string[] = []
  if (!opts.followUp) {
    lines.push(BUDDY_INTRO)
    lines.push('')
    lines.push(opts.tools ? TOOLS_GUIDE : 'You can see what they see (below) but cannot change anything in Riff in this setup; say so if they ask you to.')
    lines.push('')
  } else lines.push('The person said something more to you, their companion cursor in Riff.')
  lines.push(`Right now they are on the board "${boardName}"${ctx.library ? ', with the library (all their boards) open over it' : ''}.`)
  const focus = view?.focus ? board.get(view.focus) : undefined
  if (focus) {
    const path = [...board.ancestors(focus.id)].reverse().concat(focus)
    lines.push(`They are inside: ${path.map((i) => `${i.type} "${title(i)}" (${i.id})`).join(' > ')}${ctx.page ? ', reading it as a page' : ''}${ctx.fullscreen ? ', full screen' : ''}.`)
    if (focus.type === 'board') lines.push(`Inside it, "${title(focus)}" is their whole board: what you create without a parent belongs to it and stays with it (it goes on forever; from outside it only shows what is within its frame). Use the same top-level coordinates as their view.`)
  }
  if (view) lines.push(`Their view (top-level board coordinates): ${JSON.stringify({ x: r1(view.visible.x), y: r1(view.visible.y), w: r1(view.visible.w), h: r1(view.visible.h) })}, zoom ${view.zoom}.${view.open ? ` Your chat covers part of it; the part they can see: ${JSON.stringify({ x: r1(view.open.x), y: r1(view.open.y), w: r1(view.open.w), h: r1(view.open.h) })}. Put anything you make there.` : ''}`)
  if (ctx.tool && ctx.tool !== 'select') lines.push(`Their tool: ${ctx.tool}.`)
  const sel = (view?.selection ?? []).map((i) => board.get(i)).filter(Boolean)
  if (sel.length) lines.push(`They have selected: ${JSON.stringify(sel.slice(0, 20).map((i) => summarize(board, i!)))}${sel.length > 20 ? ` and ${sel.length - 20} more` : ''}`)
  if (ctx.pointer) {
    const over = ctx.over ? board.get(ctx.over) : undefined
    lines.push(`Their pointer was at ${JSON.stringify(ctx.pointer)}${over ? `, over ${over.type} "${title(over)}" (${over.id})` : ''} when they spoke.`)
  }
  if (view) {
    const v = view.visible
    const level = view.focus ?? null
    const inView = board
      .all()
      .filter((i) => (i.parentId ?? null) === level && i.type !== 'ink')
      .filter((i) => {
        const b = itemBox(i)
        return b.x < v.x + v.w && b.x + b.w > v.x && b.y < v.y + v.h && b.y + b.h > v.y
      })
    lines.push(`In view${inView.length > 30 ? ` (30 of ${inView.length})` : ''}: ${JSON.stringify(inView.slice(0, 30).map((i) => summarize(board, i, { docText: false })))}`)
  }
  lines.push(opts.image ? `A picture of what they see is in the file ${opts.image}. Look at it first.` : 'No picture of their view is available right now.')
  if (opts.tools) lines.push(`Pass board "${boardName}" to the riff tools. Read anything else you need with them rather than guessing.`)
  lines.push('')
  if (opts.history.length) {
    lines.push('Your conversation so far:')
    for (const m of opts.history) lines.push(`${m.who === 'person' ? 'Person' : 'You'}: ${m.text}`)
    lines.push('')
  }
  lines.push('They said:')
  lines.push(text)
  lines.push('')
  lines.push(
    'Answer like a friend at their shoulder: a sentence or two, or a short list. Plain text; **bold**, `code` and - bullets are fine. ' +
      (opts.tools ? 'If they asked you to do something, do it with the tools first, then say briefly what you did.' : ''),
  )
  return lines.join('\n')
}

const title = (i: { type: string } & Record<string, any>): string => {
  const s = String(i.text ?? i.title ?? '').trim()
  return s.length > 50 ? s.slice(0, 47) + '…' : s || i.type
}
