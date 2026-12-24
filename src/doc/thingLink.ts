import { Extension } from '@tiptap/core'
import Suggestion from '@tiptap/suggestion'
import { PluginKey } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import { docKeysUsed, linkUi, type LinkPick } from './shared'

/** Where this text is in the document, or -1. */
const whereIs = (doc: PMNode, text: string) => {
  let found = -1
  doc.descendants((n, pos) => {
    if (found < 0 && n.isText && n.text!.includes(text)) found = pos + n.text!.indexOf(text)
    return found < 0
  })
  return found
}

/** Type [[ to link to anything on any board, or to a new document. */
export const ThingLink = Extension.create({
  name: 'riffThingLink',
  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      Suggestion<never, never>({
        editor,
        pluginKey: new PluginKey('riffThingLink'),
        char: '[[',
        allowSpaces: true,
        allowedPrefixes: null,
        allow: ({ editor, range }) => !editor.isActive('codeBlock') && !editor.isActive('code') && range.to - range.from <= 80,
        // The list searches by itself: other boards answer a moment later.
        items: () => [],
        render: () => {
          let refused = false
          const offer = (p: { query: string; range: { from: number }; clientRect?: (() => DOMRect | null) | null }) => {
            const r = p.clientRect?.()
            if (refused || !r) return
            const { from } = p.range
            const item = editor.view.dom.closest<HTMLElement>('.riff-item')?.dataset.id ?? ''
            linkUi.menu?.update(p.query, { x: r.left, y: r.bottom, above: r.top }, item, (link, typed) => put(from, `[[${typed}`, link))
          }
          const put = (at: number, typed: string, link: LinkPick) => {
            const { doc } = editor.state
            // Written on while the other boards answered: it may have moved.
            const from = at + typed.length <= doc.content.size && doc.textBetween(at, at + typed.length) === typed ? at : whereIs(doc, typed)
            if (from < 0) return
            const to = from + typed.length
            // Closed by hand, and writing has gone on: leave the caret where it is.
            const { head } = editor.state.selection
            const caret = head > to ? head + link.title.length - typed.length : head < from ? head : from + link.title.length + (typed.endsWith(']]') ? 0 : 1)
            // A space after it to write on, unless there is one or the name was closed by hand with ]].
            const spaced = typed.endsWith(']]') || /^\s/.test(doc.textBetween(to, Math.min(to + 1, doc.resolve(to).end())))
            editor
              .chain()
              .insertContentAt({ from, to }, [{ type: 'text', text: link.title, marks: [{ type: 'link', attrs: { href: link.href } }] }, ...(spaced ? [] : [{ type: 'text', text: ' ' }])])
              .setTextSelection(caret)
              .focus()
              .run()
          }
          return {
            onStart: (p) => {
              refused = false
              offer(p)
            },
            onUpdate: offer,
            onKeyDown: ({ event }) => {
              const used = linkUi.menu?.key(event) ?? false
              if (used) {
                if (event.key === 'Escape') refused = true
                docKeysUsed.add(event)
                event.preventDefault()
                event.stopPropagation()
              }
              return used
            },
            onExit: () => linkUi.menu?.close(),
          }
        },
      }),
    ]
  },
})
