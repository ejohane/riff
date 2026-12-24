/**
 * Reading across the whole library, for agents: an outline of every board,
 * and the word search Riff already has (src/nav/search.ts) run over all of
 * them with several phrasings at once. Pure: it is handed the boards.
 *
 * Answers point at items with `riff://<board>/<item id>` links. The agent
 * puts them in its reply as markdown links; Riff's chat and comments turn
 * them into links that fly the person to the item, on whatever board it is.
 */
import type { Board, Item } from '../core/board'
import { itemPath, itemTitle, searchBoard, type SearchCache } from '../nav/search'

export const RIFF_LINK = 'riff://'

/** What agents are told about the rest of the library, in Riff's own prompts. */
export const LIBRARY_GUIDE =
  'Their other boards: you can read every board in their library, but only change the one they are on. ' +
  'search_boards searches all boards at once by words (not meaning), so pass several phrasings in one call (synonyms, singular and plural, related words); ' +
  'follow_connections walks from any item or board to what it connects to, on every board (arrows, links, mentions), for what depends on what and where something comes up; ' +
  'list_boards with outline: true shows what each board holds; read_board and find_items take `board` to read any of them; ' +
  'copy_items brings items from another board onto theirs (leave out `at` unless they named a place: Riff puts the copies where they can see them, clear of the chat). When you use something from a board, link it in your answer as [short label](riff://<board>/<item id>) ' +
  '(search hits give it as cite), so they can click it to fly there.'

/** The link to an item on a board (or to the board itself), as agents write it. */
export const itemLink = (board: string, id?: string) => `${RIFF_LINK}${part(board)}${id ? `/${part(id)}` : ''}`
/** Brackets too: they would end a markdown link early. */
const part = (s: string) => encodeURIComponent(s).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))

/** `riff://<board>/<id>` back into its parts. Lenient: agents sometimes leave spaces unencoded. */
export const parseItemLink = (href: string): { board: string; id: string | null } | null => {
  if (!href.startsWith(RIFF_LINK)) return null
  const rest = href.slice(RIFF_LINK.length).trim()
  if (!rest) return null
  const cut = rest.lastIndexOf('/')
  const dec = (s: string) => {
    try {
      return decodeURIComponent(s)
    } catch {
      return s
    }
  }
  if (cut < 0) return { board: dec(rest), id: null }
  const id = dec(rest.slice(cut + 1))
  return { board: dec(rest.slice(0, cut)), id: id || null }
}

export interface LibraryBoard {
  name: string
  board: Board
  /** Last saved, ms since 1970 (0 when only open in a browser). */
  modified: number
  /** Browser tabs showing it now. */
  openViews: number
  /** Kept between searches while the board is unchanged. */
  cache?: SearchCache
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

/** What a board holds, in a few lines: counts, and the titled things at its top level and in its nested boards. */
export const outlineBoard = (board: Board, max = 14) => {
  const all = board.all()
  const counts: Record<string, number> = {}
  for (const it of all) counts[it.type] = (counts[it.type] ?? 0) + 1
  const titled = (it: Item) => it.type !== 'ink' && it.type !== 'arrow' && !(it.type === 'shape' && !it.text)
  const top = all.filter((i) => !i.parentId && titled(i)).sort((a, b) => b.w * b.h - a.w * a.h)
  const nested = all.filter((i) => i.type === 'board' && i.parentId)
  const entry = (it: Item) => ({ id: it.id, type: it.type, title: clip(itemTitle(board, it), 70) })
  return {
    items: all.length,
    counts,
    top: top.slice(0, max).map(entry),
    ...(top.length > max ? { moreTop: top.length - max } : {}),
    ...(nested.length ? { nestedBoards: nested.slice(0, max).map((n) => ({ ...entry(n), path: itemPath(board, n.id).map((p) => clip(itemTitle(board, p), 40)) })) } : {}),
  }
}

export interface LibrarySearchInput {
  /** Several phrasings of the same question: synonyms, singular and plural, related words. */
  queries: string[]
  /** Only these boards. */
  boards?: string[]
  /** Only this item type. */
  type?: string
  limit?: number
}

export interface LibraryHit {
  board: string
  id: string
  type: string
  title: string
  snippet?: string
  /** Boards and items it sits inside on its board, outermost first. */
  path?: string[]
  /** Which of the phrasings found it. */
  matched: string[]
  /** Paste this into the answer so the person can fly to it. */
  cite: string
}

/**
 * Every board, every phrasing. An item found by more phrasings ranks higher;
 * then the search's own score (title beats body, whole words beat parts);
 * then boards used more recently.
 */
export const searchLibrary = (boards: LibraryBoard[], input: LibrarySearchInput) => {
  const queries = [...new Set(input.queries.map((q) => q.trim()).filter(Boolean))].slice(0, 12)
  if (!queries.length) throw new Error('search_boards needs at least one query.')
  const only = input.boards?.length ? new Set(input.boards.map((b) => b.toLowerCase())) : null
  const limit = Math.min(100, Math.max(1, input.limit ?? 30))
  const found = new Map<string, LibraryHit & { score: number; modified: number }>()
  const perBoard: Record<string, number> = {}
  let searched = 0
  for (const b of boards) {
    if (only && !only.has(b.name.toLowerCase())) continue
    searched++
    for (const q of queries) {
      for (const h of searchBoard(b.board, q, 200, b.cache)) {
        if (input.type && h.type !== input.type) continue
        const key = `${b.name}\u0000${h.id}`
        const hit = found.get(key)
        if (hit) {
          hit.matched.push(q)
          hit.score = Math.max(hit.score, h.score)
          continue
        }
        found.set(key, {
          board: b.name,
          id: h.id,
          type: h.type,
          title: h.title,
          ...(h.snippet ? { snippet: h.snippet } : {}),
          ...(h.path.length ? { path: h.path } : {}),
          matched: [q],
          cite: `[${clip(h.title.replace(/[[\]]/g, ''), 60) || h.type}](${itemLink(b.name, h.id)})`,
          score: h.score,
          modified: b.modified,
        })
      }
    }
  }
  const hits = [...found.values()].sort((a, b) => b.matched.length - a.matched.length || b.score - a.score || b.modified - a.modified)
  for (const h of hits) perBoard[h.board] = (perBoard[h.board] ?? 0) + 1
  return {
    boardsSearched: searched,
    queries,
    count: hits.length,
    truncated: hits.length > limit,
    perBoard,
    hits: hits.slice(0, limit).map(({ score: _s, modified: _m, ...h }) => h),
  }
}
