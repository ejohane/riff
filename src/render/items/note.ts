import type { Board, Item, NoteItem } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'

export class NoteView implements ItemView {
  readonly el: HTMLElement
  private text: HTMLDivElement
  private prev?: NoteItem
  private editing = false

  constructor(
    item: NoteItem,
    private board: Board,
  ) {
    this.el = baseEl(item)
    this.text = document.createElement('div')
    this.text.className = 'riff-note-text'
    this.text.spellcheck = false
    this.el.append(this.text)
    this.text.addEventListener('input', () => {
      this.board.update(item.id, { text: this.text.innerText })
    })
    this.update(item)
  }

  update(item: Item) {
    const n = item as NoteItem
    applyFrame(this.el, n, this.prev)
    if (!this.prev || this.prev.color !== n.color) this.el.style.setProperty('--c', n.color)
    if (!this.editing && (!this.prev || this.prev.text !== n.text)) this.text.innerText = n.text
    this.prev = n
  }

  setEditing(on: boolean) {
    this.editing = on
    this.text.contentEditable = on ? 'plaintext-only' : 'false'
    this.el.classList.toggle('editing', on)
    if (on) {
      this.text.focus()
      const sel = getSelection()
      sel?.selectAllChildren(this.text)
      sel?.collapseToEnd()
    }
  }

  destroy() {
    this.el.remove()
  }
}
