import * as Y from 'yjs'
import { AGENT_ORIGIN } from '../agent/origin'
import { Thing } from '../core/things'

/**
 * This tab's side of things that are on several boards: the ones the open
 * board has, each kept in step with Riff's server and copied in the browser,
 * so they open at once and nothing written while Riff is away is lost.
 */

/** Changes that came from elsewhere: not to be sent back. */
export const REMOTE_THING = 'riff-remote-thing'

const DB = 'riff-things'

export class TabThings {
  private held = new Map<string, Thing>()
  private arrived = new Map<string, Promise<void>>()
  private db: Promise<IDBDatabase | null>
  private saving = new Map<string, number>()

  constructor(
    /** Ask the server for things. Does nothing while there is no connection; `connected` asks again. */
    private ask: (ids: string[]) => void,
    private send: (id: string, update: Uint8Array) => void,
  ) {
    this.db = new Promise((ok) => {
      try {
        const r = indexedDB.open(DB, 1)
        r.onupgradeneeded = () => r.result.createObjectStore('things')
        r.onsuccess = () => ok(r.result)
        r.onerror = r.onblocked = () => ok(null)
      } catch {
        // Private mode: the server still has them.
        ok(null)
      }
    })
    // Leaving: write what is still waiting.
    window.addEventListener('pagehide', () => [...this.saving.keys()].forEach((id) => this.save(id)))
  }

  /** The thing with this id, empty until it arrives. */
  get = (id: string): Thing => {
    let t = this.held.get(id)
    if (!t) {
      t = new Thing(id)
      this.held.set(id, t)
      const thing = t
      thing.doc.on('update', (u: Uint8Array, origin: unknown) => {
        if (origin !== this && !this.saving.has(id)) this.saving.set(id, window.setTimeout(() => this.save(id), 60))
        if (origin !== this && origin !== REMOTE_THING && origin !== AGENT_ORIGIN) this.send(id, u)
      })
      this.arrived.set(
        id,
        Promise.race([
          new Promise<void>((ok) => {
            const seen = () => thing.loaded && (thing.doc.off('update', seen), ok())
            thing.doc.on('update', seen)
          }),
          new Promise<void>((ok) => setTimeout(ok, 1500)),
        ]),
      )
      void this.stored(id)
      this.ask([id])
    }
    return t
  }

  /** Until these are here (from the browser or the server), but not for long. */
  ready(ids: Iterable<string>) {
    return Promise.all([...ids].map((id) => (this.get(id), this.arrived.get(id))))
  }

  /** An update from the server. */
  receive(id: string, update: Uint8Array, origin: unknown = REMOTE_THING) {
    Y.applyUpdate(this.get(id).doc, update, origin)
  }

  /** Connected (again): hand over what was written meanwhile, and ask for everything held. */
  connected() {
    for (const [id, t] of this.held) if (t.loaded) this.send(id, Y.encodeStateAsUpdate(t.doc))
    this.ask([...this.held.keys()])
  }

  private async stored(id: string) {
    const db = await this.db
    if (!db) return
    const r = db.transaction('things').objectStore('things').get(id)
    r.onsuccess = () => {
      if (!r.result) return
      Y.applyUpdate(this.get(id).doc, r.result as Uint8Array, this)
      // The server may have missed what was written here last time.
      this.send(id, r.result as Uint8Array)
    }
  }

  private save(id: string) {
    clearTimeout(this.saving.get(id))
    this.saving.delete(id)
    const bytes = Y.encodeStateAsUpdate(this.get(id).doc)
    void this.db.then((db) => db?.transaction('things', 'readwrite').objectStore('things').put(bytes, id))
  }
}
