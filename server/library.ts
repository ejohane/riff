/**
 * The library on disk: every root board is one `.riff` file in the boards
 * folder (~/boards unless RIFF_BOARDS says otherwise). This file names,
 * creates, renames and deletes those files. Deleted boards go to a `.trash`
 * folder inside it, so a delete can be undone.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Board } from '../src/core/board'
import { checkBoardName } from '../src/library/names'

export interface SavedBoard {
  name: string
  /** Last saved, ms since 1970. */
  modified: number
  bytes: number
}

export class LibraryError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

/** Encoded, so a name can never reach outside the boards folder. */
export const boardPath = (dir: string, name: string) => join(dir, `${encodeURIComponent(name)}.riff`)
const trashDir = (dir: string) => join(dir, '.trash')

export const listSaved = (dir: string): SavedBoard[] => {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => f.endsWith('.riff') && !f.startsWith('.'))
    .flatMap((f) => {
      try {
        const s = statSync(join(dir, f))
        return s.isFile() ? [{ name: decodeURIComponent(f.slice(0, -5)), modified: s.mtimeMs, bytes: s.size }] : []
      } catch {
        return []
      }
    })
    .sort((a, b) => b.modified - a.modified)
}

/** A board of that name already, ignoring case (the Mac's disk ignores it too)? */
export const nameTaken = (dir: string, name: string, others: Iterable<string> = []) => {
  const n = name.toLowerCase()
  for (const o of others) if (o.toLowerCase() === n) return true
  return listSaved(dir).some((b) => b.name.toLowerCase() === n)
}

const valid = (name: unknown): string => {
  const r = checkBoardName(name)
  if (!r.ok) throw new LibraryError(r.error)
  return r.name
}

/** A new, empty board file. It is marked as made on purpose, so Riff doesn't fill it with the welcome items. */
export const createBoardFile = (dir: string, name: unknown, open: Iterable<string> = []): string => {
  const n = valid(name)
  if (nameTaken(dir, n, open)) throw new LibraryError(`There is already a board called "${n}".`, 409)
  const board = new Board()
  board.doc.getMap('meta').set('created', Date.now())
  mkdirSync(dir, { recursive: true })
  writeFileSync(boardPath(dir, n), board.encode(), { flag: 'wx' })
  return n
}

/** Rename a board's file. Returns false when there was no file (the board lives only in a browser). */
export const renameBoardFile = (dir: string, from: string, to: unknown, open: Iterable<string> = [], beforeMove: () => void = () => {}): { name: string; moved: boolean } => {
  const n = valid(to)
  const others = [...open].filter((o) => o !== from)
  const sameIgnoringCase = n.toLowerCase() === from.toLowerCase()
  if (!sameIgnoringCase && nameTaken(dir, n, others)) throw new LibraryError(`There is already a board called "${n}".`, 409)
  beforeMove()
  const src = boardPath(dir, from)
  if (!existsSync(src)) return { name: n, moved: false }
  renameSync(src, boardPath(dir, n))
  return { name: n, moved: true }
}

/** Move a board's file to the trash. Returns the id to restore it with, or null when there was no file. */
export const trashBoardFile = (dir: string, name: string, beforeMove: () => void = () => {}): string | null => {
  beforeMove()
  const src = boardPath(dir, name)
  if (!existsSync(src)) return null
  mkdirSync(trashDir(dir), { recursive: true })
  const id = `${encodeURIComponent(name)}@${Date.now()}.riff`
  renameSync(src, join(trashDir(dir), id))
  return id
}

export const restoreBoardFile = (dir: string, trashId: unknown, name: unknown, open: Iterable<string> = []): string => {
  if (typeof trashId !== 'string' || !/^[^/\\]+@\d+\.riff$/.test(trashId)) throw new LibraryError('Nothing to restore.')
  const n = valid(name)
  const src = join(trashDir(dir), trashId)
  if (!existsSync(src)) throw new LibraryError('That board is no longer in the trash.', 404)
  if (nameTaken(dir, n, open)) throw new LibraryError(`There is already a board called "${n}".`, 409)
  renameSync(src, boardPath(dir, n))
  return n
}
