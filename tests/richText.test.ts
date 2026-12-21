import { describe, expect, it } from 'vitest'
import { fromMarkdown, insertText, markOn, marksAt, plainOf, runsOf, setMark, storedRuns, toggleMark, toMarkdown, type TextRun } from '../src/core/richText'

describe('rich text runs', () => {
  const r: TextRun[] = [{ t: 'make this ' }, { t: 'bold', b: true }, { t: ' now' }]

  it('toggles a mark on part of the text and back', () => {
    const on = toggleMark([{ t: 'hello world' }], 'b', 6, 11)
    expect(on).toEqual([{ t: 'hello ' }, { t: 'world', b: true }])
    expect(toggleMark(on, 'b', 6, 11)).toEqual([{ t: 'hello world' }])
  })

  it('adds the mark across a partly formatted range, removes it when all of it has it', () => {
    const on = toggleMark(r, 'b', 5, 14)
    expect(on).toEqual([{ t: 'make ' }, { t: 'this bold', b: true }, { t: ' now' }])
    expect(markOn(on, 'b', 5, 14)).toBe(true)
    expect(toggleMark(on, 'b', 10, 14)).toEqual([{ t: 'make ' }, { t: 'this ', b: true }, { t: 'bold now' }])
  })

  it('stacks marks and keeps the characters', () => {
    const x = setMark(setMark(r, 'i', true, 0, 4), 'u', true, 2, 12)
    expect(plainOf(x)).toBe('make this bold now')
    expect(marksAt(x, 3)).toEqual({ i: true, u: true })
    expect(marksAt(x, 12)).toEqual({ b: true, u: true })
  })

  it('inserts typed text with the marks asked for', () => {
    expect(insertText(r, 14, 14, '!', { b: true })).toEqual([{ t: 'make this ' }, { t: 'bold!', b: true }, { t: ' now' }])
    expect(insertText(r, 0, 18, 'x', {})).toEqual([{ t: 'x' }])
  })

  it('ignores runs that no longer match the text', () => {
    expect(runsOf({ text: 'make this bold now', runs: r })).toEqual(r)
    expect(runsOf({ text: 'changed by an agent', runs: r })).toEqual([{ t: 'changed by an agent' }])
    expect(runsOf({ text: 'plain' })).toEqual([{ t: 'plain' }])
    expect(storedRuns([{ t: 'plain' }])).toBeNull()
  })
})

describe('inline markdown', () => {
  it('reads every mark', () => {
    expect(fromMarkdown('a **b** _c_ <u>d</u> ~~e~~ `f` ==g==')).toEqual([
      { t: 'a ' },
      { t: 'b', b: true },
      { t: ' ' },
      { t: 'c', i: true },
      { t: ' ' },
      { t: 'd', u: true },
      { t: ' ' },
      { t: 'e', s: true },
      { t: ' ' },
      { t: 'f', code: true },
      { t: ' ' },
      { t: 'g', hl: true },
    ])
  })

  it('leaves lone markers and snake_case alone', () => {
    expect(fromMarkdown('2 * 3 = 6, snake_case_name, a**')).toEqual([{ t: '2 * 3 = 6, snake_case_name, a**' }])
    expect(fromMarkdown('*it* and **bold _both_**')).toEqual([{ t: 'it', i: true }, { t: ' and ' }, { t: 'bold ', b: true }, { t: 'both', b: true, i: true }])
  })

  it('round-trips', () => {
    const cases: TextRun[][] = [
      [{ t: 'make this ' }, { t: 'bold', b: true }, { t: ' now' }],
      [{ t: 'two words', b: true, i: true }, { t: ' x' }],
      [{ t: 'a*b_c `d` ==e== <u>f</u> \\ ~' }],
      [{ t: 'Q3 ' }, { t: 'risk', hl: true, u: true }, { t: '\nnext line ' }, { t: 'npm test', code: true }],
    ]
    for (const c of cases) expect(fromMarkdown(toMarkdown(c))).toEqual(c)
  })
})

describe('agents and formatted text', () => {
  it('writes formatting with markdown and reads it back', async () => {
    const { Board } = await import('../src/core/board')
    const { applyOps, readBoard } = await import('../src/agent/boardTools')
    const b = new Board()
    const r = applyOps(b, [
      { op: 'create', ref: 'n', type: 'note', x: 0, y: 0, markdown: 'Ship **Friday**, not _Monday_' },
      { op: 'create', ref: 's', type: 'shape', x: 300, y: 0, text: 'plain' },
    ])
    const n = b.get(r.created.n) as { text: string; runs: TextRun[] }
    expect(n.text).toBe('Ship Friday, not Monday')
    expect(n.runs).toEqual([{ t: 'Ship ' }, { t: 'Friday', b: true }, { t: ', not ' }, { t: 'Monday', i: true }])
    const read = readBoard(b)
    expect(read.items.find((i) => i.id === r.created.n)!.markdown).toBe('Ship **Friday**, not _Monday_')
    expect(read.items.find((i) => i.id === r.created.s)!.markdown).toBeUndefined()

    applyOps(b, [{ op: 'update', id: r.created.s, markdown: '==risk==' }])
    expect(runsOf(b.get(r.created.s) as never)).toEqual([{ t: 'risk', hl: true }])
    // New plain text drops formatting that no longer fits it.
    applyOps(b, [{ op: 'update', id: r.created.n, text: 'Moved to Monday' }])
    expect((b.get(r.created.n) as { runs: unknown }).runs).toBeNull()
  })
})
