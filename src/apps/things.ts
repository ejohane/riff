/**
 * What an app on the board sees of the things around it: which ones a query
 * asks for, each as plain data, and what is wired into the app by arrows.
 * Pure, so it runs the same in the page (this board) and on Riff's server
 * (the other boards).
 */
import type { Board, Item } from '../core/board'
import { docMarkdown } from '../agent/docText'
import { itemText, itemTitle } from '../nav/search'
import type { FieldValue, Fields } from '../core/fields'

export interface ThingQuery {
  type?: string | string[]
  /** Every one of these words is in it. */
  text?: string
  /** Fields it must have: a value, any of several, or true for "has this field". */
  fields?: Record<string, FieldValue | FieldValue[]>
  /** Only what is inside this nested board, at any depth. */
  inside?: string
  /** 'all': your other boards too, once the person allows it. Left out: this board. */
  boards?: 'all'
}

export interface ThingRow {
  id: string
  board: string
  type: Item['type']
  title: string
  /** What it says. Documents are markdown. */
  text: string
  color?: string
  fields: Fields
  /** The same thing is on other boards too. */
  thing?: string
  /** For apps: what it puts out. */
  output?: unknown
}

export interface AppInput extends ThingRow {
  /** What the arrow says. */
  label?: string
  /** For a nested board: what is on it. */
  things?: ThingRow[]
}

const TEXT_MAX = 8000
const ROWS_MAX = 1000

const isRow = (it: Item) => it.type !== 'ink' && it.type !== 'arrow'

export const thingRow = (board: Board, boardName: string, it: Item): ThingRow => ({
  id: it.id,
  board: boardName,
  type: it.type,
  title: itemTitle(board, it),
  text: (it.type === 'doc' ? docMarkdown(board.docContent(it.id)) : it.type === 'app' ? '' : itemText(board, it)).slice(0, TEXT_MAX),
  ...('color' in it && typeof it.color === 'string' ? { color: it.color } : {}),
  fields: it.fields ?? {},
  ...(it.thing ? { thing: it.thing } : {}),
  ...(it.type === 'app' && it.output !== undefined ? { output: it.output } : {}),
})

export const hasFields = (it: Item, want: Record<string, FieldValue | FieldValue[]>) =>
  Object.entries(want).every(([k, v]) => {
    const has = it.fields && Object.hasOwn(it.fields, k) ? it.fields[k] : undefined
    if (has === undefined) return false
    return v === true || (Array.isArray(v) ? v.includes(has) : v === has)
  })

/** The things a query asks for, in reading order: top to bottom, then left to right. */
export const queryThings = (board: Board, boardName: string, q: ThingQuery, not?: string): ThingRow[] => {
  const types = q.type === undefined ? null : new Set([q.type].flat())
  const within = q.inside ? new Set(board.withDescendants([q.inside])) : null
  const words = (q.text ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const found = board
    .all()
    .filter((it) => it.id !== not && isRow(it) && (!types || types.has(it.type)) && (!within || (within.has(it.id) && it.id !== q.inside)) && (!q.fields || hasFields(it, q.fields)))
    .sort((a, b) => a.y - b.y || a.x - b.x)
  const out: ThingRow[] = []
  for (const it of found) {
    const r = thingRow(board, boardName, it)
    // A drawing that says nothing is not a thing, unless it was given fields.
    if (!r.text.trim() && (it.type === 'shape' || it.type === 'text' || it.type === 'note') && !Object.keys(r.fields).length) continue
    if (words.length) {
      const hay = `${r.title}\n${r.text}\n${Object.values(r.fields).join('\n')}`.toLowerCase()
      if (!words.every((w) => hay.includes(w))) continue
    }
    if (out.push(r) >= ROWS_MAX) break
  }
  return out
}

/** One thing on several boards is one row: the first, so pass this board's rows first. */
export const onceEach = (rows: ThingRow[]) => {
  const seen = new Set<string>()
  return rows.filter((r) => !r.thing || (!seen.has(r.thing) && !!seen.add(r.thing)))
}

/** What arrows bring into an app: the things at their other ends. Its place on the board decides the order. */
export const inputsOf = (board: Board, boardName: string, appId: string): AppInput[] => {
  const out: { it: Item; label?: string }[] = []
  const seen = new Set<string>()
  for (const a of board.all()) {
    if (a.type !== 'arrow' || !a.startBind || !a.endBind || a.startBind === a.endBind) continue
    const from = a.endBind === appId && a.endHead !== 'none' ? a.startBind : a.startBind === appId && a.startHead !== 'none' ? a.endBind : null
    const it = from && !seen.has(from) ? board.get(from) : undefined
    if (!it) continue
    seen.add(it.id)
    const label = a.text?.trim()
    out.push({ it, ...(label ? { label } : {}) })
  }
  return out
    .sort((a, b) => a.it.y - b.it.y || a.it.x - b.it.x)
    .map(({ it, label }) => ({
      ...thingRow(board, boardName, it),
      ...(label ? { label } : {}),
      ...(it.type === 'board' ? { things: queryThings(board, boardName, { inside: it.id }, appId) } : {}),
    }))
}

/** A query from an app or a web address, or why it isn't one. */
export const checkQuery = (q: unknown): ThingQuery => {
  if (q === undefined || q === null) return {}
  if (typeof q !== 'object' || Array.isArray(q)) throw new Error('A query is an object, like {type: "note", fields: {status: "Doing"}}')
  const v = q as ThingQuery
  for (const k of Object.keys(v)) if (!['type', 'text', 'fields', 'inside', 'boards'].includes(k)) throw new Error(`A query can't have "${k}". It takes type, text, fields, inside and boards.`)
  if (v.text !== undefined && typeof v.text !== 'string') throw new Error('text must be words')
  if (v.inside !== undefined && typeof v.inside !== 'string') throw new Error("inside must be a nested board's id")
  if (v.boards !== undefined && v.boards !== 'all') throw new Error("boards can only be 'all'")
  if (v.fields !== undefined && (typeof v.fields !== 'object' || v.fields === null || Array.isArray(v.fields))) throw new Error('fields must be an object')
  return v
}
