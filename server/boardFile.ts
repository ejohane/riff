/**
 * A board file that several processes can have open at once (and the same for
 * the file of a thing shared between boards).
 *
 * The file holds a whole Yjs document, so two copies of a board can always be
 * merged. Every save first takes in whatever is on disk, then writes the
 * union, under a short lock. Changes made on disk by another process are
 * picked up while the board is open. Nobody's changes are overwritten.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, unwatchFile, watchFile, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import * as Y from 'yjs'
import { Board } from '../src/core/board'

/** Origin of updates that came from the file (another process saved it). */
export const FILE_ORIGIN = 'riff-file'
const SAVE_DELAY = 250
const STALE_LOCK = 5000

/** Any Yjs document kept in a file. */
export class DocFile {
  private seen = ''
  private timer: NodeJS.Timeout | null = null
  private readonly onStat = () => {
    try {
      this.readFile()
    } catch (e) {
      this.log(`could not read ${this.path}: ${(e as Error).message}`)
    }
  }

  constructor(
    readonly path: string,
    readonly doc: Y.Doc,
    private log: (msg: string) => void = () => {},
    lookEvery = 400,
  ) {
    this.readFile()
    doc.on('update', (_u: Uint8Array, origin: unknown) => {
      if (origin !== FILE_ORIGIN) this.saveSoon()
    })
    watchFile(path, { interval: lookEvery, persistent: false }, this.onStat)
  }

  private stamp() {
    if (!existsSync(this.path)) return ''
    const s = statSync(this.path)
    return `${s.ino}:${s.mtimeMs}:${s.size}`
  }

  /** Merge what is on disk into the open board, if it changed. Throws when the file isn't one of ours. */
  private readFile() {
    const stamp = this.stamp()
    if (stamp === this.seen) return
    if (stamp) {
      const bytes = readFileSync(this.path)
      if (bytes.length) Y.applyUpdate(this.doc, new Uint8Array(bytes), FILE_ORIGIN)
    }
    this.seen = stamp
  }

  private saveSoon(delay = SAVE_DELAY) {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.save()
    }, delay)
  }

  private save(): boolean {
    const lock = this.path + '.lock'
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      try {
        closeSync(openSync(lock, 'wx'))
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        // Another process is saving. A lock left by a crash is cleared after a while.
        try {
          if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK) unlinkSync(lock)
        } catch {
          /* it just finished */
        }
        this.saveSoon(40)
        return false
      }
      try {
        this.readFile()
        const tmp = `${this.path}.${process.pid}.tmp`
        writeFileSync(tmp, Y.encodeStateAsUpdate(this.doc))
        renameSync(tmp, this.path)
        this.seen = this.stamp()
      } finally {
        unlinkSync(lock)
      }
      return true
    } catch (e) {
      // Never replace a file we couldn't read: keep the changes in memory and say so.
      this.log(`could not save ${this.path}: ${(e as Error).message}`)
      return true
    }
  }

  /** Write anything not saved yet, now (used on the way out). */
  flush() {
    for (let i = 0; this.timer && i < 200; i++) {
      clearTimeout(this.timer)
      this.timer = null
      if (!this.save()) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30)
    }
  }

  close() {
    this.flush()
    unwatchFile(this.path, this.onStat)
  }
}

export class BoardFile extends DocFile {
  readonly board: Board

  constructor(path: string, log: (msg: string) => void = () => {}) {
    const board = new Board()
    super(path, board.doc, log)
    this.board = board
  }
}
