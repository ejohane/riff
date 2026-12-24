import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { applyOps } from '../src/agent/boardTools'
import { docMarkdown } from '../src/agent/docText'
import { copyItems } from '../src/agent/copyItems'
import { Board, LOCAL_ORIGIN } from '../src/core/board'
import { Thing, isThingId } from '../src/core/things'
import { Graph } from '../src/graph/graph'
import { RiffHost } from '../server/host'

/** Two boards with one document, note and app each on both. */
const pair = () => {
  const things = new Map<string, Thing>()
  const a = new Board()
  const b = new Board()
  for (const x of [a, b]) x.resolveThing = (id) => things.get(id)
  // Tabs each have their own copy of a thing, so only one of these two undoes what was done to it.
  a.undoThings = true
  const { created } = applyOps(a, [
    { op: 'create', ref: 'doc', type: 'doc', x: 0, y: 0, markdown: '# Plan\n\nShip it' },
    { op: 'create', ref: 'note', type: 'note', x: 700, y: 0, text: 'Ask Priya', color: 'yellow' },
    { op: 'create', ref: 'app', type: 'app', x: 1000, y: 0, title: 'Poll', html: '<p>hi</p>', state: { n: 1 } },
  ] as any) as any
  const ids = created as Record<string, string>
  const same = new Map<string, string>()
  for (const [k, id] of Object.entries(ids)) {
    const t = new Thing(`thing${k}`)
    a.fillThing(id, t)
    things.set(t.id, t)
    a.setThing(id, t.id)
    same.set(id, t.id)
  }
  const r = copyItems(a, b, Object.values(ids), { things: same })
  a.undo.clear()
  b.undo.clear()
  return { a, b, things, ids, there: (k: string) => r.created[ids[k]] }
}
const text = (b: Board, id: string) => docMarkdown(b.docContent(id)).trim()

describe('one thing on two boards', () => {
  it('shows a change made on either board on both, and keeps place and size apart', () => {
    const { a, b, ids, there } = pair()
    expect(text(b, there('doc'))).toBe('# Plan\n\nShip it')
    expect(b.get(there('note'))).toMatchObject({ text: 'Ask Priya' })
    const heard: string[] = []
    b.onChange((c) => heard.push(...c.updated))
    a.update(ids.note, { text: 'Ask Sam', color: 'blue', x: 5000 } as any)
    expect(b.get(there('note'))).toMatchObject({ text: 'Ask Sam', color: 'blue' })
    expect(b.get(there('note'))!.x).not.toBe(5000)
    expect(heard).toContain(there('note'))
    b.update(there('app'), { state: { n: 2 } } as any)
    expect((a.get(ids.app) as any).state).toEqual({ n: 2 })
    applyOps(b, [{ op: 'update', id: there('doc'), appendMarkdown: 'On Friday' }] as any)
    expect(text(a, ids.doc)).toContain('On Friday')
  })

  it('undoes across what is shared and what is not, last change first', () => {
    const { a, ids, b, there } = pair()
    const step = (p: object) => (a.stopCapturing(), a.update(ids.note, p as any), a.stopCapturing())
    const x = a.get(ids.note)!.x
    step({ x: 900 })
    step({ text: 'Two' })
    step({ x: 950, text: 'Three' })
    a.undo.undo()
    expect(a.get(ids.note)).toMatchObject({ x: 900, text: 'Two' })
    a.undo.undo()
    expect(b.get(there('note'))).toMatchObject({ text: 'Ask Priya' })
    expect(a.get(ids.note)!.x).toBe(900)
    a.undo.undo()
    expect(a.get(ids.note)!.x).toBe(x)
    a.undo.redo()
    a.undo.redo()
    a.undo.redo()
    expect(a.get(ids.note)).toMatchObject({ x: 950, text: 'Three' })
    a.undo.undo()
    step({ x: 1 })
    // Something new was done: the undone words can't come back.
    a.undo.redo()
    expect(a.get(ids.note)).toMatchObject({ x: 1, text: 'Two' })
  })

  it("leaves the other board's changes alone when undoing here", () => {
    const { a, b, ids, there, things } = pair()
    a.update(ids.note, { text: 'Mine' } as any)
    a.stopCapturing()
    Y.transact(things.get('thingapp')!.doc, () => things.get('thingapp')!.map.set('title', 'Vote'), 'elsewhere')
    a.undo.undo()
    expect(a.get(ids.note)).toMatchObject({ text: 'Ask Priya' })
    expect(b.get(there('app'))).toMatchObject({ title: 'Vote' })
  })

  it('made separate, keeps what it says and stops changing; undo joins them again', () => {
    const { a, b, ids, there } = pair()
    a.update(ids.note, { text: 'New words' } as any)
    applyOps(a, [{ op: 'update', id: ids.doc, appendMarkdown: 'More' }] as any)
    b.separate(there('note'))
    b.separate(there('doc'))
    b.stopCapturing()
    a.update(ids.note, { text: 'Later' } as any)
    applyOps(a, [{ op: 'update', id: ids.doc, appendMarkdown: 'Later' }] as any)
    expect(b.get(there('note'))).toMatchObject({ text: 'New words' })
    expect(text(b, there('doc'))).toBe('# Plan\n\nShip it\n\nMore')
    b.undo.undo()
    expect(b.get(there('note'))).toMatchObject({ text: 'Later' })
  })

  it('a copy is a copy, and a saved file needs nothing else', () => {
    const { a, b, ids } = pair()
    a.update(ids.note, { text: 'Fresh' } as any)
    const r = copyItems(a, b, [ids.note])
    expect(b.get(r.top[0])).toMatchObject({ text: 'Fresh' })
    expect(b.get(r.top[0])!.thing).toBeUndefined()
    applyOps(a, [{ op: 'update', id: ids.doc, appendMarkdown: 'Fresh too' }] as any)
    const alone = new Board()
    alone.load(a.encodeAlone())
    expect(alone.thingIds().size).toBe(0)
    expect(alone.get(ids.note)).toMatchObject({ text: 'Fresh' })
    expect(text(alone, ids.doc)).toContain('Fresh too')
    expect(a.thingIds().size).toBe(3)
  })

  it('without its document, an item shows what its board last kept', () => {
    const { a, ids } = pair()
    const lost = new Board()
    lost.load(a.encode())
    expect(lost.get(ids.note)).toMatchObject({ text: 'Ask Priya' })
    expect(text(lost, ids.doc)).toBe('# Plan\n\nShip it')
  })

  it('a dropped gesture on a shared note leaves nothing to redo', () => {
    const { a, ids } = pair()
    a.beginGesture()
    a.update(ids.note, { text: 'Half', x: 1 } as any)
    a.endGesture(false)
    expect(a.get(ids.note)).toMatchObject({ text: 'Ask Priya' })
    a.undo.redo()
    expect(a.get(ids.note)).toMatchObject({ text: 'Ask Priya' })
  })

  it('is one connection between boards, and one neighbour however many boards it is on', () => {
    const { a, b, ids, there } = pair()
    const by = applyOps(b, [{ op: 'create', ref: 's', type: 'shape', x: 0, y: 900, text: 'Start' }, { op: 'create', type: 'arrow', from: '$s', to: there('note') }] as any) as any
    const g = new Graph().update([{ name: 'A', board: a }, { name: 'B', board: b }])
    const near = g.around({ board: 'A', id: ids.note })!.near
    expect(near[0]).toMatchObject({ thing: { board: 'B', id: there('note') }, why: [{ kind: 'also' }] })
    expect(g.around({ board: 'B', id: by.created.s })!.near.filter((n) => n.thing.type === 'note').length).toBe(1)
    a.update(ids.note, { text: 'Renamed' } as any)
    g.update([{ name: 'A', board: a }, { name: 'B', board: b }])
    expect(g.thing({ board: 'B', id: there('note') })!.title).toBe('Renamed')
  })

  it('only takes ids that are safe as file names', () => {
    for (const bad of ['../../etc', 'a/b', '', 'ABCDEFG', 'x'.repeat(41), null]) expect(isThingId(bad)).toBe(false)
    expect(isThingId('abc123')).toBe(true)
    expect(LOCAL_ORIGIN).toBeTruthy()
  })
})

describe("on Riff's server", () => {
  let host: RiffHost | undefined
  afterEach(() => host?.close())
  const start = (dir = mkdtempSync(join(tmpdir(), 'riff-shared-'))) => {
    process.env.RIFF_HOME = join(dir, 'home')
    const boards = join(dir, 'boards')
    mkdirSync(boards, { recursive: true })
    host = new RiffHost('agent', boards)
    return { dir, boards, tool: async (name: string, args: object) => {
      const r = await host!.tool(name, args as any)
      const t = (r.content[0] as any).text
      if (r.isError) throw new Error(t)
      return JSON.parse(t)
    } }
  }

  it('copy_items shared puts the same document on another board; edits show on both and are kept', async () => {
    let s = start()
    const made = await s.tool('apply_ops', { board: 'Plans', ops: [{ op: 'create', ref: 'd', type: 'doc', x: 0, y: 0, markdown: '# PRD\n\nFirst' }, { op: 'create', ref: 's', type: 'shape', x: 900, y: 0, text: 'Box' }] })
    const r = await s.tool('copy_items', { from: 'Plans', board: 'Today', ids: [made.created.d, made.created.s], shared: true })
    expect(r).toMatchObject({ shared: 1, copied: 1 })
    const here = r.created[made.created.d]
    await s.tool('apply_ops', { board: 'Today', ops: [{ op: 'update', id: here, appendMarkdown: 'Second' }] })
    const read = async (board: string) => (await s.tool('read_board', { board })).items.find((i: any) => i.type === 'doc')
    expect((await read('Plans')).text ?? JSON.stringify(await read('Plans'))).toContain('Second')
    expect((await read('Plans')).shared).toBe(true)
    // Asked again: it is there already.
    expect(await s.tool('copy_items', { from: 'Plans', board: 'Today', ids: [made.created.d], shared: true })).toMatchObject({ shared: 0, alreadyThere: { [made.created.d]: here } })
    host!.close()
    expect(readdirSync(join(s.boards, '.things'))).toHaveLength(1)
    // Riff started again, with neither board open.
    s = start(s.dir)
    expect(JSON.stringify(await read('Plans'))).toContain('Second')
    expect((await s.tool('search_boards', { queries: ['Second'] })).count ?? 2).toBeGreaterThan(0)
    expect((await s.tool('list_boards', {})).boards.map((b: any) => b.name).sort()).toEqual(['Plans', 'Today'])
  })

  it('a plain copy stays a copy', async () => {
    const s = start()
    const made = await s.tool('apply_ops', { board: 'Plans', ops: [{ op: 'create', ref: 'n', type: 'note', x: 0, y: 0, text: 'One' }] })
    const r = await s.tool('copy_items', { from: 'Plans', board: 'Today', ids: [made.created.n] })
    await s.tool('apply_ops', { board: 'Today', ops: [{ op: 'update', id: r.top[0], text: 'Two' }] })
    expect(JSON.stringify(await s.tool('read_board', { board: 'Plans' }))).toContain('One')
    expect(existsSync(join(s.boards, '.things'))).toBe(false)
  })

  it("a shared thing's file that is damaged is not written over", async () => {
    let s = start()
    const made = await s.tool('apply_ops', { board: 'Plans', ops: [{ op: 'create', ref: 'n', type: 'note', x: 0, y: 0, text: 'Kept' }] })
    await s.tool('copy_items', { from: 'Plans', board: 'Today', ids: [made.created.n], shared: true })
    host!.close()
    const f = join(s.boards, '.things', readdirSync(join(s.boards, '.things'))[0])
    writeFileSync(f, 'not a board')
    s = start(s.dir)
    expect(JSON.stringify(await s.tool('read_board', { board: 'Plans' }))).toContain('Kept')
    host!.close()
    expect(readFileSync(f, 'utf8')).toBe('not a board')
  })
})
