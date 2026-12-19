import type { Board, FrameItem, Item } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'
import { Label } from './label'

/**
 * A board inside the board. It is a titled area; the items that belong to it
 * are ordinary items drawn on top, so they can hold boards of their own.
 */
export class FrameView implements ItemView {
  readonly el: HTMLElement
  private title: Label
  private prev?: FrameItem

  constructor(item: FrameItem, board: Board) {
    this.el = baseEl(item)
    const bar = document.createElement('div')
    bar.className = 'riff-frame-bar'
    this.title = new Label(board, item.id, 'riff-frame-title')
    bar.append(this.title.el)
    this.el.append(bar)
    this.update(item)
  }

  update(item: Item) {
    const f = item as FrameItem
    applyFrame(this.el, f, this.prev)
    if (!this.prev || this.prev.color !== f.color) this.el.style.setProperty('--c', f.color)
    this.title.set(f.text)
    this.prev = f
  }

  setEditing(on: boolean) {
    this.el.classList.toggle('editing', on)
    this.title.setEditing(on)
  }

  destroy() {
    this.el.remove()
  }
}
