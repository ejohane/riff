import { describe, expect, it } from 'vitest'
import { Board } from '../src/core/board'
import { canDive, canEdit, defineItemType, itemTypeNamed, itemTypeOf, removeItemType } from '../src/core/itemTypes'
import { applyOps, readBoard } from '../src/agent/boardTools'
import { itemText, itemTitle } from '../src/nav/search'

describe('item types', () => {
  it('the sticky note is defined through the item-type interface', () => {
    const note = itemTypeNamed('note')!
    expect(note.label).toBe('Sticky note')
    const b = new Board()
    const id = b.create({ type: 'note', x: 0, y: 0, w: 200, h: 200, text: 'Ship it\nFriday', color: '#fff3a3' })
    const n = b.get(id)!
    expect(itemTypeOf(n)).toBe(note)
    expect(canDive(n) && canEdit(n)).toBe(true)
    expect(itemTitle(b, n)).toBe('Ship it')
    expect(itemText(b, n)).toBe('Ship it\nFriday')
  })

  it('names are checked: Riff keeps its own, and two extensions cannot share one', () => {
    expect(() => defineItemType({ type: 'note', label: 'x' })).toThrow(/one of Riff's own item types/)
    expect(() => defineItemType({ type: '9lives', label: 'x' })).toThrow(/needs a type name/)
    const off = defineItemType({ type: 'counter', label: 'Counter', title: (i: any) => `Count: ${i.data.n}` })
    expect(() => defineItemType({ type: 'counter', label: 'Again' })).toThrow(/already defined/)
    off()
    expect(itemTypeNamed('counter')).toBeUndefined()
  })

  it('agents create, update and read extension items; unknown names get a hint', () => {
    const off = defineItemType({ type: 'counter', label: 'Counter', size: { w: 200, h: 140 }, data: { n: 0, step: 1 }, title: (i: any) => `Count: ${i.data.n}` })
    const b = new Board()
    const r = applyOps(b, [{ op: 'create', ref: 'c', type: 'custom', custom: 'counter', x: 10, y: 20, data: { n: 5 } }])
    const c = b.get(r.created.c)!
    expect(c).toMatchObject({ type: 'custom', custom: 'counter', w: 200, h: 140, data: { n: 5, step: 1 } })
    expect(itemTitle(b, c)).toBe('Count: 5')
    applyOps(b, [{ op: 'update', id: c.id, data: { n: 6, step: null } }])
    expect(b.get(c.id)).toMatchObject({ data: { n: 6 } })
    expect(readBoard(b, {}).items[0]).toMatchObject({ type: 'custom', custom: 'counter', data: { n: 6 } })
    expect(() => applyOps(b, [{ op: 'create', type: 'counter' as 'custom', x: 0, y: 0 }])).toThrow(/use type "custom" with custom/)
    expect(() => applyOps(b, [{ op: 'create', type: 'custom', x: 0, y: 0 }])).toThrow(/custom items need custom/)
    expect(() => applyOps(b, [{ op: 'create', type: 'custom', custom: 'note', x: 0, y: 0 }])).toThrow(/one of Riff's own item types/)
    // A file that already holds one still never borrows the note's spec.
    const odd = b.create({ type: 'custom', custom: 'note', x: 0, y: 0, w: 10, h: 10, data: {} } as any)
    expect(itemTypeOf(b.get(odd)!)).toBeUndefined()
    expect(() => itemTitle(b, b.get(odd)!)).not.toThrow()
    off()
    // Without its type (no extension here), it still reads, keeps its data and can be changed.
    expect(itemTitle(b, b.get(c.id)!)).toBe('counter')
    applyOps(b, [{ op: 'update', id: c.id, data: { n: 7 } }])
    expect(b.get(c.id)).toMatchObject({ data: { n: 7 } })
    removeItemType('counter')
  })
})

describe('apps on the board', () => {
  it('agents create, update and read an app; its state is searchable; bad input is refused', () => {
    const b = new Board()
    const r = applyOps(b, [{ op: 'create', ref: 'a', type: 'app', title: 'Poll', x: 0, y: 0, html: '<p>poll</p>', state: { options: ['Tacos', 'Pizza'] } } as any])
    const a = b.get(r.created.a)!
    expect(a).toMatchObject({ type: 'app', title: 'Poll', w: 560, h: 420, state: { options: ['Tacos', 'Pizza'] } })
    expect(itemTypeOf(a)?.label).toBe('App')
    expect(canDive(a) && canEdit(a)).toBe(true)
    expect(itemTitle(b, a)).toBe('Poll')
    expect(itemText(b, a)).toContain('Pizza')
    applyOps(b, [{ op: 'update', id: a.id, state: { votes: { Tacos: 2 } } } as any])
    expect(b.get(a.id)).toMatchObject({ state: { options: ['Tacos', 'Pizza'], votes: { Tacos: 2 } } })
    expect(readBoard(b, {}).items[0]).toMatchObject({ type: 'app', html: '<p>poll</p>', state: { votes: { Tacos: 2 } } })
    expect(() => applyOps(b, [{ op: 'create', type: 'app', x: 0, y: 0 } as any])).toThrow(/html/)
    expect(() => applyOps(b, [{ op: 'create', type: 'app', x: 0, y: 0, html: 'x'.repeat(500_001) } as any])).toThrow(/html/)
  })
})
