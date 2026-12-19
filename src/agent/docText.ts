import * as Y from 'yjs'
import { Lexer, type Token, type Tokens } from 'marked'

/**
 * Markdown bridges for document items. One parser serves everyone: an agent
 * writing a document over MCP (no browser, no editor), and a person pasting
 * markdown into a document in the app. Both go markdown -> ProseMirror JSON;
 * the agent path then turns that JSON into the Yjs nodes the editor reads.
 *
 * The node and mark names match the document editor's schema
 * (src/doc/extensions.ts): heading, paragraph, bulletList, orderedList,
 * listItem, taskList, taskItem, codeBlock, blockquote, horizontalRule, table,
 * tableRow, tableHeader, tableCell, hardBreak; bold, italic, strike, code, link.
 */

export interface PMMark {
  type: string
  attrs?: Record<string, unknown>
}
export interface PMNode {
  type: string
  attrs?: Record<string, unknown>
  content?: PMNode[]
  text?: string
  marks?: PMMark[]
}

// ---------------------------------------------------------------- markdown -> JSON

const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')

const withMark = (nodes: PMNode[], mark: PMMark): PMNode[] =>
  nodes.map((n) => (n.type === 'text' ? { ...n, marks: [...(n.marks ?? []).filter((m) => m.type !== mark.type), mark] } : n))

const inline = (tokens: Token[] | undefined): PMNode[] => {
  const out: PMNode[] = []
  for (const t of tokens ?? []) {
    switch (t.type) {
      case 'text':
      case 'escape': {
        const tt = t as Tokens.Text
        if (tt.tokens?.length) out.push(...inline(tt.tokens))
        else if (tt.text) out.push({ type: 'text', text: decode(tt.text) })
        break
      }
      case 'strong':
        out.push(...withMark(inline((t as Tokens.Strong).tokens), { type: 'bold' }))
        break
      case 'em':
        out.push(...withMark(inline((t as Tokens.Em).tokens), { type: 'italic' }))
        break
      case 'del':
        out.push(...withMark(inline((t as Tokens.Del).tokens), { type: 'strike' }))
        break
      case 'codespan':
        out.push({ type: 'text', text: decode((t as Tokens.Codespan).text), marks: [{ type: 'code' }] })
        break
      case 'link': {
        const l = t as Tokens.Link
        const kids = inline(l.tokens)
        out.push(...withMark(kids.length ? kids : [{ type: 'text', text: l.href }], { type: 'link', attrs: { href: l.href } }))
        break
      }
      case 'image': {
        const im = t as Tokens.Image
        out.push({ type: 'text', text: im.text || im.href, marks: [{ type: 'link', attrs: { href: im.href } }] })
        break
      }
      case 'br':
        out.push({ type: 'hardBreak' })
        break
      default:
        if ('text' in t && typeof t.text === 'string' && t.text) out.push({ type: 'text', text: decode(t.text) })
    }
  }
  // Merge neighbours with identical marks, and drop empty text.
  const merged: PMNode[] = []
  for (const n of out) {
    const last = merged[merged.length - 1]
    if (n.type === 'text' && !n.text) continue
    if (last && last.type === 'text' && n.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(n.marks ?? [])) last.text += n.text!
    else merged.push(n)
  }
  return merged
}

const para = (tokens: Token[] | undefined): PMNode => {
  const content = inline(tokens)
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' }
}

/** A list item's own blocks: its first line is a paragraph, then any nested lists or more paragraphs. */
const itemBlocks = (item: Tokens.ListItem): PMNode[] => {
  const out: PMNode[] = []
  for (const t of item.tokens) {
    if (t.type === 'checkbox') continue
    if (t.type === 'text') out.push(para((t as Tokens.Text).tokens ?? [{ type: 'text', raw: t.raw, text: (t as Tokens.Text).text } as Token]))
    else out.push(...blocks([t]))
  }
  if (!out.length || out[0].type !== 'paragraph') out.unshift({ type: 'paragraph' })
  return out
}

const blocks = (tokens: Token[]): PMNode[] => {
  const out: PMNode[] = []
  for (const t of tokens) {
    switch (t.type) {
      case 'heading': {
        const h = t as Tokens.Heading
        const content = inline(h.tokens)
        out.push({ type: 'heading', attrs: { level: Math.min(3, h.depth) }, ...(content.length ? { content } : {}) })
        break
      }
      case 'paragraph':
        out.push(para((t as Tokens.Paragraph).tokens))
        break
      case 'text': // loose text at block level
        out.push(para((t as Tokens.Text).tokens ?? [{ type: 'text', raw: t.raw, text: (t as Tokens.Text).text } as Token]))
        break
      case 'list': {
        const l = t as Tokens.List
        const isTask = l.items.some((i) => i.task)
        if (isTask) {
          out.push({ type: 'taskList', content: l.items.map((i) => ({ type: 'taskItem', attrs: { checked: !!i.checked }, content: itemBlocks(i) })) })
        } else {
          const start = typeof l.start === 'number' ? l.start : 1
          out.push({
            type: l.ordered ? 'orderedList' : 'bulletList',
            ...(l.ordered && start !== 1 ? { attrs: { start } } : {}),
            content: l.items.map((i) => ({ type: 'listItem', content: itemBlocks(i) })),
          })
        }
        break
      }
      case 'code': {
        const c = t as Tokens.Code
        const lang = (c.lang ?? '').trim().split(/\s/)[0] || null
        out.push({ type: 'codeBlock', attrs: { language: lang }, ...(c.text ? { content: [{ type: 'text', text: c.text }] } : {}) })
        break
      }
      case 'blockquote': {
        const inner = blocks((t as Tokens.Blockquote).tokens)
        out.push({ type: 'blockquote', content: inner.length ? inner : [{ type: 'paragraph' }] })
        break
      }
      case 'hr':
        out.push({ type: 'horizontalRule' })
        break
      case 'table': {
        const tb = t as Tokens.Table
        const row = (cells: Tokens.TableCell[], header: boolean): PMNode => ({
          type: 'tableRow',
          content: cells.map((c) => ({ type: header ? 'tableHeader' : 'tableCell', attrs: { colspan: 1, rowspan: 1 }, content: [para(c.tokens)] })),
        })
        out.push({ type: 'table', content: [row(tb.header, true), ...tb.rows.map((r) => row(r, false))] })
        break
      }
      case 'html': {
        const text = (t as Tokens.HTML).text.trim()
        if (text) out.push({ type: 'paragraph', content: [{ type: 'text', text }] })
        break
      }
      case 'space':
      case 'def':
        break
      default:
        if ('text' in t && typeof t.text === 'string' && t.text.trim()) out.push({ type: 'paragraph', content: [{ type: 'text', text: t.text }] })
    }
  }
  return out
}

/** Markdown (GitHub flavour: tables, task lists, fenced code, strikethrough) as a ProseMirror document. */
export const markdownToJSON = (md: string): PMNode => {
  const tokens = new Lexer({ gfm: true }).lex(md.replace(/\r\n?/g, '\n'))
  const content = blocks(tokens)
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }
}

export { looksLikeMarkdown } from './sniff'

// ---------------------------------------------------------------- JSON -> Yjs

const markAttrs = (marks: PMMark[] | undefined) => {
  const a: Record<string, unknown> = {}
  for (const m of marks ?? []) a[m.type] = m.attrs ?? {}
  return a
}

/** ProseMirror JSON nodes as Yjs XML, the way the editor's collaboration binding stores them. */
export const jsonToY = (nodes: PMNode[]): (Y.XmlElement | Y.XmlText)[] => {
  const out: (Y.XmlElement | Y.XmlText)[] = []
  let text: Y.XmlText | null = null
  let delta: { insert: string; attributes?: Record<string, unknown> }[] = []
  const flush = () => {
    if (text) {
      text.applyDelta(delta)
      out.push(text)
    }
    text = null
    delta = []
  }
  for (const n of nodes) {
    if (n.type === 'text') {
      text ??= new Y.XmlText()
      const attributes = markAttrs(n.marks)
      delta.push(Object.keys(attributes).length ? { insert: n.text ?? '', attributes } : { insert: n.text ?? '' })
      continue
    }
    flush()
    const el = new Y.XmlElement(n.type)
    for (const [k, v] of Object.entries(n.attrs ?? {})) if (v !== null && v !== undefined) el.setAttribute(k, v as string)
    if (n.content?.length) el.insert(0, jsonToY(n.content))
    out.push(el)
  }
  flush()
  return out
}

/** Turn markdown into document nodes, ready to insert into a document's fragment. */
export const markdownToNodes = (md: string) => jsonToY(markdownToJSON(md).content ?? [])

/** Replace a document's content with markdown. */
export const setDocMarkdown = (fragment: Y.XmlFragment, md: string) => {
  const doc = fragment.doc
  const run = () => {
    if (fragment.length) fragment.delete(0, fragment.length)
    fragment.insert(0, markdownToNodes(md))
  }
  doc ? doc.transact(run) : run()
}

/** Append markdown to the end of a document. */
export const appendDocMarkdown = (fragment: Y.XmlFragment, md: string) => {
  // An editor leaves one empty paragraph in an empty document; write over it.
  const only = fragment.length === 1 ? fragment.get(0) : null
  const empty = only instanceof Y.XmlElement && only.nodeName === 'paragraph' && only.length === 0
  const doc = fragment.doc
  const run = () => {
    if (empty) fragment.delete(0, 1)
    fragment.insert(fragment.length, markdownToNodes(md))
  }
  doc ? doc.transact(run) : run()
}

export { docMarkdown, docPlainText } from './docRead'
