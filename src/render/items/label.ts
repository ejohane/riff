import type { Board } from '../../core/board'
import { plainOf, runsOf, storedRuns, type TextRun } from '../../core/richText'
import { RichText } from './richEdit'

/**
 * Editable text used by shapes, arrows and text items. Rich text (bold,
 * italic and the rest); the board is updated on every keystroke so undo and
 * saving just work. The outer element lays the label out; the inner one holds
 * the text, so a shape's centring sees one block, not one piece per style.
 */
export class Label {
  readonly el: HTMLDivElement
  readonly rich: RichText
  private text = ''

  constructor(
    private board: Board,
    private id: string,
    className: string,
    private onInput?: () => void,
    plain = false,
  ) {
    this.el = document.createElement('div')
    this.el.className = className
    this.el.classList.add('empty')
    const body = document.createElement('div')
    body.className = 'riff-rich'
    this.el.append(body)
    // A click in the label's margin while typing keeps the caret where it was.
    this.el.addEventListener('mousedown', (e) => {
      if (this.rich.isEditing && e.target === this.el) e.preventDefault()
    })
    this.rich = new RichText(body, {
      plain,
      change: (text, runs) => {
        this.text = text
        this.board.update(this.id, (plain ? { text } : { text, runs: storedRuns(runs) }) as never)
        this.onInput?.()
      },
      history: (redo) => {
        redo ? this.board.undo.redo() : this.board.undo.undo()
        const it = this.board.get(this.id) as { text?: string; runs?: TextRun[] | null } | undefined
        if (!it) return null
        this.text = it.text ?? ''
        queueMicrotask(() => this.onInput?.())
        return runsOf(it)
      },
    })
  }

  set(item: { text?: string; runs?: TextRun[] | null }) {
    if (this.rich.isEditing) return
    const runs = runsOf(item)
    this.text = plainOf(runs)
    this.rich.set(runs)
    this.el.classList.toggle('empty', !this.text)
  }

  setEditing(on: boolean) {
    this.rich.setEditing(on)
    this.el.classList.toggle('empty', !on && !this.text)
  }
}
