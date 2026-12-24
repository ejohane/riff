/**
 * Undo over several Yjs documents. A board is one document and each thing it
 * shares with other boards is another (see things.ts), but to the person they
 * are one board: Cmd+Z takes back the last thing they did, wherever it was kept.
 *
 * Each document has its own Y.UndoManager; this keeps the order between them.
 * Changes close together, in any of the documents, are one step.
 */
import * as Y from 'yjs'

type Step = Y.UndoManager[]

export class History {
  /** Origins whose changes can be undone. Shared by every document. */
  readonly trackedOrigins = new Set<unknown>()
  private managers: Y.UndoManager[] = []
  private done: Step[] = []
  private undone: Step[] = []
  private busy = false
  /** The last step is finished: the next change starts another. */
  private sealed = true
  private last = 0
  private timeout: number

  constructor(scope: Y.AbstractType<any>[], origins: unknown[], captureTimeout: number) {
    for (const o of origins) this.trackedOrigins.add(o)
    this.timeout = captureTimeout
    this.add(scope)
  }

  /** Track another document's changes too. Returns how to stop. */
  add(scope: Y.AbstractType<any>[]) {
    const m = new Y.UndoManager(scope, { trackedOrigins: this.trackedOrigins, captureTimeout: this.timeout })
    this.managers.push(m)
    m.on('stack-item-added', (e: { type: 'undo' | 'redo' }) => {
      if (this.busy || e.type !== 'undo') return
      const now = Date.now()
      const step = this.done[this.done.length - 1]
      if (step && !this.sealed && now - this.last < this.timeout) step.push(m)
      else this.done.push([m])
      this.sealed = false
      this.last = now
      // Something new was done: what was undone before it can't come back, in any document.
      this.undone = []
      for (const o of this.managers) if (o !== m) o.clear(false, true)
    })
    m.on('stack-item-updated', () => {
      if (!this.busy) this.last = Date.now()
    })
    return () => {
      m.destroy()
      this.managers = this.managers.filter((x) => x !== m)
      const without = (steps: Step[]) => steps.map((s) => s.filter((x) => x !== m)).filter((s) => s.length)
      this.done = without(this.done)
      this.undone = without(this.undone)
    }
  }

  private move(from: Step[], to: Step[], act: (m: Y.UndoManager) => unknown) {
    this.busy = true
    try {
      // A step whose changes are all gone already (the item was deleted since) is passed over.
      while (from.length) {
        const did = from.pop()!.reverse().filter((m) => act(m))
        if (did.length) {
          to.push(did)
          return true
        }
      }
      return false
    } finally {
      this.busy = false
      this.sealed = true
    }
  }

  undo() {
    return this.move(this.done, this.undone, (m) => m.undo())
  }

  redo() {
    return this.move(this.undone, this.done, (m) => m.redo())
  }

  /** Forget the last undone step, so redo can't bring it back. */
  dropRedo() {
    for (const m of this.undone.pop() ?? []) m.redoStack.pop()
  }

  clear() {
    for (const m of this.managers) m.clear()
    this.done = []
    this.undone = []
    this.sealed = true
  }

  stopCapturing() {
    for (const m of this.managers) m.stopCapturing()
    this.sealed = true
  }

  /** Whether anything has changed since the last step was finished. */
  get changed() {
    return !this.sealed
  }

  get captureTimeout() {
    return this.timeout
  }
  set captureTimeout(ms: number) {
    this.timeout = ms
    for (const m of this.managers) m.captureTimeout = ms
  }
}
