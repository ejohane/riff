import * as Y from 'yjs'
import { type Board, type Item } from '../core/board'
import { canDive, itemTypeOf } from '../core/itemTypes'

/**
 * Search across a root board and every board nested in it, at any depth.
 * Pure: no DOM, so it runs the same in the browser, in tests and for agents.
 */

/** Plain text of a document's rich text, whatever blocks it holds. */
export const docPlainText = (fragment: Y.XmlFragment | undefined): string => {
  if (!fragment) return ''
  const textOf = (n: Y.XmlElement | Y.XmlText): string =>
    n instanceof Y.XmlText
      ? (n.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('')
      : n.nodeName === 'hardBreak'
        ? ' '
        : (n.toArray() as (Y.XmlElement | Y.XmlText)[]).map(textOf).join('')
  const lines: string[] = []
  // A block that holds text is one line; containers (lists, tables, quotes) are walked into.
  const walk = (el: Y.XmlElement | Y.XmlFragment) => {
    const kids = el.toArray() as (Y.XmlElement | Y.XmlText)[]
    if (el instanceof Y.XmlElement && kids.some((k) => k instanceof Y.XmlText)) {
      const t = textOf(el).trim()
      if (t) lines.push(t)
      return
    }
    for (const k of kids) if (k instanceof Y.XmlElement) walk(k)
  }
  walk(fragment)
  return lines.join('\n')
}

/** The name an item goes by: a board's title, a note's first line, a document's first line. */
export const itemTitle = (board: Board, it: Item): string => {
  const spec = itemTypeOf(it)
  if (spec) return spec.title?.(it) || spec.label
  switch (it.type) {
    case 'custom':
      return it.custom
    case 'board':
      return it.text || 'Untitled board'
    case 'embed':
    case 'link':
      return it.title || it.url
    case 'image':
    case 'pdf':
    case 'media':
    case 'file':
      return it.name || TYPE_LABEL[it.type]
    case 'doc':
      return it.title || docPlainText(board.docContent(it.id)).split('\n')[0]?.slice(0, 60) || 'Untitled document'
    case 'shape':
    case 'text':
    case 'arrow':
      return (it.text ?? '').split('\n').find((l) => l.trim())?.trim().slice(0, 60) || TYPE_LABEL[it.type]
    default:
      return TYPE_LABEL[it.type]
  }
}

export const TYPE_LABEL: Record<Item['type'], string> = {
  ink: 'Ink',
  shape: 'Shape',
  arrow: 'Arrow',
  text: 'Text',
  note: 'Note',
  embed: 'Embed',
  doc: 'Document',
  board: 'Board',
  image: 'Picture',
  pdf: 'PDF',
  media: 'Video',
  file: 'File',
  link: 'Link',
  custom: 'Item',
  app: 'App',
}

/** All searchable text of an item, or '' for items with none (ink). */
export const itemText = (board: Board, it: Item): string => {
  const spec = itemTypeOf(it)
  if (spec) return spec.text?.(it) ?? spec.title?.(it) ?? ''
  switch (it.type) {
    case 'shape':
    case 'text':
    case 'arrow':
    case 'board':
      return it.text ?? ''
    case 'embed':
      return `${it.title ?? ''}\n${it.url ?? ''}`
    case 'link':
      return [it.title, it.description, it.site, it.url].filter(Boolean).join('\n')
    case 'image':
    case 'pdf':
    case 'media':
    case 'file':
      return it.name ?? ''
    case 'doc':
      return (it.title ? it.title + '\n' : '') + docPlainText(board.docContent(it.id))
    default:
      return ''
  }
}

/** The boards (and documents, notes, embeds) an item sits inside, outermost first. */
export const itemPath = (board: Board, id: string): Item[] => board.ancestors(id).filter((a) => canDive(a)).reverse()

/** Text pulled out of items, kept between keystrokes. Clear it when the board changes. */
export type SearchCache = Map<string, { title: string; body: string; hay: string }>

export interface SearchHit {
  id: string
  type: Item['type']
  title: string
  /** The line of text that matched, trimmed around the match. */
  snippet: string
  /** Names of the boards and items it sits inside, outermost first. */
  path: string[]
  /** Ids for `path`. */
  pathIds: string[]
  score: number
  /** Character ranges in `title` and `snippet` to highlight. */
  titleMarks: [number, number][]
  snippetMarks: [number, number][]
}

const norm = (s: string) => s.toLowerCase()

/** Split a query into words; quotes keep a phrase together. */
export const queryTerms = (q: string): string[] => {
  const out: string[] = []
  const re = /"([^"]+)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(q))) out.push(norm((m[1] ?? m[2]).trim()))
  return out.filter(Boolean)
}

const isWordStart = (s: string, i: number) => i === 0 || /[^\p{L}\p{N}]/u.test(s[i - 1])

const marksFor = (text: string, terms: string[]): [number, number][] => {
  const lower = norm(text)
  const marks: [number, number][] = []
  for (const t of terms) {
    let i = lower.indexOf(t)
    while (i >= 0) {
      marks.push([i, i + t.length])
      i = lower.indexOf(t, i + t.length)
    }
  }
  marks.sort((a, b) => a[0] - b[0])
  const merged: [number, number][] = []
  for (const m of marks) {
    const last = merged[merged.length - 1]
    if (last && m[0] <= last[1]) last[1] = Math.max(last[1], m[1])
    else merged.push([...m])
  }
  return merged
}

/** A window of `line` around its first match, about `width` characters wide. */
const snippetOf = (line: string, terms: string[], width = 90): { text: string; marks: [number, number][] } => {
  const lower = norm(line)
  let first = Infinity
  for (const t of terms) {
    const i = lower.indexOf(t)
    if (i >= 0) first = Math.min(first, i)
  }
  if (first === Infinity) first = 0
  let start = 0
  let text = line
  if (line.length > width) {
    start = Math.max(0, Math.min(first - Math.floor(width / 3), line.length - width))
    text = (start > 0 ? '…' : '') + line.slice(start, start + width) + (start + width < line.length ? '…' : '')
  }
  return { text, marks: marksFor(text, terms) }
}

/**
 * Items matching every word of the query, best first. Matches in an item's
 * title beat matches in its body; whole words beat word starts beat the
 * middle of a word; boards and documents a little ahead of loose items.
 */
export const searchBoard = (board: Board, query: string, limit = 50, cache?: SearchCache): SearchHit[] => {
  const terms = queryTerms(query)
  if (!terms.length) return []
  const phrase = norm(query).trim().replace(/\s+/g, ' ')
  const hits: SearchHit[] = []
  for (const it of board.all()) {
    let entry = cache?.get(it.id)
    if (!entry) {
      const body = itemText(board, it)
      const title = body ? itemTitle(board, it) : ''
      entry = { title, body, hay: norm(title + '\n' + body) }
      cache?.set(it.id, entry)
    }
    const { body, title, hay } = entry
    if (!body) continue
    if (!terms.every((t) => hay.includes(t))) continue
    const lt = norm(title)
    let score = 0
    for (const t of terms) {
      const ti = lt.indexOf(t)
      if (lt === t) score += 120
      else if (ti === 0) score += 80
      else if (ti > 0 && isWordStart(lt, ti)) score += 60
      else if (ti > 0) score += 30
      else {
        const bi = hay.indexOf(t)
        score += isWordStart(hay, bi) ? 20 : 8
      }
    }
    // The words together, in this order, beat the same words here and there; exactly this name beats everything.
    if (terms.length > 1) score += lt.trim() === phrase ? 60 * terms.length : lt.includes(phrase) ? 30 : 0
    if (it.type === 'board') score += 12
    else if (it.type === 'doc') score += 6
    const path = itemPath(board, it.id)
    score -= path.length * 2
    // The body line that matched the most terms, for context.
    let line = ''
    if (it.type === 'doc' || !terms.every((t) => lt.includes(t))) {
      let best = -1
      for (const l of body.split('\n')) {
        const ll = norm(l)
        const n = terms.filter((t) => ll.includes(t)).length
        if (n > best) {
          best = n
          line = l.trim()
        }
      }
      if (line && norm(line) === lt) line = ''
    }
    const sn = line ? snippetOf(line, terms) : { text: '', marks: [] }
    hits.push({
      id: it.id,
      type: it.type,
      title,
      snippet: sn.text,
      path: path.map((p) => itemTitle(board, p)),
      pathIds: path.map((p) => p.id),
      score,
      titleMarks: marksFor(title, terms),
      snippetMarks: sn.marks,
    })
  }
  hits.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.title.localeCompare(b.title))
  return hits.slice(0, limit)
}

/** Does this text match every word of the query? */
export const matchesQuery = (text: string, query: string) => {
  const terms = queryTerms(query)
  const t = norm(text)
  return terms.length > 0 && terms.every((x) => t.includes(x))
}

export { marksFor }
