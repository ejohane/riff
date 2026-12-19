import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import * as Y from 'yjs'
import type { Board, DocItem, Item } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'

/**
 * A rich-text document card. The text lives in the board's Yjs document, so
 * it saves, undoes and (later) syncs with everything else. The editor is only
 * created the first time the card scrolls into view.
 */
export class DocView implements ItemView {
  readonly el: HTMLElement
  private host: HTMLDivElement
  private editor: Editor | null = null
  private prev?: DocItem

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
    if (this.editor || !this.prev) return
    const fragment = this.board.docContent(this.prev.id)
    if (!fragment) return
    this.editor = new Editor({
      element: this.host,
      editable: false,
      extensions: [StarterKit.configure({ undoRedo: false }), Collaboration.configure({ fragment })],
    })
  }

  update(item: Item) {
    applyFrame(this.el, item, this.prev)
    this.prev = item as DocItem
  }

  setEditing(on: boolean) {
    this.ensureEditor()
    this.el.classList.toggle('editing', on)
    this.editor?.setEditable(on)
    if (on && this.editor) {
      this.editor.view.focus()
      this.editor.commands.focus('end')
    }
    else this.editor?.commands.blur()
  }

  destroy() {
    this.editor?.destroy()
    this.el.remove()
  }
}

/** Fill an empty document fragment with a heading and paragraphs. */
export const seedDocContent = (fragment: Y.XmlFragment, heading: string, paragraphs: string[]) => {
  const nodes: Y.XmlElement[] = []
  const h = new Y.XmlElement('heading')
  h.setAttribute('level', 2 as unknown as string)
  h.insert(0, [new Y.XmlText(heading)])
  nodes.push(h)
  for (const p of paragraphs) {
    const el = new Y.XmlElement('paragraph')
    el.insert(0, [new Y.XmlText(p)])
    nodes.push(el)
  }
  fragment.insert(fragment.length, nodes)
}
