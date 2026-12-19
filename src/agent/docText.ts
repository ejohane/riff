import * as Y from 'yjs'

/**
 * Plain-text bridges for document items, so an agent can read and write a
 * document's rich text without a browser or an editor. The structure matches
 * the TipTap starter kit: heading, paragraph, bulletList, orderedList,
 * listItem.
 */

const textEl = (name: string, text: string, attrs?: Record<string, unknown>) => {
  const el = new Y.XmlElement(name)
  if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v as string)
  if (text) el.insert(0, [new Y.XmlText(text)])
  return el
}

/** Turn a small markdown subset (#, ##, ###, - item, 1. item, paragraphs) into document nodes. */
export const markdownToNodes = (md: string): Y.XmlElement[] => {
  const out: Y.XmlElement[] = []
  let list: { el: Y.XmlElement; ordered: boolean } | null = null
  let para: string[] = []
  const flushPara = () => {
    if (para.length) out.push(textEl('paragraph', para.join(' ')))
    para = []
  }
  const closeList = () => {
    list = null
  }
  for (const raw of md.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    const h = /^(#{1,3})\s+(.*)$/.exec(line)
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line)
    const num = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    if (h) {
      flushPara()
      closeList()
      out.push(textEl('heading', h[2], { level: h[1].length }))
    } else if (bullet || num) {
      flushPara()
      const ordered = !!num
      if (!list || list.ordered !== ordered) {
        list = { el: new Y.XmlElement(ordered ? 'orderedList' : 'bulletList'), ordered }
        out.push(list.el)
      }
      const li = new Y.XmlElement('listItem')
      li.insert(0, [textEl('paragraph', (bullet ?? num)![1])])
      list.el.insert(list.el.length, [li])
    } else if (!line.trim()) {
      flushPara()
      closeList()
    } else {
      closeList()
      para.push(line.trim())
    }
  }
  flushPara()
  return out
}

/** Replace a document's content with markdown. */
export const setDocMarkdown = (fragment: Y.XmlFragment, md: string) => {
  if (fragment.length) fragment.delete(0, fragment.length)
  fragment.insert(0, markdownToNodes(md))
}

/** Append markdown to the end of a document. */
export const appendDocMarkdown = (fragment: Y.XmlFragment, md: string) => {
  fragment.insert(fragment.length, markdownToNodes(md))
}

const inlineText = (node: Y.XmlElement | Y.XmlText | Y.XmlHook): string => {
  if (node instanceof Y.XmlText) return node.toDelta().map((d: { insert: unknown }) => (typeof d.insert === 'string' ? d.insert : '')).join('')
  if (node instanceof Y.XmlElement) return node.toArray().map((c) => inlineText(c as Y.XmlElement | Y.XmlText)).join(node.nodeName === 'hardBreak' ? '\n' : '')
  return ''
}

/** A document's content as markdown-ish plain text. */
export const docMarkdown = (fragment: Y.XmlFragment | undefined): string => {
  if (!fragment) return ''
  const lines: string[] = []
  const walk = (el: Y.XmlElement, prefix = '') => {
    switch (el.nodeName) {
      case 'heading': {
        const level = Number(el.getAttribute('level') ?? 2)
        lines.push('#'.repeat(Math.min(6, Math.max(1, level))) + ' ' + inlineText(el))
        break
      }
      case 'bulletList':
      case 'orderedList':
        el.toArray().forEach((li, i) => {
          const mark = el.nodeName === 'orderedList' ? `${i + 1}. ` : '- '
          const kids = (li as Y.XmlElement).toArray() as Y.XmlElement[]
          kids.forEach((k, j) => {
            if (k.nodeName === 'paragraph') lines.push(prefix + (j === 0 ? mark : '  ') + inlineText(k))
            else walk(k, prefix + '  ')
          })
        })
        break
      case 'blockquote':
        for (const k of el.toArray() as Y.XmlElement[]) lines.push('> ' + inlineText(k))
        break
      case 'codeBlock':
        lines.push('```', inlineText(el), '```')
        break
      default:
        lines.push(prefix + inlineText(el))
    }
  }
  for (const n of fragment.toArray()) if (n instanceof Y.XmlElement) walk(n)
  return lines.join('\n')
}
