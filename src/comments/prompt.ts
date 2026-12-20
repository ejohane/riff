import type { Board } from '../core/board'
import type { Box } from '../core/geom'
import { summarize } from '../agent/boardTools'
import { LIBRARY_GUIDE } from '../agent/libraryTools'
import { itemBox } from '../core/board'
import type { CommentStore, CommentThread } from './model'

/**
 * What the agent is told when it answers a comment: the conversation, what
 * the comment is pinned on, and the items in that part of the board as data.
 * A picture of the area goes alongside (see server/comments.ts).
 */

const r1 = (n: number) => Math.round(n * 10) / 10

/** A box in the coordinates of the item you were inside (world units at the top level). */
export const localBox = (board: Board, parentId: string | null, b: Box): Box => {
  const p = parentId ? board.get(parentId) : undefined
  if (!p) return { x: r1(b.x), y: r1(b.y), w: r1(b.w), h: r1(b.h) }
  const k = p.s ?? 1
  return { x: r1((b.x - p.x) / k), y: r1((b.y - p.y) / k), w: r1(b.w / k), h: r1(b.h / k) }
}

/**
 * How much of the board a comment sends. Never the whole board:
 *
 * 1. The target, in full: what the comment is pinned on, or every item in the
 *    region drawn, with document text. A picture of the same area goes alongside.
 * 2. The neighbourhood: items within about one target-width around it, and
 *    anything joined to the target by an arrow (and the item at the other end).
 * 3. An outline of the board it sits in: every item's kind and title, no detail,
 *    plus the path of nested boards above it.
 * 4. Everything else on demand: the agent has the board tools (read_board,
 *    find_items, snapshot) when its harness supports them.
 *
 * The board you are in is the outer edge; each part has a cap, nearest first.
 */
export const CONTEXT_LIMITS = { target: 40, near: 30, outline: 80 }

export interface CommentContext {
  board: string
  comment: string
  where: string
  /** Where the comment sits, inside nested boards: outermost first. */
  path: string[]
  /** In the coordinates of the item it was written inside (world units at the top level). */
  area: Box
  inside: string | null
  pinnedOn: Record<string, unknown> | null
  /** 1. What the comment is about, in full. */
  target: Record<string, unknown>[]
  /** 2. Around it and joined to it. */
  nearby: Record<string, unknown>[]
  /** 3. The rest of the board it sits in: kind and title only. */
  outline: { id: string; type: string; title: string }[]
  /** Items left out of each part by the caps. */
  more: { target: number; nearby: number; outline: number }
}

const center = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
const gap = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)))
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

export const commentContext = (store: CommentStore, t: CommentThread, boardName: string): CommentContext => {
  const { board } = store
  const area = store.area(t)
  const parent = t.parentId && board.has(t.parentId) ? t.parentId : null
  const local = localBox(board, parent, area)
  const item = store.item(t)
  // Everything in the board it sits in (any depth), and the arrows among them.
  const scope = parent ? new Set(board.withDescendants([parent])) : null
  const all = board.all().filter((i) => i.id !== parent && (!scope || scope.has(i.id)))
  const boxOf = new Map(all.map((i) => [i.id, itemBox(i)]))
  // 1. The target.
  const targetIds = new Set<string>()
  if (item) for (const id of board.withDescendants([item.id])) targetIds.add(id)
  else for (const i of all) if (overlaps(boxOf.get(i.id)!, area)) targetIds.add(i.id)
  // 2. Neighbours: joined by an arrow, or within one target-width, nearest first.
  const reach = Math.max(area.w, area.h)
  const joined = new Set<string>()
  // Item links (to or from the target) count as connections too.
  for (const i of all) {
    const to = i.link && !i.link.startsWith('bookmark:') ? i.link : null
    if (to && targetIds.has(i.id) && boxOf.has(to)) joined.add(to)
    if (to && targetIds.has(to)) joined.add(i.id)
  }
  for (const i of all) {
    if (i.type !== 'arrow') continue
    const ends = [i.startBind, i.endBind].filter(Boolean) as string[]
    if (targetIds.has(i.id) || ends.some((e) => targetIds.has(e))) {
      joined.add(i.id)
      for (const e of ends) joined.add(e)
    }
  }
  const dist = (id: string) => gap(boxOf.get(id) ?? area, area)
  const near = all
    .filter((i) => !targetIds.has(i.id) && (joined.has(i.id) || dist(i.id) <= reach))
    .sort((a, b) => Number(joined.has(b.id)) - Number(joined.has(a.id)) || dist(a.id) - dist(b.id))
  const targetList = all.filter((i) => targetIds.has(i.id)).sort((a, b) => a.z - b.z)
  // 3. Outline: the rest, nearest first, titles only.
  const shown = new Set([...targetIds, ...near.map((i) => i.id)])
  const c = center(area)
  const rest = all
    .filter((i) => !shown.has(i.id) && i.type !== 'ink' && i.type !== 'arrow')
    .sort((a, b) => {
      const ca = center(boxOf.get(a.id)!)
      const cb = center(boxOf.get(b.id)!)
      return Math.hypot(ca.x - c.x, ca.y - c.y) - Math.hypot(cb.x - c.x, cb.y - c.y)
    })
  const L = CONTEXT_LIMITS
  const path = parent ? [...board.ancestors(parent)].reverse().concat(board.get(parent)!).map((i) => label(i)) : []
  const where =
    t.anchor === 'ui' && t.ui
      ? `on Riff's own interface: "${t.ui.label}" in the ${t.ui.region} (change ~/.riff to answer it)`
      : t.anchor === 'item' && item ? `on a ${item.type}${label(item) !== item.type ? ` ("${label(item)}")` : ''}` : t.anchor === 'region' ? 'on an area they drew around' : 'on a spot'
  return {
    board: boardName,
    comment: t.id,
    where,
    path,
    area: local,
    inside: parent,
    pinnedOn: item ? summarize(board, item) : null,
    target: targetList.slice(0, L.target).map((i) => summarize(board, i)),
    nearby: near.slice(0, L.near).map((i) => summarize(board, i, { docText: false })),
    outline: rest.slice(0, L.outline).map((i) => ({ id: i.id, type: i.type, title: label(i) })),
    more: { target: Math.max(0, targetList.length - L.target), nearby: Math.max(0, near.length - L.near), outline: Math.max(0, rest.length - L.outline) },
  }
}

const label = (i: { type: string } & Record<string, any>): string => {
  const s = String(i.text ?? i.title ?? i.name ?? '').trim()
  return s.length > 60 ? s.slice(0, 57) + '…' : s || i.type
}

export interface PromptOptions {
  /** File name of the picture of the area, if there is one (relative to the agent's working folder). */
  image?: string | null
  /** True when the agent has the Riff tools and may change the board. */
  tools?: boolean
}

/** What Riff's own interface can be changed with: the ~/.riff folder. */
const MOLD_HELP =
  "Riff is changed through the person's ~/.riff folder, applied live without a reload: settings.json (theme, colors, toolbar side, defaults for new items, shortcuts, disabled extensions), " +
  'style.css (CSS on top of Riff: hide, move, resize or restyle any part; every part has a class or data-testid), and extensions/<name>.ts|js (commands with keys, ' +
  'toolbar buttons via addCommand({ button }), item types, addStyle). Riff\'s source code is not yours to change here.'

/** A comment on Riff's own interface: the agent changes ~/.riff, not the board. */
export const uiPrompt = (t: CommentThread, opts: PromptOptions = {}): string => {
  const ui = t.ui!
  const history = t.messages.slice(0, -1)
  const last = t.messages[t.messages.length - 1]
  const lines: string[] = []
  lines.push(
    `You are the agent in Riff, an infinite canvas app. The person left a comment on Riff's own interface, not on their board: ` +
      `on "${ui.label}" in the ${ui.region}. They want Riff itself to work or look differently. Answer it; your reply shows in the comment thread next to that part of Riff.`,
  )
  lines.push('')
  lines.push(MOLD_HELP)
  lines.push(`What they pointed at: selector ${ui.selector}; its HTML: ${ui.html}`)
  lines.push('')
  if (history.length) {
    lines.push('The conversation in this comment so far:')
    for (const m of history) lines.push(`${m.who === 'person' ? 'Person' : 'You'}: ${m.text}`)
    lines.push('')
  }
  lines.push(`The person's ${history.length ? 'latest ' : ''}comment:`)
  lines.push(last?.text ?? '')
  lines.push('')
  lines.push(
    opts.tools
      ? 'Make the change with the riff tools: read_riff_folder (read README.md there before your first change), then write_riff_file with a short note. ' +
          "Its answer says whether Riff applied the file and any error; fix and write again until it works. Keep what is already in a file: write the whole file with your change in it. " +
          'Then reply in a sentence or two saying what you changed and that it can be undone from Settings history. Plain text; **bold** and `code` are fine.'
      : 'You cannot change files from here, so reply in a few sentences with exactly what to put in which ~/.riff file.',
  )
  return lines.join('\n')
}

/** The whole prompt for the agent, as plain text. */
export const commentPrompt = (store: CommentStore, t: CommentThread, boardName: string, opts: PromptOptions = {}): string => {
  if (t.anchor === 'ui' && t.ui) return uiPrompt(t, opts)
  const ctx = commentContext(store, t, boardName)
  const history = t.messages.slice(0, -1)
  const last = t.messages[t.messages.length - 1]
  const lines: string[] = []
  lines.push(
    `You are the agent in Riff, an infinite canvas app where a person and an agent work on boards together. ` +
      `The person left a comment ${ctx.where} on their board "${boardName}"` +
      (ctx.path.length ? `, inside ${ctx.path.map((p) => `"${p}"`).join(' > ')}` : '') +
      `. Answer it. Your reply is shown in the comment thread on the board, next to what they pointed at.`,
  )
  lines.push('')
  if (opts.image) lines.push(`A picture of that part of the board is in the file ${opts.image}. Look at it before you answer.`)
  else lines.push('No picture of the area is available right now; go by the items below.')
  lines.push('')
  lines.push(`The area the comment is about (${ctx.inside ? `in the coordinates of item ${ctx.inside}` : 'in board coordinates'}): ${JSON.stringify(ctx.area)}`)
  if (ctx.pinnedOn) lines.push(`The comment is pinned on this item: ${JSON.stringify(ctx.pinnedOn)}`)
  const more = (n: number) => (n ? ` (${n} more not listed)` : '')
  lines.push(`What the comment is about, in full${more(ctx.more.target)}: ${JSON.stringify(ctx.target)}`)
  lines.push(`Nearby and connected items${more(ctx.more.nearby)}: ${JSON.stringify(ctx.nearby)}`)
  lines.push(`The rest of ${ctx.inside ? 'this nested board' : 'the board'}, titles only${more(ctx.more.outline)}: ${JSON.stringify(ctx.outline)}`)
  if (opts.tools) lines.push('Read anything else you need with the riff tools (read_board, find_items, snapshot) rather than guessing. ' + LIBRARY_GUIDE)
  lines.push('')
  if (history.length) {
    lines.push('The conversation in this comment so far:')
    for (const m of history) lines.push(`${m.who === 'person' ? 'Person' : 'You'}: ${m.text}`)
    lines.push('')
  }
  lines.push(`The person's ${history.length ? 'latest ' : ''}comment:`)
  lines.push(last?.text ?? '')
  lines.push('')
  lines.push(
    'Reply in a few short sentences or a short list, as you would in a comment. Plain text; **bold**, `code` and - bullets are fine. Do not repeat their question back.' +
      (opts.tools
        ? ` If they ask you to change the board, use the riff tools (pass board "${boardName}"${ctx.inside ? ` and work inside item ${ctx.inside}` : ''}), then say in your reply what you changed. Otherwise do not change the board.`
        : ''),
  )
  return lines.join('\n')
}

/** What was sent, item by item, so a follow-up can send only what changed. */
export type SentContext = Record<string, string>

export const contextSignature = (ctx: CommentContext): SentContext => {
  const out: SentContext = {}
  for (const i of ctx.target) out[String(i.id)] = 'T' + JSON.stringify(i)
  for (const i of ctx.nearby) out[String(i.id)] = 'N' + JSON.stringify(i)
  for (const i of ctx.outline) out[i.id] = 'O' + JSON.stringify(i)
  return out
}

/**
 * A follow-up in a conversation the agent still has: the new message, a new
 * picture, and only the items that changed since its last answer.
 */
export const followUpPrompt = (store: CommentStore, t: CommentThread, boardName: string, sent: SentContext, opts: PromptOptions = {}): string => {
  if (t.anchor === 'ui' && t.ui) {
    const since = [...t.messages].reverse().findIndex((m) => m.who === 'agent')
    const fresh = since < 0 ? t.messages.slice(-1) : t.messages.slice(t.messages.length - since)
    return [`The person answered in the same comment on Riff's ${t.ui.region} ("${t.ui.label}"):`, ...fresh.map((m) => m.text), '', 'Change ~/.riff again if they asked, then reply short, as before.'].join('\n')
  }
  const ctx = commentContext(store, t, boardName)
  const now = contextSignature(ctx)
  const full = new Map<string, Record<string, unknown>>()
  for (const i of [...ctx.target, ...ctx.nearby]) full.set(String(i.id), i)
  for (const i of ctx.outline) full.set(i.id, i)
  const added: unknown[] = []
  const changed: unknown[] = []
  const removed: string[] = []
  for (const [id, sig] of Object.entries(now)) {
    if (!(id in sent)) added.push(full.get(id))
    else if (sent[id] !== sig) changed.push(full.get(id))
  }
  for (const id of Object.keys(sent)) if (!(id in now)) removed.push(id)
  const since = [...t.messages].reverse().findIndex((m) => m.who === 'agent')
  const fresh = since < 0 ? t.messages.slice(-1) : t.messages.slice(t.messages.length - since)
  const lines: string[] = []
  lines.push(`The person answered in the same comment on board "${boardName}":`)
  for (const m of fresh) lines.push(m.text)
  lines.push('')
  if (opts.image) lines.push(`A new picture of the area is in ${opts.image}.`)
  if (!added.length && !changed.length && !removed.length) lines.push('Nothing in that part of the board changed since your last answer.')
  else {
    lines.push('What changed on the board since your last answer:')
    if (added.length) lines.push(`New or now nearby: ${JSON.stringify(added)}`)
    if (changed.length) lines.push(`Changed (as they are now): ${JSON.stringify(changed)}`)
    if (removed.length) lines.push(`Gone or no longer nearby (ids): ${JSON.stringify(removed)}`)
  }
  lines.push('')
  lines.push('Reply to them in the thread, short, as before.')
  return lines.join('\n')
}
