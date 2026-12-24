/**
 * The things that are on more than one board, each in a file of its own:
 * `<boards folder>/.things/<id>.riffthing`. Every open board that has one, and
 * every browser tab showing it, works on the same document here.
 */
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import * as Y from 'yjs'
import { AGENT_ORIGIN } from '../src/agent/origin'
import { Thing, isThingId } from '../src/core/things'
import { MSG_AGENT_THING, MSG_THING, thingFrame } from '../src/sync/frames'
import { DocFile } from './boardFile'

interface Open {
  thing: Thing
  file: DocFile
  /** Tabs that show it. */
  views: Set<WebSocket>
}

export const thingPath = (dir: string, id: string) => join(dir, '.things', `${id}.riffthing`)

export class ThingFiles {
  private open = new Map<string, Open>()

  constructor(
    private dir: string,
    private log: (msg: string) => void = () => {},
  ) {}

  private at(id: string): Open {
    let o = this.open.get(id)
    if (!o) {
      const thing = new Thing(id)
      const views = new Set<WebSocket>()
      // No file yet is fine: it is made by the first change, or picked up if it turns up.
      o = { thing, views, file: new DocFile(thingPath(this.dir, id), thing.doc, this.log, 1000) }
      thing.doc.on('update', (update: Uint8Array, origin: unknown) => {
        const msg = thingFrame(origin === AGENT_ORIGIN ? MSG_AGENT_THING : MSG_THING, id, update)
        for (const ws of views) if (ws !== origin && ws.readyState === ws.OPEN) ws.send(msg)
      })
      this.open.set(id, o)
    }
    return o
  }

  /** The thing with this id. A file that can't be read is said so, and not written over. */
  get = (id: string): Thing | undefined => {
    if (!isThingId(id)) return undefined
    try {
      return this.at(id).thing
    } catch (e) {
      this.log(`can't read the shared thing "${id}": ${(e as Error).message}`)
      return undefined
    }
  }

  /** This tab shows these things: send them as they are, and every change from now on. */
  show(ws: WebSocket, ids: Iterable<string>) {
    for (const id of ids) {
      if (!this.get(id)) continue
      const o = this.at(id)
      if (o.views.has(ws)) continue
      o.views.add(ws)
      ws.send(thingFrame(MSG_THING, id, Y.encodeStateAsUpdate(o.thing.doc)))
    }
  }

  /** A tab changed one. */
  receive(ws: WebSocket, id: string, update: Uint8Array) {
    if (!this.get(id)) return
    this.show(ws, [id])
    Y.applyUpdate(this.at(id).thing.doc, update, ws)
  }

  left(ws: WebSocket) {
    for (const o of this.open.values()) o.views.delete(ws)
  }

  close() {
    for (const o of this.open.values()) o.file.close()
  }
}
