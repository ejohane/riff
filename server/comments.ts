/**
 * Answers comments on an open board. When the person asks (a thread turns
 * `waiting`), Riff takes a picture of the area, gathers the items there, and
 * starts the chosen agent's command line in the background. The reply goes
 * into the same thread, live in every open tab.
 *
 * With "An agent you have open" chosen, threads stay waiting for an agent that
 * is attached through the Riff tools (list_comments, reply_comment).
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Board } from '../src/core/board'
import { CommentStore, lastPersonMessage, type CommentThread } from '../src/comments/model'
import { commentContext, commentPrompt, contextSignature, followUpPrompt, type SentContext } from '../src/comments/prompt'
import { agentLabel, chosenAgent, riffMcpCommand, runAgent, type Agent, type Running } from './agents'

export interface RunnerHost {
  boardName: () => string
  /** This Riff's address, for the agent's board tools. */
  url: () => string
  /** A PNG (base64) of a region, taken by the open tab; rejects when no tab shows the board. */
  snapshot: (region: { x: number; y: number; w: number; h: number }) => Promise<string>
  log: (msg: string) => void
  /** The chat a panel is in, when that panel asked and the chat is still open. */
  session?: (via: string | undefined) => Agent | undefined
}

/** At most this many agents run at once, across all boards. */
const MAX_RUNNING = 3
let runningCount = 0
const queue: (() => void)[] = []
const slot = () =>
  new Promise<void>((r) => {
    if (runningCount < MAX_RUNNING) {
      runningCount++
      r()
    } else queue.push(() => (runningCount++, r()))
  })
const release = () => {
  runningCount--
  queue.shift()?.()
}

const pad = (b: { x: number; y: number; w: number; h: number }) => {
  const p = Math.max(b.w, b.h) * 0.12
  return { x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p }
}

const safe = (s: string) => encodeURIComponent(s).replace(/%/g, '_').slice(0, 80)

export class CommentRunner {
  readonly store: CommentStore
  private running = new Map<string, Running>()
  private stop: () => void
  private closed = false

  constructor(
    board: Board,
    private host: RunnerHost,
    private pick: () => Agent = chosenAgent,
  ) {
    this.store = new CommentStore(board)
    // A run that was cut short (Riff stopped mid-answer) is asked again.
    for (const t of this.store.all()) if (t.status === 'thinking') this.store.set(t.id, { status: 'waiting' })
    this.stop = this.store.onChange((ids) => {
      for (const id of ids) this.check(id)
    })
    for (const t of this.store.all()) this.check(t.id)
  }

  close() {
    this.closed = true
    this.stop()
    for (const r of this.running.values()) r.stop()
    this.running.clear()
  }

  private check(id: string) {
    const t = this.store.get(id)
    const run = this.running.get(id)
    // Stopped by the person, resolved or deleted while the agent was working: stop it.
    if (run && (!t || t.status !== 'thinking')) {
      this.running.delete(id)
      run.stop()
      return
    }
    if (t?.status === 'waiting' && !run && !this.closed) void this.answer(t)
  }

  private async answer(t: CommentThread) {
    const agent = this.host.session?.(t.via) ?? this.pick()
    if (agent.id === 'none') return
    // Claim the thread before anything slow, so a second change doesn't start a second run.
    const placeholder: Running = { done: Promise.resolve({ text: '' }), stop: () => {} }
    this.running.set(t.id, placeholder)
    this.store.set(t.id, { status: 'thinking', agent: agentLabel(agent), error: undefined })
    await slot()
    let current: Running = placeholder
    try {
      if (this.running.get(t.id) !== placeholder) return
      const cwd = join(process.env.RIFF_HOME ?? join(homedir(), '.riff'), 'comments', safe(this.host.boardName()), t.id)
      mkdirSync(cwd, { recursive: true })
      let image: string | null = 'area.png'
      try {
        // A comment on Riff's own interface has no part of the board to picture.
        if (t.anchor === 'ui') throw new Error('a comment on Riff itself')
        const png = await this.host.snapshot(pad(this.store.area(t)))
        writeFileSync(join(cwd, image), Buffer.from(png, 'base64'))
      } catch (e) {
        image = null
        rmSync(join(cwd, 'area.png'), { force: true })
        this.host.log(`comment ${t.id}: no picture (${(e as Error).message})`)
      }
      const fresh = this.store.get(t.id)
      if (!fresh || this.running.get(t.id) !== placeholder) return
      const mcp = agent.tools && !agent.run ? riffMcpCommand(this.host.url()) : null
      const tools = !!mcp || !!agent.run
      // The agent remembers this conversation: send only the new message and what changed.
      const stateFile = join(cwd, 'state.json')
      let saved: { agent?: string; session?: string; sent?: SentContext } = {}
      try {
        saved = JSON.parse(readFileSync(stateFile, 'utf8'))
      } catch {
        /* first answer in this thread */
      }
      const board = this.host.boardName()
      const resume = agent.resumes && saved.agent === agent.id && saved.session && saved.sent && fresh.messages.some((m) => m.who === 'agent') ? saved.session : null
      const prompt = resume ? followUpPrompt(this.store, fresh, board, saved.sent!, { image, tools }) : commentPrompt(this.store, fresh, board, { image, tools })
      const sent = contextSignature(commentContext(this.store, fresh, board))
      writeFileSync(join(cwd, 'prompt.txt'), prompt)
      const started = Date.now()
      this.host.log(`comment ${t.id}: asking ${agentLabel(agent)}${resume ? ' (follow-up)' : ''}`)
      const req = { prompt, say: lastPersonMessage(fresh)?.text, cwd, image, mcp, resume, sessionName: `riff-${t.id}` }
      current = runAgent(agent, req)
      this.running.set(t.id, current)
      let reply
      try {
        reply = await current.done
      } catch (e) {
        if (!resume || this.running.get(t.id) !== current) throw e
        // The agent lost the conversation: start it again with the full context.
        this.host.log(`comment ${t.id}: follow-up failed (${(e as Error).message}), sending everything again`)
        const prompt2 = commentPrompt(this.store, this.store.get(t.id) ?? fresh, board, { image, tools })
        writeFileSync(join(cwd, 'prompt.txt'), prompt2)
        current = runAgent(agent, { ...req, prompt: prompt2, resume: null })
        this.running.set(t.id, current)
        reply = await current.done
      }
      if (this.running.get(t.id) !== current) return
      this.running.delete(t.id)
      writeFileSync(stateFile, JSON.stringify({ agent: agent.id, session: reply.session, sent }))
      this.store.add(t.id, 'agent', reply.text, { by: agentLabel(agent) })
      this.host.log(`comment ${t.id}: ${agent.name} answered in ${((Date.now() - started) / 1000).toFixed(1)} s`)
    } catch (e) {
      if (this.running.get(t.id) !== current) return
      this.running.delete(t.id)
      this.store.set(t.id, { status: 'error', error: (e as Error).message })
      this.host.log(`comment ${t.id}: ${(e as Error).message}`)
    } finally {
      release()
    }
  }
}
