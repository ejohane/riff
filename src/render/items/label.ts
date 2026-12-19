import type { Board } from '../../core/board'

/**
 * Editable text used by shapes, arrows and text items. Plain text only;
 * the board is updated on every keystroke so undo and saving just work.
 */
export class Label {
  readonly el: HTMLDivElement
  private editing = false
  private text = ''

  constructor(
    private board: Board,
    private id: string,
    className: string,
    private onInput?: () => void,
  ) {
    this.el = document.createElement('div')
    this.el.className = className
    this.el.spellcheck = false
    this.el.classList.add('empty')
    this.el.addEventListener('input', () => {
      this.text = this.el.innerText.replace(/\n$/, '')
      this.board.update(this.id, { text: this.text })
      this.onInput?.()
    })
  }

  set(text: string) {
    if (this.editing || text === this.text) return
    this.text = text
    this.el.innerText = text
    this.el.classList.toggle('empty', !text)
  }

  setEditing(on: boolean) {
    this.editing = on
    this.el.contentEditable = on ? 'plaintext-only' : 'false'
    this.el.classList.toggle('empty', !on && !this.text)
    if (on) {
      this.el.focus()
      const sel = getSelection()
      sel?.selectAllChildren(this.el)
    }
  }
}
