/**
 * What a board looks like and says, for its card in the library: a picture of
 * everything on it (the same drawing PNG export uses) and its words, so the
 * library can be searched by what is on a board, not just its name.
 */
import { Board, type Item } from '../core/board'
import { docMarkdown } from '../agent/docText'
import { exportSvg } from '../export/svg'

export interface BoardPreview {
  /** An SVG picture of the board, or null when it is empty. */
  svg: string | null
  items: number
  /** Everything written on the board, lower-cased, for search. */
  text: string
}

const words = (board: Board, it: Item): string => {
  switch (it.type) {
    case 'doc':
      return docMarkdown(board.docContent(it.id))
    case 'embed':
      return `${it.title ?? ''} ${it.url}`
    case 'ink':
      return ''
    default:
      return 'text' in it && typeof it.text === 'string' ? it.text : ''
  }
}

export const previewBoard = (bytes: Uint8Array): BoardPreview => {
  const board = new Board()
  board.load(bytes)
  const all = board.all()
  const text = all
    .map((it) => words(board, it))
    .join('\n')
    .replace(/[#*_>`[\]()-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const svg = all.length ? exportSvg(board, all, { padding: 48 }).svg : null
  board.doc.destroy()
  return { svg, items: all.length, text }
}

/** A short piece of `text` around the first match of `q`, for showing why a board matched. */
export const snippet = (text: string, q: string, span = 60): string | null => {
  const i = text.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0) return null
  const start = Math.max(0, i - Math.floor((span - q.length) / 2))
  const end = Math.min(text.length, start + span)
  return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '')
}
