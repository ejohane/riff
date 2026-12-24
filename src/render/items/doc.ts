import type { Editor } from '@tiptap/core'
import * as Y from 'yjs'
import type { Board, DocItem, Item } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'
import { docEditors, docEditorsChanged, loadDocEditor } from '../../doc/shared'

/**
 * A rich-text document card. The text lives in the board's Yjs document, so
 * it saves, undoes and syncs with everything else. The editor is created the
 * first time the card is shown, from a chunk that loads alongside the app.
 */
export class DocView implements ItemView {
  readonly el: HTMLElement
  private host: HTMLDivElement
  private editor: Editor | null = null
  /** The text the editor is showing. It moves when the document is put on another board, or made separate. */
  private fragment?: Y.XmlFragment
  private prev?: DocItem
  private creating = false
  private destroyed = false
  private wantEdit = false
  /** Height while open as a page, so the page reaches the bottom of the window. */
  private pageH: number | null = null

  constructor(
    item: DocItem,
    private board: Board,
  ) {
    this.el = baseEl(item)
    this.host = document.createElement('div')
    this.host.className = 'riff-doc-body'
    this.el.append(this.host)
    this.update(item)
  }

  /** Called when the card is first attached to the page. */
  ensureEditor() {
    if (this.editor || this.creating || !this.prev) return
    if (!this.board.docContent(this.prev.id)) return
    this.creating = true
    void loadDocEditor().then(({ createDocEditor }) => {
      this.creating = false
      const fragment = this.prev && this.board.docContent(this.prev.id)
      if (this.destroyed || !this.prev || !fragment) return
      this.fragment = fragment
      this.editor = createDocEditor(this.host, fragment)
      docEditors.set(this.prev.id, this.editor)
      docEditorsChanged.value++
      if (this.wantEdit) this.setEditing(true)
    })
  }

  get tiptap() {
    return this.editor
  }

  update(item: Item) {
    applyFrame(this.el, item, this.prev)
    this.prev = item as DocItem
    if (this.editor && this.board.docContent(item.id) !== this.fragment) this.rebind()
    if (this.pageH !== null) this.applyPageHeight()
  }

  private rebind() {
    this.dropEditor()
    this.ensureEditor()
  }

  private dropEditor() {
    if (this.prev && docEditors.get(this.prev.id) === this.editor) {
      docEditors.delete(this.prev.id)
      docEditorsChanged.value++
    }
    this.editor?.destroy()
    this.editor = null
  }

  /** Open as a page (a height in CSS pixels), or back on the board (null). */
  setPageHeight(h: number | null) {
    this.pageH = h
    this.applyPageHeight()
  }

  private applyPageHeight() {
    if (!this.prev) return
    const own = this.prev.h / (this.prev.s ?? 1)
    this.el.style.height = Math.max(own, this.pageH ?? 0) + 'px'
  }

  setEditing(on: boolean) {
    this.wantEdit = on
    this.ensureEditor()
    this.el.classList.toggle('editing', on)
    this.editor?.setEditable(on)
    if (on && this.editor) {
      this.editor.view.focus()
      this.editor.commands.focus('end')
    } else this.editor?.commands.blur()
  }

  destroy() {
    this.destroyed = true
    this.dropEditor()
    this.el.remove()
  }
}

/** Fill an empty document fragment with a heading and paragraphs. */
export const seedDocContent = (fragment: Y.XmlFragment, heading: string, paragraphs: string[], level = 2) => {
  const nodes: Y.XmlElement[] = []
  const h = new Y.XmlElement('heading')
  h.setAttribute('level', level as unknown as string)
  h.insert(0, [new Y.XmlText(heading)])
  nodes.push(h)
  for (const p of paragraphs) {
    const el = new Y.XmlElement('paragraph')
    el.insert(0, [new Y.XmlText(p)])
    nodes.push(el)
  }
  fragment.insert(fragment.length, nodes)
}
