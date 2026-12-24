import { describe, expect, it } from 'vitest'
import { applyOps, findItems, readBoard } from '../src/agent/boardTools'
import { checkQuery, inputsOf, onceEach, queryThings } from '../src/apps/things'
import { Board } from '../src/core/board'

const make = (ops: object[]) => {
  const b = new Board()
  return { b, id: applyOps(b, ops as any).created as Record<string, string> }
}

describe('fields', () => {
  it('are set, merged, removed, read and found', () => {
    const { b, id } = make([{ op: 'create', ref: 'n', type: 'note', x: 0, y: 0, text: 'Pricing', fields: { status: 'Doing', owner: 'Priya' } }, { op: 'create', type: 'note', x: 300, y: 0, text: 'Other' }])
    applyOps(b, [{ op: 'update', id: id.n, fields: { status: 'Done', owner: null, due: 'Fri' } }] as any)
    expect(b.get(id.n)!.fields).toEqual({ status: 'Done', due: 'Fri' })
    expect(readBoard(b, {}).items.find((i) => i.id === id.n)!.fields).toEqual({ status: 'Done', due: 'Fri' })
    expect(findItems(b, { fields: { status: 'Done' } }).items.map((i) => i.id)).toEqual([id.n])
    expect(findItems(b, { fields: { status: 'Doing' } }).count).toBe(0)
    expect(findItems(b, { fields: { due: true } }).count).toBe(1)
    expect(findItems(b, { text: 'fri' }).count).toBe(1)
  })
  it('that make no sense change nothing', () => {
    const { b } = make([{ op: 'create', type: 'note', x: 0, y: 0, text: 'x' }])
    for (const fields of [[], 'x', { a: {} }, { '': 1 }, { ['x'.repeat(41)]: 1 }]) expect(() => applyOps(b, [{ op: 'create', type: 'note', x: 0, y: 0, text: 'y', fields }] as any)).toThrow(/field/)
    expect(b.all()).toHaveLength(1)
  })
})

describe('what apps ask for', () => {
  const { b, id } = make([
    { op: 'create', ref: 'bd', type: 'board', x: 1000, y: 0, title: 'Later' },
    { op: 'create', ref: 'a', type: 'note', x: 0, y: 300, text: 'Second', fields: { status: 'Doing' } },
    { op: 'create', ref: 'b', type: 'note', x: 0, y: 0, text: 'First', color: 'blue', fields: { status: 'Done' } },
    { op: 'create', ref: 'c', type: 'note', x: 10, y: 10, text: 'Inside', parent: '$bd' },
    { op: 'create', ref: 'd', type: 'doc', x: 0, y: 600, markdown: '# Spec\n\n**Bold** plan' },
    { op: 'create', type: 'shape', x: 0, y: 900 },
    { op: 'create', ref: 'app', type: 'app', x: 2000, y: 0, title: 'Tracker', html: '<p></p>' },
    { op: 'create', ref: 'app2', type: 'app', x: 3000, y: 0, title: 'Count', html: '<p></p>' },
    { op: 'create', type: 'arrow', from: '$app', to: '$app2', text: 'work' },
    { op: 'create', type: 'arrow', from: '$bd', to: '$app2' },
    { op: 'create', type: 'arrow', from: '$app2', to: '$a' },
    { op: 'create', type: 'line', from: '$b', to: '$app2' },
  ])
  const titles = (q: object) => queryThings(b, 'B', checkQuery(q)).map((r) => r.title)

  it('comes back in reading order, by type, field, words or nested board', () => {
    expect(titles({ type: 'note', fields: { status: true } })).toEqual(['First', 'Second'])
    expect(titles({ fields: { status: ['Doing', 'Blocked'] } })).toEqual(['Second'])
    expect(titles({ inside: id.bd })).toEqual(['Inside'])
    expect(titles({ text: 'plan bold' })).toEqual(['Spec'])
    expect(queryThings(b, 'B', { type: 'doc' })[0].text).toContain('**Bold**')
    // The empty shape and the arrows are drawings.
    expect(queryThings(b, 'B', {}).some((r) => r.type === 'shape' || r.type === 'arrow')).toBe(false)
  })

  it('arrows bring what is at the other end, the way they point', () => {
    b.update(id.app, { output: [1, 2] } as any)
    const got = inputsOf(b, 'B', id.app2)
    expect(got.map((i) => i.title).sort()).toEqual(['Later', 'Tracker'])
    expect(got.find((i) => i.type === 'app')).toMatchObject({ output: [1, 2], label: 'work' })
    expect(got.find((i) => i.type === 'board')!.things!.map((t) => t.title)).toEqual(['Inside'])
  })

  it('one thing on two boards is one row, and a bad query says why', () => {
    const row = { board: 'A', type: 'note' as const, title: '', text: '', fields: {} }
    expect(onceEach([{ ...row, id: '1', thing: 't' }, { ...row, id: '2', thing: 't' }, { ...row, id: '3' }]).map((r) => r.id)).toEqual(['1', '3'])
    expect(() => checkQuery({ kind: 'note' })).toThrow(/kind/)
    expect(() => checkQuery('note')).toThrow(/object/)
  })
})
