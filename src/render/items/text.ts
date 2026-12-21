import type { Board, Item, TextItem } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'
import { Label } from './label'

const LAYOUT_ORIGIN = 'riff-layout'

/** Free-standing text. Its frame grows and shrinks to fit what is typed. */
export class TextView implements ItemView {
  readonly el: HTMLElement
  private label: Label
  private prev?: TextItem

  constructor(
    item: TextItem,
    private board: Board,
  ) {
    this.el = baseEl(item)
    this.label = new Label(board, item.id, 'riff-text-body', () => this.fit())
    this.el.append(this.label.el)
    this.update(item)
    // Text made elsewhere (pasted, scripted, an older file) gets its real size.
    if (!item.wrap) queueMicrotask(() => this.el.isConnected && this.fit())
  }

  /** Measure the text at its natural size and store that as the item's frame. */
  private fit(layoutOnly = false) {
    const p = this.prev
    if (!p) return
    const w = p.wrap ? p.w : Math.max(24, Math.ceil(this.label.el.offsetWidth))
    const h = Math.max(p.fontSize * 1.3, Math.ceil(this.label.el.offsetHeight))
    if (Math.abs(w - p.w) <= 0.5 && Math.abs(h - p.h) <= 0.5) return
    // A size that follows from a change made elsewhere (formatting, an undo)
    // isn't an edit of its own: keep it out of the undo history.
    if (layoutOnly) this.board.transact(() => this.board.update(p.id, { w, h }), LAYOUT_ORIGIN)
    else this.board.update(p.id, { w, h })
  }

  update(item: Item) {
    const t = item as TextItem
    applyFrame(this.el, t, this.prev)
    if (!this.prev || this.prev.color !== t.color) this.el.style.color = t.color
    if (!this.prev || this.prev.fontSize !== t.fontSize) {
      this.el.style.fontSize = t.fontSize + 'px'
      if (this.prev) queueMicrotask(() => this.fit())
    }
    if (!this.prev || this.prev.align !== t.align) this.label.el.dataset.align = t.align ?? 'start'
    if (!this.prev || this.prev.wrap !== t.wrap || (t.wrap && this.prev.w !== t.w)) {
      this.el.classList.toggle('wrap', !!t.wrap)
      this.label.el.style.width = t.wrap ? t.w + 'px' : ''
      if (this.prev) queueMicrotask(() => this.fit())
    }
    this.label.set(t)
    // Bold is wider: refit when the formatting changes from outside the editor.
    if (this.prev && this.prev.runs !== t.runs && !this.label.rich.isEditing) queueMicrotask(() => this.fit(true))
    this.prev = t
  }

  setEditing(on: boolean) {
    this.el.classList.toggle('editing', on)
    this.label.setEditing(on)
    if (on) this.fit()
  }

  destroy() {
    this.el.remove()
  }
}
