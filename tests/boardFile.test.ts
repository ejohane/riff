import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { applyOps } from '../src/agent/boardTools'
import { BoardFile } from '../server/boardFile'

const open: BoardFile[] = []
const boardFile = (path: string, log?: (m: string) => void) => {
  const f = new BoardFile(path, log)
  open.push(f)
  return f
}
const note = (f: BoardFile, text: string) => applyOps(f.board, [{ op: 'create', type: 'note', x: 0, y: 0, text } as any])
const texts = (f: BoardFile) => f.board.all().map((i: any) => i.text).sort()
const path = () => join(mkdtempSync(join(tmpdir(), 'riff-file-')), 'b.riff')
afterEach(() => open.splice(0).forEach((f) => f.close()))

test('two processes saving one board keep both changes, and see each other', async () => {
  const p = path()
  const a = boardFile(p)
  const b = boardFile(p)
  note(a, 'from A')
  a.flush()
  note(b, 'from B') // b has not seen A's note yet
  b.flush()
  expect(texts(boardFile(p))).toEqual(['from A', 'from B'])
  await vi.waitFor(() => expect(texts(a)).toEqual(['from A', 'from B']), 4000)
  expect(readdirSync(join(p, '..'))).toEqual(['b.riff'])
})

test('a deleted item stays deleted when another copy saves', () => {
  const p = path()
  const a = boardFile(p)
  note(a, 'old')
  a.flush()
  const b = boardFile(p)
  a.board.delete(a.board.ids())
  a.flush()
  note(b, 'new')
  b.flush()
  expect(texts(boardFile(p))).toEqual(['new'])
})

test('a file that is not a board is never overwritten', () => {
  const p = path()
  const a = boardFile(p)
  note(a, 'mine')
  writeFileSync(p, 'this is not a board')
  const log = vi.fn()
  ;(a as any).log = log
  a.flush()
  expect(readFileSync(p, 'utf8')).toBe('this is not a board')
  expect(log.mock.calls[0][0]).toContain('could not save')
  expect(() => new BoardFile(p)).toThrow()
})

test('bookmarks and links are saved in the board file', async () => {
  const { Bookmarks } = await import('../src/nav/bookmarks')
  const p = path()
  const a = boardFile(p)
  const r = note(a, 'linked')
  const id = Object.values(r.created)[0] as string
  a.board.update(id, { link: 'bookmark:x' })
  new Bookmarks(a.board.doc).add({ id: 'x', name: 'Pricing corner', focus: null, view: { x: 0, y: 0, w: 800, h: 500 } })
  a.flush()
  const b = boardFile(p)
  expect(new Bookmarks(b.board.doc).list().map((m) => m.name)).toEqual(['Pricing corner'])
  expect(b.board.get(id)?.link).toBe('bookmark:x')
})
