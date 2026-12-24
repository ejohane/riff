/**
 * Things that live on more than one board.
 *
 * An item is a thing as it sits on one board. Most things are on one board,
 * and everything about them is in that board. When a thing is put on another
 * board too, what it says moves to a small document of its own (a file in
 * `.things` in the boards folder), and each board keeps only where it sits:
 * position, size, stacking, links, and the arrows and ink around it.
 *
 * The item on each board has `thing`, the id of that document. `Board` reads
 * and writes through it, so the rest of Riff sees an ordinary item. Each board
 * also keeps the words it was given when the thing was put there, for when
 * the document can't be found (a board file taken elsewhere by hand).
 */
import * as Y from 'yjs'
import type { Item, ItemType } from './board'

/** What a thing takes with it, by type. Everything else belongs to the board it is on. */
export const SHARED_KEYS: Partial<Record<ItemType, readonly string[]>> = {
  doc: ['title', 'fields'],
  note: ['text', 'runs', 'color', 'fields'],
  app: ['title', 'html', 'state', 'fields'],
}

/** Only these can be on several boards: the rest is drawing, or carries files that live in one board. */
export const canShare = (it: Pick<Item, 'type'>) => it.type in SHARED_KEYS

export const isThingId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9]{6,40}$/.test(id)

export class Thing {
  readonly map: Y.Map<unknown>
  readonly body: Y.XmlFragment

  constructor(
    readonly id: string,
    readonly doc = new Y.Doc(),
  ) {
    this.map = doc.getMap('thing')
    this.body = doc.getXmlFragment('content')
  }

  /** False until its document has arrived. */
  get loaded() {
    return this.map.has('type')
  }
}

/** Copy rich text into an empty fragment (Yjs content can't be in two places). */
export const copyContent = (from: Y.XmlFragment | undefined, into: Y.XmlFragment | undefined) => {
  if (from && into) into.insert(0, from.toArray().map((n) => (n instanceof Y.AbstractType ? (n.clone() as Y.XmlElement | Y.XmlText) : n)))
}
