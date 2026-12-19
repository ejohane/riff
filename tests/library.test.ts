import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Board } from '../src/core/board'
import { checkBoardName, freeName } from '../src/library/names'
import { createBoardFile, listSaved, renameBoardFile, restoreBoardFile, trashBoardFile } from '../server/library'

const dir = () => mkdtempSync(join(tmpdir(), 'riff-lib-'))
const files = (d: string) => readdirSync(d).filter((f) => f.endsWith('.riff')).sort()

describe('board names', () => {
  it('tidies spaces and refuses empty, hidden, over-long and control-character names', () => {
    expect(checkBoardName('  Launch   plan ')).toEqual({ ok: true, name: 'Launch plan' })
    expect(checkBoardName('   ').ok).toBe(false)
    expect(checkBoardName('.hidden').ok).toBe(false)
    expect(checkBoardName('x'.repeat(121)).ok).toBe(false)
    expect(checkBoardName('a\u0007b').ok).toBe(false)
    expect(checkBoardName(42).ok).toBe(false)
  })
  it('finds a free "Untitled" name, ignoring case', () => {
    expect(freeName('Untitled', [])).toBe('Untitled')
    expect(freeName('Untitled', ['untitled', 'Untitled 2'])).toBe('Untitled 3')
  })
})

describe('the library folder', () => {
  it('creates an empty board marked as made on purpose', () => {
    const d = dir()
    expect(createBoardFile(d, ' Q1 roadmap ')).toBe('Q1 roadmap')
    expect(files(d)).toEqual(['Q1%20roadmap.riff'])
    const b = new Board()
    b.load(new Uint8Array(readFileSync(join(d, 'Q1%20roadmap.riff'))))
    expect(b.size).toBe(0)
    expect(b.doc.getMap('meta').get('created')).toBeTypeOf('number')
  })

  it('refuses a name that is taken, ignoring case, on disk or open in a tab', () => {
    const d = dir()
    createBoardFile(d, 'Plan')
    expect(() => createBoardFile(d, 'plan')).toThrow('There is already a board called "plan".')
    expect(() => createBoardFile(d, 'Draft', ['draft'])).toThrow('already')
  })

  it('keeps names with slashes inside the folder', () => {
    const d = dir()
    createBoardFile(d, 'plans/../../2027')
    expect(files(d)).toEqual(['plans%2F..%2F..%2F2027.riff'])
    expect(listSaved(d).map((b) => b.name)).toEqual(['plans/../../2027'])
  })

  it('renames the file, keeps the content, and allows changing only the case', () => {
    const d = dir()
    const b = new Board()
    b.create({ type: 'note', x: 0, y: 0, w: 100, h: 100, text: 'hello', color: '#fff3a3' })
    writeFileSync(join(d, 'Sketches.riff'), b.encode())
    createBoardFile(d, 'Roadmap')
    expect(() => renameBoardFile(d, 'Sketches', 'roadmap')).toThrow('already')
    expect(renameBoardFile(d, 'Sketches', 'Logo')).toEqual({ name: 'Logo', moved: true })
    expect(renameBoardFile(d, 'Logo', 'LOGO')).toEqual({ name: 'LOGO', moved: true })
    expect(files(d)).toEqual(['LOGO.riff', 'Roadmap.riff'])
    const back = new Board()
    back.load(new Uint8Array(readFileSync(join(d, 'LOGO.riff'))))
    expect(back.all().map((i: any) => i.text)).toEqual(['hello'])
    // A board only a browser has: nothing to move here.
    expect(renameBoardFile(d, 'Ghost', 'Spirit')).toEqual({ name: 'Spirit', moved: false })
  })

  it('deletes into the trash, and restores from it', () => {
    const d = dir()
    createBoardFile(d, 'Scratch')
    const id = trashBoardFile(d, 'Scratch')!
    expect(files(d)).toEqual([])
    expect(listSaved(d)).toEqual([])
    expect(readdirSync(join(d, '.trash'))).toEqual([id])
    expect(restoreBoardFile(d, id, 'Scratch')).toBe('Scratch')
    expect(files(d)).toEqual(['Scratch.riff'])
    expect(() => restoreBoardFile(d, '../Scratch.riff', 'x')).toThrow('Nothing to restore')
    expect(trashBoardFile(d, 'Nope')).toBeNull()
  })
})
