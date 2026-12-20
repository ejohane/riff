import type { Board, Item, NoteItem } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'
import { fitNoteScale, NOTE_PAD } from './fitText'
import { defineItemView } from '../itemViews'

// Notes measure in one batch after the DOM writes of a frame, so mounting a
// board full of notes lays the page out once, not once per note.
const pending = new Set<NoteView>()
const flush = () => {
  const views = [...pending]
  pending.clear()
  for (const v of views) v.fitNow()
}

export class NoteView implements ItemView {
  readonly el: HTMLElement
  private text: HTMLDivElement
  private prev?: NoteItem
  private editing = false
  /** Current text scale: 1 is full size; smaller when the text is long. */
  scale = 1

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
      // Fit before the next paint, so typed text never spills out.
      this.fitNow()
    })
    this.update(item)
  }

  private queueFit() {
    if (!pending.size) queueMicrotask(flush)
    pending.add(this)
  }

  /** Shrink (or grow back) the text so all of it fits the note. */
  fitNow() {
    pending.delete(this)
    const n = this.prev
    if (!n) return
    const s = n.s ?? 1
    const text = this.editing ? this.text.innerText : n.text
    const k = fitNoteScale(text, n.w / s - NOTE_PAD * 2, n.h / s - NOTE_PAD * 2, this.el.parentElement)
    if (k === this.scale) return
    this.scale = k
    const st = this.text.style
    if (k === 1) {
      st.width = st.height = st.transform = ''
    } else {
      st.width = st.height = 100 / k + '%'
      st.transform = `scale(${k})`
    }
    this.el.dataset.fit = k === 1 ? '' : k.toFixed(3)
  }

  update(item: Item) {
    const n = item as NoteItem
    const p = this.prev
    applyFrame(this.el, n, p)
    if (!p || p.color !== n.color) this.el.style.setProperty('--c', n.color)
    if (!this.editing && (!p || p.text !== n.text)) this.text.innerText = n.text
    this.prev = n
    if (!p || p.text !== n.text || p.w !== n.w || p.h !== n.h || p.s !== n.s) this.queueFit()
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
    } else this.queueFit()
  }

  destroy() {
    pending.delete(this)
    this.el.remove()
  }
}

// The sticky note's view, added like any extension's.
defineItemView('note', (item, ctx) => new NoteView(item as NoteItem, ctx.board))
