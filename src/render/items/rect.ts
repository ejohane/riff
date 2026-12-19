import type { Item, RectItem } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'

export class RectView implements ItemView {
  readonly el: HTMLElement
  private prev?: RectItem

  constructor(item: RectItem) {
    this.el = baseEl(item)
    this.update(item)
  }

  update(item: Item) {
    const r = item as RectItem
    applyFrame(this.el, r, this.prev)
    if (!this.prev || this.prev.color !== r.color) this.el.style.setProperty('--c', r.color)
    this.prev = r
  }

  destroy() {
    this.el.remove()
  }
}
