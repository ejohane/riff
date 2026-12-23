import * as Y from 'yjs'
import type { Board, Item } from '../core/board'
import { itemBox } from '../core/board'
import type { Box, Vec } from '../core/geom'

/**
 * Comments on a board. A comment thread is pinned to an item, a region you
 * drew, or a spot, at any depth (inside nested boards too). You write, the
 * agent answers in the same thread, and the conversation carries on there.
 *
 * Threads live in the board's Yjs document under `comments`, next to the
 * items but not among them: they sync and save with the board, every tab and
 * agent sees the same threads, and they never get selected, moved or undone
 * as if they were drawings.
 *
 * Asking the agent is a state on the thread: the page sets `waiting`, and
 * whoever answers (Riff's local server running Claude Code, Copilot or pi, or
 * an agent attached through the Riff tools) sets `thinking` and then replies.
 */

export type CommentAnchor = 'item' | 'region' | 'spot' | 'ui'

/** A comment on Riff's own interface (a button, a bar), not on the board. */
export interface UiTarget {
  /** The part of Riff, e.g. "Toolbar". */
  region: string
  /** The thing itself, e.g. "Pen (P)". */
  label: string
  /** A CSS selector that finds it again, e.g. [data-testid="tool-draw"]. */
  selector: string
  /** Its HTML, shortened, for the agent. */
  html: string
}
export type CommentStatus = 'idle' | 'waiting' | 'thinking' | 'error'
export type CommentAuthor = 'person' | 'agent'

export interface CommentMessage {
  id: string
  who: CommentAuthor
  text: string
  at: number
  /** Which agent wrote it, e.g. "Claude Code". */
  by?: string
}

export interface CommentThread {
  id: string
  anchor: CommentAnchor
  /** Where the pin sits, in world units (follows the item for item comments). */
  x: number
  y: number
  /** For item comments: the item, and where on it the pin sits (0..1 of its width and height). */
  itemId?: string
  fx?: number
  fy?: number
  /** The part of the board the comment is about, in world units. */
  area: Box
  /** The item you were dived into when you wrote it (null at the top level). */
  parentId: string | null
  /** For comments on Riff's own interface. */
  ui?: UiTarget
  status: CommentStatus
  error?: string
  /** Who is answering right now, e.g. "Claude Code". */
  agent?: string
  resolved?: boolean
  /** The panel it was asked in, when Riff is inside another app's chat: that chat answers (server/sessions.ts). */
  via?: string
  createdAt: number
  messages: CommentMessage[]
}

/** Origin for comment edits, so they never count as board edits by the person or the agent. */
export const COMMENT_ORIGIN = 'riff-comments'

const randomId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('')
}

const SCALARS = ['anchor', 'x', 'y', 'itemId', 'fx', 'fy', 'area', 'parentId', 'ui', 'status', 'error', 'agent', 'resolved', 'via', 'createdAt'] as const

export interface NewComment {
  anchor: CommentAnchor
  x: number
  y: number
  itemId?: string
  area: Box
  parentId?: string | null
  ui?: UiTarget
  text: string
  /** Ask the agent straight away (default true). */
  ask?: boolean
}

export class CommentStore {
  readonly map: Y.Map<Y.Map<unknown>>
  private cache = new Map<string, CommentThread>()
  private listeners = new Set<(ids: Set<string>) => void>()
  /** Set in a panel inside another app's chat, so what is asked here goes to that chat. */
  via: string | null = null

  constructor(readonly board: Board) {
    this.map = board.doc.getMap('comments')
    this.map.observeDeep((events) => {
      const ids = new Set<string>()
      for (const e of events) {
        if (e.target === this.map) for (const k of e.changes.keys.keys()) ids.add(k)
        else ids.add(e.path[0] as string)
      }
      for (const id of ids) this.cache.delete(id)
      for (const l of this.listeners) l(ids)
    })
  }

  onChange(fn: (ids: Set<string>) => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private transact(fn: () => void) {
    this.board.doc.transact(fn, COMMENT_ORIGIN)
  }

  get(id: string): CommentThread | undefined {
    const hit = this.cache.get(id)
    if (hit) return hit
    const m = this.map.get(id)
    if (!m) return undefined
    const t: any = { id, messages: (m.get('messages') as Y.Array<CommentMessage> | undefined)?.toArray() ?? [] }
    for (const k of SCALARS) if (m.has(k)) t[k] = m.get(k)
    t.parentId ??= null
    t.status ??= 'idle'
    const thread = t as CommentThread
    this.cache.set(id, thread)
    return thread
  }

  all(): CommentThread[] {
    return [...this.map.keys()].map((id) => this.get(id)!).sort((a, b) => a.createdAt - b.createdAt)
  }

  get size() {
    return this.map.size
  }

  create(input: NewComment): string {
    const id = randomId()
    const item = input.itemId ? this.board.get(input.itemId) : undefined
    this.transact(() => {
      const m = new Y.Map<unknown>()
      m.set('anchor', input.anchor)
      m.set('x', input.x)
      m.set('y', input.y)
      if (item) {
        m.set('itemId', item.id)
        m.set('fx', item.w ? (input.x - item.x) / item.w : 0)
        m.set('fy', item.h ? (input.y - item.y) / item.h : 0)
      }
      m.set('area', input.area)
      m.set('parentId', input.parentId ?? null)
      if (input.ui) m.set('ui', input.ui)
      m.set('status', input.ask === false ? 'idle' : 'waiting')
      if (this.via) m.set('via', this.via)
      m.set('createdAt', Date.now())
      const msgs = new Y.Array<CommentMessage>()
      msgs.push([{ id: randomId(), who: 'person', text: input.text, at: Date.now() }])
      m.set('messages', msgs)
      this.map.set(id, m)
    })
    return id
  }

  /** Add a message. A person's message asks the agent (unless ask is false); an agent's reply ends the wait. */
  add(id: string, who: CommentAuthor, text: string, opts: { by?: string; ask?: boolean } = {}) {
    const m = this.map.get(id)
    if (!m) throw new Error(`No comment with id "${id}".`)
    this.transact(() => {
      const msg: CommentMessage = { id: randomId(), who, text, at: Date.now() }
      if (opts.by) msg.by = opts.by
      ;(m.get('messages') as Y.Array<CommentMessage>).push([msg])
      if (who === 'person') {
        this.markVia(m)
        if (opts.ask !== false) m.set('status', 'waiting')
        m.delete('error')
        if (m.get('resolved')) m.set('resolved', false)
      } else {
        m.set('status', 'idle')
        m.delete('error')
        if (opts.by) m.set('agent', opts.by)
      }
    })
  }

  set(id: string, patch: Partial<Pick<CommentThread, 'status' | 'error' | 'agent' | 'resolved'>>) {
    const m = this.map.get(id)
    if (!m) return
    this.transact(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) m.delete(k)
        else if (m.get(k) !== v) m.set(k, v)
      }
    })
  }

  /** Whoever asks last decides who answers. */
  private markVia(m: Y.Map<unknown>) {
    if (this.via) m.set('via', this.via)
    else if (m.has('via')) m.delete('via')
  }

  /** Ask the agent again (after an error or a stop). */
  ask(id: string) {
    const m = this.map.get(id)
    if (m) this.transact(() => this.markVia(m))
    this.set(id, { status: 'waiting', error: undefined })
  }

  delete(id: string) {
    this.transact(() => this.map.delete(id))
  }

  /** Where the pin is now: on its item, wherever that item has moved. */
  pin(t: CommentThread): Vec {
    const it = t.itemId ? this.board.get(t.itemId) : undefined
    if (it && t.fx !== undefined && t.fy !== undefined) return { x: it.x + t.fx * it.w, y: it.y + t.fy * it.h }
    return { x: t.x, y: t.y }
  }

  /** The area the comment is about now: an item comment covers its item wherever it is. */
  area(t: CommentThread): Box {
    const it = t.itemId ? this.board.get(t.itemId) : undefined
    return it ? itemBox(it) : t.area
  }

  /** The item a comment is pinned on, if it still exists. */
  item(t: CommentThread): Item | undefined {
    return t.itemId ? this.board.get(t.itemId) : undefined
  }
}

/** The person's latest message and everything before it. */
export const lastPersonMessage = (t: CommentThread) => [...t.messages].reverse().find((m) => m.who === 'person')
