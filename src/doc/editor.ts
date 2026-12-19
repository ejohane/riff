import { Editor, getMarkRange } from '@tiptap/core'
import type * as Y from 'yjs'
import { docExtensions } from './extensions'

/**
 * A document editor on a document's shared text. Starts read-only; the board
 * turns editing on when you write in it.
 */
export const createDocEditor = (host: HTMLElement, fragment: Y.XmlFragment) => {
  const editor = new Editor({
    element: host,
    editable: false,
    extensions: docExtensions(fragment),
    editorProps: {
      attributes: { spellcheck: 'true' },
      // Cmd/Ctrl-click opens a link (a plain click puts the caret in it).
      handleClick: (view, pos, event) => {
        if (!(event.metaKey || event.ctrlKey)) return false
        const $pos = view.state.doc.resolve(pos)
        const link = view.state.schema.marks.link
        const range = link && getMarkRange($pos, link)
        const href = range && [...$pos.marks(), ...($pos.nodeAfter?.marks ?? [])].find((m) => m.type === link)?.attrs.href
        if (!href) return false
        window.open(href, '_blank', 'noopener,noreferrer')
        return true
      },
    },
  })
  // Ticking a checkbox works without editing: the editor is read-only then,
  // so write the change ourselves.
  host.addEventListener('change', (e) => {
    const box = e.target as HTMLInputElement
    if (editor.isDestroyed || editor.isEditable || box.type !== 'checkbox') return
    const content = box.closest('li')?.querySelector(':scope > div')
    if (!content) return
    const $pos = editor.state.doc.resolve(editor.view.posAtDOM(content, 0))
    for (let d = $pos.depth; d > 0; d--) {
      const node = $pos.node(d)
      if (node.type.name !== 'taskItem') continue
      editor.view.dispatch(editor.state.tr.setNodeMarkup($pos.before(d), undefined, { ...node.attrs, checked: box.checked }))
      return
    }
  })
  return editor
}
