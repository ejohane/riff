/**
 * Search from where you are outwards: what you are inside first, then the
 * rest of this board, then your other boards. Pure: it is handed the boards,
 * so it runs the same in the browser, on Riff's server and in tests.
 */
import { itemBox, type Board } from '../core/board'
import { marksFor, matchesQuery, queryTerms, searchBoard, type SearchCache, type SearchHit } from './search'

/** A match on another board in the library. An empty `id` is the board itself, found by its name. */
export interface BoardHit extends SearchHit {
  board: string
  /** When that board was last changed, ms since 1970. */
  modified: number
}

export interface OtherBoard {
  name: string
  board: Board
  modified: number
  /** Kept between searches while the board is unchanged. */
  cache?: SearchCache
}

/** Every match on the board you are on, nearest first: those inside `focus`, and the rest. */
export const searchNearby = (board: Board, query: string, from: { focus: string | null; x: number; y: number }, cache?: SearchCache): { inside: SearchHit[]; rest: SearchHit[] } => {
  const focus = from.focus && board.has(from.focus) ? from.focus : null
  // How far out you go before an item is inside what you're in: 0 here, 1 the board around it, and so on.
  const around = new Map<string, number>()
  if (focus) [focus, ...board.ancestors(focus).map((a) => a.id)].forEach((id, i) => around.set(id, i))
  const stepsOut = (id: string) => {
    for (const x of [id, ...board.ancestors(id).map((a) => a.id)]) {
      const n = around.get(x)
      if (n !== undefined) return n
    }
    return around.size
  }
  const placed = searchBoard(board, query, Infinity, cache).map((hit) => {
    const b = itemBox(board.get(hit.id)!)
    return { hit, out: stepsOut(hit.id), away: Math.hypot(b.x + b.w / 2 - from.x, b.y + b.h / 2 - from.y) }
  })
  placed.sort((a, b) => a.out - b.out || b.hit.score - a.hit.score || a.away - b.away)
  return {
    inside: focus ? placed.filter((p) => p.out === 0).map((p) => p.hit) : [],
    rest: placed.filter((p) => !focus || p.out > 0).map((p) => p.hit),
  }
}

/** Best match first; between equals, the board changed most recently. */
export const byRelevance = (a: BoardHit, b: BoardHit) => b.score - a.score || b.modified - a.modified || a.board.localeCompare(b.board)

/** Matches on other boards: the boards' names, and everything written on them. */
export const searchOtherBoards = (boards: OtherBoard[], query: string, limit = 30): BoardHit[] => {
  const terms = queryTerms(query)
  const hits: BoardHit[] = []
  for (const { name, board, modified, cache } of boards) {
    if (matchesQuery(name, query)) {
      const exact = name.toLowerCase() === terms.join(' ')
      hits.push({ board: name, modified, id: '', type: 'board', title: name, snippet: '', path: [], pathIds: [], score: terms.length * (exact ? 140 : 90), titleMarks: marksFor(name, terms), snippetMarks: [] })
    }
    for (const h of searchBoard(board, query, limit, cache)) hits.push({ ...h, board: name, modified })
  }
  return hits.sort(byRelevance).slice(0, limit)
}
