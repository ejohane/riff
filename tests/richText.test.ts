import { describe, expect, it } from 'vitest'
import { attrOn, clearAttr, maxScale, setAttr, fromMarkdown, insertText, markOn, marksAt, plainOf, runsOf, setMark, storedRuns, toggleMark, toMarkdown, type TextRun } from '../src/core/richText'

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

describe('sizes and colours inside one item', () => {
  const r: TextRun[] = [{ t: 'Title\nbody text' }]

  it('gives a line its own size and a word its own colour', () => {
    let x = setAttr(r, 'size', 'XL', 0, 5)
    x = setAttr(x, 'color', '#e5484d', 11, 15)
    expect(x).toEqual([{ t: 'Title', size: 'XL' }, { t: '\nbody ' }, { t: 'text', color: '#e5484d' }])
    expect(attrOn(x, 'size', 0, 5)).toBe('XL')
    expect(attrOn(x, 'size', 0, 8)).toBeNull()
    expect(attrOn(x, 'color', 6, 10)).toBeUndefined()
    expect(maxScale(x)).toBe(2)
    expect(setAttr(x, 'size', undefined, 0, 15)).toEqual([{ t: 'Title\nbody ' }, { t: 'text', color: '#e5484d' }])
    expect(clearAttr(x, 'color')).toEqual([{ t: 'Title', size: 'XL' }, { t: '\nbody text' }])
  })

  it('sizes and colours go with typing like the other marks', () => {
    const x = setAttr(r, 'size', 'L', 0, 5)
    expect(insertText(x, 5, 5, '!', marksAt(x, 5))).toEqual([{ t: 'Title!', size: 'L' }, { t: '\nbody text' }])
  })

  it('round-trips through markdown spans', () => {
    const c: TextRun[] = [{ t: 'Q3 plan', size: 'XL', b: true }, { t: '\nowner ' }, { t: 'Erik', color: '#0b7cff', size: 'S' }, { t: ' <span> stays text' }]
    const md = toMarkdown(c)
    expect(md).toBe('<span size="XL">**Q3 plan**</span>\nowner <span size="S" color="#0b7cff">Erik</span> \\<span> stays text')
    expect(fromMarkdown(md)).toEqual(c)
    expect(fromMarkdown('<span size="l" color="red">Big</span> and <span size="huge">odd</span>')).toEqual([{ t: 'Big', size: 'L', color: 'red' }, { t: ' and odd' }])
  })
})

describe('agents give words their own size and colour', () => {
  it('reads span sizes and colour names', async () => {
    const { Board } = await import('../src/core/board')
    const { applyOps, readBoard } = await import('../src/agent/boardTools')
    const b = new Board()
    const r = applyOps(b, [{ op: 'create', ref: 's', type: 'shape', x: 0, y: 0, markdown: '<span size="XL">**Launch**</span>\nowner <span color="red">Erik</span>' }])
    const it = b.get(r.created.s) as { text: string; runs: TextRun[] }
    expect(it.text).toBe('Launch\nowner Erik')
    expect(it.runs).toEqual([{ t: 'Launch', b: true, size: 'XL' }, { t: '\nowner ' }, { t: 'Erik', color: '#e5484d' }])
    expect(readBoard(b).items[0].markdown).toBe('<span size="XL">**Launch**</span>\nowner <span color="#e5484d">Erik</span>')
  })
})
