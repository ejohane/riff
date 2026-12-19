import { Extension } from '@tiptap/core'
import Suggestion from '@tiptap/suggestion'
import { PluginKey } from '@tiptap/pm/state'
import { filterBlocks, runBlock, type DocBlock } from './blocks'
import { docKeysUsed } from './shared'
import { blockMenu } from './menu'

/** Type / anywhere a word can start to pick a block: heading, list, checklist, code, table... */
export const SlashMenu = Extension.create({
  name: 'riffSlashMenu',
  addProseMirrorPlugins() {
    return [
      Suggestion<DocBlock, DocBlock>({
        editor: this.editor,
        pluginKey: new PluginKey('riffSlash'),
        char: '/',
        allowSpaces: false,
        // Not inside code, where a slash is just a slash.
        allow: ({ editor }) => !editor.isActive('codeBlock'),
        items: ({ query }) => filterBlocks(query),
        command: ({ editor, range, props }) => runBlock(editor, range, props),
        render: () => {
          const menu = blockMenu()
          const place = (p: { clientRect?: (() => DOMRect | null) | null; items: DocBlock[]; command: (b: DocBlock) => void }) => {
            const r = p.clientRect?.()
            if (!r) return
            menu.show(p.items, { x: r.left, y: r.bottom, above: r.top }, (b) => p.command(b))
          }
          return {
            onStart: place,
            onUpdate: place,
            onKeyDown: ({ event }) => {
              const used = menu.key(event)
              if (used) {
                docKeysUsed.add(event)
                event.preventDefault()
                event.stopPropagation()
              }
              return used
            },
            onExit: () => menu.hide(),
          }
        },
      }),
    ]
  },
})
