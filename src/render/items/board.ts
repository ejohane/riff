import type { Board, BoardItem, Item } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'
import { Label } from './label'

/**
 * A board inside the board. It is a titled area; the items that belong to it
 * are ordinary items drawn on top, so they can hold boards of their own.
 */
export class BoardView implements ItemView {
  readonly el: HTMLElement
  private title: Label
  private prev?: BoardItem

  constructor(item: BoardItem, board: Board) {
    this.el = baseEl(item)
    const bar = document.createElement('div')
    bar.className = 'riff-board-bar'
    this.title = new Label(board, item.id, 'riff-board-title', undefined, true)
    bar.append(this.title.el)
    this.el.append(bar)
    this.update(item)
  }

  update(item: Item) {
    const f = item as BoardItem
    applyFrame(this.el, f, this.prev)
    if (!this.prev || this.prev.color !== f.color) this.el.style.setProperty('--c', f.color)
    this.title.set({ text: f.text })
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
