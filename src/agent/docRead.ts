import * as Y from 'yjs'

/**
 * Reading documents as text, without the markdown parser: a document's
 * content as markdown (what an agent reads) or as plain lines (image export).
 */

// ---------------------------------------------------------------- Yjs -> markdown

type YNode = Y.XmlElement | Y.XmlText | Y.XmlHook

const deltaText = (t: Y.XmlText) => (t.toDelta() as { insert: unknown }[]).map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('')

const escapeInline = (s: string) => s.replace(/([\\`*_~[\]])/g, '\\$1')

const inlineMd = (nodes: YNode[], inTable = false): string => {
  let s = ''
  for (const n of nodes) {
    if (n instanceof Y.XmlText) {
      for (const d of n.toDelta() as { insert: unknown; attributes?: Record<string, any> }[]) {
        if (typeof d.insert !== 'string') continue
        const a = d.attributes ?? {}
        if (a.code) {
          s += a.link?.href ? `[\`${d.insert}\`](${a.link.href})` : '`' + d.insert + '`'
          continue
        }
        // Keep spaces outside the markers, or **bold ** stops being bold.
        const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(d.insert)!
        let core = escapeInline(m[2])
        if (inTable) core = core.replace(/\|/g, '\\|')
        if (core) {
          if (a.strike) core = `~~${core}~~`
          if (a.italic) core = `_${core}_`
          if (a.bold) core = `**${core}**`
          if (a.link?.href) core = `[${core}](${a.link.href})`
        }
        s += m[1] + core + m[3]
      }
    } else if (n instanceof Y.XmlElement && n.nodeName === 'hardBreak') s += inTable ? '<br>' : '  \n'
  }
  return s
}

const kids = (el: Y.XmlElement | Y.XmlFragment) => el.toArray() as YNode[]

const blockMd = (el: Y.XmlElement, indent: string): string[] => {
  const lines: string[] = []
  const pad = (ls: string[]) => ls.map((l) => (l ? indent + l : l))
  switch (el.nodeName) {
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(el.getAttribute('level') ?? 2)))
      return [indent + '#'.repeat(level) + ' ' + inlineMd(kids(el))]
    }
    case 'paragraph':
      return [indent + inlineMd(kids(el)).replace(/\n/g, '\n' + indent)]
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      const start = Number(el.getAttribute('start') ?? 1) || 1
      kids(el).forEach((li, i) => {
        if (!(li instanceof Y.XmlElement)) return
        const mark =
          el.nodeName === 'orderedList' ? `${start + i}. ` : el.nodeName === 'taskList' ? `- [${String(li.getAttribute('checked')) === 'true' ? 'x' : ' '}] ` : '- '
        const inner = kids(li).filter((k): k is Y.XmlElement => k instanceof Y.XmlElement)
        const sub = ' '.repeat(el.nodeName === 'orderedList' ? mark.length : 2)
        inner.forEach((k, j) => {
          if (j === 0 && k.nodeName === 'paragraph') lines.push(indent + mark + inlineMd(kids(k)))
          else {
            if (j === 0) lines.push(indent + mark.trimEnd())
            lines.push(...blockMd(k, indent + sub))
          }
        })
        if (!inner.length) lines.push(indent + mark.trimEnd())
      })
      return lines
    }
    case 'blockquote': {
      const inner = blocksMd(kids(el), '')
      return pad(inner.map((l) => (l ? '> ' + l : '>')))
    }
    case 'codeBlock': {
      const lang = el.getAttribute('language') ?? ''
      const code = kids(el)
        .map((k) => (k instanceof Y.XmlText ? deltaText(k) : ''))
        .join('')
      const fence = code.includes('```') ? '````' : '```'
      return pad([fence + (lang === 'null' ? '' : lang), ...code.split('\n'), fence])
    }
    case 'horizontalRule':
      return [indent + '---']
    case 'table': {
      const rows = kids(el).filter((r): r is Y.XmlElement => r instanceof Y.XmlElement)
      const cells = rows.map((r) =>
        kids(r)
          .filter((c): c is Y.XmlElement => c instanceof Y.XmlElement)
          .map((c) =>
            kids(c)
              .filter((p): p is Y.XmlElement => p instanceof Y.XmlElement)
              .map((p) => inlineMd(kids(p), true))
              .join('<br>'),
          ),
      )
      if (!cells.length) return []
      const cols = Math.max(...cells.map((r) => r.length))
      const row = (r: string[]) => '| ' + Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ') + ' |'
      return pad([row(cells[0]), '|' + Array.from({ length: cols }, () => ' --- ').join('|') + '|', ...cells.slice(1).map(row)])
    }
    default:
      return [indent + inlineMd(kids(el))]
  }
}

const blocksMd = (nodes: YNode[], indent: string): string[] => {
  const out: string[] = []
  for (const n of nodes) {
    if (!(n instanceof Y.XmlElement)) continue
    if (out.length) out.push('')
    out.push(...blockMd(n, indent))
  }
  return out
}

/** A document's content as markdown. */
export const docMarkdown = (fragment: Y.XmlFragment | undefined): string => {
  if (!fragment) return ''
  return blocksMd(kids(fragment), '').join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

// ---------------------------------------------------------------- Yjs -> plain text

/** A document as plain lines (for image export): checkboxes as ☐ / ☑, tables as tab-separated rows. */
export const docPlainText = (fragment: Y.XmlFragment | undefined): string => {
  if (!fragment) return ''
  const text = (nodes: YNode[]): string =>
    nodes
      .map((n) => (n instanceof Y.XmlText ? deltaText(n) : n instanceof Y.XmlElement && n.nodeName === 'hardBreak' ? '\n' : ''))
      .join('')
  const lines: string[] = []
  const walk = (el: Y.XmlElement, prefix: string) => {
    switch (el.nodeName) {
      case 'bulletList':
      case 'orderedList':
      case 'taskList':
        kids(el).forEach((li, i) => {
          if (!(li instanceof Y.XmlElement)) return
          const mark = el.nodeName === 'orderedList' ? `${i + 1}. ` : el.nodeName === 'taskList' ? (String(li.getAttribute('checked')) === 'true' ? '☑ ' : '☐ ') : '• '
          kids(li).forEach((k, j) => {
            if (!(k instanceof Y.XmlElement)) return
            if (j === 0 && k.nodeName === 'paragraph') lines.push(prefix + mark + text(kids(k)))
            else walk(k, prefix + '   ')
          })
        })
        break
      case 'blockquote':
      case 'tableCell':
        for (const k of kids(el)) if (k instanceof Y.XmlElement) walk(k, prefix)
        break
      case 'table':
        for (const r of kids(el))
          if (r instanceof Y.XmlElement)
            lines.push(
              prefix +
                kids(r)
                  .map((c) => (c instanceof Y.XmlElement ? kids(c).map((p) => (p instanceof Y.XmlElement ? text(kids(p)) : '')).join(' ') : ''))
                  .join('    '),
            )
        break
      case 'horizontalRule':
        lines.push(prefix + '———')
        break
      case 'codeBlock':
        lines.push(...text(kids(el)).split('\n').map((l) => prefix + l))
        break
      default:
        lines.push(prefix + text(kids(el)))
    }
  }
  for (const n of kids(fragment)) if (n instanceof Y.XmlElement) walk(n, '')
  return lines.join('\n').trim()
}
