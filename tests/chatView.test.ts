// The board shown inside a chat app (MCP Apps) reaches Riff only through tool
// calls: server/link.ts on Riff's side, src/mcp/toolSocket.ts on the view's.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { ToolSocket } from '../src/mcp/toolSocket'
import { LinkSocket } from '../server/link'

const root = mkdtempSync(join(tmpdir(), 'riff-chat-test-'))
process.env.RIFF_BOARDS = join(root, 'boards')
process.env.RIFF_HOME = join(root, '.riff')
const { RiffHost } = await import('../server/host')

let host: InstanceType<typeof RiffHost>
const call = async (args: Record<string, unknown>) => {
  const r = await host.tool('riff_link', args)
  const text = (r.content[0] as { text: string }).text
  if (r.isError) throw new Error(text)
  return JSON.parse(text)
}
const json = async (name: string, args: Record<string, unknown>) => JSON.parse(((await host.tool(name, args)).content[0] as { text: string }).text)
const MSG_UPDATE = 0
const frame = (u: Uint8Array) => {
  const out = new Uint8Array(u.length + 1)
  out[0] = MSG_UPDATE
  out.set(u, 1)
  return out
}
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64')

beforeAll(() => {
  host = new RiffHost('app', process.env.RIFF_BOARDS)
})
afterAll(() => {
  host.close()
  rmSync(root, { recursive: true, force: true })
})

describe('board view inside a chat app', () => {
  it('joins a board like a browser tab and gets the whole board first', async () => {
    await json('apply_ops', { board: 'one', ops: [{ op: 'create', type: 'note', x: 0, y: 0, text: 'already here' }] })
    const r = await call({ open: true, board: 'one' })
    expect(r.session).toBeTruthy()
    expect(r.board).toBe('one')
    const doc = new Y.Doc()
    for (const f of r.frames) if (f.b) Y.applyUpdate(doc, Buffer.from(f.b, 'base64').subarray(1))
    expect(JSON.stringify(doc.getMap('items').toJSON())).toContain('already here')
    // It counts as a view of the board, so the agent may change it.
    expect(host.info().boards.find((b) => b.name === 'one')?.openViews).toBe(1)
    await call({ session: r.session, close: true })
    expect(host.info().boards.find((b) => b.name === 'one')?.openViews).toBe(0)
  })

  it("hands the agent's change to a waiting request at once", async () => {
    const r = await call({ open: true, board: 'two' })
    const t = Date.now()
    const waiting = call({ session: r.session, wait: 5000 })
    setTimeout(() => void json('apply_ops', { board: 'two', ops: [{ op: 'create', type: 'shape', x: 0, y: 0, text: 'from the agent' }] }), 50)
    const got = await waiting
    expect(Date.now() - t).toBeLessThan(1000)
    // Agent edits are marked as such (kind 1), so the view can show and undo them as the agent's.
    expect(got.frames.some((f: { b?: string }) => f.b && Buffer.from(f.b, 'base64')[0] === 1)).toBe(true)
    await call({ session: r.session, close: true })
  })

  it('what the person does in the chat reaches the board (and the agent)', async () => {
    const r = await call({ open: true, board: 'three' })
    const doc = new Y.Doc()
    for (const f of r.frames) if (f.b) Y.applyUpdate(doc, Buffer.from(f.b, 'base64').subarray(1))
    const sv = Y.encodeStateVector(doc)
    const item = new Y.Map<unknown>()
    doc.transact(() => {
      doc.getMap('items').set('ink1', item)
      for (const [k, v] of Object.entries({ id: 'ink1', type: 'ink', x: 10, y: 20, w: 50, h: 10, z: 1, points: [[0, 0], [50, 10]], color: 'black', size: 4 })) item.set(k, v)
    })
    await call({ session: r.session, send: [{ b: b64(frame(Y.encodeStateAsUpdate(doc, sv))) }] })
    const read = await json('read_board', { board: 'three' })
    expect(read.items.map((i: { id: string }) => i.id)).toContain('ink1')
    await call({ session: r.session, close: true })
  })

  it('a view Riff no longer knows is told so, and opens again', async () => {
    await expect(call({ session: 'nope', wait: 0 })).rejects.toThrow('gone')
  })

  it('ToolSocket: a WebSocket look-alike over those calls', async () => {
    const got: unknown[] = []
    const s = new ToolSocket(call, 'four')
    await new Promise<void>((ok) => (s.onopen = () => ok()))
    s.onmessage = (e) => got.push(e.data)
    expect(s.readyState).toBe(1)
    expect(s.info?.board).toBe('four')
    await json('apply_ops', { board: 'four', ops: [{ op: 'create', type: 'text', x: 0, y: 0, text: 'hello' }] })
    for (let i = 0; i < 50 && !got.some((d) => d instanceof ArrayBuffer); i++) await new Promise((r) => setTimeout(r, 20))
    expect(got.some((d) => d instanceof ArrayBuffer && new Uint8Array(d)[0] === 1)).toBe(true)
    // Text messages (the view reporting where it looks) go the other way.
    s.send(JSON.stringify({ t: 'view', visible: { x: 0, y: 0, w: 100, h: 100 }, zoom: 1, focus: null, selection: [] }))
    await new Promise((r) => setTimeout(r, 50))
    const view = await json('get_view', { board: 'four' })
    expect(view.zoom ?? view.view?.zoom).toBe(1)
    let closed = false
    s.onclose = () => (closed = true)
    s.close()
    expect(closed).toBe(true)
  })

  it('a LinkSocket answers an open request when news comes, and only one waits at a time', async () => {
    const s = new LinkSocket('x')
    const first = s.take(5000)
    const second = s.take(5000)
    expect(await first).toEqual([])
    s.send('{"t":"hi"}')
    expect(await second).toEqual([{ j: '{"t":"hi"}' }])
    s.close()
  })
})
