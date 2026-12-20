import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { Board } from '../src/core/board'
import { canDive } from '../src/core/itemTypes'
import { applyOps, findItems, readBoard } from '../src/agent/boardTools'

// A nested board's item type was 'frame' until "board" became the only noun.
// Boards saved before then, and agents that learned the old word, must keep working.
describe('nested boards are type "board", and the old "frame" still works', () => {
  it('a board file saved with "frame" items opens with them as nested boards', () => {
    // Build the old file format by hand, the way the previous version wrote it.
    const old = new Y.Doc()
    const m = new Y.Map<unknown>()
    for (const [k, v] of Object.entries({ type: 'frame', x: 0, y: 0, w: 960, h: 600, s: 1, z: 1, text: 'Old plan', color: '#0b7cff' })) m.set(k, v)
    old.getMap('items').set('f1', m)
    const file = Y.encodeStateAsUpdate(old)

    const b = new Board()
    b.load(file)
    expect(b.get('f1')?.type).toBe('board')
    expect(canDive(b.get('f1'))).toBe(true)
    const r = readBoard(b, {})
    expect(r.items.find((i) => i.id === 'f1')).toMatchObject({ type: 'board', title: 'Old plan' })
  })

  it('an agent that says "frame" creates and finds a nested board', () => {
    const b = new Board()
    const r = applyOps(b, [{ op: 'create', ref: 'f', type: 'frame' as 'board', x: 0, y: 0, title: 'Plan' }])
    expect(b.get(r.created.f)?.type).toBe('board')
    expect(findItems(b, { type: 'frame' as 'board' }).items.map((i) => i.id)).toEqual([r.created.f])
  })

  it('new nested boards are written as "board"', () => {
    const b = new Board()
    const r = applyOps(b, [{ op: 'create', ref: 'f', type: 'board', x: 0, y: 0, title: 'Plan' }])
    expect(b.items.get(r.created.f)!.get('type')).toBe('board')
  })
})
