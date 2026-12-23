import { assetData, assetInfo } from '../core/assets'
import { Board } from '../core/board'
import { exportSvg } from '../export/svg'
import type { Thing } from './graph'

/** Boards bigger than this get no picture: drawing them would hold up the zoom. */
const MAX_ITEMS = 600

/** Small pictures for the cards: what a board looks like, and pasted pictures. Kept while you travel. */
export class Pictures {
  private boards = new Map<string, Promise<Board | null>>()
  private made = new Map<string, Promise<string | null>>()
  private urls: string[] = []

  constructor(
    private here: { name: string; board: Board },
    private bytes: (name: string) => Promise<Uint8Array | null>,
  ) {}

  private board(name: string) {
    if (name === this.here.name) return Promise.resolve(this.here.board)
    let b = this.boards.get(name)
    if (!b) {
      b = this.bytes(name)
        .then((bytes) => {
          if (!bytes) return null
          const board = new Board()
          board.load(bytes)
          return board
        })
        .catch(() => null)
      this.boards.set(name, b)
    }
    return b
  }

  /** A picture of this thing, or null when it has none worth showing. */
  of(t: Thing): Promise<string | null> {
    if (t.type !== 'board' && t.type !== 'image') return Promise.resolve(null)
    const key = `${t.board}\u0000${t.id}`
    let p = this.made.get(key)
    if (!p) this.made.set(key, (p = this.make(t).catch(() => null)))
    return p
  }

  private async make(t: Thing): Promise<string | null> {
    const board = await this.board(t.board)
    if (!board) return null
    if (t.type === 'image') {
      const it = board.get(t.id)
      if (it?.type !== 'image' || !it.asset) return null
      const data = assetData(board, it.asset)
      return data ? this.url(new Blob([data as BlobPart], { type: assetInfo(board, it.asset)?.mime })) : null
    }
    // Between frames, so a ring of boards doesn't stutter the zoom.
    await new Promise((r) => setTimeout(r, 0))
    const ids = t.id ? board.withDescendants([t.id]).filter((id) => id !== t.id) : board.ids()
    if (!ids.length || ids.length > MAX_ITEMS) return null
    const inside = new Set(t.id ? [t.id, ...board.ancestors(t.id).map((a) => a.id)] : [])
    const { svg } = exportSvg(board, ids.map((id) => board.get(id)!), { padding: 24, inside, background: false })
    return this.url(new Blob([svg], { type: 'image/svg+xml' }))
  }

  private url(b: Blob) {
    const u = URL.createObjectURL(b)
    this.urls.push(u)
    return u
  }

  async clear() {
    this.urls.forEach((u) => URL.revokeObjectURL(u))
    this.urls = []
    this.made.clear()
    const open = [...this.boards.values()]
    this.boards.clear()
    for (const b of open) (await b)?.doc.destroy()
  }
}
