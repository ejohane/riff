import { checkFields, mergeFields, type FieldValue } from '../core/fields'
import { hasFields } from '../apps/things'
import type { Board, Item, NewItem } from '../core/board'
import { isCustomType, itemTypeNamed } from '../core/itemTypes'
import { itemBox, LEGACY_BOARD_TYPE } from '../core/board'
import { boxIntersects, boxUnion, type Box, type Vec } from '../core/geom'
import { resolveEmbed } from '../core/embeds'
import { bareUnfurl } from '../core/unfurl'
import { defaultBend, type BindTarget } from '../core/arrows'
import { describeAnchor, readAnchor, SIDES } from '../core/attach'
import { movePatches } from '../core/transform'
import { SHAPE_KINDS, type ShapeKind } from '../core/shapes'
import { normalizeInk } from '../render/ink'
import { appendDocMarkdown, docMarkdown, setDocMarkdown } from './docText'

/**
 * The board as an agent sees it and changes it. Pure functions over a Board:
 * no DOM, so they run in the local server, in a host's iframe, or (later) next
 * to a model built into Riff. Every caller gets the same abilities.
 *
 * Coordinates: on the top level they are world units. Inside a nested board,
 * document or embed they are that item's own units: (0, 0) is its top-left
 * corner and one unit is one of its content pixels. So a board nested ten
 * levels deep reads and writes like the top level.
 */

export { AGENT_ORIGIN } from './origin'
import { AGENT_ORIGIN } from './origin'
import { fromMarkdown, isFormatted, isLink, plainOf, runsOf, storedRuns, toMarkdown, type TextRun } from '../core/richText'

export const NAMED_COLORS: Record<string, string> = {
  black: '#1d1d1f',
  red: '#e5484d',
  blue: '#0b7cff',
  green: '#2fa84f',
  orange: '#f5a524',
  purple: '#8e4ec6',
  grey: '#8a8a8e',
  gray: '#8a8a8e',
  white: '#ffffff',
}
export const NOTE_COLORS: Record<string, string> = { yellow: '#fff3a3', pink: '#ffd6e0', green: '#c9f2d6', blue: '#cfe4ff' }

const KINDS = new Set(SHAPE_KINDS.map((k) => k.kind))
const HEADS = new Set(['none', 'arrow', 'triangle', 'dot', 'bar', 'diamond'])
const ROUTES = new Set(['straight', 'curve', 'elbow'])
const DASHES = new Set(['solid', 'dashed', 'dotted'])
const FILLS = new Set(['none', 'tint', 'solid'])

const r1 = (n: number) => Math.round(n * 10) / 10

// ---------------------------------------------------------------- scopes

interface Space {
  ox: number
  oy: number
  k: number
}
const WORLD: Space = { ox: 0, oy: 0, k: 1 }

/** The coordinate space inside an item (or the world for null). */
const spaceOf = (board: Board, id: string | null | undefined): Space => {
  if (!id) return WORLD
  const p = board.get(id)
  if (!p) return WORLD
  return { ox: p.x, oy: p.y, k: p.s ?? 1 }
}
const toLocal = (sp: Space, p: Vec): Vec => ({ x: (p.x - sp.ox) / sp.k, y: (p.y - sp.oy) / sp.k })
const toWorld = (sp: Space, p: Vec): Vec => ({ x: sp.ox + p.x * sp.k, y: sp.oy + p.y * sp.k })

// ---------------------------------------------------------------- reading

export interface ItemSummary {
  id: string
  type: string
  x: number
  y: number
  w: number
  h: number
  [k: string]: unknown
}

/** One item as plain data, in its parent's coordinates. */
export const summarize = (board: Board, it: Item, opts: { docText?: boolean } = {}): ItemSummary => {
  const sp = spaceOf(board, it.parentId)
  const p = toLocal(sp, it)
  const out: ItemSummary = { id: it.id, type: it.type, x: r1(p.x), y: r1(p.y), w: r1(it.w / sp.k), h: r1(it.h / sp.k) }
  if (it.parentId) out.parent = it.parentId
  if (it.rot) out.rot = r1(it.rot)
  if (it.locked) out.locked = true
  if (it.groupId) out.group = it.groupId
  // The same thing is on other boards: changing what it says changes it there too.
  if (it.thing) out.shared = true
  if (it.fields && Object.keys(it.fields).length) out.fields = it.fields
  if (it.link) out.link = it.link
  switch (it.type) {
    case 'shape':
      Object.assign(out, { kind: it.kind, text: it.text, color: it.color, fill: it.fill })
      if (it.dash && it.dash !== 'solid') out.dash = it.dash
      break
    case 'arrow': {
      const a = toLocal(sp, it.a)
      const b = toLocal(sp, it.b)
      Object.assign(out, {
        from: it.startBind ?? { x: r1(a.x), y: r1(a.y) },
        to: it.endBind ?? { x: r1(b.x), y: r1(b.y) },
        text: it.text,
        color: it.color,
        route: it.route ?? 'straight',
        startHead: it.startHead,
        endHead: it.endHead,
      })
      if (it.startBind && it.startAt) out.fromAt = describeAnchor(it.startAt)
      if (it.endBind && it.endAt) out.toAt = describeAnchor(it.endAt)
      if (it.dash && it.dash !== 'solid') out.dash = it.dash
      break
    }
    case 'text':
      Object.assign(out, { text: it.text, color: it.color, fontSize: r1(it.fontSize / sp.k) })
      break
    case 'note':
      Object.assign(out, { text: it.text, color: it.color })
      break
    case 'custom':
      Object.assign(out, { custom: it.custom, data: it.data })
      break
    case 'app':
      Object.assign(out, { title: it.title, state: it.state, ...(it.output != null ? { output: it.output } : {}), html: it.html.length > APP_HTML_MAX ? it.html.slice(0, APP_HTML_MAX) + `\n…(truncated: ${it.html.length} characters; replace it whole with update html)` : it.html })
      break
    case 'embed':
      Object.assign(out, { url: it.url, title: it.title })
      break
    case 'board':
      Object.assign(out, { title: it.text, color: it.color })
      break
    case 'image':
      Object.assign(out, { name: it.name, ...(it.src ? { src: it.src } : {}) })
      break
    case 'pdf':
      Object.assign(out, { name: it.name, pages: it.pages })
      break
    case 'media':
    case 'file':
      Object.assign(out, { name: it.name, mime: it.mime })
      break
    case 'link':
      Object.assign(out, { url: it.url, title: it.title, ...(it.description ? { description: it.description } : {}) })
      break
    case 'doc': {
      const md = docMarkdown(board.docContent(it.id))
      const first = md.split('\n').find((l) => l.trim())
      out.title = it.title || (first?.replace(/^#+\s*/, '') ?? '')
      if (opts.docText !== false) out.markdown = md.length > 4000 ? md.slice(0, 4000) + '\n…(truncated)' : md
      break
    }
    case 'ink':
      Object.assign(out, { color: it.color, points: Math.floor(it.points.length / 3) })
      if (it.highlight) out.highlight = true
      break
  }
  // Formatted text: also as inline markdown (**bold**, _italic_ …), what update's `markdown` takes.
  if ((it.type === 'shape' || it.type === 'arrow' || it.type === 'text' || it.type === 'note') && it.runs) {
    const runs = runsOf(it)
    if (isFormatted(runs)) out.markdown = toMarkdown(runs)
  }
  return out
}

export interface ReadBoardInput {
  /** Read inside this board, document or embed (its direct children). Omit for the top level. */
  inside?: string | null
  /** Include everything at every depth instead of one level. */
  deep?: boolean
  /** Only items overlapping this box (in the scope's coordinates). */
  region?: Box
  /** Include document text (default true). */
  docText?: boolean
  limit?: number
}

export const readBoard = (board: Board, input: ReadBoardInput = {}) => {
  const scope = input.inside ?? null
  if (scope && !board.has(scope)) throw new Error(`No item with id "${scope}".`)
  const sp = spaceOf(board, scope)
  let list = board.all()
  if (!input.deep) list = list.filter((i) => (i.parentId ?? null) === scope)
  else if (scope) {
    const inside = new Set(board.withDescendants([scope]))
    inside.delete(scope)
    list = list.filter((i) => inside.has(i.id))
  }
  if (input.region) {
    const r = input.region
    const wr = { ...toWorld(sp, r), w: r.w * sp.k, h: r.h * sp.k }
    list = list.filter((i) => boxIntersects(itemBox(i), wr))
  }
  list.sort((a, b) => a.z - b.z)
  const limit = input.limit ?? 400
  const childCount = new Map<string, number>()
  for (const i of board.all()) if (i.parentId) childCount.set(i.parentId, (childCount.get(i.parentId) ?? 0) + 1)
  const items = list.slice(0, limit).map((i) => {
    const s = summarize(board, i, { docText: input.docText })
    const n = childCount.get(i.id)
    if (n) s.children = n
    return s
  })
  const b = boxUnion(list.map(itemBox))
  const lb = b ? { ...toLocal(sp, b), w: b.w / sp.k, h: b.h / sp.k } : null
  return {
    scope: scope ? summarize(board, board.get(scope)!, { docText: false }) : 'top level',
    totalItems: board.size,
    count: list.length,
    truncated: list.length > limit,
    bounds: lb && { x: r1(lb.x), y: r1(lb.y), w: r1(lb.w), h: r1(lb.h) },
    items,
  }
}

export interface FindInput {
  text?: string
  type?: string
  inside?: string | null
  /** Fields it must have: a value, or true for any. */
  fields?: Record<string, FieldValue>
}

export const findItems = (board: Board, q: FindInput) => {
  const needle = q.text?.toLowerCase()
  const within = q.inside ? new Set(board.withDescendants([q.inside])) : null
  const out: ItemSummary[] = []
  for (const it of board.all()) {
    if (q.type && it.type !== ((q.type as string) === LEGACY_BOARD_TYPE ? 'board' : q.type)) continue
    if (within && (!within.has(it.id) || it.id === q.inside)) continue
    if (q.fields && !hasFields(it, q.fields)) continue
    if (needle) {
      const hay = [
        'text' in it ? it.text : '',
        it.type === 'embed' || it.type === 'link' ? it.title + ' ' + it.url + ' ' + ((it.type === 'link' && it.description) || '') : '',
        'name' in it ? it.name : '',
        it.type === 'doc' ? docMarkdown(board.docContent(it.id)) : '',
        ...Object.values(it.fields ?? {}).map(String),
      ]
        .join(' ')
        .toLowerCase()
      if (!hay.includes(needle)) continue
    }
    out.push(summarize(board, it, { docText: false }))
  }
  return { count: out.length, items: out.slice(0, 200) }
}

// ---------------------------------------------------------------- changing

type Ref = string
type PointOrRef = Ref | { x: number; y: number }
type AnchorSpec = 'top' | 'right' | 'bottom' | 'left' | { x: number; y: number }

export type CreateOp = {
  op: 'create'
  /** A name for this new item, so later ops in the same call can refer to it as "$name". */
  ref?: string
  type: 'shape' | 'text' | 'note' | 'arrow' | 'line' | 'board' | 'doc' | 'embed' | 'link' | 'ink' | 'custom' | 'app'
  /** For type "app": the app's HTML (inline scripts and styles; no network). */
  html?: string
  /** For type "app": its starting state (plain JSON). */
  state?: Record<string, unknown>
  /** For type "custom": the extension's item type name, e.g. "counter". */
  custom?: string
  /** For type "custom": the item's data (plain JSON). */
  data?: Record<string, unknown>
  /** Put it inside this board, document or embed (coordinates become that item's own). Left out while the person is inside a nested board: it goes in that board, with x, y in top-level coordinates. null: the top level. */
  parent?: Ref | null
  /** Where the whole item leads: an item here (id or "$ref"), or riff://<board>/<item id> on any board. null removes it. */
  link?: Ref | null
  /** Small facts about it: {status: 'Doing', owner: 'Priya'}. */
  fields?: Record<string, FieldValue | null>
  x?: number
  y?: number
  w?: number
  h?: number
  kind?: string
  text?: string
  title?: string
  markdown?: string
  url?: string
  color?: string
  fill?: string
  dash?: string
  size?: number
  fontSize?: number
  from?: PointOrRef
  to?: PointOrRef
  /** Where on the item an end attaches: a side, or fractions of its box. Left out, Riff picks. */
  fromAt?: AnchorSpec | null
  toAt?: AnchorSpec | null
  route?: string
  startHead?: string
  endHead?: string
  points?: number[][]
  highlight?: boolean
}
export type UpdateOp = {
  op: 'update'
  id: Ref
  /** Where the whole item leads: an item here (id or "$ref"), or riff://<board>/<item id> on any board. null removes it. */
  link?: Ref | null
  /** Fields to change (null removes one); the others stay. */
  fields?: Record<string, FieldValue | null>
  x?: number
  y?: number
  w?: number
  h?: number
  rot?: number
  kind?: string
  text?: string
  title?: string
  markdown?: string
  appendMarkdown?: string
  url?: string
  color?: string
  fill?: string
  dash?: string
  size?: number
  fontSize?: number
  from?: PointOrRef
  to?: PointOrRef
  /** Where on the item an end attaches: a side, or fractions of its box. Left out, Riff picks. */
  fromAt?: AnchorSpec | null
  toAt?: AnchorSpec | null
  route?: string
  startHead?: string
  endHead?: string
  locked?: boolean
  /** For custom items: fields to change in the item's data (null removes one). */
  data?: Record<string, unknown>
  /** For apps: new HTML (the app reloads). */
  html?: string
  /** For apps: fields to change in the app's state (null removes one). */
  state?: Record<string, unknown>
}
export type MoveOp = { op: 'move'; ids: Ref[]; dx: number; dy: number }
export type DeleteOp = { op: 'delete'; ids: Ref[] }
export type GroupOp = { op: 'group' | 'ungroup'; ids: Ref[] }
export type OrderOp = { op: 'order'; ids: Ref[]; to: 'front' | 'back' }
export type BoardOp = CreateOp | UpdateOp | MoveOp | DeleteOp | GroupOp | OrderOp

export interface ApplyResult {
  /** Ids of new items, by their "$ref" name (or by position when unnamed). */
  created: Record<string, string>
  changed: string[]
  deleted: string[]
}

const colorOf = (c: string | undefined, fallback: string, notes = false) => {
  if (!c) return fallback
  const k = c.toLowerCase()
  if (notes && NOTE_COLORS[k]) return NOTE_COLORS[k]
  if (NAMED_COLORS[k]) return NAMED_COLORS[k]
  if (/^#[0-9a-f]{6}$/i.test(c)) return c
  throw new Error(`Unknown colour "${c}". Use a hex colour like #0b7cff or one of: ${Object.keys(NAMED_COLORS).join(', ')}.`)
}

const textSize = (text: string, fontSize: number) => {
  const lines = text.split('\n')
  const longest = Math.max(1, ...lines.map((l) => l.length))
  return { w: Math.ceil(longest * fontSize * 0.56 + 8), h: Math.ceil(lines.length * fontSize * 1.3) }
}

/** How much of an app's HTML read_board returns. */
const APP_HTML_MAX = 20_000

const check = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(msg)
}

const checkAnchors = (op: { fromAt?: unknown; toAt?: unknown }) => {
  const frac = (n: unknown) => typeof n === 'number' && n >= 0 && n <= 1
  for (const k of ['fromAt', 'toAt'] as const) {
    const v = op[k] as { x?: unknown; y?: unknown } | string | null | undefined
    if (v === undefined || v === null) continue
    check(typeof v === 'string' ? Object.hasOwn(SIDES, v) : frac(v.x) && frac(v.y), `${k} must be top, right, bottom, left or {x, y} with fractions from 0 to 1`)
  }
}

/**
 * Apply a list of operations as one transaction: one undo step, one sync
 * message. Everything is checked first, so a bad op changes nothing.
 */
export const applyOps = (
  board: Board,
  ops: BoardOp[],
  origin: unknown = AGENT_ORIGIN,
  /** Where new items go when an op names no parent: the nested board the person is inside. */
  opts: { inside?: string | null } = {},
): ApplyResult => {
  const inside = opts.inside && board.get(opts.inside)?.type === 'board' ? opts.inside : null
  check(Array.isArray(ops) && ops.length > 0, 'ops must be a non-empty list.')
  // Check pass: every reference resolves, every value is valid.
  const names = new Set<string>()
  const live = new Set(board.ids())
  const exists = (r: Ref) => (r.startsWith('$') ? names.has(r.slice(1)) : live.has(r))
  // Agents that learned the old word for a nested board still work.
  for (const op of ops) if ((op as { type?: string }).type === LEGACY_BOARD_TYPE) (op as { type: string }).type = 'board'
  ops.forEach((op, i) => {
    const at = `ops[${i}] (${(op as { op?: string }).op ?? '?'})`
    try {
      switch (op.op) {
        case 'create': {
          check(
            ['shape', 'text', 'note', 'arrow', 'line', 'board', 'doc', 'embed', 'link', 'ink', 'custom', 'app'].includes(op.type),
            `unknown type "${op.type}". For an item type from an extension in ~/.riff, use type "custom" with custom: "<its name>".`,
          )
          if (op.type === 'app') {
            check(typeof op.html === 'string' && op.html.trim().length > 0, 'apps need html')
            check(op.html!.length <= 500_000, 'app html is limited to 500,000 characters')
            check(op.state === undefined || (typeof op.state === 'object' && op.state !== null && !Array.isArray(op.state)), 'state must be an object')
          }
          if (op.type === 'custom') {
            check(typeof op.custom === 'string' && /^[a-z][\w-]{0,39}$/i.test(op.custom), 'custom items need custom: "<item type name>"')
            check(isCustomType(op.custom!), `"${op.custom}" is one of Riff's own item types; create it with type "${op.custom}" instead.`)
            check(op.data === undefined || (typeof op.data === 'object' && op.data !== null && !Array.isArray(op.data)), 'data must be an object')
          }
          if (op.parent) check(exists(op.parent), `parent "${op.parent}" not found`)
          if (op.type === 'arrow' || op.type === 'line') {
            check(op.from !== undefined && op.to !== undefined, 'arrows need "from" and "to" (an item id, "$ref", or {x, y})')
            for (const e of [op.from, op.to]) if (typeof e === 'string') check(exists(e), `"${e}" not found`)
          } else if (op.type === 'ink') {
            check(Array.isArray(op.points) && op.points.length >= 2, 'ink needs at least two points [[x, y], ...]')
          } else {
            check(typeof op.x === 'number' && typeof op.y === 'number', `${op.type} needs numeric x and y`)
          }
          if (op.type === 'embed' || op.type === 'link') check(op.url && resolveEmbed(op.url), `${op.type} needs an http(s) url`)
          if (op.kind) check(KINDS.has(op.kind as ShapeKind), `unknown shape kind "${op.kind}". Kinds: ${[...KINDS].join(', ')}`)
          if (op.route) check(ROUTES.has(op.route), `route must be one of ${[...ROUTES].join(', ')}`)
          checkAnchors(op)
          if (op.startHead) check(HEADS.has(op.startHead), `startHead must be one of ${[...HEADS].join(', ')}`)
          if (op.endHead) check(HEADS.has(op.endHead), `endHead must be one of ${[...HEADS].join(', ')}`)
          if (op.dash) check(DASHES.has(op.dash), `dash must be one of ${[...DASHES].join(', ')}`)
          if (op.fill) check(FILLS.has(op.fill), `fill must be one of ${[...FILLS].join(', ')}`)
          colorOf(op.color, '#000000', op.type === 'note')
          if (op.fields !== undefined) checkFields(op.fields)
          if (op.link) check(isLink(op.link) ? op.link.startsWith('riff://') : exists(op.link), `link must be an item on this board or riff://<board>/<item id>, not "${op.link}"`)
          if (op.ref) {
            check(/^[\w-]+$/.test(op.ref), 'ref names use letters, digits, _ and -')
            check(!names.has(op.ref), `ref "${op.ref}" used twice`)
            names.add(op.ref)
          }
          break
        }
        case 'update': {
          check(exists(op.id), `"${op.id}" not found`)
          if (op.kind) check(KINDS.has(op.kind as ShapeKind), `unknown shape kind "${op.kind}"`)
          checkAnchors(op)
          if (op.route) check(ROUTES.has(op.route), `bad route "${op.route}"`)
          if (op.dash) check(DASHES.has(op.dash), `bad dash "${op.dash}"`)
          if (op.fill) check(FILLS.has(op.fill), `bad fill "${op.fill}"`)
          for (const e of [op.from, op.to]) if (typeof e === 'string') check(exists(e), `"${e}" not found`)
          if (op.color) colorOf(op.color, '#000000', true)
          if (op.fields !== undefined) checkFields(op.fields)
          if (op.link) check(isLink(op.link) ? op.link.startsWith('riff://') : exists(op.link), `link must be an item on this board or riff://<board>/<item id>, not "${op.link}"`)
          break
        }
        case 'move':
          check(typeof op.dx === 'number' && typeof op.dy === 'number', 'move needs numeric dx and dy')
        // fallthrough
        case 'delete':
        case 'group':
        case 'ungroup':
        case 'order':
          check(Array.isArray(op.ids) && op.ids.length, `${op.op} needs ids`)
          for (const id of op.ids) check(exists(id), `"${id}" not found`)
          if (op.op === 'order') check(op.to === 'front' || op.to === 'back', 'order needs to: "front" or "back"')
          break
        default:
          throw new Error('op must be one of create, update, move, delete, group, ungroup, order')
      }
    } catch (e) {
      throw new Error(`${at}: ${(e as Error).message}`)
    }
  })

  const result: ApplyResult = { created: {}, changed: [], deleted: [] }
  const refs = new Map<string, string>()
  const id = (r: Ref) => (r.startsWith('$') ? refs.get(r.slice(1))! : r)
  const changed = new Set<string>()

  board.transact(() => {
    ops.forEach((op, i) => {
      switch (op.op) {
        case 'create': {
          const newId = create(board, op, id, inside)
          refs.set(op.ref ?? String(i), newId)
          result.created[op.ref ?? String(i)] = newId
          break
        }
        case 'update':
          update(board, op, id)
          changed.add(id(op.id))
          break
        case 'move': {
          const items = board.withDescendants(op.ids.map(id)).map((x) => board.get(x)!).filter(Boolean)
          // dx, dy are in each top item's parent space; use the first's scale.
          const k = spaceOf(board, board.get(id(op.ids[0]))?.parentId).k
          board.updateMany(movePatches(items, op.dx * k, op.dy * k))
          items.forEach((x) => changed.add(x.id))
          break
        }
        case 'delete': {
          const all = board.withDescendants(op.ids.map(id))
          board.delete(all)
          result.deleted.push(...all)
          break
        }
        case 'group': {
          const g = 'g' + Math.random().toString(36).slice(2, 10)
          for (const x of op.ids.map(id)) board.update(x, { groupId: g })
          op.ids.forEach((x) => changed.add(id(x)))
          break
        }
        case 'ungroup':
          for (const x of op.ids.map(id)) board.update(x, { groupId: null })
          op.ids.forEach((x) => changed.add(id(x)))
          break
        case 'order':
          if (op.to === 'front') board.bringToFront(op.ids.map(id))
          else board.sendToBack(op.ids.map(id))
          op.ids.forEach((x) => changed.add(id(x)))
          break
      }
    })
  }, origin)
  result.changed = [...changed].filter((x) => board.has(x))
  return result
}

const endPoint = (board: Board, e: PointOrRef, sp: Space, resolve: (r: Ref) => string): { p: Vec; bind: string | null } => {
  if (typeof e === 'string') {
    const t = board.get(resolve(e))!
    const bindable = t.type !== 'arrow' && t.type !== 'ink'
    const b = itemBox(t)
    return { p: { x: b.x + b.w / 2, y: b.y + b.h / 2 }, bind: bindable ? t.id : null }
  }
  return { p: toWorld(sp, e), bind: null }
}

/** Inline markdown into runs, with colour names (red, blue…) made hex like everywhere else. */
const textMarkdown = (md: string): TextRun[] => fromMarkdown(md).map((r) => (r.color ? { ...r, color: colorOf(r.color, r.color) } : r))

/** Item types whose text can carry formatting (written as inline markdown by agents). */
const FORMATTED = new Set(['shape', 'text', 'note', 'arrow', 'line'])

const linkTo = (link: string, resolve: (r: Ref) => string) => (link.startsWith('riff://') ? link : resolve(link))

const create = (board: Board, op: CreateOp, resolve: (r: Ref) => string, inside: string | null = null): string => {
  // Formatted text: `markdown` becomes the plain text plus its formatting.
  let runs: TextRun[] | null = null
  if (FORMATTED.has(op.type) && op.markdown !== undefined) {
    const r = textMarkdown(op.markdown)
    runs = storedRuns(r)
    op = { ...op, text: plainOf(r) }
  }
  // No parent named while the person is inside a nested board: it belongs to that board. Its x, y stay in
  // top-level coordinates, the ones the view and the pointer use. parent: null is the top level.
  const adopt = op.parent === undefined && inside ? inside : null
  const parentId = op.parent ? resolve(op.parent) : adopt
  const sp = spaceOf(board, adopt ? null : parentId)
  const k = sp.k
  const base = { parentId }
  const at = (w: number, h: number) => {
    const p = toWorld(sp, { x: op.x ?? 0, y: op.y ?? 0 })
    return { x: p.x, y: p.y, w: (op.w ?? w) * k, h: (op.h ?? h) * k }
  }
  let item: NewItem
  switch (op.type) {
    case 'shape': {
      const kind = (op.kind ?? 'rect') as ShapeKind
      item = {
        ...base,
        type: 'shape',
        kind,
        ...at(160, kind === 'diamond' ? 110 : 90),
        color: colorOf(op.color, NAMED_COLORS.black),
        fill: (op.fill ?? 'none') as 'none',
        text: op.text ?? '',
        size: (op.size ?? 2.5) * k,
        dash: (op.dash ?? 'solid') as 'solid',
        fontSize: (op.fontSize ?? 18) * k,
        align: 'middle',
      }
      break
    }
    case 'text': {
      const fontSize = op.fontSize ?? 24
      const text = op.text ?? ''
      const sz = textSize(text, fontSize)
      item = { ...base, type: 'text', ...at(sz.w, sz.h), text, color: colorOf(op.color, NAMED_COLORS.black), fontSize: fontSize * k, align: 'start', ...(op.w ? { wrap: true } : {}) }
      break
    }
    case 'note':
      item = { ...base, type: 'note', ...at(200, 200), s: k, text: op.text ?? '', color: colorOf(op.color, NOTE_COLORS.yellow, true) }
      break
    case 'app':
      item = { ...base, type: 'app', ...at(560, 420), s: k, title: op.title ?? 'App', html: op.html!, state: op.state ?? {} }
      break
    case 'custom': {
      // Size and data default to what the type says, when it is known here.
      const spec = itemTypeNamed(op.custom!)
      const size = spec?.size ?? { w: 240, h: 180 }
      item = { ...base, type: 'custom', custom: op.custom!, ...at(size.w, size.h), s: k, data: { ...(spec?.data ?? {}), ...(op.data ?? {}) } }
      break
    }
    case 'board':
      item = { ...base, type: 'board', ...at(960, 600), s: k, text: op.title ?? op.text ?? 'Board', color: colorOf(op.color, NAMED_COLORS.blue) }
      break
    case 'doc':
      item = { ...base, type: 'doc', ...at(440, 320), s: k, ...(op.title ? { title: op.title } : {}) }
      break
    case 'embed': {
      const info = resolveEmbed(op.url!)!
      item = { ...base, type: 'embed', ...at(info.w, info.h + 28), s: k, url: op.url!, title: op.title ?? info.title }
      break
    }
    case 'link':
      // The open board fills in the title, summary and picture.
      item = { ...base, type: 'link', ...at(360, 316), s: k, url: op.url!, title: op.title ?? bareUnfurl(op.url!).title }
      break
    case 'ink': {
      const size = (op.size ?? 4) * k
      const abs: number[] = []
      for (const p of op.points!) {
        const w = toWorld(sp, { x: p[0], y: p[1] })
        abs.push(w.x, w.y, p[2] ?? 0.5)
      }
      item = { ...base, type: 'ink', ...normalizeInk(abs, size), color: colorOf(op.color, op.highlight ? NAMED_COLORS.orange : NAMED_COLORS.black), size: op.highlight ? size * 3 : size, simulatePressure: !op.highlight, ...(op.highlight ? { highlight: true } : {}) }
      break
    }
    case 'arrow':
    case 'line': {
      const s = endPoint(board, op.from!, sp, resolve)
      const e = endPoint(board, op.to!, sp, resolve)
      item = {
        ...base,
        type: 'arrow',
        x: s.p.x,
        y: s.p.y,
        w: 1,
        h: 1,
        start: s.p,
        end: e.p,
        a: s.p,
        b: e.p,
        startBind: s.bind,
        endBind: e.bind,
        startHead: (op.startHead ?? 'none') as 'none',
        endHead: (op.endHead ?? (op.type === 'arrow' ? 'arrow' : 'none')) as 'none',
        color: colorOf(op.color, NAMED_COLORS.black),
        size: (op.size ?? 2.5) * k,
        dash: (op.dash ?? 'solid') as 'solid',
        route: (op.route ?? 'straight') as 'straight',
        bend: op.route === 'curve' ? defaultBend(s.p, e.p) : 0,
        u: k,
        ...(s.bind && op.fromAt ? { startAt: readAnchor(board.get(s.bind) as BindTarget, op.fromAt) } : {}),
        ...(e.bind && op.toAt ? { endAt: readAnchor(board.get(e.bind) as BindTarget, op.toAt) } : {}),
        fontSize: (op.fontSize ?? 16) * k,
        text: op.text ?? '',
      }
      break
    }
  }
  if (runs) (item! as { runs?: TextRun[] }).runs = runs
  if (op.fields) item!.fields = mergeFields(undefined, op.fields)
  if (op.link) item!.link = linkTo(op.link, resolve)
  const newId = board.create(item!)
  if (op.type === 'doc' && op.markdown) setDocMarkdown(board.docContent(newId)!, op.markdown)
  return newId
}

const update = (board: Board, op: UpdateOp, resolve: (r: Ref) => string) => {
  const itemId = resolve(op.id)
  const it = board.get(itemId)!
  const sp = spaceOf(board, it.parentId)
  const k = sp.k
  const patch: Record<string, unknown> = {}
  if (op.x !== undefined || op.y !== undefined) {
    const p = toWorld(sp, { x: op.x ?? toLocal(sp, it).x, y: op.y ?? toLocal(sp, it).y })
    if (it.type === 'arrow') {
      // Moving an arrow's frame shifts its free ends.
      const dx = p.x - it.x
      const dy = p.y - it.y
      Object.assign(patch, movePatches([it], dx, dy).get(it.id))
    } else Object.assign(patch, { x: p.x, y: p.y })
  }
  if (op.w !== undefined) patch.w = op.w * k
  if (op.h !== undefined) patch.h = op.h * k
  if (op.rot !== undefined) patch.rot = op.rot
  if (op.kind !== undefined) patch.kind = op.kind
  if (FORMATTED.has(it.type) && op.markdown !== undefined) {
    const r = textMarkdown(op.markdown)
    op = { ...op, text: plainOf(r) }
    patch.runs = storedRuns(r)
  } else if (op.text !== undefined && 'runs' in it && it.runs && op.text !== it.text) patch.runs = null
  if (op.text !== undefined) patch.text = op.text
  if (op.title !== undefined) patch[it.type === 'board' ? 'text' : 'title'] = op.title
  if (op.url !== undefined && it.type === 'embed') patch.url = op.url
  if (op.color !== undefined) patch.color = colorOf(op.color, '#000000', it.type === 'note')
  if (op.fill !== undefined) patch.fill = op.fill
  if (op.dash !== undefined) patch.dash = op.dash
  if (op.size !== undefined) patch.size = op.size * k
  if (op.fontSize !== undefined) patch.fontSize = op.fontSize * k
  if (op.route !== undefined) {
    patch.route = op.route
    if (it.type === 'arrow' && op.route !== (it.route ?? 'straight')) patch.bend = op.route === 'curve' ? defaultBend(it.a, it.b) : 0
  }
  if (op.startHead !== undefined) patch.startHead = op.startHead
  if (op.endHead !== undefined) patch.endHead = op.endHead
  if (op.locked !== undefined) patch.locked = op.locked
  if (op.fields !== undefined) patch.fields = mergeFields(it.fields, op.fields)
  if (op.link !== undefined) patch.link = op.link && linkTo(op.link, resolve)
  if (it.type === 'app') {
    if (op.html !== undefined) patch.html = String(op.html)
    if (op.state !== undefined) {
      const state: Record<string, unknown> = { ...it.state }
      for (const [key, v] of Object.entries(op.state)) v === null ? delete state[key] : (state[key] = v)
      patch.state = state
    }
  }
  if (op.data !== undefined && it.type === 'custom') {
    const data: Record<string, unknown> = { ...it.data }
    for (const [key, v] of Object.entries(op.data)) v === null ? delete data[key] : (data[key] = v)
    patch.data = data
  }
  if (it.type === 'arrow') {
    for (const [key, e, at] of [['start', op.from, op.fromAt], ['end', op.to, op.toAt]] as const) {
      let bind = it[`${key}Bind`]
      if (e !== undefined) {
        const r = endPoint(board, e, sp, resolve)
        patch[key] = r.p
        patch[key + 'Bind'] = bind = r.bind
      }
      if (e !== undefined || at !== undefined) patch[key + 'At'] = bind && at ? readAnchor(board.get(bind) as BindTarget, at) : null
    }
  }
  if (it.type === 'text' && op.text !== undefined && op.w === undefined && !(it as { wrap?: boolean }).wrap) {
    const sz = textSize(op.text, it.fontSize / k)
    patch.w = sz.w * k
    patch.h = sz.h * k
  }
  if (Object.keys(patch).length) board.update(itemId, patch as Partial<Item>)
  if (it.type === 'doc') {
    const { markdown, appendMarkdown } = op
    if (markdown !== undefined) board.editContent(itemId, (c) => setDocMarkdown(c, markdown))
    if (appendMarkdown !== undefined) board.editContent(itemId, (c) => appendDocMarkdown(c, appendMarkdown))
  }
}

