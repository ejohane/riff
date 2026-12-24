import { Extension, type AnyExtension } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Link from '@tiptap/extension-link'
import Collaboration from '@tiptap/extension-collaboration'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { Placeholder } from '@tiptap/extensions'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import type * as Y from 'yjs'
import { SlashMenu } from './slash'
import { ThingLink } from './thingLink'
import { docEditors, docUi } from './shared'
import { looksLikeMarkdown } from '../agent/sniff'

let highlighter: typeof import('./highlight') | null = null
let highlighterLoading: Promise<unknown> | null = null
const highlightKey = new PluginKey<DecorationSet>('riffCodeHighlight')

const codeBlocks = (doc: PMNode) => {
  const out: { node: PMNode; pos: number }[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock') out.push({ node, pos })
    return !node.isTextblock
  })
  return out
}

const highlightDecorations = (doc: PMNode) => {
  if (!highlighter) return DecorationSet.empty
  const decos: Decoration[] = []
  for (const { node, pos } of codeBlocks(doc))
    for (const s of highlighter.highlightCode(node.textContent, (node.attrs.language as string | null) || null))
      decos.push(Decoration.inline(pos + 1 + s.from, pos + 1 + s.to, { class: s.cls }))
  return DecorationSet.create(doc, decos)
}

/**
 * Syntax colours for code blocks. The highlighter (highlight.js) is loaded the
 * first time any document has a code block, so boards without code never pay
 * for it.
 */
const CodeHighlight = Extension.create({
  name: 'riffCodeHighlight',
  addProseMirrorPlugins() {
    const ensure = (doc: PMNode) => {
      if (highlighter || highlighterLoading || !codeBlocks(doc).length) return
      highlighterLoading = import('./highlight').then((m) => {
        highlighter = m
        // Colour every open document's code now that the highlighter is here.
        for (const ed of docEditors.values()) if (!ed.isDestroyed) ed.view.dispatch(ed.state.tr.setMeta(highlightKey, 'ready'))
      })
    }
    return [
      new Plugin<DecorationSet>({
        key: highlightKey,
        state: {
          init: (_, { doc }) => {
            ensure(doc)
            return highlightDecorations(doc)
          },
          apply: (tr, old, oldState, newState) => {
            if (tr.getMeta(highlightKey) === 'ready') return highlightDecorations(newState.doc)
            if (!tr.docChanged) return old
            ensure(newState.doc)
            // Recolour only when a code block changed; otherwise just shift.
            const a = codeBlocks(oldState.doc)
            const b = codeBlocks(newState.doc)
            const same = a.length === b.length && a.every((x, i) => x.node === b[i].node)
            return same ? old.map(tr.mapping, tr.doc) : highlightDecorations(newState.doc)
          },
        },
        props: {
          decorations: (state) => highlightKey.getState(state),
        },
      }),
    ]
  },
})

/** Pasting markdown as plain text (from a terminal, an agent, a .md file) becomes formatted blocks. */
const MarkdownPaste = Extension.create({
  name: 'riffMarkdownPaste',
  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin({
        key: new PluginKey('riffMarkdownPaste'),
        props: {
          handlePaste: (_view, event) => {
            const data = event.clipboardData
            if (!data) return false
            const text = data.getData('text/plain')
            const html = data.getData('text/html')
            // Rich HTML from another page already carries its formatting; code
            // editors put markdown on the clipboard as styled spans, so treat
            // those (vscode-editor-data, or no html at all) as plain text.
            if (!text || (html && !data.types.includes('vscode-editor-data')) || !looksLikeMarkdown(text)) return false
            if (editor.isActive('codeBlock')) return false
            // The markdown parser loads on first use.
            void import('../agent/docText').then(({ markdownToJSON }) => editor.chain().focus().insertContent(markdownToJSON(text).content ?? []).run())
            return true
          },
        },
      }),
    ]
  },
})

/** Keys that would otherwise leave the document or do nothing useful. */
const DocKeys = Extension.create({
  name: 'riffDocKeys',
  priority: 50, // after lists and tables have had their go at Tab
  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        if (editor.isActive('codeBlock')) return editor.commands.insertContent('  ')
        return true // never tab focus out of the document
      },
      'Shift-Tab': () => true,
      'Mod-k': ({ editor }) => {
        docUi.openLink?.(editor)
        return true
      },
    }
  },
})

export const docExtensions = (fragment: Y.XmlFragment): AnyExtension[] => [
  StarterKit.configure({
    undoRedo: false,
    codeBlock: { languageClassPrefix: 'language-', HTMLAttributes: { spellcheck: 'false' } },
    heading: { levels: [1, 2, 3] },
    link: false,
  }),
  // Typing right after a link is not part of it.
  Link.extend({ inclusive: false }).configure({ openOnClick: false, autolink: true, linkOnPaste: true, defaultProtocol: 'https', protocols: ['riff'], HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' } }),
  CodeHighlight,
  TaskList,
  // A checkbox can be ticked without diving in or editing.
  TaskItem.configure({ nested: true, onReadOnlyChecked: () => true }),
  Table.configure({ resizable: false, HTMLAttributes: { class: 'riff-table' } }),
  TableRow,
  TableHeader,
  TableCell,
  Placeholder.configure({
    placeholder: ({ node, editor }) => {
      if (node.type.name === 'heading') return 'Heading'
      return editor.isEmpty ? 'Write, type / for headings, lists, code and tables, or [[ to link to a note' : 'Type / for blocks, [[ to link'
    },
    showOnlyCurrent: true,
    includeChildren: false,
  }),
  MarkdownPaste,
  DocKeys,
  SlashMenu,
  ThingLink,
  Collaboration.configure({ fragment }),
]
