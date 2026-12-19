import type { Board, Item, TextItem } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'
import { Label } from './label'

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
  }

  /** Measure the text at its natural size and store that as the item's frame. */
  private fit() {
    const p = this.prev
    if (!p) return
    const w = Math.max(24, Math.ceil(this.label.el.offsetWidth))
    const h = Math.max(p.fontSize * 1.3, Math.ceil(this.label.el.offsetHeight))
    if (Math.abs(w - p.w) > 0.5 || Math.abs(h - p.h) > 0.5) this.board.update(p.id, { w, h })
  }

  update(item: Item) {
    const t = item as TextItem
    applyFrame(this.el, t, this.prev)
    if (!this.prev || this.prev.color !== t.color) this.el.style.color = t.color
    if (!this.prev || this.prev.fontSize !== t.fontSize) this.el.style.fontSize = t.fontSize + 'px'
    this.label.set(t.text)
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
