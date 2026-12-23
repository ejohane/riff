/**
 * Riff shown inside another app's chat (today: the canvas panel of the GitHub
 * Copilot app). The program behind the panel (copilot.ts) attaches here for as
 * long as the panel is open. That ties the two sides together:
 *
 * - tools the chat's agent calls carry the panel's id, so they mean the board
 *   in that panel, wherever else Riff is open (see `via` in host.ts);
 * - what the person asks in the panel (a comment, the agent button) goes to
 *   that same chat, and its answer comes back to Riff.
 *
 * Attaching is GET /riff/session?id=&name=&board=, an answer that never ends:
 * one JSON line per question. Answers come back as POST /riff/session. Both
 * are for programs on this computer only, like /riff/tool.
 */
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import type { Agent, AgentReply, Running } from './agents'

export interface SessionQuestion {
  t: 'ask'
  req: string
  /** Everything the agent needs to know. */
  prompt: string
  /** What the person typed, to show in the chat instead of the whole prompt. */
  say?: string
  /** A picture of what it is about: a file on this computer. */
  image?: string
}

interface Attached {
  id: string
  name: string
  /** The board the panel was opened on; its page says when it moves to another. */
  board: string
  out: ServerResponse
}

/** Long: the person may have to approve something in the chat first. */
const ANSWER_MS = 20 * 60_000
const PING_MS = 15_000

export class Sessions {
  private attached = new Map<string, Attached>()
  private asked = new Map<string, { id: string; resolve: (r: AgentReply) => void; reject: (e: Error) => void }>()
  private seq = 0

  constructor(private changed: () => void = () => {}) {}

  get size() {
    return this.attached.size
  }

  get(id: string | null | undefined) {
    return id ? this.attached.get(id) : undefined
  }

  boards() {
    return [...this.attached.values()].map((a) => a.board)
  }

  attach(res: ServerResponse, a: { id: string; name: string; board: string }) {
    // The same panel attaching again (its program restarted): the newer one counts.
    this.attached.get(a.id)?.out.end()
    const me: Attached = { ...a, out: res }
    this.attached.set(a.id, me)
    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' })
    res.write('{"t":"attached"}\n')
    const ping = setInterval(() => res.write('{"t":"ping"}\n'), PING_MS)
    res.on('close', () => {
      clearInterval(ping)
      if (this.attached.get(a.id) !== me) return
      this.attached.delete(a.id)
      for (const [req, q] of this.asked)
        if (q.id === a.id) {
          this.asked.delete(req)
          q.reject(new Error(`The ${a.name} chat this panel belongs to was closed. Ask again to have another agent answer.`))
        }
      this.changed()
    })
    this.changed()
  }

  /** The chat's answer to a question. False when nobody is waiting for it any more. */
  answer(msg: { req?: unknown; text?: unknown; error?: unknown }): boolean {
    const q = this.asked.get(String(msg.req))
    if (!q) return false
    this.asked.delete(String(msg.req))
    const text = String(msg.text ?? '').trim()
    if (msg.error) q.reject(new Error(String(msg.error)))
    else if (!text) q.reject(new Error('The chat finished without an answer.'))
    else q.resolve({ text, session: q.id })
    return true
  }

  /** The chat as an agent Riff can ask, like the ones it starts itself. Undefined when it isn't attached. */
  agent(id: string | null | undefined): Agent | undefined {
    const a = this.get(id)
    if (!a) return undefined
    const never = () => {
      throw new Error('This agent is a chat that is already open.')
    }
    return {
      id: `session:${a.id}`,
      name: a.name,
      tools: true,
      resumes: true,
      call: never,
      read: never,
      run: (r) => this.ask(a.id, { prompt: r.prompt, ...(r.say ? { say: r.say } : {}), ...(r.image ? { image: join(r.cwd, r.image) } : {}) }),
    }
  }

  private ask(id: string, q: Omit<SessionQuestion, 't' | 'req'>): Running {
    const req = String(++this.seq)
    const a = this.get(id)
    let timer: NodeJS.Timeout | undefined
    const done = new Promise<AgentReply>((resolve, reject) => {
      if (!a) return reject(new Error('That chat is closed.'))
      this.asked.set(req, { id, resolve, reject })
      timer = setTimeout(() => {
        this.asked.delete(req)
        reject(new Error(`${a.name} hasn't answered in ${ANSWER_MS / 60_000} minutes. Look at the chat: it may be waiting for you.`))
      }, ANSWER_MS)
      a.out.write(JSON.stringify({ t: 'ask', req, ...q } satisfies SessionQuestion) + '\n')
    }).finally(() => clearTimeout(timer))
    return {
      done,
      stop: () => {
        const q = this.asked.get(req)
        if (!q) return
        this.asked.delete(req)
        this.get(id)?.out.write(JSON.stringify({ t: 'stop', req }) + '\n')
        q.reject(new Error('Stopped.'))
      },
    }
  }

  close() {
    for (const a of this.attached.values()) a.out.end()
  }
}
