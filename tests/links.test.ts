import { describe, expect, test } from 'vitest'
import { applyOps, readBoard } from '../src/agent/boardTools'
import { copyItems } from '../src/agent/copyItems'
import { itemLink, parseItemLink } from '../src/agent/libraryTools'
import { Board } from '../src/core/board'
import { rememberName } from '../src/core/names'
import { fromMarkdown, insertText, marksAt, plainOf, toMarkdown } from '../src/core/richText'
import { Graph, describeWalk } from '../src/graph/graph'
import { searchOtherBoards } from '../src/nav/everywhere'

const make = (...ops: any[]) => {
  const b = new Board()
  const ids = ops.length ? applyOps(b, ops).created : {}
  return { b, ids }
}

describe('links in text on the board', () => {
  test('markdown both ways, brackets and formatting included', () => {
    const runs = fromMarkdown('See **[the _plan_](riff://Q3/abc)** and [web](https://x.dev/a), not [this](javascript:alert(1))')
    expect(runs.filter((r) => r.link).map((r) => [r.t, r.link])).toEqual([['the ', 'riff://Q3/abc'], ['plan', 'riff://Q3/abc'], ['web', 'https://x.dev/a']])
    expect(plainOf(runs)).toBe('See the plan and web, not [this](javascript:alert(1))')
    const again = fromMarkdown(toMarkdown(runs))
    expect(plainOf(again)).toBe(plainOf(runs))
    // Two styles, still one link.
    expect(toMarkdown(runs).match(/riff:/g)).toHaveLength(1)
    expect(again.filter((r) => r.link?.startsWith('riff')).map((r) => r.t).join('')).toBe('the plan')
    const odd = [{ t: 'a [draft] name', link: 'riff://B/1' }, { t: ' then [x](https://not.a.link)' }]
    expect(fromMarkdown(toMarkdown(odd))).toEqual(odd)
  })
  test('typing after a link is not part of it; typing inside it is', () => {
    const runs = fromMarkdown('[Plan](riff://B/1)')
    expect(marksAt(runs, 4)).toEqual({})
    expect(insertText(runs, 2, 2, 'x', marksAt(runs, 2))).toEqual([{ t: 'Plxan', link: 'riff://B/1' }])
  })
  test('a board name with brackets survives in a markdown link', () => {
    const l = itemLink('Q3 (draft)', 'n1')
    expect(fromMarkdown(`[x](${l})`)).toEqual([{ t: 'x', link: l }])
    expect(parseItemLink(l)).toEqual({ board: 'Q3 (draft)', id: 'n1' })
  })
})

describe('what links here', () => {
  const lib = () => {
    const plan = make({ op: 'create', ref: 'p', type: 'doc', x: 0, y: 0, markdown: '# Launch plan\n\nShip it.' }, { op: 'create', ref: 'n', type: 'note', x: 900, y: 0, text: 'Loose note' })
    const at = itemLink('Plan', plan.ids.p)
    const day = make(
      { op: 'create', ref: 'd', type: 'doc', x: 0, y: 0, markdown: `# Tuesday\n\n- [ ] Read **the** [plan](${at}) before noon\n- Lunch` },
      { op: 'create', ref: 's', type: 'note', x: 900, y: 0, markdown: `Ask about [it](${at})` },
      { op: 'create', ref: 'l', type: 'shape', x: 1500, y: 0, text: 'Whole box', link: at },
      { op: 'create', ref: 'm', type: 'note', x: 1800, y: 0, text: 'The launch plan needs an owner' },
    )
    return { plan, day, at, boards: [{ name: 'Plan', board: plan.b }, { name: 'Days', board: day.b }] }
  }
  test('links and mentions by name, from any board, with the words around them', () => {
    const { plan, boards } = lib()
    const g = new Graph().update(boards)
    const r = g.backlinks({ board: 'Plan', id: plan.ids.p })
    expect(r.links.map((l) => [l.thing.board, l.thing.title, l.says])).toEqual([
      ['Days', 'Tuesday', 'Read the plan before noon'],
      ['Days', 'Ask about it', 'Ask about it'],
      ['Days', 'Whole box', ''],
    ])
    expect(r.names.map((l) => l.says)).toEqual(['The launch plan needs an owner'])
    expect(g.linkedOn('Plan')).toEqual({ [plan.ids.p]: 3 })
    expect(g.linkedOn('Days')).toEqual({})
  })
  test('a renamed board: old links still lead there, unless another board has that name now', () => {
    const { plan, boards } = lib()
    rememberName(plan.b.doc, 'Plan')
    const g = new Graph().update([{ name: 'Launch 2027', board: plan.b }, boards[1]])
    expect(g.linkedOn('Launch 2027')).toEqual({ [plan.ids.p]: 3 })
    expect(g.resolve({ board: 'plan', id: '' })).toEqual({ board: 'Launch 2027', id: '' })
    // Even a board renamed by hand, in the folder, is found by the item.
    expect(new Graph().update([{ name: 'Moved', board: lib().plan.b }]).resolve({ board: 'Plan', id: 'gone' })).toEqual({ board: 'Plan', id: 'gone' })
    const taken = make({ op: 'create', type: 'note', x: 0, y: 0, text: 'New' })
    g.update([{ name: 'Launch 2027', board: plan.b }, { name: 'Plan', board: taken.b }, boards[1]])
    expect(g.resolve({ board: 'Plan', id: '' })).toEqual({ board: 'Plan', id: '' })
    expect(g.resolve({ board: 'Plan', id: plan.ids.p }).board).toBe('Launch 2027')
  })
  test('an agent gets the line a link is in, and which way it points', () => {
    const { plan, boards } = lib()
    const w = describeWalk(new Graph().update(boards).walk({ board: 'Plan', id: plan.ids.p }, { kinds: ['link', 'mention'] })!)
    expect(w.found.map((f: any) => [f.title, f.says, f.how])).toContainEqual(['Tuesday', 'Read the plan before noon', ['mentioned in']])
  })
  test('a copy on another board keeps its link, now leading back', () => {
    const src = make({ op: 'create', ref: 'a', type: 'note', x: 0, y: 0, text: 'Target' }, { op: 'create', ref: 'b', type: 'note', x: 300, y: 0, text: 'Points', link: '$a' })
    const dst = new Board()
    const { top } = copyItems(src.b, dst, [src.ids.b], { from: 'One' })
    expect(dst.get(top[0])!.link).toBe(itemLink('One', src.ids.a))
  })
  test('agents read and set links, and a wrong one is refused', () => {
    const { b, ids } = make({ op: 'create', ref: 'a', type: 'note', x: 0, y: 0, text: 'A', link: 'riff://Plan/x' })
    expect(readBoard(b, {}).items[0].link).toBe('riff://Plan/x')
    expect(() => applyOps(b, [{ op: 'update', id: ids.a, link: 'nope' }])).toThrow(/link must be/)
    applyOps(b, [{ op: 'update', id: ids.a, link: null }])
    expect(b.get(ids.a)!.link).toBeFalsy()
  })
})

test('the exact name comes first, however many others hold the same words', () => {
  const many = make(...Array.from({ length: 60 }, (_, i) => ({ op: 'create', type: i % 2 ? 'doc' : 'note', x: i * 300, y: 0, ...(i % 2 ? { markdown: `# Plan ${i} for the board launch` } : { text: `Launch the board: plan ${i}` }) })))
  const other = make({ op: 'create', type: 'note', x: 0, y: 0, text: 'Launch plan' }).b
  const boards = [{ name: 'Many', board: many.b, modified: 2 }, { name: 'One', board: other, modified: 1 }]
  expect(searchOtherBoards(boards, 'launch plan')[0]).toMatchObject({ board: 'One', title: 'Launch plan' })
})
